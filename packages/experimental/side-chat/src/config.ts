/**
 * Required Host configuration for side-chat auxiliary requests. Both limits
 * are caller-supplied; the plugin has no hidden defaults for either field.
 * @module @deepseek-ai/dsh-side-chat/config
 */

import z from '@deepseek-ai/schemastery'

/** Host-owned execution controls for side-chat requests. */
export interface Config {
  /** End-to-end deadline for one side-chat attempt, in milliseconds. */
  readonly timeoutMs: number
  /** Output cap used when the logged request header has no `maxTokens`. */
  readonly fallbackOutputCap: number
}

/** Loader schema with no library defaults. */
export const Config: z<Config> = z.object({
  timeoutMs: z.number().step(1).min(1).required(),
  fallbackOutputCap: z.number().step(1).min(1).required(),
})
