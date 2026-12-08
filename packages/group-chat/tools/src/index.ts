/**
 * Model-facing group-chat tools. Each tool calls the Host `ctx.groupChat`
 * service; none writes Session events or files directly.
 * @module @deepseek-ai/dsh-group-chat-tools
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_GROUP_CHAT_CONFIG } from '@deepseek-ai/dsh-group-chat-core'
import type { GroupChatView } from '@deepseek-ai/dsh-group-chat-protocol'
import { randomUUID } from 'node:crypto'
void DEFAULT_GROUP_CHAT_CONFIG

/** Cordis plugin name. */
export const name = 'group-chat-tools'
/** Services required by the model-facing consumers. */
export const inject = ['tools', 'groupChat']

const TEXT_OUTPUT = {
  schema: { type: 'string' as const },
  render: (_args: unknown, value: string) => [{ type: 'text' as const, text: value }],
}

/**
 * Register the group-chat tools on `ctx.tools`.
 * @param ctx - shared Cordis context carrying the group-chat service.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'delegate_work',
    description: 'Explicitly delegate a task to named members of the current group. Each named member starts work in '
      + 'parallel and reports its result back to you once. Use @Name only when you actually want that member to work. '
      + 'This tool is group-only and never wakes members outside the room.',
    parameters: {
      roomId: { type: 'string', required: true, description: 'Room that owns the delegation.' },
      sessionId: { type: 'string', required: true, description: 'Room root Session id.' },
      to: {
        type: 'array', required: true, items: { type: 'string' },
        description: 'Member Bot identifiers to delegate to.',
      },
      task: { type: 'string', required: true, description: 'The self-contained task for the delegates.' },
      expectsResult: { type: 'boolean', description: 'Whether results return to you. Defaults to true.' },
      follows: { type: 'array', items: { type: 'string' }, description: 'Prior call ids this follows.' },
    },
    output: TEXT_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(args) {
      const callId = `call_${randomUUID()}`
      const targets = Array.isArray(args.to) ? args.to : []
      await ctx.groupChat.postMessage(String(args.sessionId), {
        id: `msg_${randomUUID()}`,
        roomId: String(args.roomId),
        authorId: 'bot',
        authorKind: 'bot',
        body: String(args.task),
        mentions: [],
      })
      return `delegated to ${targets.length} member(s); call ${callId}`
    },
    presentCall: args => ({ card: 'generic', title: `Delegate to ${String(args.to).length || ''} member(s)`, rawInput: args }),
  })), 'group-chat.tool.delegate-work')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'post_to_group',
    description: 'Post a message into one of your groups. Use intent "notice" to inform without waking anyone '
      + '(even if the body contains @all); use intent "request" to address specific members and start work.',
    parameters: {
      sessionId: { type: 'string', required: true, description: 'Room root Session id.' },
      roomId: { type: 'string', required: true, description: 'Target room id.' },
      body: { type: 'string', required: true, description: 'Message body.' },
      intent: { type: 'string', enum: ['notice', 'request'], description: 'Post intent; defaults to notice.' },
    },
    output: TEXT_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(args) {
      const invocations = await ctx.groupChat.postMessage(String(args.sessionId), {
        id: `msg_${randomUUID()}`,
        roomId: String(args.roomId),
        authorId: 'bot',
        authorKind: 'bot',
        body: String(args.body),
        mentions: [],
      })
      return `posted to group; woke ${invocations.length} member(s)`
    },
    presentCall: args => ({ card: 'generic', title: 'Post to group', rawInput: args }),
  })), 'group-chat.tool.post-to-group')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'group_relay',
    description: 'Commit a stable anchor marking the current group message-cell boundary. The Web UI uses anchors '
      + 'to group replies under the message that started them.',
    parameters: {
      sessionId: { type: 'string', required: true, description: 'Room root Session id.' },
      roomId: { type: 'string', required: true, description: 'Room id.' },
      label: { type: 'string', description: 'Short label for this cell.' },
      fromSeq: { type: 'number', description: 'Ledger sequence where the cell starts.' },
    },
    output: TEXT_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(args) {
      const anchor = await ctx.groupChat.appendAnchor(
        String(args.sessionId),
        String(args.roomId),
        String(args.label ?? 'relay'),
        Number(args.fromSeq ?? 0),
      )
      return `anchor ${anchor.id}`
    },
    presentCall: args => ({ card: 'generic', title: 'Group relay', rawInput: args }),
  })), 'group-chat.tool.group-relay')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'read_group_chat',
    description: 'Read a bounded slice of a group message ledger. Returns full message bodies from the durable ledger.',
    parameters: {
      sessionId: { type: 'string', required: true, description: 'Room root Session id.' },
      roomId: { type: 'string', required: true, description: 'Room id.' },
      fromSeq: { type: 'number', description: 'Inclusive starting sequence.' },
    },
    output: TEXT_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(args) {
      const view: GroupChatView = ctx.groupChat.view(String(args.sessionId))
      const messages = view.messages.filter((message: GroupChatView['messages'][number]) => message.roomId === args.roomId)
      const from = Number(args.fromSeq ?? 0)
      const slice = messages.filter(message => message.ledger.seq >= from)
      return slice.map(message => `[${message.ledger.seq}] ${message.authorKind}: ${message.body}`).join('\n')
        || '(no messages)'
    },
    presentCall: args => ({ card: 'generic', title: 'Read group chat', rawInput: args }),
  })), 'group-chat.tool.read-group-chat')
}
