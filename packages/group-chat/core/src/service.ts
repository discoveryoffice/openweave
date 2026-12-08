/**
 * Host service owning group-chat room state, Bot registration, message routing,
 * and model-visible context. Session events are the sole source of truth; the
 * public API never exposes the projection fold directly.
 * @module @deepseek-ai/dsh-group-chat-core/service
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type {
  BotIdentity, BotInvocation, GroupChatView, GroupMember, GroupMessage,
  GroupModelContext, GroupRoom, GroupRoute, MessageKind, MentionSpec,
  GroupRelayAnchor, CallId, BotId,
} from '@deepseek-ai/dsh-group-chat-protocol'
import {
  addressedMembers, botId as toBotId, captureMentionRefs, classifyBotGroupSpeech,
  initialGroupChatState, invocationId as toInvocationId, memberId as toMemberId,
  messageId as toMessageId, participantId as toParticipantId, resolveUserInvite,
  anchorId as toAnchorId, roomId as toRoomId, callId as toCallId,
} from '@deepseek-ai/dsh-group-chat-protocol'
import { createGroupLedger } from '@deepseek-ai/dsh-group-chat-ledger'
import type { GroupLedgerStore } from '@deepseek-ai/dsh-group-chat-ledger'
import { openCoordination } from '@deepseek-ai/dsh-group-chat-coordination'
import type { CoordinationStore } from '@deepseek-ai/dsh-group-chat-coordination'
import { groupChatProjectionDefinition } from './projection.ts'
import { DEFAULT_GROUP_CHAT_CONFIG } from './types.ts'
import type { GroupChatConfig } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host-only group-chat room and routing service. */
    groupChat: GroupChatService
  }
}

/** Input accepted by `createRoom` at the Host boundary. */
export interface CreateRoomInput {
  readonly id: string
  readonly workspaceId: string | null
  readonly title: string
  readonly visibility?: 'private' | 'workspace' | 'public'
  readonly replyMode?: 'admin' | 'everyone'
  readonly adminId?: string | null
  readonly defaultBotIds?: readonly string[]
  readonly notice?: string
}

/** Input accepted by `upsertMember` at the Host boundary. */
export interface UpsertMemberInput {
  readonly id: string
  readonly roomId: string
  readonly kind: 'human' | 'bot' | 'agent'
  readonly handle: string
  readonly displayName: string
  readonly status?: 'online' | 'idle' | 'offline'
}

/** Input accepted by `registerBot` at the Host boundary. */
export interface RegisterBotInput {
  readonly id: string
  readonly roomId: string
  readonly handle: string
  readonly displayName: string
  readonly presetId: string
  readonly persona: string
  readonly avatarRef?: string | null
  readonly capabilities?: readonly string[]
}

/** Input accepted by `postMessage` at the Host boundary. */
export interface PostMessageInput {
  readonly id: string
  readonly roomId: string
  readonly authorId: string
  readonly authorKind: MessageKind
  readonly body: string
  readonly mentions?: readonly MentionSpec[]
  readonly replyTo?: string | null
  readonly threadId?: string | null
  readonly references?: readonly string[]
  readonly bots?: readonly { readonly name: string; readonly id: string }[]
}

/** Input accepted by `setInvocationStatus` at the Host boundary. */
export interface SetInvocationStatusInput {
  readonly invocationId: string
  readonly status: BotInvocation['status']
  readonly turnId?: string | null
  readonly error?: BotInvocation['error']
  readonly finishedAt?: number | null
}

function nonEmpty(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new Error(`group-chat: ${name} must be a non-empty string`)
  }
  return value
}

/** Project Bot identities onto the name/id shape consumed by mention resolution. */
function mentionCandidates(bots: readonly BotIdentity[]): readonly { readonly name: string; readonly id: typeof bots[number]['id'] }[] {
  return bots.map(bot => ({ name: bot.handle, id: bot.id }))
}

/** Context for {@link GroupChatService.postBotReply}. */
export interface BotReplyOptions {
  readonly resultRef?: string | null
  readonly activeCallId?: string | null
}

/**
 * Group-chat service. Persists room state as Session events, writes messages to
 * a per-group JSONL ledger, and tracks delegation state in SQLite.
 */
export class GroupChatService extends Service {
  static inject = ['sessions', 'sessionProjections']

  static Config: z<GroupChatConfig> = z.object({
    maxConcurrentBots: z.number().step(1).min(1).default(DEFAULT_GROUP_CHAT_CONFIG.maxConcurrentBots),
    replyTimeoutMs: z.number().step(1).min(1).default(DEFAULT_GROUP_CHAT_CONFIG.replyTimeoutMs),
    historyLimit: z.number().step(1).min(1).default(DEFAULT_GROUP_CHAT_CONFIG.historyLimit),
    threadDepth: z.number().step(1).min(1).default(DEFAULT_GROUP_CHAT_CONFIG.threadDepth),
    defaultBotIds: z.array(z.string()).default([]),
    replyMode: z.union([z.const('admin'), z.const('everyone')]).default(DEFAULT_GROUP_CHAT_CONFIG.replyMode),
    workGraceMs: z.number().step(1).min(1).default(DEFAULT_GROUP_CHAT_CONFIG.workGraceMs),
    progressCoalesceMs: z.number().step(1).min(1).default(DEFAULT_GROUP_CHAT_CONFIG.progressCoalesceMs),
    stallHardSignals: z.number().step(1).min(1).default(DEFAULT_GROUP_CHAT_CONFIG.stallHardSignals),
  })

  private readonly config: GroupChatConfig
  private projection!: ProjectionHandle<GroupChatView>
  private readonly ledger: GroupLedgerStore
  private readonly coordination: CoordinationStore
  private readonly stateBySession = new Map<string, GroupChatView>()

  constructor(ctx: Context, config: Partial<GroupChatConfig> = {}) {
    super(ctx, 'groupChat')
    this.config = { ...DEFAULT_GROUP_CHAT_CONFIG, ...config }
    this.ledger = createGroupLedger({ home: resolveDshHome() })
    this.coordination = openCoordination({ home: resolveDshHome() })
  }

  protected async [Service.init](): Promise<void> {
    this.projection = await this.ctx.sessionProjections.register(groupChatProjectionDefinition)
  }

  /** Resolve the Session for an id or throw a readable error. */
  private requireSession(id: SessionId | string): Session {
    const session = this.ctx.sessions.get(id as SessionId)
    if (session === undefined) throw new Error(`group-chat: session ${String(id)} not found`)
    return session
  }

  /**
   * Complete projected read model for one room Session. The returned view is
   * never null so the optional side-chat venue probe treats it as a group venue.
   * @param sessionId - root Session whose projection is read.
   * @returns the whole current group-chat read model.
   */
  view(sessionId: SessionId | string): GroupChatView {
    const session = this.ctx.sessions.get(sessionId as SessionId)
    if (session !== undefined) return this.projection.stateOf(session)
    return this.stateBySession.get(String(sessionId)) ?? initialGroupChatState()
  }

  private state(sessionId: string): GroupChatView {
    return this.stateBySession.get(sessionId) ?? initialGroupChatState()
  }

  private putState(sessionId: string, state: GroupChatView): void {
    this.stateBySession.set(sessionId, state)
  }

  private requireRoom(state: GroupChatView, roomId: string): GroupRoom {
    const room = state.rooms.find(item => item.id === roomId)
    if (room === undefined) throw new Error(`group-chat: room ${roomId} not found`)
    return room
  }

  /**
   * Create one room as a whole-state registry event.
   * @param sessionId - root Session that owns the room registry.
   * @param input - `createRoom` command payload.
   * @returns the newly created room record.
   */
  createRoom(sessionId: SessionId | string, input: CreateRoomInput): GroupRoom {
    const session = this.requireSession(sessionId)
    const key = String(sessionId)
    const current = this.state(key)
    const id = toRoomId(nonEmpty(input.id, 'id'))
    if (current.rooms.some(room => room.id === id)) {
      throw new Error(`group-chat: room ${id} already exists`)
    }
    const room: GroupRoom = {
      id,
      workspaceId: input.workspaceId,
      title: nonEmpty(input.title, 'title'),
      visibility: input.visibility ?? 'private',
      replyMode: input.replyMode ?? this.config.replyMode,
      adminId: input.adminId === null || input.adminId === undefined
        ? null
        : toBotId(input.adminId),
      defaultBotIds: (input.defaultBotIds ?? this.config.defaultBotIds).map(toBotId),
      notice: input.notice ?? '',
      createdAt: Date.now(),
      archivedAt: null,
    }
    this.putState(key, { ...current, rooms: [...current.rooms, room] })
    this.appendRegistry(session, key)
    return room
  }

  /**
   * Insert or replace one member in the whole room registry.
   * @param sessionId - root Session that owns the registry.
   * @param input - `upsertMember` command payload.
   * @returns the committed member record.
   */
  upsertMember(sessionId: SessionId | string, input: UpsertMemberInput): GroupMember {
    const session = this.requireSession(sessionId)
    const key = String(sessionId)
    const current = this.state(key)
    const roomId = toRoomId(nonEmpty(input.roomId, 'roomId'))
    this.requireRoom(current, roomId)
    const member: GroupMember = {
      id: toMemberId(nonEmpty(input.id, 'id')),
      roomId,
      kind: input.kind,
      handle: nonEmpty(input.handle, 'handle'),
      displayName: nonEmpty(input.displayName, 'displayName'),
      status: input.status ?? 'online',
      createdAt: Date.now(),
    }
    this.putState(key, {
      ...current,
      members: [...current.members.filter(item => item.id !== member.id), member],
    })
    this.appendRegistry(session, key)
    return member
  }

  /**
   * Register one addressable Bot; handles are unique within a room.
   * @param sessionId - root Session that owns the registry.
   * @param input - `registerBot` command payload.
   * @returns the committed Bot identity.
   */
  registerBot(sessionId: SessionId | string, input: RegisterBotInput): BotIdentity {
    const session = this.requireSession(sessionId)
    const key = String(sessionId)
    const current = this.state(key)
    const roomId = toRoomId(nonEmpty(input.roomId, 'roomId'))
    this.requireRoom(current, roomId)
    const handle = nonEmpty(input.handle, 'handle')
    if (current.bots.some(bot => bot.roomId === roomId && bot.handle === handle)) {
      throw new Error(`group-chat: bot handle ${handle} already exists in room ${roomId}`)
    }
    const bot: BotIdentity = {
      id: toBotId(nonEmpty(input.id, 'id')),
      roomId,
      handle,
      displayName: nonEmpty(input.displayName, 'displayName'),
      presetId: nonEmpty(input.presetId, 'presetId'),
      persona: input.persona,
      avatarRef: input.avatarRef ?? null,
      capabilities: input.capabilities ?? [],
      createdAt: Date.now(),
    }
    this.putState(key, { ...current, bots: [...current.bots, bot] })
    this.appendRegistry(session, key)
    return bot
  }

  private appendRegistry(session: Session, key: string): void {
    const state = this.state(key)
    session.append('group/room', {
      rooms: state.rooms,
      members: state.members,
      bots: state.bots,
      botSessions: state.botSessions,
    })
  }

  /**
   * Commit one message, its exact model-visible contexts, and one queued
   * invocation per addressed Bot.
   * @param sessionId - root Session that owns the room log.
   * @param input - `postMessage` command payload.
   * @returns queued invocations in reply order.
   */
  async postMessage(sessionId: SessionId | string, input: PostMessageInput): Promise<readonly BotInvocation[]> {
    const session = this.requireSession(sessionId)
    const key = String(sessionId)
    const current = this.state(key)
    const room = this.requireRoom(current, input.roomId)
    const bots = current.bots.filter(bot => bot.roomId === room.id)

    const mentions: readonly MentionSpec[] = input.mentions
      ?? this.resolveMentions(input.body, bots, input.references ?? [])
    const found = captureMentionRefs(input.body, mentionCandidates(bots), { references: input.references ?? [] })
    const all = /\B@(?:all|everyone)\b/u.test(input.body)
      || input.body.includes('@所有人') || input.body.includes('@全体')
    const authorId = toParticipantId(nonEmpty(input.authorId, 'authorId'))
    const route = resolveUserInvite({
      members: bots,
      adminId: room.adminId,
      mode: room.replyMode,
      senderId: authorId,
      mentions: { all, found },
    })

    const book = `group:${room.id}`
    const entry = await this.ledger.append(book, {
      who: input.authorId,
      body: input.body,
      event: 'message',
      at: Date.now(),
    })
    const message: GroupMessage = {
      id: toMessageId(nonEmpty(input.id, 'id')),
      roomId: room.id,
      authorId,
      authorKind: input.authorKind,
      body: input.body,
      mentions,
      replyTo: input.replyTo === undefined || input.replyTo === null
        ? null
        : toMessageId(input.replyTo),
      threadId: null,
      route,
      ledger: { book, seq: entry.seq },
      createdAt: entry.at,
    }
    session.append('group/message', message)

    const addressed = addressedMembers(route, current.members, authorId)
    const invocations: BotInvocation[] = []
    for (const member of addressed.slice(0, this.config.maxConcurrentBots)) {
      const bot = bots.find(item => String(item.id) === String(member.id))
      if (bot === undefined) continue
      const invocation: BotInvocation = {
        id: toInvocationId(`${message.id}:${bot.id}`),
        messageId: message.id,
        botId: bot.id,
        roomId: room.id,
        status: 'queued',
        routeKind: route.kind,
        turnId: null,
        workId: null,
        callId: route.callId ?? null,
        batchId: null,
        askedBy: null,
        error: null,
        startedAt: Date.now(),
        deadlineAt: Date.now() + this.config.replyTimeoutMs,
        finishedAt: null,
      }
      const context: GroupModelContext = {
        invocationId: invocation.id,
        botId: bot.id,
        roomId: room.id,
        messageId: message.id,
        mentions,
        serializedMentions: mentions.map(item => item.token),
        history: current.messages.filter(item => item.roomId === room.id).slice(-this.config.historyLimit),
        thread: [],
        participants: bots.map(item => ({
          id: item.id, handle: item.handle, displayName: item.displayName, kind: 'bot' as const,
        })),
        persona: bot.persona,
      }
      this.putState(key, {
        ...this.state(key),
        invocations: [...this.state(key).invocations.filter(item => item.id !== invocation.id), invocation],
        contexts: [...this.state(key).contexts.filter(item => item.invocationId !== invocation.id), context],
      })
      session.append('group/invocation', invocation)
      session.append('group/context', context)
      invocations.push(invocation)
      this.coordination.createWork({
        botId: bot.id,
        kind: 'room_work',
        logicalAddress: `${bot.id}@${room.id}`,
        roomId: room.id,
        sessionId: key,
      })
    }
    return invocations
  }

  /**
   * Replace one invocation with its whole post-transition state.
   * @param sessionId - root Session that owns the invocation log.
   * @param input - `setInvocationStatus` payload.
   * @returns the committed invocation state.
   */
  setInvocationStatus(sessionId: SessionId | string, input: SetInvocationStatusInput): BotInvocation {
    const session = this.requireSession(sessionId)
    const key = String(sessionId)
    const current = this.state(key)
    const existing = current.invocations.find(item => item.id === input.invocationId)
    if (existing === undefined) {
      throw new Error(`group-chat: invocation ${input.invocationId} not found`)
    }
    const invocation: BotInvocation = {
      ...existing,
      status: input.status,
      turnId: input.turnId === undefined ? existing.turnId : input.turnId,
      error: input.error === undefined ? existing.error : input.error,
      finishedAt: input.finishedAt === undefined ? existing.finishedAt : input.finishedAt,
    }
    this.putState(key, {
      ...current,
      invocations: current.invocations.map(item => item.id === invocation.id ? invocation : item),
    })
    session.append('group/invocation', invocation)
    return invocation
  }

  /**
   * Classify a Bot reply under the three-way protocol and commit it. Bot-authored
   * `@Name` body text is display-only and never wakes another member.
   * @param sessionId - root Session that owns the room log.
   * @param invocationId - invocation the reply settles.
   * @param body - Bot reply text.
   * @param options - settlement context.
   * @returns the committed message and its route.
   */
  async postBotReply(
    sessionId: SessionId | string,
    invocationId: string,
    body: string,
    options: BotReplyOptions = {},
  ): Promise<{ readonly message: GroupMessage; readonly route: GroupRoute }> {
    const session = this.requireSession(sessionId)
    const key = String(sessionId)
    const current = this.state(key)
    const invocation = current.invocations.find(item => item.id === invocationId)
    if (invocation === undefined) throw new Error(`group-chat: invocation ${invocationId} not found`)
    const classifyInput: {
      resultRef?: string | null
      activeCallId?: CallId | null
      askedBy?: BotId | null
    } = {}
    if (options.resultRef !== undefined && options.resultRef !== null) classifyInput.resultRef = options.resultRef
    if (options.activeCallId !== undefined && options.activeCallId !== null) {
      classifyInput.activeCallId = toCallId(options.activeCallId)
    }
    if (invocation.askedBy !== null) classifyInput.askedBy = invocation.askedBy
    const route = classifyBotGroupSpeech(classifyInput, toParticipantId(invocation.botId))
    const book = `group:${invocation.roomId}`
    const entry = await this.ledger.append(book, {
      who: invocation.botId, body, event: 'message', at: Date.now(),
    })
    const message: GroupMessage = {
      id: toMessageId(`${invocationId}:reply`),
      roomId: invocation.roomId,
      authorId: toParticipantId(invocation.botId),
      authorKind: 'bot',
      body,
      mentions: [],
      replyTo: invocation.messageId,
      threadId: null,
      route,
      ledger: { book, seq: entry.seq },
      createdAt: entry.at,
    }
    session.append('group/message', message)
    return { message, route }
  }

  /**
   * Commit one `group_relay` anchor marking a message-cell boundary.
   * @param sessionId - root Session that owns the room log.
   * @param roomId - room the anchor belongs to.
   * @param label - caller-chosen cell label.
   * @param fromSeq - ledger sequence where the cell starts.
   * @returns the committed anchor.
   */
  async appendAnchor(
    sessionId: SessionId | string,
    roomId: string,
    label: string,
    fromSeq: number,
  ): Promise<GroupRelayAnchor> {
    const session = this.requireSession(sessionId)
    const anchor: GroupRelayAnchor = {
      id: toAnchorId(`${roomId}:${fromSeq}:${label}`),
      roomId: toRoomId(roomId),
      label,
      fromSeq,
      chainedFrom: null,
      batchId: null,
      createdAt: Date.now(),
    }
    session.append('group/relay-anchor', anchor)
    void session
    return anchor
  }

  private resolveMentions(
    body: string,
    bots: readonly BotIdentity[],
    references: readonly string[],
  ): readonly MentionSpec[] {
    const ids = captureMentionRefs(body, mentionCandidates(bots), { references })
    return ids.map((id) => {
      const bot = bots.find(item => item.id === id)
      return {
        kind: 'bot' as const,
        botId: id,
        handle: bot?.handle ?? id,
        token: `@${bot?.handle ?? id}`,
        span: { start: 0, end: 0 },
      }
    })
  }

  /** Flush pending ledger writes and close the coordination database. */
  async dispose(): Promise<void> {
    await this.ledger.flush()
    this.coordination.close()
  }
}

export default GroupChatService
