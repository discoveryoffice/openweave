/**
 * Cordis-free coordination core: semantic wait-for-cycle detection, request_id
 * fingerprints with durable idempotent receipts, and result bubbling.
 *
 * Loop prevention is structural, not numeric: an agent may not be handed work
 * whose result it is itself waiting on, regardless of hop, message, or turn count.
 * This module decides and records; a Host driver owns actual message delivery and
 * must commit a receipt before sending. Nothing here is model-visible on its own.
 * @module @deepseek-ai/dsh-handoff-core
 */

import type {
  AgentId, AgentState, DeliveryOutcome, DeliveryReceipt, DeliveryRecord, DeliveryRequest,
  JobResult, RequestFingerprint, RequestId, WaitEdge,
} from './types.ts'

export type {
  AgentId, AgentState, AgentStatus, DeliveryOutcome, DeliveryReceipt, DeliveryRecord,
  DeliveryRequest, DeliveryState, JobResult, RequestFingerprint,
  RequestId, WaitEdge,
} from './types.ts'

/**
 * Brand an agent id.
 * @param value - stable agent identity.
 * @returns the branded agent id.
 */
export function agentId(value: string): AgentId {
  return value as AgentId
}

/**
 * Brand a caller-chosen request id.
 * @param value - caller-chosen request name.
 * @returns the branded request id.
 */
export function requestId(value: string): RequestId {
  return value as RequestId
}

/**
 * Build the sender-and-venue-scoped key of a request id.
 * @param sender - agent that owns the request name.
 * @param venue - private chat or group identifier.
 * @param id - caller-chosen request name.
 * @returns the scoped ledger key.
 */
export function requestKey(sender: AgentId, venue: string, id: RequestId): string {
  return `${sender}|${venue}|${id}`
}

/**
 * Fingerprint a request's stable content: trimmed body with normalized newlines,
 * reply-to, and timing intent. A different name or content is a different job.
 * @param request - delivery request to fingerprint.
 * @returns a stable fingerprint string.
 */
export function fingerprintRequest(request: DeliveryRequest): RequestFingerprint {
  const body = request.body.trim().replace(/\r\n?/g, '\n')
  const parts = [`recipient=${request.recipient}`, `body=${body}`]
  if (request.replyTo !== undefined) parts.push(`replyTo=${request.replyTo}`)
  if (request.when !== undefined) parts.push(`when=${request.when}`)
  return hash(parts.join('\u0000')) as RequestFingerprint
}

/**
 * Resolve an idempotent delivery against the receipt ledger. Request ids are
 * optional: an unnamed request is never deduplicated. A matching name and
 * fingerprint replays the committed receipt; a mismatched fingerprint is
 * refused; a record in the `unknown` state stops the caller from resending.
 * @param ledger - committed delivery records keyed by scoped request key.
 * @param request - outgoing delivery request.
 * @returns the outcome, including the receipt to commit before sending.
 */
export function resolveDelivery(
  ledger: ReadonlyMap<string, DeliveryRecord>,
  request: DeliveryRequest,
): DeliveryOutcome {
  if (request.requestId === undefined) {
    return { kind: 'sent', receipt: receiptFor(request, `anon:${fingerprintRequest(request)}`) }
  }
  const key = requestKey(request.sender, request.venue, request.requestId)
  const fingerprint = fingerprintRequest(request)
  const existing = ledger.get(key)
  if (existing === undefined) {
    return { kind: 'sent', receipt: receiptFor(request, key, fingerprint) }
  }
  if (existing.receipt.fingerprint !== fingerprint) {
    return { kind: 'conflict', fingerprint }
  }
  return existing.state === 'unknown'
    ? { kind: 'unknown' }
    : { kind: 'duplicate', receipt: existing.receipt, state: existing.state }
}

/**
 * Whether sending work from `requester` to `target` would close a wait-for cycle.
 * The direct case is "target is waiting on requester"; the transitive case follows
 * the wait-for graph. Hop, message, and turn limits are deliberately absent.
 * @param edges - current wait-for edges.
 * @param requester - agent that would send the work.
 * @param target - proposed recipient.
 * @returns true when the handoff would create a cycle.
 */
export function wouldCreateCycle(
  edges: readonly WaitEdge[],
  requester: AgentId,
  target: AgentId,
): boolean {
  if (requester === target) return true
  const seen = new Set<AgentId>()
  const stack: AgentId[] = [target]
  let current: AgentId | undefined = target
  while (current !== undefined) {
    if (current === requester) return true
    if (!seen.has(current)) {
      seen.add(current)
      for (const edge of edges) {
        if (edge.waiter === current) stack.push(edge.blocker)
      }
    }
    current = stack.pop()
  }
  return false
}

/**
 * Derive each agent's status from the wait-for graph and pending approvals.
 * Order of precedence matches DS Bot: approval, switching, working,
 * waiting-for-agent, idle. Status is advisory and never enters the system prompt.
 * @param agents - all known agents.
 * @param edges - current wait-for edges.
 * @param working - agents with a live turn.
 * @param switching - agents mid handoff.
 * @param approvals - agents with a pending approval request.
 * @returns detached agent states for list-style views.
 */
export function deriveAgentStates(
  agents: readonly AgentId[],
  edges: readonly WaitEdge[],
  working: ReadonlySet<AgentId>,
  switching: ReadonlySet<AgentId>,
  approvals: ReadonlySet<AgentId>,
): AgentState[] {
  return agents.map((agent) => {
    if (approvals.has(agent)) return { agent, status: 'awaiting-approval' }
    if (switching.has(agent)) return { agent, status: 'switching-segment' }
    if (working.has(agent)) return { agent, status: 'working' }
    const waitingOn = [...new Set(edges.filter(edge => edge.waiter === agent).map(edge => edge.blocker))]
    return waitingOn.length > 0
      ? { agent, status: 'waiting-for-agent', waitingOn }
      : { agent, status: 'idle' }
  })
}

/**
 * Whether a parent result may be delivered upstream. A parent waits for every
 * child result that is still unknown; only when all are known does the parent's
 * own result bubble up, carrying the child outcomes with it.
 * @param results - sub-job results, including unknown ones.
 * @param consumer - parent agent whose result is being gated.
 * @returns whether the parent result is ready and the known child results.
 */
export function bubbleResults(
  results: readonly JobResult[],
  consumer: AgentId,
): { ready: boolean; known: readonly JobResult[] } {
  const forConsumer = results.filter(result => result.consumer === consumer)
  const known = forConsumer.filter(result => result.known)
  return { ready: forConsumer.every(result => result.known), known }
}

/** Stable FNV-1a hash used for request fingerprints. */
function hash(text: string): string {
  let value = 2166136261
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i)
    value = Math.imul(value, 16777619)
  }
  return (value >>> 0).toString(16).padStart(8, '0')
}

/** Build a receipt from an unnamed request using its fingerprint as identity. */
function receiptFor(request: DeliveryRequest, key: string, fingerprint?: RequestFingerprint): DeliveryReceipt {
  return {
    key,
    fingerprint: fingerprint ?? fingerprintRequest(request),
    recipient: request.recipient,
    value: request.receiptValue,
  }
}
