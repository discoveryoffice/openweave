/**
 * Immutable Session snapshot construction for side-chat claims. The system
 * prefix lives in `ChatSnapshot.system`; other derived messages become compact
 * text-only snapshot messages so the core can balance them.
 * @module @deepseek-ai/dsh-side-chat/snapshot
 */

import type { Message, TextBlock, ToolCallBlock, ToolHistory } from '@deepseek-ai/dsh-llm'
import type { EpochHeader } from '@deepseek-ai/dsh-session/types'
import {
  snapshotId, type ChatSnapshot, type SideChatRoute, type SnapshotMessage,
} from '@deepseek-ai/dsh-side-chat-core'

/** The Session reads needed for one side-chat snapshot. */
export interface SideChatSessionView {
  /** Source Session id. */
  readonly id: string
  /** Latest folded request header, absent before the first model run. */
  requestHeader(): EpochHeader | undefined
  /** Committed model-visible messages. */
  deriveMessages(): readonly Message[]
  /** Folded tool declarations and updates. */
  toolHistory(): ToolHistory
}

/**
 * Build a side-chat route from the logged request header.
 * @param header - latest folded request header.
 * @param fallbackOutputCap - configured cap used when the header has none.
 * @returns the route copied into the auxiliary request.
 */
export function routeFromHeader(header: EpochHeader, fallbackOutputCap: number): SideChatRoute {
  return {
    provider: header.config.provider,
    model: header.config.model,
    effort: header.config.reasoningEffort ?? '',
    outputCap: header.config.maxTokens ?? fallbackOutputCap,
    toolDeclarations: (header.tools ?? []).map(tool => tool.name),
  }
}

/** Derived messages that fit the core's role vocabulary. */
type SnapshotRoleMessage = Extract<Message, { readonly role: 'system' | 'user' | 'assistant' | 'tool' }>

/**
 * Render one committed message as a compact snapshot message.
 * @param message - derived Session message with a snapshot-compatible role.
 * @returns text and tool ids needed by the core's balance check.
 */
function snapshotMessageOf(message: SnapshotRoleMessage): SnapshotMessage {
  const content = message.content
    .filter((block): block is TextBlock => block.type === 'text')
    .map(block => block.text)
    .join('')
  if (message.role === 'assistant') {
    const calls = message.content
      .filter((block): block is ToolCallBlock => block.type === 'tool-call')
      .map(block => block.id)
    return calls.length === 0
      ? { role: 'assistant', content }
      : { role: 'assistant', content, toolCalls: calls }
  }
  if (message.role === 'tool') return { role: 'tool', content, toolResults: [message.toolCallId] }
  return { role: message.role, content }
}

/**
 * Take one immutable snapshot of a Session for a side-chat claim.
 * @param session - receiving Session.
 * @param fallbackOutputCap - configured cap used when the logged route has none.
 * @returns a snapshot whose route is absent when no request header exists.
 */
export function sideChatSnapshot(session: SideChatSessionView, fallbackOutputCap: number): ChatSnapshot {
  const header = session.requestHeader()
  const derived = session.deriveMessages()
  const system = derived.find(message => message.role === 'system')
  const toolHistory = session.toolHistory()
  return {
    id: snapshotId(session.id),
    sessionId: session.id,
    system: system === undefined
      ? ''
      : system.content.filter((block): block is TextBlock => block.type === 'text').map(block => block.text).join(''),
    route: header === undefined ? undefined : routeFromHeader(header, fallbackOutputCap),
    messages: derived
      .filter((message): message is SnapshotRoleMessage =>
        message.role === 'user' || message.role === 'assistant' || message.role === 'tool')
      .map(snapshotMessageOf),
    toolHistory: [
      ...toolHistory.tools.map(tool => tool.name),
      ...toolHistory.updates.flatMap(update => update.additions.map(tool => tool.name)),
    ],
  }
}
