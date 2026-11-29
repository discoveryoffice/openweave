/**
 * Coordination vocabulary for side chats: snapshot-scoped no-tool requests,
 * follow-up threads, and log-only traces. This module is cordis-free and has
 * no workspace dependencies.
 * @module @deepseek-ai/dsh-side-chat-core/types
 */

/** Opaque identity of one side-chat thread. */
export type SideChatId = string & { readonly __sideChatId: unique symbol }

/** Opaque identity of one immutable chat snapshot. */
export type SnapshotId = string & { readonly __sideChatSnapshotId: unique symbol }

/** Lifecycle of one side-chat question. */
export type SideChatTurnStatus = 'pending' | 'answered' | 'failed' | 'cancelled'

/** Request route preserved from the snapshot for prefix reuse. */
export interface SideChatRoute {
  /** Provider id from the snapshot request header. */
  readonly provider: string
  /** Model id from the snapshot request header. */
  readonly model: string
  /** Thinking effort from the snapshot request header. */
  readonly effort: string
  /** Provider output budget; reasoning and answer share it. */
  readonly outputCap: number
  /** Tool declarations copied from the snapshot, never dispatched by the Host. */
  readonly toolDeclarations: readonly string[]
}

/** One message in a committed snapshot or side-chat request. */
export interface SnapshotMessage {
  /** Message role. */
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  /** Immutable message text. */
  readonly content: string
  /** Tool call ids opened by an assistant message. */
  readonly toolCalls?: readonly string[]
  /** Tool result ids closed by a tool message. */
  readonly toolResults?: readonly string[]
}

/** Immutable view of a Session at one question time. */
export interface ChatSnapshot {
  /** Snapshot identity. */
  readonly id: SnapshotId
  /** Source Session identity. */
  readonly sessionId: string
  /** System prefix copied byte-for-byte into each side-chat request. */
  readonly system: string
  /** Route of the request that produced the snapshot; absent before the first model run. */
  readonly route: SideChatRoute | undefined
  /** Committed messages, truncated to the tool-balanced boundary by the core. */
  readonly messages: readonly SnapshotMessage[]
  /** Tool history copied from the snapshot. */
  readonly toolHistory: readonly string[]
}

/** Claim input from a private-chat `/side` submission. */
export interface SideChatClaimInput {
  /** User question after the command name. */
  readonly question: string
  /** Claimed venue; group chat is rejected. */
  readonly venue: 'private' | 'group'
  /** Number of attached files; side chat rejects attachments. */
  readonly attachments: number
}

/** One question and its settled outcome. */
export interface SideChatTurn {
  /** Turn-local identity. */
  readonly id: string
  /** Question shown in the side panel. */
  readonly question: string
  /** Current lifecycle state. */
  readonly status: SideChatTurnStatus
  /** Answer or partial answer. */
  readonly answer: string
  /** Failure, cancellation, or output-limit reason. */
  readonly reason: string
}

/** A persistent side-chat thread owned by one Bot. */
export interface SideChatThread {
  /** Thread identity. */
  readonly id: SideChatId
  /** First question, used as the tab title. */
  readonly title: string
  /** Questions and outcomes in order. */
  readonly turns: readonly SideChatTurn[]
}

/** Reasons a `/side` claim is rejected after input claim. */
export type ClaimRejectionReason = 'group-venue' | 'attachments' | 'empty-question' | 'missing-route'

/** Result of claiming a side-chat submission. */
export type ClaimOutcome =
  /** Rejected input stays in the ordinary input box. */
  | { readonly kind: 'rejected'; readonly reason: ClaimRejectionReason }
  /** Accepted input yields a thread with one pending turn. */
  | { readonly kind: 'accepted'; readonly thread: SideChatThread; readonly created: boolean }

/** Homogeneous, no-tool request derived from one snapshot. */
export interface SideChatRequestSpec {
  /** Source snapshot identity. */
  readonly snapshotId: SnapshotId
  /** Source Session identity. */
  readonly sessionId: string
  /** Byte-identical system prefix from the snapshot. */
  readonly system: string
  /** Route copied from the snapshot. */
  readonly route: SideChatRoute
  /** Tool history copied from the snapshot. */
  readonly toolHistory: readonly string[]
  /** Explicit no-tool execution policy. */
  readonly toolExecution: 'forbidden'
  /** Output budget from the snapshot route. */
  readonly outputCap: number
  /** Fixed instruction telling the model to answer without tools. */
  readonly prompt: string
  /** Balanced snapshot messages, completed follow-ups, then this question. */
  readonly messages: readonly SnapshotMessage[]
}

/** Settled outcome of one side-chat turn. */
export type SideChatOutcome =
  /** Model returned a text answer. */
  | { readonly kind: 'answer'; readonly answer: string }
  /** Model returned a tool-call block on a given attempt. */
  | { readonly kind: 'tool-call'; readonly attempt: number }
  /** Provider output budget was reached; partial text is retained. */
  | { readonly kind: 'limit'; readonly partial: string }
  /** User cancelled the in-flight call. */
  | { readonly kind: 'cancelled' }

/** Decision after a model response containing or omitting tool calls. */
export type ToolCallDecision = 'accept' | 'retry' | 'fail'
