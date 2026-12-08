/**
 * Driver for the `groupChat` projection. The fold itself lives in the pure
 * protocol package; this definition adapts it to the Session projection seam
 * with a concrete `init`, `apply`, and client view.
 * @module @deepseek-ai/dsh-group-chat-core/projection
 */

import type { SessionEvent, SessionHeader, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import {
  foldGroupChat, groupChatStateSchema, initialGroupChatState,
} from '@deepseek-ai/dsh-group-chat-protocol'
import type { GroupChatFoldEvent } from '@deepseek-ai/dsh-group-chat-protocol'
import type { GroupChatView } from '@deepseek-ai/dsh-group-chat-protocol'

/** Maximum number of retained messages, invocations, and anchors per Session. */
const RETAIN_LIMIT = 500

function isGroupEvent(event: SessionEvent): event is SessionEvent & GroupChatFoldEvent {
  return event.type === 'group/room'
    || event.type === 'group/message'
    || event.type === 'group/context'
    || event.type === 'group/invocation'
    || event.type === 'group/relay-anchor'
    || event.type === 'group/delegation'
}

type GroupChatProjection = Omit<ProjectionDefinition<'groupChat', GroupChatView>, 'wire'> & {
  readonly wire: NonNullable<ProjectionDefinition<'groupChat', GroupChatView>['wire']>
}

/** Projection unit for the group-chat read model. */
export const groupChatProjectionDefinition: GroupChatProjection = {
  key: 'groupChat',
  stateVersion: 1,
  stateSchema: groupChatStateSchema,
  init(_header: SessionHeader, _inheritedEventCount: SessionLogOffset): GroupChatView {
    return initialGroupChatState()
  },
  apply(state: GroupChatView, event: SessionEvent): GroupChatView {
    if (!isGroupEvent(event)) return state
    return foldGroupChat(state, event, RETAIN_LIMIT)
  },
  wire: {
    viewSchema: groupChatStateSchema,
    summary: false,
    view(state: GroupChatView): GroupChatView {
      return state
    },
  },
}
