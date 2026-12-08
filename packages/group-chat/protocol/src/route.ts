/**
 * Pure three-way group message protocol.
 *
 * `visible` (legacy `note`) writes to the ledger with zero model wakes. `invite`
 * grants one speaking opportunity to a user-addressed member. `call` (legacy
 * `request`) is the only route that creates a Bot-to-Bot delegation edge, and
 * `result` settles a call back to its fixed caller. Bot-authored `@Name` body
 * text is display-only and never becomes a route recipient.
 * @module @deepseek-ai/dsh-group-chat-protocol/route
 */

import type { BotId, CallId, ParticipantId, WorkId } from './brand.ts'
import type {
  BotIdentity, GroupMember, GroupRoute, GroupRouteKind,
} from './types.ts'

/** Stable machine-readable route kinds. */
export const GROUP_ROUTE_KINDS: readonly GroupRouteKind[] = Object.freeze([
  'visible', 'invite', 'call', 'result',
])

/**
 * Remove duplicate and empty identifiers while preserving order.
 * @param ids - candidate identifiers.
 * @returns unique non-empty identifiers.
 */
function uniqueIds(ids: readonly string[]): readonly string[] {
  return [...new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id !== '') : [])]
}

/**
 * Build a zero-wake visible route.
 * @returns a visible route with no recipients.
 */
export function roomVisible(): GroupRoute {
  return { kind: 'visible', to: [], from: '' as ParticipantId }
}

/**
 * Build a zero-wake invite-free route for a Bot-authored message.
 * @deprecated use {@link roomVisible}; `note` is a wire-level compatibility alias.
 * @returns a visible route with no recipients.
 */
export function roomNote(): GroupRoute {
  return roomVisible()
}

/**
 * Build an invite route for one or more speaking opportunities.
 * @param from - participant that authored the route.
 * @param ids - Bot identifiers invited to speak.
 * @param options - optional ordering and reason metadata.
 * @returns the invite route.
 */
export function roomInvite(
  from: ParticipantId,
  ids: readonly BotId[],
  options: { readonly ordered?: boolean; readonly reason?: string } = {},
): GroupRoute {
  return {
    kind: 'invite',
    to: uniqueIds(ids) as readonly BotId[],
    from,
    ...(options.ordered === true ? { ordered: true } : {}),
    ...(options.reason === undefined ? {} : { reason: options.reason }),
  }
}

/**
 * Build an explicit Bot-to-Bot call route.
 * @param from - participant that authored the route.
 * @param ids - Bot identifiers to delegate to.
 * @param options - delegation metadata.
 * @returns the call route.
 */
export function roomCall(
  from: ParticipantId,
  ids: readonly BotId[],
  options: {
    readonly expectsResult?: boolean
    readonly follows?: readonly CallId[]
    readonly callId?: CallId
    readonly parentWorkId?: WorkId
  } = {},
): GroupRoute {
  return {
    kind: 'call',
    to: uniqueIds(ids) as readonly BotId[],
    from,
    ...(options.expectsResult === false ? {} : { expectsResult: true }),
    ...(options.follows === undefined ? {} : { follows: options.follows }),
    ...(options.callId === undefined ? {} : { callId: options.callId }),
    ...(options.parentWorkId === undefined ? {} : { parentWorkId: options.parentWorkId }),
  }
}

/**
 * Build a result route settling one call back to its fixed caller.
 * @param from - Bot that produced the result.
 * @param caller - fixed caller Bot.
 * @param callId - call being settled.
 * @returns the result route.
 */
export function roomResult(from: ParticipantId, caller: BotId, callId?: CallId): GroupRoute {
  return {
    kind: 'result',
    to: [caller],
    from,
    ...(callId === undefined ? {} : { resultOf: { caller, callId } }),
  }
}

/**
 * Test whether a route is a zero-wake visible route.
 * @param route - route to inspect.
 * @returns true for visible routes, including an absent route.
 */
export function isVisibleRoute(route: GroupRoute | undefined | null): boolean {
  return route === undefined || route === null || route.kind === 'visible' || route.kind === 'note'
}

/**
 * Test whether a route invites speakers.
 * @param route - route to inspect.
 * @returns true for invite routes.
 */
export function isInviteRoute(route: GroupRoute | undefined | null): boolean {
  return route?.kind === 'invite'
}

/**
 * Test whether a route creates a delegation edge.
 * @param route - route to inspect.
 * @returns true for call and legacy request routes.
 */
export function isCallRoute(route: GroupRoute | undefined | null): boolean {
  return route?.kind === 'call' || route?.kind === 'request'
}

/**
 * Test whether a route settles a call.
 * @param route - route to inspect.
 * @returns true for result routes.
 */
export function isResultRoute(route: GroupRoute | undefined | null): boolean {
  return route?.kind === 'result'
}

/**
 * Resolve explicit envelope recipients, excluding the sender and non-members.
 * @param route - route to resolve; visible routes always resolve to empty.
 * @param members - room membership snapshot.
 * @param senderId - participant that authored the route.
 * @returns addressed members in route order.
 */
export function addressedMembers(
  route: GroupRoute | undefined | null,
  members: readonly GroupMember[],
  senderId: ParticipantId,
): readonly GroupMember[] {
  if (route === undefined || route === null || isVisibleRoute(route) || !Array.isArray(route.to)) return []
  if (!['invite', 'call', 'request', 'result'].includes(route.kind)) return []
  const byId = new Map<string, GroupMember>(members.map(member => [member.id, member]))
  return uniqueIds(route.to)
    .filter(id => id !== senderId && byId.has(id))
    .map(id => byId.get(id))
    .filter((member): member is GroupMember => member !== undefined)
}

/**
 * Resolve explicit Bot-to-Bot delegation targets only.
 * @param route - route to resolve.
 * @param members - room membership snapshot.
 * @param senderId - participant that authored the route.
 * @returns callees; never inferred from message body text.
 */
export function explicitCallees(
  route: GroupRoute | undefined | null,
  members: readonly GroupMember[],
  senderId: ParticipantId,
): readonly GroupMember[] {
  if (!isCallRoute(route)) return []
  return addressedMembers(route, members, senderId)
}

/**
 * Strict zero-echo replacement for legacy `newCallees`.
 * @param route - route to resolve.
 * @param speakers - candidate Bot identifiers.
 * @returns candidates named by an explicit call route only.
 */
export function newCallees(
  route: GroupRoute | undefined | null,
  speakers: readonly (BotId | string)[] = [],
): readonly (BotId | string)[] {
  if (!isCallRoute(route) || route === undefined || route === null) return []
  const allowed = new Set<string>(uniqueIds(route.to))
  return speakers.filter(member => member !== undefined && allowed.has(String(member)))
}

/** Input to {@link resolveUserInvite}. */
export interface ResolveUserInviteInput {
  readonly members: readonly BotIdentity[]
  readonly adminId: BotId | null
  readonly mode: 'admin' | 'everyone'
  readonly senderId: ParticipantId
  readonly mentions: { readonly all: boolean; readonly found: readonly BotId[] }
}

/**
 * Decide who a user message invites to speak.
 * @param input - room mode, members, and resolved mentions.
 * @returns an invite route for the addressed members.
 */
export function resolveUserInvite(input: ResolveUserInviteInput): GroupRoute {
  const { members, adminId, mode, senderId, mentions } = input
  const admin = adminId === null ? undefined : members.find(bot => bot.id === adminId)
  const found = mentions.found.filter(Boolean)

  if (found.length > 0 && mentions.all !== true) {
    return roomInvite(senderId, found, { reason: 'user_mention' })
  }

  if (mentions.all !== true && mode === 'admin' && admin !== undefined) {
    return roomInvite(senderId, [admin.id], { reason: 'user_admin' })
  }

  const orderedMembers = admin === undefined
    ? [...members]
    : [admin, ...members.filter(bot => bot.id !== admin.id)]
  return roomInvite(
    senderId,
    orderedMembers.map(bot => bot.id),
    {
      ordered: mentions.all !== true && orderedMembers.length > 1,
      reason: mentions.all === true ? 'user_all' : 'user_everyone',
    },
  )
}

/** Input to {@link classifyBotGroupSpeech}. */
export interface ClassifyBotGroupSpeechInput {
  readonly resultRef?: string | null
  readonly activeCallId?: CallId | null
  readonly askedBy?: BotId | null
}

/**
 * Classify a Bot reply inside a group turn under the three-way protocol.
 * @param input - settlement context of the active turn.
 * @param author - Bot that authored the reply.
 * @returns visible for display-only or invite answers, result for open calls.
 */
export function classifyBotGroupSpeech(
  input: ClassifyBotGroupSpeechInput,
  author: ParticipantId,
): GroupRoute {
  if (input.resultRef) return roomVisible()
  if (input.activeCallId && input.askedBy) {
    return roomResult(author, input.askedBy, input.activeCallId)
  }
  if (input.askedBy) return roomResult(author, input.askedBy)
  return roomVisible()
}

/**
 * Directed wait-cycle check for group Bot-to-Bot delegations.
 * @param edges - directed edges from work id to the work ids it waits on.
 * @param callerWorkId - work that would hold the new wait.
 * @param targetWorkId - work the caller would wait on.
 * @returns true when adding the edge would form a cycle.
 */
export function waitsOnWork(
  edges: ReadonlyMap<string, readonly string[]>,
  callerWorkId: string,
  targetWorkId: string,
): boolean {
  if (!callerWorkId || !targetWorkId) return false
  if (callerWorkId === targetWorkId) return true
  const seen = new Set<string>([targetWorkId])
  const queue: string[] = [targetWorkId]
  while (queue.length > 0) {
    const current = queue.shift()
    if (current === undefined) continue
    for (const next of edges.get(current) ?? []) {
      if (next === callerWorkId) return true
      if (!seen.has(next)) {
        seen.add(next)
        queue.push(next)
      }
    }
  }
  return false
}
