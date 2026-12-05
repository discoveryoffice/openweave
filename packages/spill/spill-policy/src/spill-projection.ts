/**
 * Replayable anchors for tool results whose inline preview was truncated.
 *
 * @module @deepseek-ai/dsh-spill-policy/spill-projection
 */
import { z } from 'zod'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionLogOffset as SessionLogOffsetType } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { parseSpillNotice, type SpillAnchor, type SpillAnchorView } from './notice.ts'

/** Fold state: the client view plus the fork-inherited event cut it starts from. */
export interface SpillProjectionState {
  readonly inheritedEventCount: SessionLogOffsetType
  readonly view: SpillAnchorView
}

const anchorSchema = z.object({
  locator: z.string(),
  retrievalHint: z.string(),
  omittedBytes: z.number().int().nonnegative(),
  omittedImages: z.number().int().nonnegative(),
}).strict()

const viewSchema: z.ZodType<SpillAnchorView> = z.object({
  byCall: z.record(z.string(), anchorSchema),
}).strict()

/**
 * Apply one session event to the spill fold.
 * The notice already lives in the durable result content, so no extra session
 * event is needed. An unrelated event or a call with no anchor returns the
 * same state reference.
 * @param state - fold state covering all prior events.
 * @param event - next committed session event in append order.
 * @returns the same state or the next one.
 */
export function applySpillEvent(state: SpillProjectionState, event: SessionEvent): SpillProjectionState {
  let callId: string
  let content: readonly { readonly type: string; readonly text?: string }[]
  if (event.type === 'tool/result') {
    callId = String(event.data.message.toolCallId)
    content = event.data.message.content
  } else if (event.type === 'tool/ptc-dispatch') {
    callId = String(event.data.subCallId)
    content = event.data.content
  } else return state
  if (state.view.byCall[callId] !== undefined) return state
  let anchor: SpillAnchor | undefined
  for (const block of [...content].reverse()) {
    if (block.type !== 'text' || block.text === undefined) continue
    anchor = parseSpillNotice(block.text)
    if (anchor !== undefined) break
  }
  return anchor === undefined ? state
    : { ...state, view: { byCall: { ...state.view.byCall, [callId]: anchor } } }
}

/** Session projection exposing recovery anchors to every tool view. */
export const spillProjectionDefinition = {
  key: 'spills',
  stateSchema: z.object({
    inheritedEventCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).transform(SessionLogOffset),
    view: viewSchema,
  }).strict(),
  init: (_header, inheritedEventCount): SpillProjectionState => ({
    inheritedEventCount,
    view: { byCall: {} },
  }),
  apply: (state, event) => {
    if (event.seq < state.inheritedEventCount) return state
    return applySpillEvent(state, event)
  },
  wire: { viewSchema, view: state => state.view },
  stateVersion: 1,
} satisfies ProjectionDefinition<'spills', SpillProjectionState>
