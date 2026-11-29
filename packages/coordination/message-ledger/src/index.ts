/**
 * Cordis-free append-only message ledger: one write entry, derived tail views,
 * anchor cells, delivery status, and unread grouping.
 *
 * A ledger is an immutable sequence of records. Every consumer reads a derived
 * view; none writes its own copy. This module decides and records but performs
 * no message delivery, persistence, or rendering for a model request.
 * @module @deepseek-ai/dsh-message-ledger
 */

import type {
  AnchorId, AnchorCell, AnchorRef, AppendResult, FullRead, LedgerEntry, LedgerEntryId,
  LedgerId, LedgerInput, LedgerKind, SenderId, TailCache, TailEntry, UnreadGroup,
  VisibleLedgerKind,
} from './types.ts'

export type {
  AnchorId, AnchorCell, AnchorLedgerInput, AnchorRef, AppendResult, DeliveryLedgerInput,
  FullRead, LedgerBase, LedgerEntry, LedgerEntryId, LedgerId, LedgerInput, LedgerKind,
  SenderId, TailCache, TailEntry, UnreadGroup, VisibleLedgerInput, VisibleLedgerKind,
} from './types.ts'

const VISIBLE_KINDS: ReadonlySet<LedgerKind> = new Set<VisibleLedgerKind>([
  'message', 'notice', 'own-chat-read', 'work-started', 'approval-requested',
  'resumed', 'stopped', 'done',
])
const DEFAULT_TAIL_LIMIT = 60
const DEFAULT_PREVIEW_CHARS = 2000
const DEFAULT_READ_CHARS = 20000

/**
 * Brand a group ledger id.
 * @param group - group identifier.
 * @returns the branded group ledger id.
 */
export function groupLedgerId(group: string): LedgerId {
  return `group:${group}` as LedgerId
}

/**
 * Build the canonical ledger id for a Bot pair, independent of argument order.
 * @param first - one participant.
 * @param second - the other participant.
 * @returns the sorted pair ledger id.
 */
export function pairLedgerId(first: SenderId, second: SenderId): LedgerId {
  return `pair:${[first, second].sort().join('|')}` as LedgerId
}

/**
 * Brand a sender id.
 * @param value - stable sender identity.
 * @returns the branded sender id.
 */
export function senderId(value: string): SenderId {
  return value as SenderId
}

/**
 * Brand an anchor id.
 * @param value - caller-chosen anchor name.
 * @returns the branded anchor id.
 */
export function anchorId(value: string): AnchorId {
  return value as AnchorId
}

/**
 * Build the ledger-local identity of a record.
 * @param seq - one-based ledger sequence.
 * @returns the branded entry id.
 */
export function entryId(seq: number): LedgerEntryId {
  return String(seq) as LedgerEntryId
}

/**
 * Append one record through the sole ledger write entry.
 * @param ledger - existing immutable ledger.
 * @param input - record fields without sequence or id.
 * @returns a new frozen ledger and the committed record.
 */
export function appendEntry(ledger: readonly LedgerEntry[], input: LedgerInput): AppendResult {
  const seq = lastSeq(ledger) + 1
  const base = {
    seq,
    id: entryId(seq),
    sender: input.sender,
    body: input.body,
    at: input.at,
  }
  let entry: LedgerEntry
  if (input.kind === 'anchor') {
    entry = Object.freeze({ ...base, kind: 'anchor', anchorId: input.anchorId })
  } else if (input.kind === 'delivered') {
    entry = Object.freeze({ ...base, kind: 'delivered', targetSeq: input.targetSeq })
  } else {
    entry = Object.freeze({ ...base, kind: input.kind })
  }
  return { ledger: Object.freeze([...ledger, entry]), entry }
}

/**
 * Build the newest visible rows with bounded previews.
 * @param ledger - source ledger.
 * @param id - ledger this cache describes.
 * @param limit - maximum number of tail rows.
 * @param previewChars - characters retained per preview.
 * @returns a frozen tail cache.
 */
export function tailCache(
  ledger: readonly LedgerEntry[],
  id: LedgerId,
  limit: number = DEFAULT_TAIL_LIMIT,
  previewChars: number = DEFAULT_PREVIEW_CHARS,
): TailCache {
  const entries: readonly TailEntry[] = Object.freeze(
    ledger.filter(isVisibleRow).slice(-limit).map(entry => Object.freeze({
      seq: entry.seq,
      preview: entry.body.slice(0, previewChars),
      totalLength: entry.body.length,
      kind: entry.kind,
    })),
  )
  return Object.freeze({ ledgerId: id, lastSeq: lastSeq(ledger), entries })
}

/**
 * Recompute a tail cache only when the ledger has grown past it.
 * @param cache - previously saved cache.
 * @param ledger - current ledger.
 * @param id - ledger this cache describes.
 * @param limit - maximum number of tail rows.
 * @param previewChars - characters retained per preview.
 * @returns the unchanged cache or a rebuilt one.
 */
export function reconcileTail(
  cache: TailCache,
  ledger: readonly LedgerEntry[],
  id: LedgerId,
  limit: number = DEFAULT_TAIL_LIMIT,
  previewChars: number = DEFAULT_PREVIEW_CHARS,
): TailCache {
  return cache.lastSeq >= lastSeq(ledger) ? cache : tailCache(ledger, id, limit, previewChars)
}

/**
 * Read one record's full body up to a character limit.
 * @param ledger - source ledger.
 * @param seq - sequence of the requested record.
 * @param maxChars - maximum characters returned.
 * @returns the bounded body and its truncation result.
 */
export function readFull(
  ledger: readonly LedgerEntry[],
  seq: number,
  maxChars: number = DEFAULT_READ_CHARS,
): FullRead {
  const entry = ledger.find(row => row.seq === seq)
  if (entry === undefined) throw new Error(`missing ledger seq ${seq}`)
  const body = entry.body.slice(0, maxChars)
  return { seq, body, truncated: body.length < entry.body.length, totalLength: entry.body.length }
}

/**
 * Resolve an anchor cell reference from its record.
 * @param ledger - source ledger.
 * @param id - anchor identity to resolve.
 * @returns the anchor reference.
 */
export function anchorRef(ledger: readonly LedgerEntry[], id: AnchorId): AnchorRef {
  const anchor = ledger.find(
    (entry): entry is Extract<LedgerEntry, { kind: 'anchor' }> =>
      entry.kind === 'anchor' && entry.anchorId === id,
  )
  if (anchor === undefined) throw new Error(`missing ledger anchor ${id}`)
  return Object.freeze({ id, from: anchor.seq })
}

/**
 * Collect visible rows after an anchor, stopping before the next anchor.
 * @param ledger - source ledger.
 * @param id - anchor identity to start from.
 * @returns visible rows belonging to the anchor cell.
 */
export function entriesAfterAnchor(ledger: readonly LedgerEntry[], id: AnchorId): readonly LedgerEntry[] {
  const from = anchorRef(ledger, id).from
  const entries: LedgerEntry[] = []
  for (const entry of ledger) {
    if (entry.seq <= from) continue
    if (entry.kind === 'anchor') break
    if (isVisibleRow(entry)) entries.push(entry)
  }
  return Object.freeze(entries)
}

/**
 * Build every anchor cell in ledger order.
 * @param ledger - source ledger.
 * @returns one cell per anchor, including empty cells.
 */
export function anchorCells(ledger: readonly LedgerEntry[]): readonly AnchorCell[] {
  const cells: AnchorCell[] = []
  for (const entry of ledger) {
    if (entry.kind !== 'anchor') continue
    const anchor = Object.freeze({ id: entry.anchorId, from: entry.seq })
    cells.push(Object.freeze({ anchor, entries: entriesAfterAnchor(ledger, anchor.id) }))
  }
  return Object.freeze(cells)
}

/**
 * List messages whose delivery was confirmed in the ledger.
 * @param ledger - source ledger.
 * @returns delivered message records; pending requests are excluded.
 */
export function deliveredMessages(ledger: readonly LedgerEntry[]): readonly LedgerEntry[] {
  const delivered = new Set<number>()
  for (const entry of ledger) {
    if (entry.kind === 'delivered') delivered.add(entry.targetSeq)
  }
  return Object.freeze(ledger.filter(
    entry => entry.kind === 'message' && delivered.has(entry.seq),
  ))
}

/**
 * Collapse unread messages into one row per sender.
 * @param ledger - source ledger.
 * @param cursorSeq - highest sequence already read.
 * @param previewChars - characters retained for the first message preview.
 * @returns unread groups in first-seen sender order.
 */
export function mergeUnreadBySender(
  ledger: readonly LedgerEntry[],
  cursorSeq: number,
  previewChars: number = DEFAULT_PREVIEW_CHARS,
): readonly UnreadGroup[] {
  const groups = new Map<SenderId, { seqs: readonly number[]; preview: string }>()
  for (const entry of ledger) {
    if (entry.seq <= cursorSeq || entry.kind !== 'message') continue
    const group = groups.get(entry.sender)
    groups.set(entry.sender, group === undefined
      ? { seqs: [entry.seq], preview: entry.body.slice(0, previewChars) }
      : { seqs: [...group.seqs, entry.seq], preview: group.preview })
  }
  return Object.freeze([...groups].map(([sender, group]) => Object.freeze({
    sender,
    seqs: Object.freeze([...group.seqs]),
    preview: group.preview,
  })))
}

/** Highest sequence in a ledger, or zero when empty. */
function lastSeq(ledger: readonly LedgerEntry[]): number {
  let last = 0
  for (const entry of ledger) last = entry.seq
  return last
}

/** Whether a record is a visible group row. */
function isVisibleRow(entry: LedgerEntry): entry is LedgerEntry & { kind: VisibleLedgerKind } {
  return VISIBLE_KINDS.has(entry.kind)
}
