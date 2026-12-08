/**
 * Durable group-chat Session events and the client projection key. Declaration
 * merging extends the shared event and projection maps; consumers read only the
 * current logical format.
 * @module @deepseek-ai/dsh-group-chat-core/events
 */

import type {
  BotInvocation, GroupDelegation, GroupMessage, GroupModelContext,
  GroupRelayAnchor, GroupRoomSnapshot,
} from '@deepseek-ai/dsh-group-chat-protocol'
import type { GroupChatView } from '@deepseek-ai/dsh-group-chat-protocol'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Complete room, member, Bot, and Bot-session registry after one mutation.
     * @param payload - whole post-change snapshot; replay never applies a delta.
     */
    'group/room': GroupRoomSnapshot
    /**
     * One durable group message with its resolved route and ledger locator.
     * @param payload - message record committed before any Bot invocation.
     */
    'group/message': GroupMessage
    /**
     * Exact model-visible context assembled for one Bot invocation.
     * @param payload - bounded history, thread, mentions, participants, persona.
     */
    'group/context': GroupModelContext
    /**
     * Whole current state of one Bot invocation.
     * @param payload - status transition or terminal settlement.
     */
    'group/invocation': BotInvocation
    /**
     * Stable handle returned by `group_relay`, marking one message-cell boundary.
     * @param payload - anchor record with its ledger `from` sequence.
     */
    'group/relay-anchor': GroupRelayAnchor
    /**
     * Lifecycle of one explicit Bot-to-Bot delegation.
     * @param payload - whole current delegation state keyed by call id.
     */
    'group/delegation': GroupDelegation
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Complete group-chat read model for one room Session. */
    groupChat: SessionProjectionSummaryExcluded<GroupChatView>
  }
}
