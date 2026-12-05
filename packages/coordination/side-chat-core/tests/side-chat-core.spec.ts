import { describe, expect, it } from 'vitest'
import {
  balancedMessages, buildSideChatRequest, claimSideChat, recordSideChatOutcome,
  renderSideChatTrace, resolveToolCallAttempt, sideChatId, snapshotId,
} from '@deepseek-ai/dsh-side-chat-core'
import type { ChatSnapshot, SideChatClaimInput, SideChatThread, SideChatTurn, SnapshotMessage } from '@deepseek-ai/dsh-side-chat-core'

const route = Object.freeze({
  provider: 'deepseek',
  model: 'reasoner',
  effort: 'high',
  outputCap: 4096,
  toolDeclarations: Object.freeze(['bash', 'fs']),
})

function message(role: SnapshotMessage['role'], content: string, extra: Partial<SnapshotMessage> = {}): SnapshotMessage {
  return Object.freeze({ role, content, ...extra })
}

function snapshot(overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return {
    id: snapshotId('snap-1'),
    sessionId: 'session-1',
    system: 'SYSTEM-PREFIX',
    route,
    messages: Object.freeze([message('user', 'work'), message('assistant', 'done')]),
    toolHistory: Object.freeze(['bash:done']),
    ...overrides,
  }
}

function claim(overrides: Partial<SideChatClaimInput> = {}): SideChatClaimInput {
  return { question: '  what now?  ', venue: 'private', attachments: 0, ...overrides }
}

function thread(status: SideChatTurn['status'], question = 'first'): SideChatThread {
  return Object.freeze({
    id: sideChatId('side-1'),
    title: 'first',
    turns: Object.freeze([Object.freeze({
      id: 'turn-1', question, status, answer: status === 'answered' ? 'answer' : '', reason: '',
    })]),
  })
}

describe('branded identities', () => {
  it('brands side-chat and snapshot ids', () => {
    expect(sideChatId('side')).toBe('side')
    expect(snapshotId('snap')).toBe('snap')
  })
})

function rejection(input: SideChatClaimInput, snap: ChatSnapshot): string {
  const outcome = claimSideChat(input, snap, [])
  if (outcome.kind !== 'rejected') throw new Error('expected rejection')
  return outcome.reason
}

describe('claimSideChat', () => {
  it('rejects group venue, attachments, empty questions, and missing routes', () => {
    expect(rejection(claim({ venue: 'group' }), snapshot())).toBe('group-venue')
    expect(rejection(claim({ attachments: 1 }), snapshot())).toBe('attachments')
    expect(rejection(claim({ question: '   ' }), snapshot())).toBe('empty-question')
    expect(rejection(claim(), snapshot({ route: undefined }))).toBe('missing-route')
  })

  it('opens a new thread when no thread exists or the latest is still answering', () => {
    const fresh = claimSideChat(claim(), snapshot(), [])
    expect(fresh).toMatchObject({ kind: 'accepted', created: true })
    if (fresh.kind !== 'accepted') throw new Error('expected accepted')
    expect(fresh.thread.turns[0]).toMatchObject({ question: 'what now?', status: 'pending' })

    const busy = claimSideChat(claim(), snapshot(), [thread('pending')])
    expect(busy).toMatchObject({ kind: 'accepted', created: true })
    if (busy.kind !== 'accepted') throw new Error('expected accepted')
    expect(busy.thread.id).not.toBe(thread('pending').id)
  })

  it('continues the latest completed thread', () => {
    const existing = thread('answered')
    const result = claimSideChat(claim(), snapshot(), [existing])
    expect(result).toMatchObject({ kind: 'accepted', created: false })
    if (result.kind !== 'accepted') throw new Error('expected accepted')
    expect(result.thread.id).toBe(existing.id)
    expect(result.thread.turns).toHaveLength(2)
    expect(existing.turns).toHaveLength(1)
  })
})

describe('balancedMessages', () => {
  it('drops the last assistant turn whose tool calls lack results', () => {
    const messages = [
      message('user', 'u1'),
      message('assistant', 'a1', { toolCalls: ['t1'] }),
      message('tool', 'r1', { toolResults: ['t1'] }),
      message('assistant', 'a2', { toolCalls: ['t2'] }),
      message('user', 'after'),
    ]
    expect(balancedMessages(messages).map(entry => entry.content)).toEqual(['u1', 'a1', 'r1'])
    expect(Object.isFrozen(balancedMessages(messages))).toBe(true)
  })

  it('keeps a balanced assistant turn and an empty snapshot', () => {
    const messages = [
      message('assistant', 'thinking', { toolCalls: ['t1'] }),
      message('tool', 'result', { toolResults: ['t1'] }),
      message('assistant', 'plain'),
    ]
    expect(balancedMessages(messages).map(entry => entry.content)).toEqual(['thinking', 'result', 'plain'])
    expect(balancedMessages([])).toEqual([])
  })
})

describe('buildSideChatRequest', () => {
  it('keeps the snapshot prefix and appends only completed follow-ups', () => {
    const current = Object.freeze({
      id: sideChatId('side-1'),
      title: 'first',
      turns: Object.freeze([
        Object.freeze({ id: 't1', question: 'q1', status: 'answered' as const, answer: 'a1', reason: '' }),
        Object.freeze({ id: 't2', question: 'q2', status: 'failed' as const, answer: '', reason: 'tool call' }),
        Object.freeze({ id: 't3', question: 'q3', status: 'cancelled' as const, answer: '', reason: '' }),
      ]),
    })
    const request = buildSideChatRequest(snapshot(), current, 'new question')

    expect(request.system).toBe('SYSTEM-PREFIX')
    expect(request.route).toEqual(route)
    expect(request.toolHistory).toEqual(['bash:done'])
    expect(request.toolExecution).toBe('forbidden')
    expect(request.outputCap).toBe(4096)
    expect(request.messages.map(entry => entry.content))
      .toEqual(['work', 'done', 'q1', 'a1', 'new question'])
  })

  it('fails loud when the snapshot has no route', () => {
    expect(() => buildSideChatRequest(snapshot({ route: undefined }), thread('answered'), 'q'))
      .toThrow('side chat requires a snapshot route')
  })
})

describe('tool-call retry decision', () => {
  it('accepts text, retries a first tool call, and fails a second', () => {
    expect(resolveToolCallAttempt(1, false)).toBe('accept')
    expect(resolveToolCallAttempt(1, true)).toBe('retry')
    expect(resolveToolCallAttempt(2, true)).toBe('fail')
  })
})

describe('recordSideChatOutcome', () => {
  it('settles only the pending turn when earlier turns exist', () => {
    const earlier = Object.freeze({
      id: 'turn-1', question: 'old', status: 'answered' as const, answer: 'old answer', reason: '',
    })
    const pending = Object.freeze({
      id: 'turn-2', question: 'new', status: 'pending' as const, answer: '', reason: '',
    })
    const current = Object.freeze({
      id: sideChatId('side-1'), title: 'old', turns: Object.freeze([earlier, pending]),
    })
    const result = recordSideChatOutcome(current, { kind: 'answer', answer: 'new answer' })

    expect(result.turns[0]).toBe(earlier)
    expect(result.turns[1]).toMatchObject({ status: 'answered', answer: 'new answer' })
  })

  it('records outcomes immutably on the pending turn', () => {
    const pending = thread('pending')
    const answered = recordSideChatOutcome(pending, { kind: 'answer', answer: 'A' })
    expect(answered.turns[0]).toMatchObject({ status: 'answered', answer: 'A', reason: '' })
    expect(pending.turns[0]?.status).toBe('pending')
    expect(Object.isFrozen(answered.turns)).toBe(true)

    expect(recordSideChatOutcome(pending, { kind: 'tool-call', attempt: 2 }).turns[0])
      .toMatchObject({ status: 'failed', reason: 'tool call on attempt 2' })
    expect(recordSideChatOutcome(pending, { kind: 'limit', partial: 'part' }).turns[0])
      .toMatchObject({ status: 'failed', answer: 'part', reason: 'output limit' })
    expect(recordSideChatOutcome(pending, { kind: 'cancelled' }).turns[0])
      .toMatchObject({ status: 'cancelled', reason: 'cancelled' })
    expect(() => recordSideChatOutcome(answered, { kind: 'answer', answer: 'x' }))
      .toThrow('no pending side-chat turn')
  })
})

describe('renderSideChatTrace', () => {
  it('renders log-only traces with the no-operation disclaimer', () => {
    const answered = recordSideChatOutcome(thread('pending'), { kind: 'answer', answer: 'A' }).turns[0]!
    const failed = recordSideChatOutcome(thread('pending'), { kind: 'limit', partial: 'part' }).turns[0]!
    const cancelled = recordSideChatOutcome(thread('pending'), { kind: 'cancelled' }).turns[0]!
    const pending = thread('pending').turns[0]!

    expect(renderSideChatTrace(answered)).toContain('log-only, not model-visible')
    expect(renderSideChatTrace(answered)).toContain('no operation was executed')
    expect(renderSideChatTrace(answered)).toContain('A: A')
    expect(renderSideChatTrace(failed)).toContain('Failed: output limit')
    expect(renderSideChatTrace(cancelled)).toContain('Cancelled.')
    expect(renderSideChatTrace(pending)).toContain('Pending.')
  })
})
