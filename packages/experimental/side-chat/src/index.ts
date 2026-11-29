/**
 * Host half of side-chat: a `/side` command that claims a private, text-only
 * question, dispatches one snapshot-scoped no-tool auxiliary model request,
 * and keeps log-only traces. Threads are in memory here; a product Host owns
 * durable side-panel storage.
 * @module @deepseek-ai/dsh-side-chat
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { ClaimRejectionReason, SideChatThread } from '@deepseek-ai/dsh-side-chat-core'
import { claimSideChat } from '@deepseek-ai/dsh-side-chat-core'
import type { Config } from './config.ts'
import { executeSideChat } from './driver.ts'
import { sideChatSnapshot } from './snapshot.ts'
import { probeSideChatVenue } from './venue.ts'

export * from './config.ts'
export { executeSideChat, SIDE_CHAT_TIMEOUT_CODE } from './driver.ts'
export { routeFromHeader, sideChatSnapshot } from './snapshot.ts'
export * from './types.ts'
export { probeSideChatVenue } from './venue.ts'

/** Cordis function-plugin name. */
export const name = 'side-chat'
/** Commands registry and LLM service consumed by the Host driver. */
export const inject = ['commands', 'llm']

/** Human-readable reason for each rejected claim; the draft stays in the composer. */
const REJECTION_TEXT: Readonly<Record<ClaimRejectionReason, string>> = {
  'group-venue': 'Side chat is available only in private chats.',
  attachments: 'Side chat does not accept attachments.',
  'empty-question': 'Enter a question after /side.',
  'missing-route': 'No model route is available yet; send a message first.',
}

/**
 * Register the `/side` command and its in-memory thread map.
 * @param ctx - Host context carrying `commands` and `llm`.
 * @param config - validated execution controls.
 */
export function apply(ctx: Context, config: Config): void {
  const threads = new Map<string, SideChatThread>()
  ctx.effect(() => ctx.commands.register({
    name: 'side',
    description: 'Ask a question without changing the main session',
    input: { hint: '<question>' },
    handler: async (invocation: CommandInvocation): Promise<CommandResult> => {
      const session = invocation.agent.session
      const venue = probeSideChatVenue(ctx, session.id)
      const snapshot = sideChatSnapshot(session, config.fallbackOutputCap)
      const claim = claimSideChat({
        question: invocation.rawInput,
        venue,
        attachments: invocation.attachments.length,
      }, snapshot, [...threads.values()])
      if (claim.kind === 'rejected') return { kind: 'error', text: REJECTION_TEXT[claim.reason] }

      const key = `${session.id}:${claim.thread.id}`
      const execution = await executeSideChat(
        ctx, config, session, snapshot, claim.thread, invocation.rawInput.trim(), invocation.signal,
      )
      threads.set(key, execution.thread)
      return execution.result
    },
  }), 'side-chat: /side')
}
