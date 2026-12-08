import { describe, expect, it } from 'vitest'
import {
  addressedMembers, botId, classifyBotGroupSpeech, explicitCallees, foldGroupChat,
  initialGroupChatState, isCallRoute, isInviteRoute, isResultRoute, isVisibleRoute,
  mentionSpans, newCallees, participantId, resolveUserInvite, roomCall, roomId,
  roomInvite, roomResult, roomVisible, waitsOnWork,
} from '@deepseek-ai/dsh-group-chat-protocol'
import type { BotIdentity, GroupMember, MessageKind, ParticipantId } from '@deepseek-ai/dsh-group-chat-protocol'

const alice = botId('alice')
const bob = botId('bob')
const carol = botId('carol')
const admin = botId('chief')
const sender = participantId('user')

function member(id: string): GroupMember {
  return {
    id: id as GroupMember['id'], roomId: roomId('r1'), kind: 'bot',
    handle: id, displayName: id, status: 'online', createdAt: 0,
  }
}

function identity(id: string): BotIdentity {
  return {
    id: botId(id), roomId: roomId('r1'), handle: id, displayName: id,
    presetId: 'standard', persona: 'helper', avatarRef: null, capabilities: [], createdAt: 0,
  }
}

describe('three-way routes', () => {
  it('visible routes address nobody and report no wake', () => {
    const route = roomVisible()
    expect(isVisibleRoute(route)).toBe(true)
    expect(isVisibleRoute(undefined)).toBe(true)
    expect(isInviteRoute(route)).toBe(false)
    expect(isCallRoute(route)).toBe(false)
    expect(addressedMembers(route, [member('alice')], sender)).toEqual([])
  })

  it('invite routes resolve explicit recipients only', () => {
    const route = roomInvite(sender, [alice, bob, alice], { ordered: true, reason: 'user_mention' })
    expect(isInviteRoute(route)).toBe(true)
    expect(route.to).toEqual([alice, bob])
    expect(route.ordered).toBe(true)
    expect(addressedMembers(route, [member('alice'), member('bob'), member('carol')], sender).map(m => m.id))
      .toEqual(['alice', 'bob'])
  })

  it('call routes are the only edges that create delegations', () => {
    const route = roomCall(sender, [alice, bob])
    expect(isCallRoute(route)).toBe(true)
    expect(route.expectsResult).toBe(true)
    expect(explicitCallees(route, [member('alice'), member('bob')], sender).map(m => m.id)).toEqual(['alice', 'bob'])
    expect(newCallees(route, [alice, bob, carol])).toEqual([alice, bob])
    expect(explicitCallees(roomInvite(sender, [alice]), [member('alice')], sender)).toEqual([])
    expect(newCallees(roomVisible(), [alice])).toEqual([])
  })

  it('a visible route never infers callees from body text', () => {
    const route = roomVisible()
    expect(newCallees(route, [alice])).toEqual([])
    expect(explicitCallees(route, [member('alice')], sender)).toEqual([])
  })

  it('result routes settle a fixed caller', () => {
    const route = roomResult(sender as ParticipantId, alice)
    expect(isResultRoute(route)).toBe(true)
    expect(route.to).toEqual([alice])
  })

  it('classifies a Bot reply under the three-way protocol', () => {
    const author = participantId('alice')
    expect(classifyBotGroupSpeech({ resultRef: 'G1' }, author).kind).toBe('visible')
    expect(classifyBotGroupSpeech({ activeCallId: 'c1' as never, askedBy: alice }, author).kind).toBe('result')
    expect(classifyBotGroupSpeech({ askedBy: alice }, author).kind).toBe('result')
    expect(classifyBotGroupSpeech({}, author).kind).toBe('visible')
  })
})

describe('user invite resolution', () => {
  const members = [identity('alice'), identity('bob'), identity('chief')]

  it('invites only the admin when nobody is addressed', () => {
    const route = resolveUserInvite({
      members, adminId: admin, mode: 'admin', senderId: sender,
      mentions: { all: false, found: [] },
    })
    expect(route.to).toEqual([admin])
    expect(route.reason).toBe('user_admin')
  })

  it('invites named members in parallel', () => {
    const route = resolveUserInvite({
      members, adminId: admin, mode: 'admin', senderId: sender,
      mentions: { all: false, found: [alice, bob] },
    })
    expect(route.to).toEqual([alice, bob])
    expect(route.ordered).toBeUndefined()
    expect(route.reason).toBe('user_mention')
  })

  it('invites everyone in admin-first order for @all', () => {
    const route = resolveUserInvite({
      members, adminId: admin, mode: 'everyone', senderId: sender,
      mentions: { all: true, found: [] },
    })
    expect(route.to).toEqual([admin, alice, bob])
    expect(route.ordered).toBeUndefined()
    expect(route.reason).toBe('user_all')
  })

  it('orders ordinary everyone-mode rounds', () => {
    const route = resolveUserInvite({
      members, adminId: admin, mode: 'everyone', senderId: sender,
      mentions: { all: false, found: [] },
    })
    expect(route.ordered).toBe(true)
  })
})

describe('mentions', () => {
  const bots = [
    { name: 'MiniMax', id: alice },
    { name: '新 Bot 2', id: bob },
    { name: 'Chief', id: admin },
  ]

  it('matches longest names first and case-insensitively', () => {
    const spans = mentionSpans('@minimax and @新 Bot 2', bots)
    expect(spans.map(span => span.botId)).toEqual([alice, bob])
  })

  it('resolves all-words without naming a Bot', () => {
    const spans = mentionSpans('@all @everyone @所有人 @全体', bots)
    expect(spans).toHaveLength(4)
    expect(spans.every(span => span.all)).toBe(true)
  })

  it('skips code blocks, inline code, links, addresses, and paths', () => {
    expect(mentionSpans('`@MiniMax`', bots)).toEqual([])
    expect(mentionSpans('```\n@MiniMax\n```', bots)).toEqual([])
    expect(mentionSpans('[label](url "@MiniMax")', bots)).toEqual([])
    expect(mentionSpans('a@MiniMax', bots)).toEqual([])
    expect(mentionSpans('@docs/guide.md', bots)).toEqual([])
  })

  it('treats a conversation reference as a reference, not a call', () => {
    const spans = mentionSpans('@Chief @notes', bots, { references: ['notes'] })
    expect(spans.map(span => span.botId)).toEqual([admin])
  })
})

describe('wait graph', () => {
  it('detects direct, transitive, and self cycles', () => {
    const edges = new Map<string, readonly string[]>([
      ['a', ['b']], ['b', ['c']], ['c', ['a']],
    ])
    expect(waitsOnWork(edges, 'a', 'b')).toBe(true)
    expect(waitsOnWork(edges, 'a', 'c')).toBe(true)
    expect(waitsOnWork(edges, 'a', 'a')).toBe(true)
    expect(waitsOnWork(edges, 'a', 'd')).toBe(false)
  })
})

describe('groupChat projection', () => {
  it('folds room snapshots as whole replacements', () => {
    const state = initialGroupChatState()
    const next = foldGroupChat(state, {
      type: 'group/room',
      data: { rooms: [], members: [member('alice')], bots: [identity('alice')], botSessions: [] },
    })
    expect(next.members).toHaveLength(1)
    expect(next.bots).toHaveLength(1)
    expect(state.members).toHaveLength(0)
  })

  it('upserts messages by id and preserves immutability', () => {
    const base = initialGroupChatState()
    const message = {
      id: 'm1' as never, roomId: roomId('r1'), authorId: sender,
      authorKind: 'user' as MessageKind, body: 'hi', mentions: [], replyTo: null,
      threadId: null, route: roomVisible(), ledger: { book: 'group:r1', seq: 1 }, createdAt: 1,
    }
    const once = foldGroupChat(base, { type: 'group/message', data: message })
    const twice = foldGroupChat(once, { type: 'group/message', data: { ...message, body: 'edited' } })
    expect(twice.messages).toHaveLength(1)
    expect(twice.messages[0]?.body).toBe('edited')
    expect(once.messages[0]?.body).toBe('hi')
    expect(base.messages).toHaveLength(0)
  })
})
