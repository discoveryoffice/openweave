import { describe, expect, it } from 'vitest'
import {
  agentId, bubbleResults, deriveAgentStates, fingerprintRequest, requestId, requestKey,
  resolveDelivery, wouldCreateCycle,
} from '@deepseek-ai/dsh-handoff-core'
import type { DeliveryReceipt, DeliveryRecord, DeliveryRequest, DeliveryState, WaitEdge } from '@deepseek-ai/dsh-handoff-core'

const A = agentId('bot-a')
const B = agentId('bot-b')
const C = agentId('bot-c')

function delivery(overrides: Partial<DeliveryRequest> = {}): DeliveryRequest {
  return {
    sender: A,
    venue: 'private',
    requestId: requestId('job-1'),
    recipient: B,
    body: '  do the work\n ',
    receiptValue: 'receipt-v1',
    ...overrides,
  }
}

function unnamed(receiptValue: string): DeliveryRequest {
  return {
    sender: A,
    venue: 'private',
    recipient: B,
    body: 'do the work',
    receiptValue,
  }
}

function commit(
  ledger: Map<string, DeliveryRecord>,
  receipt: DeliveryReceipt,
  state: DeliveryState = 'sent',
): void {
  ledger.set(receipt.key, { receipt, state })
}

describe('requestKey and fingerprint', () => {
  it('scopes a request id to sender and venue', () => {
    expect(requestKey(A, 'private', requestId('job'))).toBe('bot-a|private|job')
    expect(requestKey(A, 'group-g1', requestId('job'))).toBe('bot-a|group-g1|job')
  })

  it('normalizes whitespace and includes reply-to and timing', () => {
    const base = fingerprintRequest(delivery())
    expect(fingerprintRequest(delivery({ body: 'do the work' }))).toBe(base)
    expect(fingerprintRequest(delivery({ body: 'do the work', replyTo: 'x' }))).not.toBe(base)
    expect(fingerprintRequest(delivery({ body: 'do the work', when: 'now' }))).not.toBe(base)
    expect(fingerprintRequest(delivery({ body: 'different' }))).not.toBe(base)
  })
})

describe('resolveDelivery idempotency', () => {
  it('returns a receipt for a first send and replays it verbatim on retry', () => {
    const ledger = new Map<string, DeliveryRecord>()
    const first = resolveDelivery(ledger, delivery())
    expect(first.kind).toBe('sent')
    if (first.kind !== 'sent') throw new Error('expected sent')
    commit(ledger, first.receipt)

    const retry = resolveDelivery(ledger, delivery({ body: '  do the work  ' }))
    expect(retry).toEqual({ kind: 'duplicate', receipt: first.receipt, state: 'sent' })
  })

  it('reuses a committed receipt before the send is confirmed', () => {
    const ledger = new Map<string, DeliveryRecord>()
    const first = resolveDelivery(ledger, delivery())
    if (first.kind !== 'sent') throw new Error('expected sent')
    commit(ledger, first.receipt, 'committed')

    expect(resolveDelivery(ledger, delivery())).toEqual({
      kind: 'duplicate', receipt: first.receipt, state: 'committed',
    })
  })

  it('never resends when the ledger records an unknown outcome', () => {
    const ledger = new Map<string, DeliveryRecord>()
    const first = resolveDelivery(ledger, delivery())
    if (first.kind !== 'sent') throw new Error('expected sent')
    commit(ledger, first.receipt, 'unknown')

    expect(resolveDelivery(ledger, delivery())).toEqual({ kind: 'unknown' })
  })

  it('refuses a reused name with different content', () => {
    const ledger = new Map<string, DeliveryRecord>()
    const first = resolveDelivery(ledger, delivery())
    if (first.kind !== 'sent') throw new Error('expected sent')
    commit(ledger, first.receipt)

    expect(resolveDelivery(ledger, delivery({ body: 'a different job' }))).toEqual({
      kind: 'conflict',
      fingerprint: fingerprintRequest(delivery({ body: 'a different job' })),
    })
  })

  it('never deduplicates unnamed requests', () => {
    const ledger = new Map<string, DeliveryRecord>()
    const first = resolveDelivery(ledger, unnamed('one'))
    expect(first.kind).toBe('sent')
    if (first.kind !== 'sent') throw new Error('expected sent')
    commit(ledger, first.receipt)
    const second = resolveDelivery(ledger, unnamed('two'))
    expect(second.kind).toBe('sent')
    if (second.kind !== 'sent') throw new Error('expected sent')
    expect(second.receipt.value).toBe('two')
  })

  it('keeps the recipient in the fingerprint so retargeting is a conflict', () => {
    const ledger = new Map<string, DeliveryRecord>()
    const first = resolveDelivery(ledger, delivery())
    if (first.kind !== 'sent') throw new Error('expected sent')
    commit(ledger, first.receipt)
    expect(resolveDelivery(ledger, delivery({ recipient: C })).kind).toBe('conflict')
  })
})

describe('wouldCreateCycle semantic guard', () => {
  it('blocks sending to a direct blocker', () => {
    const edges: WaitEdge[] = [{ waiter: B, blocker: A, requestKey: 'k1' }]
    expect(wouldCreateCycle(edges, A, B)).toBe(true)
    expect(wouldCreateCycle(edges, A, C)).toBe(false)
  })

  it('blocks transitive cycles', () => {
    const edges: WaitEdge[] = [
      { waiter: B, blocker: C, requestKey: 'k1' },
      { waiter: C, blocker: A, requestKey: 'k2' },
    ]
    expect(wouldCreateCycle(edges, A, B)).toBe(true)
  })

  it('blocks self-delivery and tolerates unrelated edges', () => {
    const edges: WaitEdge[] = [{ waiter: C, blocker: B, requestKey: 'k1' }]
    expect(wouldCreateCycle(edges, A, A)).toBe(true)
    expect(wouldCreateCycle(edges, A, B)).toBe(false)
  })

  it('terminates on a pre-existing cycle in the graph', () => {
    const edges: WaitEdge[] = [
      { waiter: B, blocker: C, requestKey: 'k1' },
      { waiter: C, blocker: B, requestKey: 'k2' },
    ]
    expect(wouldCreateCycle(edges, A, B)).toBe(false)
  })
})

describe('deriveAgentStates', () => {
  it('applies status precedence and lists waiters', () => {
    const states = deriveAgentStates(
      [A, B, C],
      [{ waiter: C, blocker: B, requestKey: 'k1' }],
      new Set([B]),
      new Set([C]),
      new Set([A]),
    )
    expect(states).toEqual([
      { agent: A, status: 'awaiting-approval' },
      { agent: B, status: 'working' },
      { agent: C, status: 'switching-segment' },
    ])
  })

  it('reports waiting-for-agent and idle', () => {
    const states = deriveAgentStates(
      [A, B],
      [{ waiter: A, blocker: B, requestKey: 'k1' }, { waiter: A, blocker: B, requestKey: 'k2' }],
      new Set(), new Set(), new Set(),
    )
    expect(states[0]).toEqual({ agent: A, status: 'waiting-for-agent', waitingOn: [B] })
    expect(states[1]).toEqual({ agent: B, status: 'idle' })
  })
})

describe('bubbleResults', () => {
  it('holds the parent result until every child result is known', () => {
    const results = [
      { requestKey: 'k1', producer: B, consumer: A, known: true },
      { requestKey: 'k2', producer: C, consumer: A, known: false },
    ]
    expect(bubbleResults(results, A)).toEqual({ ready: false, known: [results[0]] })
    expect(bubbleResults([{ ...results[1]!, known: true }], A).ready).toBe(true)
  })

  it('is ready with no outstanding children and ignores other consumers', () => {
    expect(bubbleResults([], A)).toEqual({ ready: true, known: [] })
    expect(bubbleResults([{ requestKey: 'k', producer: A, consumer: B, known: false }], A))
      .toEqual({ ready: true, known: [] })
  })
})
