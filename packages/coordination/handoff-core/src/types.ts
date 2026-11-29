/**
 * Coordination vocabulary for handoff trees, idempotent delivery, and result
 * bubbling. This module is cordis-free and has no workspace dependencies.
 * @module @deepseek-ai/dsh-handoff-core/types
 */

/** Stable identity of one agent participating in a handoff tree. */
export type AgentId = string & { readonly __handoffAgentId: unique symbol }

/** Caller-chosen identity of one unit of work; scoped to the sender and venue. */
export type RequestId = string & { readonly __requestId: unique symbol }

/** Durable state of a committed request id. */
export type DeliveryState =
  /** Receipt is committed; the send has not been confirmed. A retry reuses it. */
  | 'committed'
  /** Delivery was confirmed; a retry only replays the receipt. */
  | 'sent'
  /** Delivery outcome was not observed; the caller must not resend. */
  | 'unknown'

/** Outcome of an idempotent delivery attempt. */
export type DeliveryOutcome =
  /** First delivery; the receipt is committed and the message goes out. */
  | { readonly kind: 'sent'; readonly receipt: DeliveryReceipt }
  /** Same name and content as an earlier request; the original receipt is replayed. */
  | { readonly kind: 'duplicate'; readonly receipt: DeliveryReceipt; readonly state: 'committed' | 'sent' }
  /** Same name, different content; refused without sending. */
  | { readonly kind: 'conflict'; readonly fingerprint: string }
  /** Delivery result unknown; do not resend and do not issue a new receipt. */
  | { readonly kind: 'unknown' }

/** Fingerprint of a request's stable content. */
export type RequestFingerprint = string & { readonly __requestFingerprint: unique symbol }

/** Durable receipt committed before a message is sent. */
export interface DeliveryReceipt {
  /** Sender-scoped request identity that produced this receipt. */
  readonly key: string
  /** Fingerprint of the content that produced this receipt. */
  readonly fingerprint: RequestFingerprint
  /** Recipient identity at the time of the first send. */
  readonly recipient: AgentId
  /** Immutable value a retry returns verbatim. */
  readonly value: string
}

/** Durable ledger entry for one scoped request id. */
export interface DeliveryRecord {
  /** Receipt committed before the first send. */
  readonly receipt: DeliveryReceipt
  /** Last observed delivery state. */
  readonly state: DeliveryState
}

/** Input to an idempotent delivery. */
export interface DeliveryRequest {
  /** Sender identity; request ids are scoped to the sender. */
  readonly sender: AgentId
  /** Venue (private chat or a group id); the same name in another venue is another job. */
  readonly venue: string
  /** Caller-chosen request name; omitted requests are never deduplicated. */
  readonly requestId?: RequestId
  /** Recipient identity. */
  readonly recipient: AgentId
  /** Message content; whitespace is trimmed and newlines normalized for the fingerprint. */
  readonly body: string
  /** Reply-to identity, part of the request fingerprint. */
  readonly replyTo?: string
  /** Delivery timing intent, part of the request fingerprint. */
  readonly when?: 'now' | 'later'
  /** Receipt value committed before the send. */
  readonly receiptValue: string
}

/** One edge in the wait-for graph: `waiter` is waiting on `blocker`'s result. */
export interface WaitEdge {
  /** Agent waiting for a result. */
  readonly waiter: AgentId
  /** Agent whose result the waiter needs. */
  readonly blocker: AgentId
  /** Work identity this edge belongs to, so unrelated jobs do not create a cycle. */
  readonly requestKey: string
}

/** Status of one agent in the handoff tree. */
export type AgentStatus =
  | 'awaiting-approval'
  | 'switching-segment'
  | 'working'
  | 'waiting-for-agent'
  | 'idle'

/** A node summarizing one agent's state for `list_bots`-style views. */
export interface AgentState {
  readonly agent: AgentId
  readonly status: AgentStatus
  /** Agents this one is waiting on, when status is waiting-for-agent. */
  readonly waitingOn?: readonly AgentId[]
}

/** Result of a sub-job, used by result bubbling. */
export interface JobResult {
  /** Work identity this result belongs to. */
  readonly requestKey: string
  /** Agent that produced the result. */
  readonly producer: AgentId
  /** Agent awaiting the result. */
  readonly consumer: AgentId
  /** Whether the result is known and complete. */
  readonly known: boolean
}
