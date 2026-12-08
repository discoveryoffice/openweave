import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bookFile, createGroupLedger, parseBook } from '@deepseek-ai/dsh-group-chat-ledger'

let home: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-group-ledger-'))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

describe('book identity and parsing', () => {
  it('keeps plain book stems readable and hashes other ids', () => {
    expect(bookFile('group-r1')).toBe('group-r1')
    expect(bookFile('group/r1')).toMatch(/^[0-9a-f]{32}$/)
  })

  it('skips torn tail lines', () => {
    expect(parseBook('{"seq":1}\n{"seq":2')).toEqual([{ seq: 1 }])
  })
})

describe('append-only ledger', () => {
  it('appends sequence-ordered records and reads them back', async () => {
    const ledger = createGroupLedger({ home })
    const first = await ledger.append('r1', { who: 'user', body: 'hello', event: 'message', at: 1 })
    const second = await ledger.append('r1', { who: 'alice', body: 'hi', event: 'message', at: 2 })
    expect(first.seq).toBe(1)
    expect(second.seq).toBe(2)
    expect((await ledger.records('r1')).map(record => record.body)).toEqual(['hello', 'hi'])
    expect((await ledger.range('r1', 2)).map(record => record.body)).toEqual(['hi'])
    expect(await ledger.lastSeq('r1')).toBe(2)
  })

  it('recovers a torn tail by prefixing the next record with a newline', async () => {
    const ledger = createGroupLedger({ home })
    await ledger.append('r1', { who: 'user', body: 'first', event: 'message', at: 1 })
    const path = join(home, 'ledger', 'r1.jsonl')
    await writeFile(path, `${await readFile(path, 'utf8')}{"broken":`)
    const reopened = createGroupLedger({ home })
    await reopened.append('r1', { who: 'user', body: 'second', event: 'message', at: 2 })
    const text = await readFile(path, 'utf8')
    expect(text).toContain('{"broken":\n{"who":"user","body":"second"')
    expect(parseBook(text).map(record => record.body)).toEqual(['first', 'second'])
  })

  it('resolves anchors and cells', async () => {
    const ledger = createGroupLedger({ home })
    await ledger.append('r1', { who: 'user', body: 'start', event: 'message', at: 1 })
    await ledger.append('r1', { who: 'host', body: '', event: 'anchor', at: 2, anchorId: 'a1', from: 1 })
    await ledger.append('r1', { who: 'alice', body: 'reply', event: 'message', at: 3 })
    await ledger.append('r1', { who: 'host', body: '', event: 'anchor', at: 4, anchorId: 'a2', from: 3 })
    expect(await ledger.anchorAt('r1', 'a1')).toBe(1)
    expect(await ledger.nextAnchor('r1', 0, 'a1')).toBe(3)
    expect((await ledger.after('r1', 2)).map(record => record.body)).toEqual(['reply', ''])
  })

  it('drops a book', async () => {
    const ledger = createGroupLedger({ home })
    await ledger.append('r1', { who: 'user', body: 'bye', event: 'message', at: 1 })
    await ledger.drop('r1')
    expect(await ledger.records('r1')).toEqual([])
  })
})
