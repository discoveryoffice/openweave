/**
 * Pure types for the group-chat domain. This module carries no runtime
 * dependency, so client aggregates can import it without pulling Host services.
 * @module @deepseek-ai/dsh-group-chat-protocol/types
 */

import type {
  AnchorId, BotId, CallId, InvocationId, MemberId, MessageId, ParticipantId,
  RoomId, ThreadId, WorkId,
} from './brand.ts'

/** Kind of one room participant record. */
export type MemberKind = 'human' | 'bot' | 'agent'
/** Visibility of one room within its deployment. */
export type RoomVisibility = 'private' | 'workspace' | 'public'
/** Presence of one room participant record. */
export type MemberStatus = 'online' | 'idle' | 'offline'
/** Kind of one message author. */
export type MessageKind = 'user' | 'bot' | 'system'
/** Reply mode of one room. */
export type ReplyMode = 'admin' | 'everyone'
/** Lifecycle state of one Bot invocation. */
export type InvocationStatus =
  | 'queued' | 'thinking' | 'streaming' | 'completed' | 'failed' | 'cancelled' | 'paused'

/** Character range of one `@` token in the original message text. */
export interface MentionSpan {
  readonly start: number
  readonly end: number
}

/** A resolved Bot mention produced by the unified `@` palette. */
export interface BotMention {
  readonly kind: 'bot'
  readonly botId: BotId
  readonly handle: string
  readonly token: string
  readonly span: MentionSpan
}

/** A resolved file or directory reference sharing the `@` trigger. */
export interface ReferenceMention {
  readonly kind: 'reference'
  readonly reference: string
  readonly token: string
  readonly span: MentionSpan
}

/** Closed union of resolved mention kinds. */
export type MentionSpec = BotMention | ReferenceMention

/**
 * Route kinds. `visible`, `invite`, `call`, and `result` are canonical; `note`
 * and `request` are wire-level compatibility aliases for `visible` and `call`.
 */
export type GroupRouteKind =
  | 'visible' | 'invite' | 'call' | 'result'
  | 'note' | 'request'

/**
 * Explicit routing envelope of one group message.
 *
 * A `visible` route never addresses a recipient; Bot-authored `@Name` text is
 * display-only. Only `invite` and `call` envelopes wake participants, and only
 * `call` envelopes create delegation edges.
 */
export interface GroupRoute {
  readonly kind: GroupRouteKind
  readonly to: readonly BotId[]
  readonly from: ParticipantId
  readonly reason?: string
  readonly ordered?: boolean
  readonly expectsResult?: boolean
  readonly callId?: CallId
  readonly parentWorkId?: WorkId
  readonly follows?: readonly CallId[]
  readonly resultOf?: { readonly caller: BotId; readonly callId: CallId }
}

/** Durable locator of one message inside its group ledger book. */
export interface LedgerLocator {
  readonly book: string
  readonly seq: number
  readonly anchorId?: AnchorId
}

/** One durable room. A room maps to exactly one root Session. */
export interface GroupRoom {
  readonly id: RoomId
  readonly workspaceId: string | null
  readonly title: string
  readonly visibility: RoomVisibility
  readonly replyMode: ReplyMode
  readonly adminId: BotId | null
  readonly defaultBotIds: readonly BotId[]
  readonly notice: string
  readonly createdAt: number
  readonly archivedAt: number | null
}

/** One human, bot, or delegated agent participating in a room. */
export interface GroupMember {
  readonly id: MemberId
  readonly roomId: RoomId
  readonly kind: MemberKind
  readonly handle: string
  readonly displayName: string
  readonly status: MemberStatus
  readonly createdAt: number
}

/** One addressable bot and its model-visible persona. */
export interface BotIdentity {
  readonly id: BotId
  readonly roomId: RoomId
  readonly handle: string
  readonly displayName: string
  readonly presetId: string
  readonly persona: string
  readonly avatarRef: string | null
  readonly capabilities: readonly string[]
  readonly createdAt: number
}

/** Binding of one Bot to its private Session for one room. */
export interface BotSessionBinding {
  readonly botId: BotId
  readonly roomId: RoomId
  readonly sessionId: string
}

/** One durable group message, including its route and ledger locator. */
export interface GroupMessage {
  readonly id: MessageId
  readonly roomId: RoomId
  readonly authorId: ParticipantId
  readonly authorKind: MessageKind
  readonly body: string
  readonly mentions: readonly MentionSpec[]
  readonly replyTo: MessageId | null
  readonly threadId: ThreadId | null
  readonly route: GroupRoute
  readonly ledger: LedgerLocator
  readonly createdAt: number
}

/** One structured failure carried by a failed invocation. */
export interface GroupChatFailureRecord {
  readonly code: string
  readonly message: string
  readonly retryable: boolean
}

/** Whole current state of one Bot invocation. */
export interface BotInvocation {
  readonly id: InvocationId
  readonly messageId: MessageId
  readonly botId: BotId
  readonly roomId: RoomId
  readonly status: InvocationStatus
  readonly routeKind: GroupRouteKind
  readonly turnId: string | null
  readonly workId: WorkId | null
  readonly callId: CallId | null
  readonly batchId: string | null
  readonly askedBy: BotId | null
  readonly error: GroupChatFailureRecord | null
  readonly startedAt: number
  readonly deadlineAt: number
  readonly finishedAt: number | null
}

/** Compact participant description included in model-visible context. */
export interface GroupParticipantView {
  readonly id: string
  readonly handle: string
  readonly displayName: string
  readonly kind: MemberKind
}

/** Exact model-visible context assembled for one invocation. */
export interface GroupModelContext {
  readonly invocationId: InvocationId
  readonly botId: BotId
  readonly roomId: RoomId
  readonly messageId: MessageId
  readonly mentions: readonly MentionSpec[]
  readonly serializedMentions: readonly string[]
  readonly history: readonly GroupMessage[]
  readonly thread: readonly GroupMessage[]
  readonly participants: readonly GroupParticipantView[]
  readonly persona: string
}

/** Stable handle returned by `group_relay` for one cell boundary. */
export interface GroupRelayAnchor {
  readonly id: AnchorId
  readonly roomId: RoomId
  readonly label: string
  readonly fromSeq: number
  readonly chainedFrom: AnchorId | null
  readonly batchId: string | null
  readonly createdAt: number
}

/** Lifecycle of one explicit Bot-to-Bot delegation. */
export interface GroupDelegation {
  readonly callId: CallId
  readonly roomId: RoomId
  readonly callerBotId: BotId
  readonly calleeBotIds: readonly BotId[]
  readonly parentWorkId: WorkId
  readonly childWorkIds: readonly WorkId[]
  readonly resultRef: string | null
  readonly status: 'open' | 'done' | 'failed' | 'stopped'
  readonly settledAt: number | null
}

/** Complete room, member, and Bot registry carried by one `group/room` event. */
export interface GroupRoomSnapshot {
  readonly rooms: readonly GroupRoom[]
  readonly members: readonly GroupMember[]
  readonly bots: readonly BotIdentity[]
  readonly botSessions: readonly BotSessionBinding[]
}

/** Fold state served through the `groupChat` projection key. */
export interface GroupChatState {
  readonly rooms: readonly GroupRoom[]
  readonly members: readonly GroupMember[]
  readonly bots: readonly BotIdentity[]
  readonly botSessions: readonly BotSessionBinding[]
  readonly messages: readonly GroupMessage[]
  readonly invocations: readonly BotInvocation[]
  readonly contexts: readonly GroupModelContext[]
  readonly anchors: readonly GroupRelayAnchor[]
  readonly delegations: readonly GroupDelegation[]
  readonly failure: string | null
}

/** Complete client read model; consumers replace, never merge. */
export type GroupChatView = GroupChatState
