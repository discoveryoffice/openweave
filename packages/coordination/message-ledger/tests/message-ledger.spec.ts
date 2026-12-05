import { describe, expect, it } from 'vitest'
import {
  anchorCells, anchorId, anchorRef, appendEntry, deliveredMessages, entriesAfterAnchor,
  entryId, groupLedgerId, mergeUnreadBySender, pairLedgerId, readFull, reconcileTail,
  senderId, tailCache,
} from '@deepseek-ai/dsh-message-ledger'
import type { LedgerEntry, LedgerInput } from '@deepseek-ai/dsh-message-ledger'

const alice = senderId('alice')
const bob = senderId('bob')
const firstAnchor = anchorId('a1')
const secondAnchor = anchorId('a2')

function input(overrides: Partial<LedgerInput> = {}): LedgerInput {
  const base = {
    sender: overrides.sender ?? alice,
    body: overrides.body ?? 'hello',
    at: overrides.at ?? '2026-11-10T00:00:00Z',
  }
  if (overrides.kind === 'anchor') {
    if (overrides.anchorId === undefined) throw new Error('anchor input requires anchorId')
    return { ...base, kind: 'anchor', anchorId: overrides.anchorId }
  }
  if (overrides.kind === 'delivered') {
    if (overrides.targetSeq === undefined) throw new Error('delivered input requires targetSeq')
    return { ...base, kind: 'delivered', targetSeq: overrides.targetSeq }
  }
  return { ...base, kind: overrides.kind ?? 'message' }
}

function append(ledger: readonly LedgerEntry[], overrides: Partial<LedgerInput> = {}): readonly LedgerEntry[] {
  return appendEntry(ledger, input(overrides)).ledger
}

describe('ledger identity', () => {
  it('scopes group and pair ledgers and sorts pair participants', () => {
    expect(groupLedgerId('group-9')).toBe('group:group-9')
    expect(pairLedgerId(bob, alice)).toBe('pair:alice|bob')
    expect(entryId(7)).toBe('7')
  })
})

describe('appendEntry', () => {
  it('assigns sequential ids without mutating the prior ledger', () => {
    const empty: readonly LedgerEntry[] = []
    const one = appendEntry(empty, input())
    const two = appendEntry(one.ledger, input({ sender: bob, body: 'second' }))

    expect(empty).toHaveLength(0)
    expect(one.entry).toMatchObject({ seq: 1, id: entryId(1), sender: alice, body: 'hello' })
    expect(two.entry).toMatchObject({ seq: 2, id: entryId(2), sender: bob, body: 'second' })
    expect(one.ledger).toHaveLength(1)
    expect(Object.isFrozen(two.ledger)).toBe(true)
    expect(Object.isFrozen(two.entry)).toBe(true)
  })
})

describe('tail cache and full reads', () => {
  it('returns an empty cache for an empty ledger', () => {
    expect(tailCache([], groupLedgerId('empty'))).toEqual({
      ledgerId: groupLedgerId('empty'),
      lastSeq: 0,
      entries: [],
    })
  })

  it('keeps the newest visible entries with bounded previews', () => {
    let ledger: readonly LedgerEntry[] = []
    for (let i = 1; i <= 62; i += 1) {
      ledger = append(ledger, { body: `body-${i}` })
    }
    ledger = append(ledger, { kind: 'anchor', anchorId: firstAnchor })
    ledger = append(ledger, { kind: 'delivered', targetSeq: 1 })

    const cache = tailCache(ledger, groupLedgerId('g'), 3, 4)
    expect(cache.lastSeq).toBe(64)
    expect(cache.entries.map(entry => entry.seq)).toEqual([60, 61, 62])
    expect(cache.entries[0]).toMatchObject({ preview: 'body', totalLength: 7 })
  })

  it('reads the full body and marks overlong reads as truncated', () => {
    const ledger = append([], { body: 'abcdef' })
    expect(readFull(ledger, 1, 6)).toEqual({ seq: 1, body: 'abcdef', truncated: false, totalLength: 6 })
    expect(readFull(ledger, 1, 3)).toEqual({ seq: 1, body: 'abc', truncated: true, totalLength: 6 })
    expect(() => readFull(ledger, 9, 3)).toThrow('missing ledger seq 9')
  })

  it('reuses an up-to-date cache and rebuilds one when the ledger grows', () => {
    let ledger = append([], { body: 'first' })
    const id = groupLedgerId('g')
    const cache = tailCache(ledger, id, 5, 10)
    expect(reconcileTail(cache, ledger, id, 5, 10)).toBe(cache)

    ledger = append(ledger, { body: 'second', sender: bob })
    const rebuilt = reconcileTail(cache, ledger, id, 5, 10)
    expect(rebuilt.lastSeq).toBe(2)
    expect(rebuilt.entries.map(entry => entry.seq)).toEqual([1, 2])
  })
})

describe('anchor cells', () => {
  it('groups visible rows from each anchor to the next anchor', () => {
    let ledger = append([], { body: 'before' })
    ledger = append(ledger, { kind: 'anchor', anchorId: firstAnchor })
    ledger = append(ledger, { sender: bob, body: 'after-one' })
    ledger = append(ledger, { kind: 'delivered', targetSeq: 1 })
    ledger = append(ledger, { kind: 'anchor', anchorId: secondAnchor })
    ledger = append(ledger, { body: 'after-two' })

    expect(anchorRef(ledger, firstAnchor)).toEqual({ id: firstAnchor, from: 2 })
    expect(entriesAfterAnchor(ledger, firstAnchor).map(entry => entry.body)).toEqual(['after-one'])
    expect(entriesAfterAnchor(ledger, secondAnchor).map(entry => entry.body)).toEqual(['after-two'])
    expect(anchorCells(ledger).map(cell => cell.entries.length)).toEqual([1, 1])
  })

  it('returns an empty cell when nobody speaks between anchors', () => {
    let ledger = append([], { kind: 'anchor', anchorId: firstAnchor })
    ledger = append(ledger, { kind: 'anchor', anchorId: secondAnchor })

    expect(anchorCells(ledger)[0]?.entries).toEqual([])
    expect(() => anchorRef(ledger, anchorId('missing'))).toThrow('missing ledger anchor missing')
  })
})

describe('delivery status and unread grouping', () => {
  it('lists only messages with a delivered record', () => {
    let ledger = append([], { body: 'request' })
    ledger = append(ledger, { sender: bob, body: 'reply' })
    ledger = append(ledger, { kind: 'delivered', targetSeq: 1 })
    ledger = append(ledger, { kind: 'notice', body: 'status' })

    expect(deliveredMessages(ledger).map(entry => entry.body)).toEqual(['request'])
  })

  it('merges unread messages by sender in first-seen order', () => {
    let ledger = append([], { body: 'one' })
    ledger = append(ledger, { sender: bob, body: 'two' })
    ledger = append(ledger, { body: 'three' })
    ledger = append(ledger, { kind: 'notice', body: 'ignored' })

    expect(mergeUnreadBySender(ledger, 0, 20)).toEqual([
      { sender: alice, seqs: [1, 3], preview: 'one' },
      { sender: bob, seqs: [2], preview: 'two' },
    ])
    expect(mergeUnreadBySender(ledger, 1, 20).map(group => group.seqs)).toEqual([[2], [3]])
  })
})
