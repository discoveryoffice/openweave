/**
 * Nominal identities for the group-chat domain. Brands survive JSON round-trips
 * as strings but cannot be interchanged at compile time.
 * @module @deepseek-ai/dsh-group-chat-protocol/brand
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
import { brandString } from '@deepseek-ai/dsh-brand'

/** Nominal identity of one group-chat room. */
export type RoomId = Branded<'group-chat/RoomId'>
/** Nominal identity of one room participant record. */
export type MemberId = Branded<'group-chat/MemberId'>
/** Nominal identity of one addressable Bot. */
export type BotId = Branded<'group-chat/BotId'>
/** Nominal identity of one durable group message. */
export type MessageId = Branded<'group-chat/MessageId'>
/** Nominal identity of one author of a group message. */
export type ParticipantId = Branded<'group-chat/ParticipantId'>
/** Nominal identity of one Bot invocation. */
export type InvocationId = Branded<'group-chat/InvocationId'>
/** Nominal identity of one message thread. */
export type ThreadId = Branded<'group-chat/ThreadId'>
/** Nominal identity of one work in the coordination ledger. */
export type WorkId = Branded<'group-chat/WorkId'>
/** Nominal identity of one Bot-to-Bot call. */
export type CallId = Branded<'group-chat/CallId'>
/** Nominal identity of one ledger anchor. */
export type AnchorId = Branded<'group-chat/AnchorId'>

/**
 * Brand a room identifier.
 * @param value - domain-admitted room identifier.
 * @returns the branded room identifier.
 */
export function roomId(value: string): RoomId {
  return brandString<RoomId>(value)
}

/**
 * Brand a member identifier.
 * @param value - domain-admitted member identifier.
 * @returns the branded member identifier.
 */
export function memberId(value: string): MemberId {
  return brandString<MemberId>(value)
}

/**
 * Brand a Bot identifier.
 * @param value - domain-admitted Bot identifier.
 * @returns the branded Bot identifier.
 */
export function botId(value: string): BotId {
  return brandString<BotId>(value)
}

/**
 * Brand a message identifier.
 * @param value - domain-admitted message identifier.
 * @returns the branded message identifier.
 */
export function messageId(value: string): MessageId {
  return brandString<MessageId>(value)
}

/**
 * Brand a participant identifier.
 * @param value - domain-admitted participant identifier.
 * @returns the branded participant identifier.
 */
export function participantId(value: string): ParticipantId {
  return brandString<ParticipantId>(value)
}

/**
 * Brand an invocation identifier.
 * @param value - domain-admitted invocation identifier.
 * @returns the branded invocation identifier.
 */
export function invocationId(value: string): InvocationId {
  return brandString<InvocationId>(value)
}

/**
 * Brand a thread identifier.
 * @param value - domain-admitted thread identifier.
 * @returns the branded thread identifier.
 */
export function threadId(value: string): ThreadId {
  return brandString<ThreadId>(value)
}

/**
 * Brand a coordination work identifier.
 * @param value - domain-admitted work identifier.
 * @returns the branded work identifier.
 */
export function workId(value: string): WorkId {
  return brandString<WorkId>(value)
}

/**
 * Brand a Bot-to-Bot call identifier.
 * @param value - domain-admitted call identifier.
 * @returns the branded call identifier.
 */
export function callId(value: string): CallId {
  return brandString<CallId>(value)
}

/**
 * Brand a ledger anchor identifier.
 * @param value - domain-admitted anchor identifier.
 * @returns the branded anchor identifier.
 */
export function anchorId(value: string): AnchorId {
  return brandString<AnchorId>(value)
}
