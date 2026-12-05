import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  createMessage, createSystemMessage, createToolResultMessage, createUserMessage, ReasoningEffortId, ToolCallId,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { pluginRecordOf, Session, SessionId, type Session as SessionType } from '@deepseek-ai/dsh-session'
import { claimSideChat, recordSideChatOutcome, snapshotId } from '@deepseek-ai/dsh-side-chat-core'
import * as sideChat from '../src/index.ts'
import { probeSideChatVenue } from '../src/venue.ts'

const CONFIG = { timeoutMs: 1000, fallbackOutputCap: 512 }

type FixtureChunk = StreamChunk | { type: 'finish'; reason: { kind: 'future-reason' } }

interface HarnessOptions {
  readonly route?: boolean
  readonly headerConfig?: Record<string, unknown>
  readonly chunks?: readonly FixtureChunk[]
  readonly streams?: readonly (readonly FixtureChunk[])[]
  readonly onFirstChunk?: () => void
  readonly includeToolHistory?: boolean
  readonly includeSystem?: boolean
  readonly withoutTools?: boolean
}

interface Fixture {
  readonly ctx: Context
  readonly session: SessionType
  readonly agent: Agent
  readonly prepareCall: ReturnType<typeof vi.fn>
}

const TEXT_CHUNKS: readonly StreamChunk[] = [
  { type: 'text-delta', index: 0, text: 'answer' },
  { type: 'usage', usage: { inputTokens: 10, outputTokens: 3 } },
  { type: 'finish', reason: { kind: 'stop' } },
]

const TOOL_CHUNKS: readonly StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'tool-call' },
  { type: 'tool-call-delta', index: 0, id: ToolCallId('call-1'), name: 'grep', argumentsDelta: '{}' },
  { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('call-1'), name: 'grep', arguments: '{}' } },
  { type: 'finish', reason: { kind: 'tool-calls' } },
]

async function* streamOf(chunks: readonly FixtureChunk[], onFirstChunk?: () => void): AsyncIterable<FixtureChunk> {
  for (const chunk of chunks) {
    onFirstChunk?.()
    yield chunk
  }
}

async function harness(options: HarnessOptions = {}): Promise<Fixture> {
  const ctx = new Context()
  await ctx.plugin(CommandRuntime)
  const session = Session.create(SessionId('side-chat-test'))
  if (options.route !== false) {
    session.append('request/header', {
      header: {
        config: {
          provider: 'fixture',
          model: 'fixture-model',
          ...options.headerConfig === undefined
            ? { reasoningEffort: ReasoningEffortId('high'), maxTokens: 128 }
            : options.headerConfig,
        },
        ...options.withoutTools === true ? {} : { tools: [{ name: 'grep', description: 'search', parameters: {} }] },
      },
      reason: 'initial',
    })
  }
  if (options.includeSystem === true) {
    session.append('system/message', {
      turn: 1,
      step: 1,
      message: createSystemMessage('System prefix.'),
    }, { surfaceOp: 'append' })
  }
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: 'main question' }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  if (options.includeToolHistory === true) {
    const callId = ToolCallId('snapshot-call')
    session.append('assistant/message', {
      stream: [],
      turn: 1,
      step: 1,
      message: createMessage({
        role: 'assistant',
        content: [
          { type: 'text', text: 'checking' },
          { type: 'tool-call', id: callId, name: 'grep', arguments: '{}' },
        ],
        source: { kind: 'model', provider: 'fixture', model: 'fixture-model' },
      }),
    }, { surfaceOp: 'append' })
    session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId,
        content: [{ type: 'text', text: 'found' }],
        isError: false,
      }),
    }, { surfaceOp: 'append' })
  }

  const prepareCall = vi.fn(async (config: Record<string, unknown>) => {
    const index = prepareCall.mock.calls.length - 1
    const streams = options.streams ?? (options.chunks === undefined ? [TEXT_CHUNKS] : [options.chunks])
    const chunks = streams[index] ?? streams.at(-1) ?? []
    return {
      config: Object.freeze({ ...config }),
      stream: () => streamOf(chunks, options.onFirstChunk),
    }
  })
  ctx.provide('llm', { prepareCall } as never)
  await ctx.plugin(sideChat, CONFIG)
  const agent = {
    session,
    status: 'idle',
    options: {},
    reserveTurnAdmission: () => () => undefined,
  } as unknown as Agent
  return { ctx, session, agent, prepareCall }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function records(session: SessionType, type: string): readonly Record<string, unknown>[] {
  return session.snapshotEvents()
    .flatMap((event) => {
      const record = pluginRecordOf(event)
      return record?.type === type && isRecord(record.data) ? [record.data] : []
    })
}

function runCommand(fixture: Fixture, line: string, signal = new AbortController().signal) {
  return fixture.ctx.commands.execute(fixture.agent, line, [], signal)
}

async function runHandler(fixture: Fixture, rawInput: string, signal = new AbortController().signal) {
  const definition = fixture.ctx.commands.find(fixture.agent, 'side')
  if (definition === undefined) throw new Error('side command was not registered')
  return definition.handler({ agent: fixture.agent, rawInput, attachments: [], signal } as never)
}

describe('host side-chat plugin', () => {
  it('exports the four Loader fields without a default export', () => {
    expect(sideChat.name).toBe('side-chat')
    expect(sideChat.inject).toContain('commands')
    expect(sideChat.inject).toContain('llm')
    expect(sideChat.Config).toBeDefined()
    expect(typeof sideChat.apply).toBe('function')
    expect('default' in sideChat).toBe(false)
  })

  it('registers a text-only side command with a short description', async () => {
    const { ctx, agent } = await harness()
    const descriptor = ctx.commands.list(agent).find(command => command.name === 'side')
    expect(descriptor).toEqual({
      name: 'side',
      description: 'Ask a question without changing the main session',
      input: { hint: '<question>' },
    })
    expect(descriptor?.input).not.toHaveProperty('attachments')
  })

  it('rejects a group venue and leaves the draft unconsumed', async () => {
    const fixture = await harness()
    Reflect.set(fixture.ctx, 'groupChat', { view: () => ({ id: 'group' }) })
    const execution = await runCommand(fixture, '/side question?')
    expect(execution?.result).toEqual({ kind: 'error', text: 'Side chat is available only in private chats.' })
    expect(records(fixture.session, 'plugin:side-chat/request')).toHaveLength(0)
  })

  it('rejects attachments at the handler boundary', async () => {
    const fixture = await harness()
    const definition = fixture.ctx.commands.find(fixture.agent, 'side')
    if (definition === undefined) throw new Error('side command was not registered')
    const result = await definition.handler({
      agent: fixture.agent,
      rawInput: ' question?',
      attachments: [{}],
      signal: new AbortController().signal,
    } as never)
    expect(result).toEqual({ kind: 'error', text: 'Side chat does not accept attachments.' })
    expect(records(fixture.session, 'plugin:side-chat/request')).toHaveLength(0)
  })

  it('rejects an empty question', async () => {
    const fixture = await harness()
    const execution = await runCommand(fixture, '/side   ')
    expect(execution?.result).toEqual({ kind: 'error', text: 'Enter a question after /side.' })
  })

  it('rejects a Session with no request route', async () => {
    const fixture = await harness({ route: false })
    const execution = await runCommand(fixture, '/side question?')
    expect(execution?.result).toEqual({ kind: 'error', text: 'No model route is available yet; send a message first.' })
    expect(fixture.prepareCall).not.toHaveBeenCalled()
  })

  it('probes the optional group-chat service structurally', () => {
    expect(probeSideChatVenue({}, 'session')).toBe('private')
    expect(probeSideChatVenue({ groupChat: undefined }, 'session')).toBe('private')
    expect(probeSideChatVenue({ groupChat: 'not-a-service' }, 'session')).toBe('private')
    expect(probeSideChatVenue({ groupChat: {} }, 'session')).toBe('private')
    expect(probeSideChatVenue({ groupChat: { view: () => undefined } }, 'session')).toBe('private')
    expect(probeSideChatVenue({ groupChat: { view: () => null } }, 'session')).toBe('private')
    expect(probeSideChatVenue({ groupChat: { view: () => ({ id: 'group' }) } }, 'session')).toBe('group')
    expect(probeSideChatVenue({ groupChat: { view: () => 'view' } }, 'session')).toBe('group')
    expect(probeSideChatVenue({ groupChat: { view: () => { throw new Error('probe failed') } } }, 'session')).toBe('private')
  })

  it('dispatches one recorded no-tool request and settles an answered turn', async () => {
    const fixture = await harness()
    const execution = await runCommand(fixture, '/side why?')
    expect(execution?.result).toEqual({ kind: 'success', text: 'answer' })
    expect(fixture.prepareCall).toHaveBeenCalledOnce()
    expect(fixture.prepareCall.mock.calls[0]?.[0]).toMatchObject({
      provider: 'fixture',
      model: 'fixture-model',
      reasoningEffort: 'high',
      maxTokens: 128,
    })

    const request = records(fixture.session, 'plugin:side-chat/request')
    expect(request).toHaveLength(1)
    expect(request[0]).toMatchObject({
      provider: 'fixture',
      model: 'fixture-model',
      reasoningEffort: 'high',
      maxTokens: 128,
      sessionId: 'side-chat-test',
      purpose: 'side',
    })
    expect(Object.isFrozen(request[0])).toBe(true)
    const messages = request[0]?.messages as readonly { role: string; content: readonly { text: string }[] }[]
    expect(messages.map(message => [message.role, message.content[0]?.text])).toEqual([
      ['user', 'main question'],
      ['user', 'why?'],
    ])

    const trace = records(fixture.session, 'plugin:side-chat/trace')
    expect(trace).toHaveLength(1)
    expect(trace[0]).toMatchObject({ threadId: 'side-1', turnId: 'turn-1' })
    expect(trace[0]?.trace).toContain('Q: why?')
    expect(trace[0]?.trace).toContain('A: answer')

    const usage = records(fixture.session, 'plugin:side-chat/usage')
    expect(usage).toEqual([{
      kind: 'side',
      sessionId: 'side-chat-test',
      provider: 'fixture',
      model: 'fixture-model',
      usage: { inputTokens: 10, outputTokens: 3 },
    }])
  })

  it('carries balanced assistant and tool messages into the recorded request', async () => {
    const fixture = await harness({ includeToolHistory: true })
    const execution = await runCommand(fixture, '/side follow-up?')
    expect(execution?.result).toEqual({ kind: 'success', text: 'answer' })
    const messages = records(fixture.session, 'plugin:side-chat/request')[0]?.messages as readonly {
      role: string
      toolResults?: readonly string[]
    }[]
    expect(messages.map(message => message.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    expect(messages[2]?.toolResults).toEqual(['snapshot-call'])
  })

  it('copies the system prefix once and tolerates a header without tools', async () => {
    const fixture = await harness({ includeSystem: true, withoutTools: true })
    const execution = await runCommand(fixture, '/side system?')
    expect(execution?.result).toEqual({ kind: 'success', text: 'answer' })
    const request = records(fixture.session, 'plugin:side-chat/request')[0]
    expect(request?.system).toBe('System prefix.')
    const messages = request?.messages as readonly { role: string }[]
    expect(messages.some(message => message.role === 'system')).toBe(false)
  })

  it('ignores non-text content blocks while keeping text deltas', async () => {
    const fixture = await harness({ chunks: [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'answer' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'answer' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ] })
    const execution = await runCommand(fixture, '/side blocks?')
    expect(execution?.result).toEqual({ kind: 'success', text: 'answer' })
  })

  it('uses the configured fallback cap and empty effort when the header omits them', async () => {
    const fixture = await harness({ headerConfig: { provider: 'fixture', model: 'fixture-model' } })
    const execution = await runCommand(fixture, '/side why?')
    expect(execution?.result).toEqual({ kind: 'success', text: 'answer' })
    expect(records(fixture.session, 'plugin:side-chat/request')[0]).toMatchObject({
      reasoningEffort: '',
      maxTokens: CONFIG.fallbackOutputCap,
    })
  })

  it('retries a tool-call response once and records both dispatches', async () => {
    const fixture = await harness({ streams: [TOOL_CHUNKS, TEXT_CHUNKS] })
    const execution = await runCommand(fixture, '/side tool?')
    expect(execution?.result).toEqual({ kind: 'success', text: 'answer' })
    expect(fixture.prepareCall).toHaveBeenCalledTimes(2)
    expect(records(fixture.session, 'plugin:side-chat/request')).toHaveLength(2)
    expect(records(fixture.session, 'plugin:side-chat/trace')[0]?.trace).toContain('A: answer')
  })

  it('fails a turn after a second tool-call response', async () => {
    const fixture = await harness({ chunks: [...TOOL_CHUNKS, ...TOOL_CHUNKS] })
    const execution = await runCommand(fixture, '/side tool?')
    expect(execution?.result).toEqual({ kind: 'error', text: 'Side chat could not answer without calling a tool.' })
    expect(fixture.prepareCall).toHaveBeenCalledTimes(2)
    expect(records(fixture.session, 'plugin:side-chat/trace')[0]?.trace).toContain('Failed: tool call on attempt 2')
  })

  it('keeps partial text on an output-limit finish', async () => {
    const fixture = await harness({ chunks: [
      { type: 'text-delta', index: 0, text: 'partial' },
      { type: 'finish', reason: { kind: 'max-tokens' } },
    ] })
    const execution = await runCommand(fixture, '/side limit?')
    expect(execution?.result.kind).toBe('success')
    expect(execution?.result.text).toContain('partial')
    expect(records(fixture.session, 'plugin:side-chat/trace')[0]?.trace).toContain('Failed: output limit')
  })

  it('reports an empty output-limit finish without inventing text', async () => {
    const fixture = await harness({ chunks: [{ type: 'finish', reason: { kind: 'max-tokens' } }] })
    const execution = await runCommand(fixture, '/side limit?')
    expect(execution?.result).toEqual({
      kind: 'success',
      text: 'Side chat reached the output limit without text.',
    })
  })

  it('maps caller cancellation to a cancelled trace', async () => {
    const controller = new AbortController()
    const fixture = await harness({
      onFirstChunk: () => { controller.abort() },
    })
    const result = await runHandler(fixture, ' cancel?', controller.signal)
    expect(result).toEqual({ kind: 'error', text: 'Side chat was cancelled.' })
    expect(records(fixture.session, 'plugin:side-chat/trace')[0]?.trace).toContain('Cancelled.')
  })

  it('maps a provider error finish to a failed command result', async () => {
    const fixture = await harness({ chunks: [
      { type: 'finish', reason: { kind: 'error', failure: { code: 'PROVIDER_DOWN', message: 'provider down' } } },
    ] })
    const execution = await runCommand(fixture, '/side fail?')
    expect(execution?.result).toEqual({ kind: 'error', text: 'Side chat failed: provider down' })
    expect(records(fixture.session, 'plugin:side-chat/trace')).toHaveLength(0)
  })

  it('maps a stream without a finish reason to a failed command result', async () => {
    const fixture = await harness({ chunks: [{ type: 'text-delta', index: 0, text: 'partial' }] })
    const execution = await runCommand(fixture, '/side fail?')
    expect(execution?.result).toEqual({
      kind: 'error',
      text: 'Side chat failed: side chat stream ended without a finish reason',
    })
    expect(records(fixture.session, 'plugin:side-chat/trace')).toHaveLength(0)
  })

  it('maps an aborted finish reason to a cancelled trace', async () => {
    const fixture = await harness({ chunks: [
      { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'aborted' } } },
    ] })
    const result = await runHandler(fixture, ' cancel?')
    expect(result).toEqual({ kind: 'error', text: 'Side chat was cancelled.' })
    expect(records(fixture.session, 'plugin:side-chat/trace')[0]?.trace).toContain('Cancelled.')
  })

  it('reports an unsupported finish reason as failed', async () => {
    const fixture = await harness({ chunks: [
      { type: 'finish', reason: { kind: 'future-reason' } },
    ] })
    const execution = await runCommand(fixture, '/side future?')
    expect(execution?.result).toEqual({ kind: 'error', text: 'Side chat failed: unsupported finish reason.' })
  })

  it('reports a preparation rejection as failed', async () => {
    const fixture = await harness()
    fixture.prepareCall.mockRejectedValueOnce(new Error('no adapter'))
    const execution = await runCommand(fixture, '/side fail?')
    expect(execution?.result).toEqual({ kind: 'error', text: 'Side chat failed: no adapter' })
    expect(records(fixture.session, 'plugin:side-chat/request')).toHaveLength(0)
  })

  it('requires both configuration fields', async () => {
    for (const config of [{ timeoutMs: 1000 }, { fallbackOutputCap: 512 }, { timeoutMs: 0, fallbackOutputCap: 512 }]) {
      const ctx = new Context()
      await ctx.plugin(CommandRuntime)
      ctx.provide('llm', { prepareCall: vi.fn() } as never)
      await expect(ctx.plugin(sideChat, config as never)).rejects.toThrow()
    }
  })

  it('folds tool-history additions and assistant messages without tool calls', () => {
    const view = {
      id: 'session-1',
      requestHeader: () => undefined,
      deriveMessages: () => [createMessage({
        role: 'assistant',
        content: [{ type: 'text', text: 'plain' }],
        source: { kind: 'model', provider: 'fixture', model: 'fixture-model' },
      })],
      toolHistory: () => ({
        tools: [{ name: 'base' }],
        updates: [{ additions: [{ name: 'added' }] }],
      }),
    } as never
    const snapshot = sideChat.sideChatSnapshot(view, 10)
    expect(snapshot.toolHistory).toEqual(['base', 'added'])
    expect(snapshot.messages).toEqual([{ role: 'assistant', content: 'plain' }])
  })

  it('does not write a trace when the claimed thread has no pending turn', async () => {
    const fixture = await harness()
    const snap = {
      id: snapshotId('settled-snap'),
      sessionId: 'session-1',
      system: 'SYSTEM',
      route: {
        provider: 'fixture', model: 'fixture-model', effort: '', outputCap: 128,
        toolDeclarations: Object.freeze([]),
      },
      messages: Object.freeze([]),
      toolHistory: Object.freeze([]),
    }
    const claim = claimSideChat({ question: 'question', venue: 'private', attachments: 0 }, snap, [])
    if (claim.kind !== 'accepted') throw new Error('expected accepted claim')
    const settled = recordSideChatOutcome(claim.thread, { kind: 'answer', answer: 'prior' })

    const execution = await sideChat.executeSideChat(
      fixture.ctx, CONFIG, fixture.session, snap, settled, 'question', new AbortController().signal,
    )
    expect(execution.result).toEqual({ kind: 'success', text: 'answer' })
    expect(execution.thread).toBe(settled)
    expect(records(fixture.session, 'plugin:side-chat/trace')).toHaveLength(0)
  })

  it('uses a fallback tool-call id when a snapshot tool message has no result id', async () => {
    const fixture = await harness()
    const snap = {
      id: snapshotId('tool-snap'),
      sessionId: 'session-1',
      system: 'SYSTEM',
      route: {
        provider: 'fixture', model: 'fixture-model', effort: '', outputCap: 128,
        toolDeclarations: Object.freeze([]),
      },
      messages: Object.freeze([{ role: 'tool' as const, content: 'tool result' }]),
      toolHistory: Object.freeze([]),
    }
    const claim = claimSideChat({ question: 'question', venue: 'private', attachments: 0 }, snap, [])
    if (claim.kind !== 'accepted') throw new Error('expected accepted claim')

    const execution = await sideChat.executeSideChat(
      fixture.ctx, CONFIG, fixture.session, snap, claim.thread, 'question', new AbortController().signal,
    )
    expect(execution.result).toEqual({ kind: 'success', text: 'answer' })
    expect(records(fixture.session, 'plugin:side-chat/request')[0]?.messages).toEqual([
      { role: 'tool', content: [{ type: 'text', text: 'tool result' }] },
      { role: 'user', content: [{ type: 'text', text: 'question' }] },
    ])
  })

  it('uses the configured output cap when the prepared call omits maxTokens', async () => {
    const fixture = await harness({ headerConfig: { provider: 'fixture', model: 'fixture-model' } })
    fixture.prepareCall.mockResolvedValueOnce({
      config: Object.freeze({ provider: 'fixture', model: 'fixture-model' }),
      stream: () => streamOf(TEXT_CHUNKS),
    })
    const execution = await runCommand(fixture, '/side question?')
    expect(execution?.result).toEqual({ kind: 'success', text: 'answer' })
    expect(records(fixture.session, 'plugin:side-chat/request')[0]?.maxTokens).toBe(CONFIG.fallbackOutputCap)
  })

  it('reports a non-Error rejection as an unknown failure', async () => {
    const fixture = await harness()
    fixture.prepareCall.mockRejectedValueOnce('plain rejection')
    const execution = await runCommand(fixture, '/side fail?')
    expect(execution?.result).toEqual({ kind: 'error', text: 'Side chat failed: unknown failure' })
  })

  it('maps a snapshot system message and ignores reasoning chunks', async () => {
    const fixture = await harness({ chunks: [
      { type: 'reasoning-delta', index: 0, text: 'hidden' },
      { type: 'block-start', index: 1, blockType: 'text' },
      { type: 'text-delta', index: 1, text: 'answer' },
      { type: 'finish', reason: { kind: 'stop' } },
    ] })
    const snap = {
      id: snapshotId('system-snap'),
      sessionId: 'session-1',
      system: 'SYSTEM',
      route: {
        provider: 'fixture', model: 'fixture-model', effort: '', outputCap: 128,
        toolDeclarations: Object.freeze([]),
      },
      messages: Object.freeze([
        { role: 'system' as const, content: 'Snapshot system' },
      ]),
      toolHistory: Object.freeze([]),
    }
    const claim = claimSideChat({ question: 'question', venue: 'private', attachments: 0 }, snap, [])
    if (claim.kind !== 'accepted') throw new Error('expected accepted claim')

    const execution = await sideChat.executeSideChat(
      fixture.ctx, CONFIG, fixture.session, snap, claim.thread, 'question', new AbortController().signal,
    )
    expect(execution.result).toEqual({ kind: 'success', text: 'answer' })
    expect(records(fixture.session, 'plugin:side-chat/request')[0]?.messages).toEqual([
      { role: 'system', content: [{ type: 'text', text: 'Snapshot system' }] },
      { role: 'user', content: [{ type: 'text', text: 'question' }] },
    ])
  })
})
