/**
 * Coordination vocabulary for append-only message ledgers and their derived
 * views. This module is cordis-free and has no workspace dependencies.
 * @module @deepseek-ai/dsh-message-ledger/types
 */

/** Stable identity of a ledger owner, such as a group or a Bot pair. */
export type LedgerId = string & { readonly __messageLedgerId: unique symbol }

/** Opaque identity of a message sender. */
export type SenderId = string & { readonly __messageLedgerSenderId: unique symbol }

/** Caller-chosen identity of one anchor cell. */
export type AnchorId = string & { readonly __messageLedgerAnchorId: unique symbol }

/** Ledger-local identity of one record. */
export type LedgerEntryId = string & { readonly __messageLedgerEntryId: unique symbol }

/** Record kinds that appear as visible rows in group views. */
export type VisibleLedgerKind =
  | 'message'
  | 'notice'
  | 'own-chat-read'
  | 'work-started'
  | 'approval-requested'
  | 'resumed'
  | 'stopped'
  | 'done'

/** All record kinds accepted by the single append entry point. */
export type LedgerKind = VisibleLedgerKind | 'anchor' | 'delivered'

/** Fields shared by every ledger record. */
export interface LedgerBase {
  /** One-based, gap-free position in the ledger. */
  readonly seq: number
  /** Ledger-local identity of the record. */
  readonly id: LedgerEntryId
  /** Agent or user that produced the record. */
  readonly sender: SenderId
  /** Full content; never a preview. */
  readonly body: string
  /** Producer-supplied timestamp. */
  readonly at: string
}

/** An append payload for a visible ledger row. */
export type VisibleLedgerInput = LedgerBaseInput & { readonly kind: VisibleLedgerKind }

/** An append payload marking the start of an anchor cell. */
export type AnchorLedgerInput = LedgerBaseInput & {
  readonly kind: 'anchor'
  readonly anchorId: AnchorId
}

/** An append payload confirming that an earlier message was delivered. */
export type DeliveryLedgerInput = LedgerBaseInput & {
  readonly kind: 'delivered'
  readonly targetSeq: number
}

/** Input to the single append entry point. */
export type LedgerInput = VisibleLedgerInput | AnchorLedgerInput | DeliveryLedgerInput

/** Shared append payload fields. */
interface LedgerBaseInput {
  /** Agent or user that produced the record. */
  readonly sender: SenderId
  /** Full content; never a preview. */
  readonly body: string
  /** Producer-supplied timestamp. */
  readonly at: string
}

/** Immutable ledger record. */
export type LedgerEntry =
  | (LedgerBase & { readonly kind: VisibleLedgerKind })
  | (LedgerBase & { readonly kind: 'anchor'; readonly anchorId: AnchorId })
  | (LedgerBase & { readonly kind: 'delivered'; readonly targetSeq: number })

/** Result of one append: the new ledger and the committed record. */
export interface AppendResult {
  /** New ledger containing the record; the input ledger is unchanged. */
  readonly ledger: readonly LedgerEntry[]
  /** The committed record. */
  readonly entry: LedgerEntry
}

/** Bounded preview row derived from a ledger. */
export interface TailEntry {
  /** Sequence of the source record. */
  readonly seq: number
  /** First `previewChars` characters of the body. */
  readonly preview: string
  /** Length of the full body before truncation. */
  readonly totalLength: number
  /** Record kind of the source row. */
  readonly kind: VisibleLedgerKind
}

/** Tail of a ledger as stored in a compact state snapshot. */
export interface TailCache {
  /** Ledger this cache describes. */
  readonly ledgerId: LedgerId
  /** Highest sequence observed in the ledger, including non-visible records. */
  readonly lastSeq: number
  /** Newest visible rows, oldest first. */
  readonly entries: readonly TailEntry[]
}

/** Tool-result reference to one anchor cell. */
export interface AnchorRef {
  /** Caller-chosen anchor identity. */
  readonly id: AnchorId
  /** Sequence of the anchor record. */
  readonly from: number
}

/** Rows displayed below one anchor, up to the next anchor. */
export interface AnchorCell {
  /** Reference returned by the tool call. */
  readonly anchor: AnchorRef
  /** Visible rows in the cell; empty when nobody spoke. */
  readonly entries: readonly LedgerEntry[]
}

/** Full-body read with an explicit truncation result. */
export interface FullRead {
  /** Sequence of the source record. */
  readonly seq: number
  /** Body bounded by the read limit. */
  readonly body: string
  /** Whether the body exceeded the read limit. */
  readonly truncated: boolean
  /** Length of the full body. */
  readonly totalLength: number
}

/** Unread messages collapsed to one row per sender. */
export interface UnreadGroup {
  /** Sender shared by every message in the group. */
  readonly sender: SenderId
  /** Sequences of the unread messages in ledger order. */
  readonly seqs: readonly number[]
  /** Preview of the first unread message. */
  readonly preview: string
}
