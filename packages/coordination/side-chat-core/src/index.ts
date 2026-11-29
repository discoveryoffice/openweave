/**
 * Cordis-free side-chat core: snapshot balancing, homogeneous no-tool request
 * construction, follow-up threads, retry decisions, and log-only traces.
 *
 * The core never dispatches a model call, executes a tool, writes Session
 * history, or persists a thread. A Host driver owns input claim, request
 * dispatch, cancellation, usage accounting, and durable side-panel storage.
 * @module @deepseek-ai/dsh-side-chat-core
 */

import type {
  ChatSnapshot, ClaimOutcome, SideChatClaimInput, SideChatId, SideChatOutcome,
  SideChatRequestSpec, SideChatThread, SideChatTurn, SideChatTurnStatus, SnapshotId,
  SnapshotMessage, ToolCallDecision,
} from './types.ts'

export type {
  ChatSnapshot, ClaimOutcome, ClaimRejectionReason, SideChatClaimInput, SideChatId,
  SideChatOutcome, SideChatRequestSpec, SideChatRoute, SideChatThread, SideChatTurn,
  SideChatTurnStatus, SnapshotId, SnapshotMessage, ToolCallDecision,
} from './types.ts'

const SIDE_CHAT_PROMPT = 'Answer from the snapshot only. Do not call any tool.'
const NO_OPERATION_DISCLAIMER = 'Based on progress so far; no operation was executed.'

/**
 * Brand a side-chat thread id.
 * @param value - caller-chosen thread identity.
 * @returns the branded thread id.
 */
export function sideChatId(value: string): SideChatId {
  return value as SideChatId
}

/**
 * Brand a snapshot id.
 * @param value - caller-chosen snapshot identity.
 * @returns the branded snapshot id.
 */
export function snapshotId(value: string): SnapshotId {
  return value as SnapshotId
}

/**
 * Claim a `/side` submission and select its thread.
 * @param input - claimed question, venue, and attachment count.
 * @param snapshot - current Session snapshot, whose route may be absent.
 * @param threads - existing threads ordered by last update.
 * @returns a rejection reason or a thread with one pending turn.
 */
export function claimSideChat(
  input: SideChatClaimInput,
  snapshot: ChatSnapshot,
  threads: readonly SideChatThread[],
): ClaimOutcome {
  if (input.venue !== 'private') return { kind: 'rejected', reason: 'group-venue' }
  if (input.attachments > 0) return { kind: 'rejected', reason: 'attachments' }
  const question = input.question.trim()
  if (question.length === 0) return { kind: 'rejected', reason: 'empty-question' }
  if (snapshot.route === undefined) return { kind: 'rejected', reason: 'missing-route' }

  const latest = threads.at(-1)
  if (latest === undefined || latest.turns.some(turn => turn.status === 'pending')) {
    return { kind: 'accepted', thread: newThread(sideChatId(`side-${threads.length + 1}`), question), created: true }
  }
  return { kind: 'accepted', thread: continueThread(latest, question), created: false }
}

/**
 * Truncate messages at the last assistant turn whose tool calls lack results.
 * @param messages - committed snapshot messages.
 * @returns frozen messages ending at a tool-balanced boundary.
 */
export function balancedMessages(messages: readonly SnapshotMessage[]): readonly SnapshotMessage[] {
  const results = new Set<string>()
  for (const message of messages) {
    for (const result of message.toolResults ?? []) results.add(result)
  }
  let cut = messages.length
  for (const [index, message] of messages.entries()) {
    if (message.role !== 'assistant') continue
    const calls = message.toolCalls ?? []
    if (calls.some(call => !results.has(call))) cut = index
  }
  return Object.freeze(messages.slice(0, cut).map(message => Object.freeze({ ...message })))
}

/**
 * Build a homogeneous, no-tool request from a snapshot and completed follow-ups.
 * @param snapshot - immutable view of the Session at question time.
 * @param thread - side-chat thread containing the pending question.
 * @param question - current trimmed question.
 * @returns the frozen request spec for the Host to log and dispatch.
 */
export function buildSideChatRequest(
  snapshot: ChatSnapshot,
  thread: SideChatThread,
  question: string,
): SideChatRequestSpec {
  const route = snapshot.route
  if (route === undefined) throw new Error('side chat requires a snapshot route')
  const history: SnapshotMessage[] = []
  for (const turn of thread.turns) {
    if (turn.status !== 'answered') continue
    history.push(Object.freeze({ role: 'user', content: turn.question }))
    history.push(Object.freeze({ role: 'assistant', content: turn.answer }))
  }
  const messages = Object.freeze([
    ...balancedMessages(snapshot.messages),
    ...history,
    Object.freeze({ role: 'user' as const, content: question }),
  ])
  return Object.freeze({
    snapshotId: snapshot.id,
    sessionId: snapshot.sessionId,
    system: snapshot.system,
    route: Object.freeze({ ...route, toolDeclarations: Object.freeze([...route.toolDeclarations]) }),
    toolHistory: Object.freeze([...snapshot.toolHistory]),
    toolExecution: 'forbidden' as const,
    outputCap: route.outputCap,
    prompt: SIDE_CHAT_PROMPT,
    messages,
  })
}

/**
 * Decide whether a model response is accepted, retried once, or failed.
 * @param attempt - one-based attempt number.
 * @param toolCallReturned - whether the response contained a tool-call block.
 * @returns `accept`, `retry`, or `fail`.
 */
export function resolveToolCallAttempt(attempt: number, toolCallReturned: boolean): ToolCallDecision {
  if (!toolCallReturned) return 'accept'
  return attempt <= 1 ? 'retry' : 'fail'
}

/**
 * Settle the pending turn of a side-chat thread.
 * @param thread - thread with one pending turn.
 * @param outcome - answer, tool-call failure, output-limit failure, or cancellation.
 * @returns a new thread with the pending turn settled.
 */
export function recordSideChatOutcome(thread: SideChatThread, outcome: SideChatOutcome): SideChatThread {
  const pending = thread.turns.filter(turn => turn.status === 'pending').at(-1)
  if (pending === undefined) throw new Error(`no pending side-chat turn in ${thread.id}`)

  let status: SideChatTurnStatus
  let answer = ''
  let reason = ''
  if (outcome.kind === 'answer') {
    status = 'answered'
    answer = outcome.answer
  } else if (outcome.kind === 'tool-call') {
    status = 'failed'
    reason = `tool call on attempt ${outcome.attempt}`
  } else if (outcome.kind === 'limit') {
    status = 'failed'
    answer = outcome.partial
    reason = 'output limit'
  } else {
    status = 'cancelled'
    reason = 'cancelled'
  }

  const settled: SideChatTurn = Object.freeze({ ...pending, status, answer, reason })
  return Object.freeze({
    ...thread,
    turns: Object.freeze(thread.turns.map(turn => turn === pending ? settled : turn)),
  })
}

/**
 * Render the UI-owned trace of one turn without making it model-visible.
 * @param turn - answered, failed, cancelled, or pending turn.
 * @returns trace lines with the no-operation disclaimer.
 */
export function renderSideChatTrace(turn: SideChatTurn): string {
  const lines = [
    'Side chat (log-only, not model-visible)',
    NO_OPERATION_DISCLAIMER,
    `Q: ${turn.question}`,
  ]
  if (turn.status === 'answered') lines.push(`A: ${turn.answer}`)
  else if (turn.status === 'failed') lines.push(`Failed: ${turn.reason}`)
  else if (turn.status === 'cancelled') lines.push('Cancelled.')
  else lines.push('Pending.')
  return lines.join('\n')
}

/** Create a thread with one pending turn. */
function newThread(id: SideChatId, question: string): SideChatThread {
  return Object.freeze({
    id,
    title: question,
    turns: Object.freeze([Object.freeze({
      id: 'turn-1', question, status: 'pending' as const, answer: '', reason: '',
    })]),
  })
}

/** Append a pending turn to an existing thread. */
function continueThread(thread: SideChatThread, question: string): SideChatThread {
  const turn: SideChatTurn = Object.freeze({
    id: `turn-${thread.turns.length + 1}`,
    question,
    status: 'pending',
    answer: '',
    reason: '',
  })
  return Object.freeze({ ...thread, turns: Object.freeze([...thread.turns, turn]) })
}
