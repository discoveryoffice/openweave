// @vitest-environment jsdom
/** `run_code` toolview acceptance: sub-calls come from the projection, not the call record. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useDisclosure } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/use-disclosure.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PtcDispatchCallView } from '@deepseek-ai/dsh-tool-executor-ptc/client'
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-chat/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '@deepseek-ai/dsh-client-ui-conversation/src/client/locales.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { RunCodeRow, runCodeToolview } from '../src/client/tool/toolviews/run-code-row.tsx'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh)
const ARGS = JSON.stringify({ code: 'return 1', description: 'Compute' })

const running: PtcDispatchCallView = {
  subCallId: 'run_1:ptc:1', parentCallId: 'run_1', name: 'read',
  arguments: '{"path":"a.txt"}', state: 'running', output: '',
}
const settled: PtcDispatchCallView = {
  subCallId: 'run_1:ptc:2', parentCallId: 'run_1', name: 'grep',
  arguments: '{"pattern":"todo"}', state: 'ok', output: 'a.txt:1',
}
const failed: PtcDispatchCallView = {
  subCallId: 'run_1:ptc:3', parentCallId: 'run_1', name: 'bash',
  arguments: '{"command":"false"}', state: 'error', output: 'boom',
  error: { name: 'ToolCallError', code: 'FAILED', reason: 'denied' },
}

function props(calls: readonly PtcDispatchCallView[] | undefined): Parameters<typeof RunCodeRow>[0] {
  const block: ToolCallBlock = {
    phase: 'start', args: PartialArguments.fromText(ARGS), callId: 'run_1', name: 'run_code',
    argsRaw: ARGS, turn: 1, step: 1, time: 1_000, subCalls: [],
  }
  return {
    useDisclosure, callId: 'run_1', toolName: 'run_code', phase: 'start', block,
    openFile: vi.fn(), loadImage: vi.fn(async () => ''),
    sessionId: 's1', useSession: vi.fn(), useSessions: () => undefined,
    useProjection: (_key: string, select: (value: unknown) => unknown) =>
      select(calls === undefined ? undefined : { byRoot: { run_1: calls } }),
    t,
  } as Parameters<typeof RunCodeRow>[0]
}

describe('RunCodeRow', () => {
  it('shows the projected sub-calls and their settlement in the expanded body', () => {
    render(<RunCodeRow {...props([running, settled, failed])} />)
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByText('read')).toBeTruthy()
    expect(screen.getByText('grep')).toBeTruthy()
    expect(screen.getByText('bash')).toBeTruthy()
    expect(screen.getByText('denied')).toBeTruthy()
    expect(screen.getByText('a.txt:1')).toBeTruthy()
  })

  it('renders the ordinary program row when no dispatch was logged', () => {
    const view = render(<RunCodeRow {...props(undefined)} />)
    expect(screen.getByText('Compute')).toBeTruthy()
    expect(screen.queryByText('read')).toBeNull()
    expect(view.container.querySelector('[data-state="running"]')).not.toBeNull()
  })

  it('registers the projection-backed view under the run_code key', () => {
    let key: string | undefined
    runCodeToolview.apply({
      slots: {
        inject: (_name: string, callback: () => () => void) => callback(),
        register: (declared: { key?: string }) => {
          key = declared.key
          return () => undefined
        },
      },
    } as never)
    expect(key).toBe('run_code')
  })
})
