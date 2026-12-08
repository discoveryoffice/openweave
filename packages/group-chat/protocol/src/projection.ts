/**
 * Pure fold for the `groupChat` Session projection. Every registry event carries
 * a whole snapshot; message and invocation events carry one whole record; every
 * other event returns the same state reference.
 * @module @deepseek-ai/dsh-group-chat-protocol/projection
 */

import { z } from 'zod'
import type {
  AnchorId, BotId, CallId, InvocationId, MemberId, MessageId, ParticipantId,
  RoomId, ThreadId, WorkId,
} from './brand.ts'
import type {
  BotInvocation, BotMention, BotSessionBinding, GroupChatState, GroupDelegation,
  GroupMember, GroupMessage, GroupModelContext, GroupRelayAnchor, GroupRoom,
  GroupRoute, GroupRoomSnapshot, MentionSpec, ReferenceMention,
} from './types.ts'

const brandStringSchema = <T extends string>() => z.string().transform(value => value as T)

const mentionSpanSchema = z.object({ start: z.number().int(), end: z.number().int() }).strict()
const botMentionSchema = z.object({
  kind: z.literal('bot'),
  botId: brandStringSchema<BotId>(),
  handle: z.string(),
  token: z.string(),
  span: mentionSpanSchema,
}).strict()
const referenceMentionSchema = z.object({
  kind: z.literal('reference'),
  reference: z.string(),
  token: z.string(),
  span: mentionSpanSchema,
}).strict()
const mentionSchema = z.discriminatedUnion('kind', [botMentionSchema, referenceMentionSchema])

const routeSchema = z.object({
  kind: z.enum(['visible', 'invite', 'call', 'result', 'note', 'request']),
  to: z.array(brandStringSchema<BotId>()),
  from: brandStringSchema<ParticipantId>(),
  reason: z.string().optional(),
  ordered: z.boolean().optional(),
  expectsResult: z.boolean().optional(),
  callId: brandStringSchema<CallId>().optional(),
  parentWorkId: brandStringSchema<WorkId>().optional(),
  follows: z.array(brandStringSchema<CallId>()).optional(),
  resultOf: z.object({ caller: brandStringSchema<BotId>(), callId: brandStringSchema<CallId>() }).strict().optional(),
}).strict()

const roomSchema = z.object({
  id: brandStringSchema<RoomId>(),
  workspaceId: z.string().nullable(),
  title: z.string(),
  visibility: z.enum(['private', 'workspace', 'public']),
  replyMode: z.enum(['admin', 'everyone']),
  adminId: brandStringSchema<BotId>().nullable(),
  defaultBotIds: z.array(brandStringSchema<BotId>()),
  notice: z.string(),
  createdAt: z.number(),
  archivedAt: z.number().nullable(),
}).strict()

const memberSchema = z.object({
  id: brandStringSchema<MemberId>(),
  roomId: brandStringSchema<RoomId>(),
  kind: z.enum(['human', 'bot', 'agent']),
  handle: z.string(),
  displayName: z.string(),
  status: z.enum(['online', 'idle', 'offline']),
  createdAt: z.number(),
}).strict()

const botSchema = z.object({
  id: brandStringSchema<BotId>(),
  roomId: brandStringSchema<RoomId>(),
  handle: z.string(),
  displayName: z.string(),
  presetId: z.string(),
  persona: z.string(),
  avatarRef: z.string().nullable(),
  capabilities: z.array(z.string()),
  createdAt: z.number(),
}).strict()

const bindingSchema = z.object({
  botId: brandStringSchema<BotId>(),
  roomId: brandStringSchema<RoomId>(),
  sessionId: z.string(),
}).strict()

const ledgerLocatorSchema = z.object({
  book: z.string(),
  seq: z.number().int(),
  anchorId: brandStringSchema<AnchorId>().optional(),
}).strict()

const messageSchema = z.object({
  id: brandStringSchema<MessageId>(),
  roomId: brandStringSchema<RoomId>(),
  authorId: brandStringSchema<ParticipantId>(),
  authorKind: z.enum(['user', 'bot', 'system']),
  body: z.string(),
  mentions: z.array(mentionSchema),
  replyTo: brandStringSchema<MessageId>().nullable(),
  threadId: brandStringSchema<ThreadId>().nullable(),
  route: routeSchema,
  ledger: ledgerLocatorSchema,
  createdAt: z.number(),
}).strict()

const invocationSchema = z.object({
  id: brandStringSchema<InvocationId>(),
  messageId: brandStringSchema<MessageId>(),
  botId: brandStringSchema<BotId>(),
  roomId: brandStringSchema<RoomId>(),
  status: z.enum(['queued', 'thinking', 'streaming', 'completed', 'failed', 'cancelled', 'paused']),
  routeKind: z.enum(['visible', 'invite', 'call', 'result', 'note', 'request']),
  turnId: z.string().nullable(),
  workId: brandStringSchema<WorkId>().nullable(),
  callId: brandStringSchema<CallId>().nullable(),
  batchId: z.string().nullable(),
  askedBy: brandStringSchema<BotId>().nullable(),
  error: z.object({ code: z.string(), message: z.string(), retryable: z.boolean() }).strict().nullable(),
  startedAt: z.number(),
  deadlineAt: z.number(),
  finishedAt: z.number().nullable(),
}).strict()

const anchorSchema = z.object({
  id: brandStringSchema<AnchorId>(),
  roomId: brandStringSchema<RoomId>(),
  label: z.string(),
  fromSeq: z.number().int(),
  chainedFrom: brandStringSchema<AnchorId>().nullable(),
  batchId: z.string().nullable(),
  createdAt: z.number(),
}).strict()

const delegationSchema = z.object({
  callId: brandStringSchema<CallId>(),
  roomId: brandStringSchema<RoomId>(),
  callerBotId: brandStringSchema<BotId>(),
  calleeBotIds: z.array(brandStringSchema<BotId>()),
  parentWorkId: brandStringSchema<WorkId>(),
  childWorkIds: z.array(brandStringSchema<WorkId>()),
  resultRef: z.string().nullable(),
  status: z.enum(['open', 'done', 'failed', 'stopped']),
  settledAt: z.number().nullable(),
}).strict()

const contextSchema = z.object({
  invocationId: brandStringSchema<InvocationId>(),
  botId: brandStringSchema<BotId>(),
  roomId: brandStringSchema<RoomId>(),
  messageId: brandStringSchema<MessageId>(),
  mentions: z.array(mentionSchema),
  serializedMentions: z.array(z.string()),
  history: z.array(messageSchema),
  thread: z.array(messageSchema),
  participants: z.array(z.object({
    id: z.string(), handle: z.string(), displayName: z.string(),
    kind: z.enum(['human', 'bot', 'agent']),
  }).strict()),
  persona: z.string(),
}).strict()

/** Zod schema validating the full `groupChat` fold state. */
export const groupChatStateSchema: z.ZodType<GroupChatState> = z.object({
  rooms: z.array(roomSchema),
  members: z.array(memberSchema),
  bots: z.array(botSchema),
  botSessions: z.array(bindingSchema),
  messages: z.array(messageSchema),
  invocations: z.array(invocationSchema),
  contexts: z.array(contextSchema),
  anchors: z.array(anchorSchema),
  delegations: z.array(delegationSchema),
  failure: z.string().nullable(),
}).strict() as z.ZodType<GroupChatState>

/** Empty fold state for one room Session. */
export function initialGroupChatState(): GroupChatState {
  return {
    rooms: [], members: [], bots: [], botSessions: [], messages: [],
    invocations: [], contexts: [], anchors: [], delegations: [], failure: null,
  }
}

/** Input event union consumed by {@link foldGroupChat}. */
export type GroupChatFoldEvent =
  | { readonly type: 'group/room'; readonly data: GroupRoomSnapshot }
  | { readonly type: 'group/message'; readonly data: GroupMessage }
  | { readonly type: 'group/invocation'; readonly data: BotInvocation }
  | { readonly type: 'group/context'; readonly data: GroupModelContext }
  | { readonly type: 'group/relay-anchor'; readonly data: GroupRelayAnchor }
  | { readonly type: 'group/delegation'; readonly data: GroupDelegation }

function upsertById<T extends { readonly id: string }>(
  rows: readonly T[], value: T, limit: number,
): readonly T[] {
  const without = rows.filter(row => row.id !== value.id)
  const next = [...without, value]
  return next.length > limit ? next.slice(next.length - limit) : next
}

/**
 * Fold one committed group event into the read model.
 * @param state - current projected state.
 * @param event - committed group event.
 * @param messageLimit - maximum number of retained messages.
 * @returns a new state, or the same reference for unrelated events.
 */
export function foldGroupChat(
  state: GroupChatState,
  event: GroupChatFoldEvent,
  messageLimit = 500,
): GroupChatState {
  switch (event.type) {
    case 'group/room':
      return {
        ...state,
        rooms: event.data.rooms,
        members: event.data.members,
        bots: event.data.bots,
        botSessions: event.data.botSessions,
      }
    case 'group/message':
      return { ...state, messages: upsertById(state.messages, event.data, messageLimit) }
    case 'group/invocation':
      return { ...state, invocations: upsertById(state.invocations, event.data, messageLimit) }
    case 'group/context': {
      const invocationId = event.data.invocationId
      const rest = state.contexts.filter(item => item.invocationId !== invocationId)
      const next = [...rest, event.data]
      return {
        ...state,
        contexts: next.length > messageLimit ? next.slice(next.length - messageLimit) : next,
      }
    }
    case 'group/relay-anchor':
      return { ...state, anchors: upsertById(state.anchors, event.data, messageLimit) }
    case 'group/delegation': {
      const callId = event.data.callId
      const rest = state.delegations.filter(item => item.callId !== callId)
      return { ...state, delegations: [...rest, event.data] }
    }
    default:
      return state
  }
}

export type {
  BotInvocation, BotMention, BotSessionBinding, GroupChatState, GroupDelegation,
  GroupMember, GroupMessage, GroupModelContext, GroupRelayAnchor, GroupRoom,
  GroupRoute, GroupRoomSnapshot, MentionSpec, ReferenceMention,
}
