/**
 * Log-only record payloads and auxiliary request vocabulary owned by the
 * Host side-chat plugin. Records stay outside the model-visible surface.
 * @module @deepseek-ai/dsh-side-chat/types
 */

import type { TokenUsage } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    /** Side-panel questions use a snapshot-scoped, no-tool auxiliary request. */
    'side': true
  }
}

/** One text-only message exactly as sent in a side-chat auxiliary request. */
export interface SideChatOutboundMessage {
  /** Model-visible role carried from the balanced snapshot. */
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  /** Verbatim text blocks sent for this message. */
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  /** Snapshot tool-result ids preserved on tool-role messages. */
  readonly toolResults?: readonly string[]
}

/** Exact model request recorded before one side-chat dispatch. */
export interface SideChatRequestRecord {
  /** Receiving Session id. */
  readonly sessionId: string
  /** Prepared provider route. */
  readonly provider: string
  /** Prepared model id. */
  readonly model: string
  /** Prepared reasoning effort, or an empty string when the route has none. */
  readonly reasoningEffort: string
  /** Effective output cap for this attempt. */
  readonly maxTokens: number
  /** Auxiliary request classification. */
  readonly purpose: 'side'
  /** Verbatim system prefix. */
  readonly system: string
  /** Verbatim outbound messages. */
  readonly messages: readonly SideChatOutboundMessage[]
}

/** UI-owned trace of one settled side-chat turn. */
export interface SideChatTraceRecord {
  /** Owning thread id. */
  readonly threadId: string
  /** Settled turn id. */
  readonly turnId: string
  /** Rendered trace text, never model-visible. */
  readonly trace: string
}

/** Token accounting from one side-chat response. */
export interface SideChatUsageRecord {
  /** Auxiliary request classification. */
  readonly kind: 'side'
  /** Receiving Session id. */
  readonly sessionId: string
  /** Route that produced the usage. */
  readonly provider: string
  /** Model that produced the usage. */
  readonly model: string
  /** Exact provider usage chunk. */
  readonly usage: TokenUsage
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Exact auxiliary request logged before a side-chat dispatch. */
    'plugin:side-chat/request': SideChatRequestRecord
    /** Log-only trace of one settled side-chat turn. */
    'plugin:side-chat/trace': SideChatTraceRecord
    /** Token accounting of one side-chat response. */
    'plugin:side-chat/usage': SideChatUsageRecord
  }
}
