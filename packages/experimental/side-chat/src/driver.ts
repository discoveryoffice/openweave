/**
 * Host driver for one side-chat question: prepare a no-tool auxiliary model
 * call, log the exact request before dispatch, consume only text, settle the
 * thread, and write log-only traces and usage records.
 * @module @deepseek-ai/dsh-side-chat/driver
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import {
  createAssistantMessage, createSystemMessage, createToolResultMessage, ReasoningEffortId, ToolCallId,
  type ContentBlock, type FinishReason, type GenerateOptions, type RequestMessage,
  type StreamChunk, type TextBlock, type TokenUsage,
} from '@deepseek-ai/dsh-llm'
import { appendPluginRecord, SessionId, type Session } from '@deepseek-ai/dsh-session'
import { deadline } from '@deepseek-ai/dsh-timeout'
import { deepFreeze } from '@deepseek-ai/dsh-util-values'
import {
  buildSideChatRequest, recordSideChatOutcome, renderSideChatTrace, resolveToolCallAttempt,
  type ChatSnapshot, type SideChatOutcome, type SideChatThread, type SideChatTurn, type SnapshotMessage,
} from '@deepseek-ai/dsh-side-chat-core'
import type { Config } from './config.ts'
import type { SideChatOutboundMessage } from './types.ts'

/** Capability-owned timeout reason code for side-chat requests. */
export const SIDE_CHAT_TIMEOUT_CODE = 'SIDE_CHAT_TIMEOUT'

/** Settled driver result: command outcome and the thread to store. */
export interface SideChatExecution {
  /** Outcome shown by the dispatching UI. */
  readonly result: CommandResult
  /** Thread holding the settled turn, or the unchanged thread on a generic failure. */
  readonly thread: SideChatThread
}

/** Accumulated stream state before outcome classification. */
interface CollectedStream {
  /** Concatenated text deltas. */
  readonly text: string
  /** Whether a tool call appeared as a delta or block. */
  readonly toolCall: boolean
  /** Terminal finish reason. */
  readonly finish: FinishReason
  /** Provider usage chunk, when one arrived. */
  readonly usage: TokenUsage | undefined
}

/**
 * Compact one snapshot message into the outbound text-only form.
 * @param message - balanced snapshot message.
 * @returns the exact message recorded and sent.
 */
function outboundMessageOf(message: SnapshotMessage): SideChatOutboundMessage {
  return {
    role: message.role,
    content: [{ type: 'text', text: message.content }],
    ...message.toolResults === undefined ? {} : { toolResults: message.toolResults },
  }
}

/**
 * Materialize one LLM request message from its recorded form.
 * @param message - recorded outbound message.
 * @param provider - prepared provider route.
 * @param model - prepared model id.
 * @returns the provider-facing request message.
 */
function requestMessageOf(message: SideChatOutboundMessage, provider: string, model: string): RequestMessage {
  const content: readonly ContentBlock[] = message.content.map((block): TextBlock => ({ type: 'text', text: block.text }))
  switch (message.role) {
    case 'system': return createSystemMessage(message.content.map(block => block.text).join(''))
    case 'user': return { role: 'user', content }
    case 'assistant': return createAssistantMessage({ content, source: { provider, model } })
    case 'tool': return createToolResultMessage({
      callId: ToolCallId(message.toolResults?.[0] ?? 'side-chat-tool'),
      content,
      isError: false,
    })
  }
}

/**
 * Consume a side-chat stream, keeping only text and token accounting.
 * @param stream - prepared call's chunk stream.
 * @param signal - caller cancellation.
 * @returns accumulated text, tool-call flag, finish reason, and usage.
 */
async function collectStream(stream: AsyncIterable<StreamChunk>, signal: AbortSignal): Promise<CollectedStream> {
  let text = ''
  let toolCall = false
  let usage: TokenUsage | undefined
  let finish: FinishReason | undefined
  for await (const chunk of stream) {
    signal.throwIfAborted()
    switch (chunk.type) {
      case 'text-delta':
        text += chunk.text
        break
      case 'tool-call-delta':
        toolCall = true
        break
      case 'block-start':
        if (chunk.blockType === 'tool-call') toolCall = true
        break
      case 'block-end':
        if (chunk.block.type === 'tool-call') toolCall = true
        break
      case 'usage':
        usage = chunk.usage
        break
      case 'finish':
        finish = chunk.reason
        break
      default:
        break
    }
  }
  signal.throwIfAborted()
  if (finish === undefined) throw new Error('side chat stream ended without a finish reason')
  return { text, toolCall, finish, usage }
}

/**
 * Render a terminal finish reason that is neither text, tool call, nor abort.
 * @param finish - terminal finish reason from the stream.
 * @returns a human-readable failure detail.
 */
function failureDetail(finish: FinishReason): string {
  switch (finish.kind) {
    case 'error': return finish.failure.message
    default: return 'unsupported finish reason.'
  }
}

/**
 * Settle the pending turn and record its UI-owned trace.
 * @param session - receiving Session.
 * @param thread - thread with one pending turn.
 * @param outcome - terminal outcome owned by the core.
 * @returns the new thread with the pending turn settled.
 */
function settle(session: Session, thread: SideChatThread, outcome: SideChatOutcome): SideChatThread {
  const pendingIndex = thread.turns.findIndex(turn => turn.status === 'pending')
  if (pendingIndex < 0) return thread
  const settled = recordSideChatOutcome(thread, outcome)
  const turn = settled.turns[pendingIndex] as SideChatTurn
  appendPluginRecord(session, 'plugin:side-chat/trace', {
    threadId: thread.id,
    turnId: turn.id,
    trace: renderSideChatTrace(turn),
  })
  return settled
}

/**
 * Run one side-chat question. One tool-call response is retried once with a
 * freshly prepared call; a second tool-call response settles as a failure.
 * @param ctx - Host context exposing the LLM service.
 * @param config - validated execution controls.
 * @param session - receiving Session for plugin records.
 * @param snapshot - immutable Session snapshot taken at claim time.
 * @param thread - claimed thread with one pending turn.
 * @param question - trimmed question from the claim.
 * @param signal - dispatching UI cancellation.
 * @returns the command result and the thread to store.
 */
export async function executeSideChat(
  ctx: Context,
  config: Config,
  session: Session,
  snapshot: ChatSnapshot,
  thread: SideChatThread,
  question: string,
  signal: AbortSignal,
): Promise<SideChatExecution> {
  const spec = buildSideChatRequest(snapshot, thread, question)
  const outbound = Object.freeze(spec.messages.map(outboundMessageOf))

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      signal.throwIfAborted()
      using callDeadline = deadline(signal, config.timeoutMs, SIDE_CHAT_TIMEOUT_CODE)
      const effort = spec.route.effort
      const call = await ctx.llm.prepareCall({
        provider: spec.route.provider,
        model: spec.route.model,
        ...effort === '' ? {} : { reasoningEffort: ReasoningEffortId(effort) },
        maxTokens: spec.route.outputCap,
      }, callDeadline.signal)
      callDeadline.signal.throwIfAborted()
      const messages = outbound.map(message => requestMessageOf(message, spec.route.provider, spec.route.model))
      const options: GenerateOptions = deepFreeze({
        ...call.config,
        messages,
        system: spec.system,
        sessionId: SessionId(spec.sessionId),
        purpose: 'side',
        signal: callDeadline.signal,
      })
      const modelRequest = deepFreeze({
        provider: options.provider,
        model: options.model,
        reasoningEffort: options.reasoningEffort ?? '',
        maxTokens: options.maxTokens ?? spec.route.outputCap,
        sessionId: spec.sessionId,
        purpose: 'side' as const,
        system: spec.system,
        messages: outbound,
      })
      appendPluginRecord(session, 'plugin:side-chat/request', modelRequest)
      callDeadline.signal.throwIfAborted()
      const collected = await collectStream(call.stream(options), signal)
      if (collected.usage !== undefined) {
        appendPluginRecord(session, 'plugin:side-chat/usage', {
          kind: 'side',
          sessionId: spec.sessionId,
          provider: spec.route.provider,
          model: spec.route.model,
          usage: collected.usage,
        })
      }

      const toolCallReturned = collected.toolCall || collected.finish.kind === 'tool-calls'
      if (toolCallReturned) {
        const decision = resolveToolCallAttempt(attempt, true)
        if (decision === 'retry') continue
        return {
          result: { kind: 'error', text: 'Side chat could not answer without calling a tool.' },
          thread: settle(session, thread, { kind: 'tool-call', attempt }),
        }
      }
      if (collected.finish.kind === 'max-tokens') {
        const partial = collected.text
        const text = partial.length === 0
          ? 'Side chat reached the output limit without text.'
          : `${partial}\nSide chat reached the output limit; this is a partial answer.`
        return {
          result: { kind: 'success', text },
          thread: settle(session, thread, { kind: 'limit', partial }),
        }
      }
      if (collected.finish.kind === 'stop') {
        return {
          result: { kind: 'success', text: collected.text },
          thread: settle(session, thread, { kind: 'answer', answer: collected.text }),
        }
      }
      if (collected.finish.kind === 'aborted') {
        return {
          result: { kind: 'error', text: 'Side chat was cancelled.' },
          thread: settle(session, thread, { kind: 'cancelled' }),
        }
      }
      return {
        result: { kind: 'error', text: `Side chat failed: ${failureDetail(collected.finish)}` },
        thread,
      }
    } catch (error: unknown) {
      if (signal.aborted) {
        return {
          result: { kind: 'error', text: 'Side chat was cancelled.' },
          thread: settle(session, thread, { kind: 'cancelled' }),
        }
      }
      const message = error instanceof Error ? error.message : 'unknown failure'
      return {
        result: { kind: 'error', text: `Side chat failed: ${message}` },
        thread,
      }
    }
  }
  return {
    result: { kind: 'error', text: 'Side chat could not answer without calling a tool.' },
    thread: settle(session, thread, { kind: 'tool-call', attempt: 2 }),
  }
}
