/**
 * Replayable presentation projection of the log-only PTC sub-dispatch events.
 *
 * @module @deepseek-ai/dsh-tool-executor-ptc/dispatch-projection
 */
import { z } from 'zod'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionLogOffset as SessionLogOffsetType } from '@deepseek-ai/dsh-session'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { PtcDispatchCallView, PtcDispatchProjectionView } from './types.ts'

/** Fold state: the client view plus the fork-inherited event cut it starts from. */
export interface PtcDispatchProjectionState {
  readonly inheritedEventCount: SessionLogOffsetType
  readonly view: PtcDispatchProjectionView
}

const callSchema = z.object({
  subCallId: z.string(),
  parentCallId: z.string(),
  name: z.string(),
  arguments: z.string(),
  state: z.enum(['running', 'ok', 'error']),
  output: z.string(),
  error: z.object({
    name: z.string(),
    code: z.string(),
    reason: z.string().optional(),
  }).strict().optional(),
}).strict()

const viewSchema: z.ZodType<PtcDispatchProjectionView> = z.object({
  byRoot: z.record(z.string(), z.array(callSchema)),
}).strict()

/** Arguments are normalized before they are logged; keep a display-ready copy. */
function argumentsText(value: unknown): string {
  try {
    const text: unknown = JSON.stringify(value)
    return typeof text === 'string' ? text : ''
  } catch (error: unknown) {
    // A non-JSON payload never reached a dispatch; an unreadable one shows no arguments.
    void error
    return ''
  }
}

/** Same flattening a tool result row uses: text verbatim, other blocks as JSON. */
function outputText(blocks: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    parts.push(block.type === 'text' ? block.text : JSON.stringify(block))
  }
  return parts.join('\n')
}

/**
 * Apply one session event to the PTC dispatch fold.
 * Sub-calls are paired by `subCallId`; a call abandoned in the queue has no
 * start event and never enters the view. An unrelated event returns the same
 * state reference.
 * @param state - fold state covering all prior events.
 * @param event - next committed session event in append order.
 * @returns the same state or the next one.
 */
export function applyPtcDispatchEvent(
  state: PtcDispatchProjectionState,
  event: SessionEvent,
): PtcDispatchProjectionState {
  const { byRoot } = state.view
  if (event.type === 'tool/ptc-dispatch-start') {
    const root = String(event.data.rootCallId)
    const calls = byRoot[root] ?? []
    const subCallId = String(event.data.subCallId)
    if (calls.some(call => call.subCallId === subCallId)) return state
    const call: PtcDispatchCallView = {
      subCallId,
      parentCallId: String(event.data.parentCallId),
      name: event.data.name,
      arguments: argumentsText(event.data.arguments),
      state: 'running',
      output: '',
    }
    return { ...state, view: { byRoot: { ...byRoot, [root]: [...calls, call] } } }
  }
  if (event.type === 'tool/ptc-dispatch') {
    const root = String(event.data.rootCallId)
    const calls = byRoot[root]
    if (calls === undefined) return state
    const subCallId = String(event.data.subCallId)
    const index = calls.findIndex(call => call.subCallId === subCallId)
    const call = calls[index]
    if (call === undefined || call.state !== 'running') return state
    const error = event.data.error
    const settled: PtcDispatchCallView = {
      ...call,
      state: event.data.isError ? 'error' : 'ok',
      output: outputText(event.data.content),
      ...(error === undefined ? {} : { error }),
    }
    const next = [...calls]
    next[index] = settled
    return { ...state, view: { byRoot: { ...byRoot, [root]: next } } }
  }
  return state
}

/** Session projection exposing nested `run_code` dispatches to every tool view. */
export const ptcDispatchProjectionDefinition = {
  key: 'ptcDispatches',
  stateSchema: z.object({
    inheritedEventCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).transform(SessionLogOffset),
    view: viewSchema,
  }).strict(),
  init: (_header, inheritedEventCount): PtcDispatchProjectionState => ({
    inheritedEventCount,
    view: { byRoot: {} },
  }),
  apply: (state, event) => {
    if (event.seq < state.inheritedEventCount) return state
    return applyPtcDispatchEvent(state, event)
  },
  wire: { viewSchema, view: state => state.view },
  stateVersion: 1,
} satisfies ProjectionDefinition<'ptcDispatches', PtcDispatchProjectionState>
