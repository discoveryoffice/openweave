/**
 * Optional group-chat venue probe. The group-chat service is not a dependency
 * of this plugin: a structured Reflect probe keeps the seam optional and
 * treats every failure as a private venue.
 * @module @deepseek-ai/dsh-side-chat/venue
 */

/** Venue admitted by a side-chat claim. */
export type SideChatVenue = 'private' | 'group'

/**
 * Probe an optional group-chat service for one Session view.
 * @param ctx - Host context that may carry a `groupChat` service.
 * @param sessionId - id of the Session receiving the `/side` command.
 * @returns `group` only when a callable `view` returns a view; otherwise `private`.
 */
export function probeSideChatVenue(ctx: object, sessionId: string): SideChatVenue {
  try {
    const service: unknown = Reflect.get(ctx, 'groupChat')
    if (service === null || (typeof service !== 'object' && typeof service !== 'function')) return 'private'
    const view: unknown = Reflect.get(service, 'view')
    if (typeof view !== 'function') return 'private'
    const result: unknown = Reflect.apply(view, service, [sessionId])
    return result === null || result === undefined ? 'private' : 'group'
  } catch {
    // A broken optional service must not change the admitted venue.
    return 'private'
  }
}
