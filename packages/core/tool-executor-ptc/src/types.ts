/**
 * Client-safe PTC dispatch events and message-source declarations.
 *
 * @module @deepseek-ai/dsh-tool-executor-ptc/types
 */

import type { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type {} from '@deepseek-ai/dsh-session-projection/types'

/** Display-ready state of one log-only sub-dispatch inside a `run_code` call. */
export interface PtcDispatchCallView {
  /** Opaque sub-call id, paired from the start and settle events. */
  readonly subCallId: string
  /** Id of the immediately enclosing call (`run_code` for top-level sub-calls). */
  readonly parentCallId: string
  /** Dispatched tool name. */
  readonly name: string
  /** JSON text of the normalized dispatch arguments, empty when not serializable. */
  readonly arguments: string
  /** Whether the sub-call is still running, settled successfully, or settled as an error. */
  readonly state: 'running' | 'ok' | 'error'
  /** Flattened durable result text, empty while the sub-call is running. */
  readonly output: string
  /** Structured failure carried by the settle event, absent on success. */
  readonly error?: {
    readonly name: string
    readonly code: string
    readonly reason?: string | undefined
  } | undefined
}

/** Sub-calls of every `run_code` call, grouped by its outer call id. */
export interface PtcDispatchProjectionView {
  /** Root `run_code` call id to its sub-calls in start order. */
  readonly byRoot: Readonly<Record<string, readonly PtcDispatchCallView[]>>
}

/** Payload recorded when one nested PTC mode Tool dispatch starts. */
export interface PtcDispatchStartEventData {
  rootCallId: ToolCallId
  parentCallId: ToolCallId
  subCallId: ToolCallId
  name: string
  arguments: unknown
}

/** Payload recorded when one nested PTC mode Tool dispatch settles. */
export interface PtcDispatchEventData extends PtcDispatchStartEventData {
  isError: boolean
  content: ContentBlock[]
  /** Replayable tool-owned presentation metadata, separate from model content. */
  meta?: JsonValue
  /** Optional failure identity and raw user-facing detail, outside model-facing content. */
  error?: { name: string; code: string; reason?: string }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * One sub-dispatch STARTING inside a `run_code` program: the parent
     * `run_code` call id, the opaque sub-call id (new calls use
     * `<parent>:ptc:<n>`, numbered in submission order), and the tool `name` with its
     * JSON-normalized `arguments` — the exact value dispatched, normalized
     * BEFORE dispatch, so this append can never fail on payload shape.
     * Appended when the scheduler actually starts the call (not at
     * submission), so a start means the tool body pipeline was entered; a
     * call abandoned in the queue logs nothing. Log-only: `deriveMessages()`
     * ignores it; UIs use it for live per-sub-call running state and pair it
     * with `tool/ptc-dispatch` by `subCallId` (timing = the two events'
     * `time` fields).
     */
    'tool/ptc-dispatch-start': PtcDispatchStartEventData
    /**
     * One bridged sub-dispatch SETTLING: the pairing ids (matching the
     * `tool/ptc-dispatch-start` with the same `subCallId`), the tool `name`
     * with the same JSON-normalized `arguments`, and the sub-call's complete
     * durable outcome in `tool/result`'s own vocabulary (`content` + `isError`
     * + optional presentation `meta` and structured `error`), so UIs and SDKs
     * render a sub-call through the exact path used for a native call. Every started sub-call settles
     * with exactly one of these (abort included: the aborted pipeline result
     * is an `isError` outcome).
     * Log-only: `deriveMessages()` ignores it, so sub-calls never re-enter
     * model context; persistence and UIs get every call. Appended inside the
     * parent `run_code`'s execution (the bridge drains in-flight dispatches
     * before returning), so its execution-enclosure relation holds by
     * construction.
     */
    'tool/ptc-dispatch': PtcDispatchEventData
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** PTC context, including deferred subcall images and host environment-reset notices. */
    'ptc-mode': { kind: 'ptc-mode' }
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Log-only PTC sub-calls grouped by the outer `run_code` call id, for tool views. */
    ptcDispatches: PtcDispatchProjectionView
  }
}
