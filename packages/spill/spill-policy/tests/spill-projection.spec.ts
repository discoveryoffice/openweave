import { describe, expect, it } from 'vitest'
import { SessionLogOffset, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SpillLocator } from '@deepseek-ai/dsh-spill'
import type {} from '../src/notice.ts'
import { formatSpillNotice, parseSpillNotice } from '../src/notice.ts'
import { applySpillEvent, spillProjectionDefinition, type SpillProjectionState } from '../src/spill-projection.ts'

const notice = formatSpillNotice(
  { kind: 'exact', count: 1234 },
  { locator: SpillLocator('spill://session/1'), retrievalHint: 'Use read_spill to retrieve it.' },
  2,
)
const preview = `first line\n\n[...]\n\nlast line\n\n${notice}`

function event<K extends SessionEvent['type']>(seq: number, type: K, data: SessionEvent<K>['data']): SessionEvent {
  return { type, seq: SessionSeq(seq), time: seq, data } as SessionEvent
}

function result(seq: number, text: string): SessionEvent {
  return event(seq, 'tool/result', {
    turn: 1, step: 1,
    message: createToolResultMessage({ callId: ToolCallId('call_1'), content: [{ type: 'text', text }], isError: false }),
  })
}

function dispatch(seq: number, text: string): SessionEvent {
  return event(seq, 'tool/ptc-dispatch', {
    rootCallId: ToolCallId('run_1'), parentCallId: ToolCallId('run_1'), subCallId: ToolCallId('run_1:ptc:1'),
    name: 'bash', arguments: {}, isError: false, content: [{ type: 'text', text }],
  })
}

function fold(...events: readonly SessionEvent[]): SpillProjectionState {
  return events.reduce(applySpillEvent, spillProjectionDefinition.init(
    {} as Parameters<typeof spillProjectionDefinition.init>[0], SessionLogOffset(0),
  ))
}

describe('spill notice parsing', () => {
  it('recovers locator, guidance, omitted bytes and images from the durable notice', () => {
    expect(parseSpillNotice(preview)).toEqual({
      locator: 'spill://session/1',
      retrievalHint: 'Use read_spill to retrieve it.',
      omittedBytes: 1234,
      omittedImages: 2,
    })
  })

  it('leaves ordinary text without a notice unanchored', () => {
    expect(parseSpillNotice('ordinary result')).toBeUndefined()
    expect(parseSpillNotice(`${notice} trailing`)).toBeUndefined()
  })

  it('rejects notices that recognition accepts but parsing cannot anchor', () => {
    const valid = formatSpillNotice(
      { kind: 'exact', count: 5 },
      { locator: SpillLocator('spill://session/1'), retrievalHint: 'Use read_spill to retrieve it.' },
    )
    const noLocation = `${valid}\n\n(broken)`
    const unknownCount = formatSpillNotice(
      { kind: 'unknown' },
      { locator: SpillLocator('spill://session/1'), retrievalHint: 'Use read_spill to retrieve it.' },
    )
    const partial = `${valid.slice(0, valid.lastIndexOf('. '))})`
    expect(parseSpillNotice(noLocation)).toBeUndefined()
    expect(parseSpillNotice(unknownCount)).toBeUndefined()
    expect(parseSpillNotice(`${valid}\n\n${partial}`)).toBeUndefined()
  })
})

describe('spills projection', () => {
  it('folds a settled result into a read-only anchor without preview text', () => {
    const view = fold(result(1, preview)).view
    expect(view.byCall['call_1']).toEqual({
      locator: 'spill://session/1',
      retrievalHint: 'Use read_spill to retrieve it.',
      omittedBytes: 1234,
      omittedImages: 2,
    })
    expect(JSON.stringify(view)).not.toContain('first line')
  })

  it('folds a log-only PTC dispatch by its sub-call id', () => {
    expect(fold(dispatch(1, preview)).view.byCall['run_1:ptc:1']?.locator).toBe('spill://session/1')
  })

  it('returns the same state for unrelated events and calls without a notice', () => {
    const state = fold(result(1, preview))
    expect(applySpillEvent(state, event(2, 'turn/start', { turn: 1 }))).toBe(state)
    expect(applySpillEvent(state, result(2, 'plain'))).toBe(state)
    expect(spillProjectionDefinition.apply(state, result(2, preview)).view).toBe(state.view)
  })

  it('ignores events inherited from a forked prefix', () => {
    const state = spillProjectionDefinition.init(
      {} as Parameters<typeof spillProjectionDefinition.init>[0], SessionLogOffset(2),
    )
    expect(spillProjectionDefinition.apply(state, result(0, preview))).toBe(state)
    expect(spillProjectionDefinition.apply(state, result(2, preview)).view.byCall['call_1']).toBeDefined()
  })

  it('validates its persisted state and wire view', () => {
    const state = fold(result(1, preview))
    expect(spillProjectionDefinition.stateSchema.parse(state)).toEqual(state)
    expect(spillProjectionDefinition.wire?.viewSchema.parse(state.view)).toEqual(state.view)
    expect(spillProjectionDefinition.wire?.view(state)).toBe(state.view)
  })
})
