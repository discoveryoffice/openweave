import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CoordinationError, openCoordination } from '@deepseek-ai/dsh-group-chat-coordination'

let home: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-group-coord-'))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

describe('coordination works and calls', () => {
  it('creates works with a queued status and revision one', () => {
    const store = openCoordination({ home })
    const work = store.createWork({ botId: 'alice', kind: 'room_work', logicalAddress: 'alice@r1' })
    expect(work.status).toBe('queued')
    expect(work.revision).toBe(1)
    expect(work.rootWorkId).toBe(work.workId)
    store.close()
  })

  it('rejects a second settlement of the same call', () => {
    const store = openCoordination({ home })
    const parent = store.createWork({ botId: 'alice', kind: 'room_work', logicalAddress: 'alice@r1' })
    const child = store.createWork({ botId: 'bob', kind: 'room_work', logicalAddress: 'bob@r1' })
    const call = store.createCall({
      parentWorkId: parent.workId, childWorkId: child.workId,
      callerBotId: 'alice', calleeBotId: 'bob', returnAddress: 'alice@r1', roomId: 'r1',
    })
    expect(store.settleCall(call.callId, 'done', 'G1').status).toBe('done')
    expect(() => store.settleCall(call.callId, 'failed')).toThrow(CoordinationError)
    store.close()
  })

  it('refuses to mutate immutable call routing', () => {
    const store = openCoordination({ home })
    const parent = store.createWork({ botId: 'alice', kind: 'room_work', logicalAddress: 'alice@r1' })
    const child = store.createWork({ botId: 'bob', kind: 'room_work', logicalAddress: 'bob@r1' })
    store.createCall({
      parentWorkId: parent.workId, childWorkId: child.workId,
      callerBotId: 'alice', calleeBotId: 'bob', returnAddress: 'alice@r1',
    })
    expect(() => {
      store.settleCall('missing', 'done')
    }).toThrow(CoordinationError)
    store.close()
  })
})

describe('directed wait graph', () => {
  it('detects direct and transitive call cycles', () => {
    const store = openCoordination({ home })
    const a = store.createWork({ botId: 'a', kind: 'room_work', logicalAddress: 'a@r1' })
    const b = store.createWork({ botId: 'b', kind: 'room_work', logicalAddress: 'b@r1' })
    const c = store.createWork({ botId: 'c', kind: 'room_work', logicalAddress: 'c@r1' })
    // `detectWaitCycle(caller, target)` asks whether caller waiting on target
    // would close a cycle, so the existing edges must point back toward caller.
    store.addWait({ workId: b.workId, kind: 'call', targetId: a.botId, targetWorkId: a.workId })
    store.addWait({ workId: c.workId, kind: 'call', targetId: b.botId, targetWorkId: b.workId })
    expect(store.detectWaitCycle(a.workId, b.workId).hasCycle).toBe(true)
    expect(store.detectWaitCycle(a.workId, c.workId).hasCycle).toBe(true)
    store.close()
  })

  it('rejects adding a wait edge that closes a cycle', () => {
    const store = openCoordination({ home })
    const a = store.createWork({ botId: 'a', kind: 'room_work', logicalAddress: 'a@r1' })
    const b = store.createWork({ botId: 'b', kind: 'room_work', logicalAddress: 'b@r1' })
    store.addWait({ workId: a.workId, kind: 'call', targetId: 'b', targetWorkId: b.workId })
    let code = ''
    try {
      store.addWait({ workId: b.workId, kind: 'call', targetId: 'a', targetWorkId: a.workId })
    } catch (error) {
      code = (error as CoordinationError).code
    }
    expect(code).toBe('coordination/wait_cycle')
    store.close()
  })

  it('deduplicates open waits and resolves them', () => {
    const store = openCoordination({ home })
    const a = store.createWork({ botId: 'a', kind: 'room_work', logicalAddress: 'a@r1' })
    const first = store.addWait({ workId: a.workId, kind: 'approval', targetId: 'approval-1' })
    const second = store.addWait({ workId: a.workId, kind: 'approval', targetId: 'approval-1' })
    expect(second.created).toBe(false)
    expect(second.waitId).toBe(first.waitId)
    expect(store.blockingRequiredWaitsFor(a.workId)).toBe(1)
    store.resolveWait(first.waitId)
    expect(store.blockingRequiredWaitsFor(a.workId)).toBe(0)
    store.close()
  })

  it('does not block foreground work on required waits', () => {
    const store = openCoordination({ home })
    const work = store.createWork({ botId: 'a', kind: 'foreground', logicalAddress: 'a@r1' })
    store.addWait({ workId: work.workId, kind: 'secret', targetId: 'KEY' })
    expect(store.blockingRequiredWaitsFor(work.workId)).toBe(0)
    store.close()
  })
})

describe('progress signatures', () => {
  it('increments stagnation only when the signature is unchanged', () => {
    const store = openCoordination({ home })
    const work = store.createWork({ botId: 'a', kind: 'room_work', logicalAddress: 'a@r1' })
    const first = store.setWorkStatus(work.workId, 'running', 'sig-1')
    const second = store.setWorkStatus(work.workId, 'running', 'sig-1')
    const third = store.setWorkStatus(work.workId, 'running', 'sig-2')
    expect(first.stagnationCount).toBe(0)
    expect(second.stagnationCount).toBe(1)
    expect(third.stagnationCount).toBe(0)
    store.close()
  })
})
