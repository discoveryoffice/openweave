/**
 * Append-only JSONL group chat ledger. One book is one file; a record is written
 * before any reader sees it, and a change to a record is another record rather
 * than a rewrite. Books are read whole on first use, then served from memory;
 * writes are serialized per book.
 * @module @deepseek-ai/dsh-group-chat-ledger
 */

import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Identity of one ledger record. */
export type LedgerSeq = number
/** A ledger record as stored on disk. */
export interface LedgerRecord {
  readonly seq: LedgerSeq
  readonly id: string
  readonly who: string
  readonly body: string
  readonly event: string
  readonly at: number
  readonly anchorId?: string
  readonly from?: number
  readonly kind?: string
  readonly names?: readonly string[]
}

/** Public read/write surface of one group ledger store. */
export interface GroupLedgerStore {
  /** Append one record, returning the committed record. */
  append(book: string, record: Omit<LedgerRecord, 'seq' | 'id'> & { readonly id?: string }): Promise<LedgerRecord>
  /** All committed records of a book in sequence order. */
  records(book: string): Promise<readonly LedgerRecord[]>
  /** Records with sequence in `[from, to]`. */
  range(book: string, from: number, to?: number): Promise<readonly LedgerRecord[]>
  /** Records after the given sequence. */
  after(book: string, since: number): Promise<readonly LedgerRecord[]>
  /** Index of the anchor with the given id, or -1. */
  anchorAt(book: string, anchorId: string): Promise<number>
  /** `from` sequence of the next anchor after an anchor or sequence. */
  nextAnchor(book: string, from: number, anchor?: string): Promise<number | undefined>
  /** Highest committed sequence, or 0. */
  lastSeq(book: string): Promise<number>
  /** Wait until all queued writes finish. */
  flush(): Promise<void>
  /** Remove one book and its cached records. */
  drop(book: string): Promise<void>
}

/** Options for {@link createGroupLedger}. */
export interface GroupLedgerOptions {
  /** Directory holding one `<book>.jsonl` per book. */
  readonly home: string
  /** Maximum retained books. Defaults to 32. */
  readonly maxBooks?: number
  /** Callback for I/O failures. */
  readonly onWarn?: (message: string, error: unknown) => void
}

/**
 * Build a safe file stem for a book id. Plain ids stay readable; other ids hash
 * to a 32-character lowercase hex stem.
 * @param book - caller-supplied book id.
 * @returns the file stem without extension.
 */
export function bookFile(book: string): string {
  return /^[\w-]{1,160}$/.test(book)
    ? book
    : createHash('sha256').update(String(book)).digest('hex').slice(0, 32)
}

/**
 * Parse a JSONL book. A line cut by an interruption is not a record.
 * @param text - full book text.
 * @returns parsed records in file order.
 */
export function parseBook(text: string): readonly LedgerRecord[] {
  const records: LedgerRecord[] = []
  for (const row of String(text ?? '').split('\n')) {
    if (row === '') continue
    try {
      const record: unknown = JSON.parse(row)
      if (record !== null && typeof record === 'object') records.push(record as LedgerRecord)
    } catch {
      // A half-written tail line is not a committed record.
    }
  }
  return records
}

interface BookEntry {
  records: LedgerRecord[]
  writing: Promise<unknown>
  torn: boolean
}

/**
 * Create an append-only group ledger store.
 * @param options - home directory and retention settings.
 * @returns the ledger store handle.
 */
export function createGroupLedger(options: GroupLedgerOptions): GroupLedgerStore {
  const dir = join(options.home, 'ledger')
  const maxBooks = options.maxBooks ?? 32
  const warn = (message: string, error: unknown): void => {
    options.onWarn?.(message, error)
  }
  const books = new Map<string, BookEntry>()
  const pathOf = (book: string): string => join(dir, `${bookFile(book)}.jsonl`)

  const open = async (book: string): Promise<BookEntry> => {
    const known = books.get(book)
    if (known !== undefined) {
      if (books.size > maxBooks) {
        books.delete(book)
        books.set(book, known)
        for (const key of [...books.keys()].slice(0, books.size - maxBooks)) books.delete(key)
      }
      return known
    }
    let records: readonly LedgerRecord[] = []
    let torn = false
    try {
      const text = await readFile(pathOf(book), 'utf8')
      records = parseBook(text)
      torn = text.length > 0 && !text.endsWith('\n')
    } catch (error) {
      if ((error as { code?: string })?.code !== 'ENOENT') {
        warn(`group-chat ledger ${book} could not be read`, error)
      }
    }
    const entry: BookEntry = { records: [...records], writing: Promise.resolve(), torn }
    books.set(book, entry)
    return entry
  }

  return {
    async append(book, input) {
      const entry = await open(book)
      const seq = entry.records.length === 0
        ? 1
        : Math.max(...entry.records.map(record => record.seq)) + 1
      const record: LedgerRecord = Object.freeze({
        ...input,
        seq,
        id: input.id ?? `${seq}`,
      })
      entry.records.push(record)
      const line = `${entry.torn ? '\n' : ''}${JSON.stringify(record)}\n`
      entry.torn = false
      const run = entry.writing.then(async () => {
        await mkdir(dir, { recursive: true })
        await appendFile(pathOf(book), line, 'utf8')
      })
      const current = run.catch((error) => {
        warn(`group-chat ledger ${book} record was not written`, error)
        entry.records = entry.records.filter(item => item !== record)
        entry.torn = true
      })
      entry.writing = current
      await current
      return record
    },

    async records(book) {
      return [...(await open(book)).records]
    },

    async range(book, from, to) {
      const records = (await open(book)).records
      return records.filter(record => record.seq >= from && (to === undefined || record.seq <= to))
    },

    async after(book, since) {
      return (await open(book)).records.filter(record => record.seq > since)
    },

    async anchorAt(book, anchorId) {
      const records = (await open(book)).records
      return records.findIndex(record => record.anchorId === anchorId)
    },

    async nextAnchor(book, from, anchor) {
      const records = (await open(book)).records
      if (anchor !== undefined) {
        const at = records.findIndex(record => record.anchorId === anchor)
        if (at >= 0) {
          const next = records.slice(at + 1).find(record => record.anchorId !== undefined)
          return next?.from
        }
      }
      const next = records.find(record => record.from !== undefined && record.from > from)
      return next?.from
    },

    async lastSeq(book) {
      const records = (await open(book)).records
      return records.length === 0 ? 0 : Math.max(...records.map(record => record.seq))
    },

    async flush() {
      await Promise.all([...books.values()].map(entry => entry.writing))
    },

    async drop(book) {
      const entry = books.get(book)
      if (entry !== undefined) await entry.writing.catch(() => undefined)
      books.delete(book)
      try {
        await unlink(pathOf(book))
      } catch (error) {
        if ((error as { code?: string })?.code !== 'ENOENT') {
          warn(`group-chat ledger ${book} could not be removed`, error)
        }
      }
    },
  }
}

/**
 * Atomically replace one file using a temporary file and rename.
 * @param path - target file path.
 * @param text - complete replacement content.
 * @returns a promise resolving after replacement.
 */
export async function replaceFile(path: string, text: string): Promise<void> {
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, text, 'utf8')
  await rename(temp, path)
}
