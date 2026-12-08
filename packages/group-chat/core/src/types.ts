/**
 * Service-facing types and configuration for the group-chat Host service.
 * @module @deepseek-ai/dsh-group-chat-core/types
 */

/** Deployment-varying group-chat settings owned by `cordis.yml`. */
export interface GroupChatConfig {
  /** Maximum number of Bots woken in parallel for one room. */
  readonly maxConcurrentBots: number
  /** Milliseconds a Bot invocation may run before it times out. */
  readonly replyTimeoutMs: number
  /** Maximum number of ledger messages injected into Bot context. */
  readonly historyLimit: number
  /** Maximum reply-thread depth. */
  readonly threadDepth: number
  /** Default Bot handles used when a room is created without explicit members. */
  readonly defaultBotIds: string[]
  /** Default reply mode for new rooms. */
  readonly replyMode: 'admin' | 'everyone'
  /** Milliseconds of tool activity after which a working Bot keeps its speaking slot. */
  readonly workGraceMs: number
  /** Milliseconds to coalesce progress updates into one visible message. */
  readonly progressCoalesceMs: number
  /** Consecutive unchanged progress signatures before a delegation chain pauses. */
  readonly stallHardSignals: number
}

/** Defaults applied by the service when a field is absent. */
export const DEFAULT_GROUP_CHAT_CONFIG: GroupChatConfig = {
  maxConcurrentBots: 8,
  replyTimeoutMs: 240_000,
  historyLimit: 30,
  threadDepth: 4,
  defaultBotIds: [],
  replyMode: 'admin',
  workGraceMs: 15_000,
  progressCoalesceMs: 30_000,
  stallHardSignals: 3,
}
