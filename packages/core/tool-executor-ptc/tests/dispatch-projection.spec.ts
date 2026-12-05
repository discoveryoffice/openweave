import { describe, expect, it } from 'vitest'
import { SessionLogOffset, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type {} from '../src/types.ts'
import {
  applyPtcDispatchEvent, ptcDispatchProjectionDefinition, type PtcDispatchProjectionState,
} from '../src/dispatch-projection.ts'

const root = ToolCallId('run_1')
const sub = ToolCallId('run_1:ptc:1')
const other = ToolCallId('run_1:ptc:2')

function event<K extends SessionEvent['type']>(seq: number, type: K, data: SessionEvent<K>['data']): SessionEvent {
  return { type, seq: SessionSeq(seq), time: seq, data } as SessionEvent
}

function started(seq: number, subCallId = sub, argumentsValue: unknown = { path: 'a.txt' }): SessionEvent {
  return event(seq, 'tool/ptc-dispatch-start', {
    rootCallId: root, parentCallId: root, subCallId, name: 'read', arguments: argumentsValue,
  })
}

function settled(
  seq: number,
  over: { subCallId?: ToolCallId; isError?: boolean; reason?: string } = {},
): SessionEvent {
  return event(seq, 'tool/ptc-dispatch', {
    rootCallId: root,
    parentCallId: root,
    subCallId: over.subCallId ?? sub,
    name: 'read',
    arguments: { path: 'a.txt' },
    isError: over.isError ?? false,
    content: [{ type: 'text', text: 'line one' }],
    ...(over.reason === undefined ? {} : { error: { name: 'ToolCallError', code: 'FAILED', reason: over.reason } }),
  })
}

function fold(...events: readonly SessionEvent[]): PtcDispatchProjectionState {
  return events.reduce(applyPtcDispatchEvent, ptcDispatchProjectionDefinition.init(
    {} as Parameters<typeof ptcDispatchProjectionDefinition.init>[0], SessionLogOffset(0),
  ))
}

describe('ptcDispatches projection', () => {
  it('pairs a started and settled sub-call into one display-ready row', () => {
    const view = fold(started(1), settled(2)).view
    expect(view.byRoot[String(root)]).toEqual([{
      subCallId: String(sub),
      parentCallId: String(root),
      name: 'read',
      arguments: '{"path":"a.txt"}',
      state: 'ok',
      output: 'line one',
    }])
  })

  it('records a failed settle with its structured reason', () => {
    const view = fold(started(1), settled(2, { isError: true, reason: 'permission denied' })).view
    expect(view.byRoot[String(root)]?.[0]).toMatchObject({
      state: 'error',
      error: { name: 'ToolCallError', code: 'FAILED', reason: 'permission denied' },
    })
  })

  it('keeps a running call visible before it settles and groups by root call', () => {
    const view = fold(started(1), started(2, other)).view
    expect(view.byRoot[String(root)]?.map(call => [call.subCallId, call.state])).toEqual([
      [String(sub), 'running'],
      [String(other), 'running'],
    ])
  })

  it('returns the same state and view for unrelated events', () => {
    const state = fold(started(1))
    const unrelated = event(2, 'turn/start', { turn: 1 })
    expect(applyPtcDispatchEvent(state, unrelated)).toBe(state)
    expect(ptcDispatchProjectionDefinition.apply(state, unrelated).view).toBe(state.view)
  })

  it('ignores a settle without a start, a repeated start, and a repeated settle', () => {
    const orphan = fold(settled(1))
    expect(orphan.view.byRoot).toEqual({})
    const running = fold(started(1))
    expect(applyPtcDispatchEvent(running, settled(2, { subCallId: other }))).toBe(running)
    const once = fold(started(1), settled(2))
    expect(applyPtcDispatchEvent(once, started(3))).toBe(once)
    expect(applyPtcDispatchEvent(once, settled(3))).toBe(once)
  })

  it('renders unserializable arguments as empty text', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(fold(started(1, sub, cyclic)).view.byRoot[String(root)]?.[0]?.arguments).toBe('')
  })

  it('does not fold events inherited from a forked prefix', () => {
    const state = ptcDispatchProjectionDefinition.init(
      {} as Parameters<typeof ptcDispatchProjectionDefinition.init>[0], SessionLogOffset(2),
    )
    expect(ptcDispatchProjectionDefinition.apply(state, started(0))).toBe(state)
    const after = ptcDispatchProjectionDefinition.apply(state, started(2))
    expect(after.view.byRoot[String(root)]?.[0]?.state).toBe('running')
  })

  it('validates its persisted state and wire view', () => {
    const state = fold(started(1), settled(2))
    expect(ptcDispatchProjectionDefinition.stateSchema.parse(state)).toEqual(state)
    expect(ptcDispatchProjectionDefinition.wire?.viewSchema.parse(state.view)).toEqual(state.view)
    expect(ptcDispatchProjectionDefinition.wire?.view(state)).toBe(state.view)
  })
})
