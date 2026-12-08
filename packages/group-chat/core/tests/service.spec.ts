import { describe, expect, it } from 'vitest'
import { foldGroupChat, initialGroupChatState } from '@deepseek-ai/dsh-group-chat-protocol'

describe('group chat core projection integration', () => {
  it('folds a room snapshot and message into one coherent read model', () => {
    const empty = initialGroupChatState()
    const room = {
      id: 'r1' as never,
      workspaceId: null,
      title: 'Team',
      visibility: 'private' as const,
      replyMode: 'admin' as const,
      adminId: 'chief' as never,
      defaultBotIds: [],
      notice: '',
      createdAt: 1,
      archivedAt: null,
    }
    const withRoom = foldGroupChat(empty, {
      type: 'group/room',
      data: { rooms: [room], members: [], bots: [], botSessions: [] },
    })
    expect(withRoom.rooms).toHaveLength(1)
    expect(withRoom.rooms[0]?.replyMode).toBe('admin')
  })
})
