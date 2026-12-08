/**
 * SQLite coordination ledger for group chat. It owns scheduling truth without
 * duplicating chat logs or tool output bodies: `works` carry state, `calls`
 * carry immutable parent-to-child delegation routes, and `waits` carry the
 * directed edges used for cycle detection and settlement barriers.
 * @module @deepseek-ai/dsh-group-chat-coordination
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Current coordination schema version. */
export const SCHEMA_VERSION = 4

/** Work kinds used by group chat. */
export const WORK_KINDS = Object.freeze(['foreground', 'task', 'room_work'] as const)
/** Work lifecycle statuses. */
export const WORK_STATUSES = Object.freeze([
  'idle', 'queued', 'running', 'waiting', 'paused', 'needs_verification',
  'stopping', 'done', 'failed', 'stopped',
] as const)
/** Call lifecycle statuses. */
export const CALL_STATUSES = Object.freeze(['open', 'done', 'failed', 'stopped'] as const)
/** Wait kinds. */
export const WAIT_KINDS = Object.freeze([
  'call', 'ask', 'approval', 'user_question', 'secret',
] as const)
/** Wait lifecycle statuses. */
export const WAIT_STATUSES = Object.freeze(['open', 'resolved', 'cancelled'] as const)

const TERMINAL_WORK_STATUSES = new Set<string>(['done', 'failed', 'stopped'])

/** Typed coordination failure. */
export class CoordinationError extends Error {
  readonly code: string
  readonly details?: Readonly<Record<string, unknown>>

  /**
   * Create a coordination failure.
   * @param code - stable machine-readable error code.
   * @param message - human-readable detail.
   * @param details - optional structured context.
   */
  constructor(code: string, message: string, details?: Readonly<Record<string, unknown>>) {
    super(message)
    this.name = 'CoordinationError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS works (
  work_id TEXT PRIMARY KEY,
  work_ref TEXT UNIQUE,
  bot_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('foreground','task','room_work')),
  logical_address TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('idle','queued','running','waiting','paused','needs_verification','stopping','done','failed','stopped')),
  priority TEXT NOT NULL DEFAULT 'background',
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  root_work_id TEXT NOT NULL,
  parent_work_id TEXT,
  room_id TEXT,
  session_id TEXT,
  progress_signature TEXT,
  stagnation_count INTEGER NOT NULL DEFAULT 0,
  result_summary TEXT,
  result_ref TEXT,
  error_json TEXT,
  meta_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_works_room_status ON works (room_id, status) WHERE room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_works_bot_status ON works (bot_id, status);

CREATE TABLE IF NOT EXISTS calls (
  call_id TEXT PRIMARY KEY,
  parent_work_id TEXT NOT NULL REFERENCES works(work_id),
  child_work_id TEXT NOT NULL REFERENCES works(work_id),
  caller_bot_id TEXT NOT NULL,
  callee_bot_id TEXT NOT NULL,
  return_address TEXT NOT NULL,
  room_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','failed','stopped')),
  delivery_status TEXT NOT NULL DEFAULT 'pending',
  target_revision INTEGER NOT NULL DEFAULT 1,
  result_summary TEXT,
  result_ref TEXT,
  error_json TEXT,
  meta_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_calls_parent_status ON calls (parent_work_id, status);
CREATE INDEX IF NOT EXISTS idx_calls_child_status ON calls (child_work_id, status);
CREATE TRIGGER IF NOT EXISTS trg_calls_immutable_routing
BEFORE UPDATE ON calls
WHEN NEW.return_address <> OLD.return_address
  OR NEW.parent_work_id <> OLD.parent_work_id
  OR NEW.child_work_id <> OLD.child_work_id
BEGIN
  SELECT RAISE(ABORT, 'calls routing fields are immutable');
END;
CREATE TRIGGER IF NOT EXISTS trg_calls_single_settlement
BEFORE UPDATE ON calls
WHEN OLD.status <> 'open' AND NEW.status <> OLD.status
BEGIN
  SELECT RAISE(ABORT, 'call already settled');
END;

CREATE TABLE IF NOT EXISTS waits (
  wait_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(work_id),
  kind TEXT NOT NULL CHECK (kind IN ('call','ask','approval','user_question','secret')),
  target_id TEXT NOT NULL,
  target_work_id TEXT REFERENCES works(work_id),
  required INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','cancelled')),
  resolution_json TEXT,
  meta_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_waits_open_unique
  ON waits (work_id, kind, target_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_waits_work_status ON waits (work_id, status);
CREATE INDEX IF NOT EXISTS idx_waits_target_work ON waits (target_work_id, status) WHERE target_work_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS ready (
  work_id TEXT PRIMARY KEY REFERENCES works(work_id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL,
  priority TEXT NOT NULL,
  enqueued_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ready_dispatch ON ready (priority, enqueued_at, work_id);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`

/** One work record. */
export interface WorkRecord {
  readonly workId: string
  readonly botId: string
  readonly kind: string
  readonly status: string
  readonly revision: number
  readonly rootWorkId: string
  readonly parentWorkId: string | null
  readonly roomId: string | null
  readonly sessionId: string | null
  readonly progressSignature: string | null
  readonly stagnationCount: number
}

/** One call record. */
export interface CallRecord {
  readonly callId: string
  readonly parentWorkId: string
  readonly childWorkId: string
  readonly callerBotId: string
  readonly calleeBotId: string
  readonly returnAddress: string
  readonly roomId: string | null
  readonly status: string
  readonly resultRef: string | null
}

/** Public coordination handle. */
export interface CoordinationStore {
  /** Create one work record. */
  createWork(input: {
    workId?: string
    workRef?: string
    botId: string
    kind: string
    logicalAddress: string
    rootWorkId?: string
    parentWorkId?: string | null
    roomId?: string | null
    sessionId?: string | null
    priority?: string
  }): WorkRecord
  /** Read one work by id. */
  getWork(workId: string): WorkRecord | undefined
  /** Update work status and optional progress signature. */
  setWorkStatus(workId: string, status: string, progressSignature?: string): WorkRecord
  /** Create one immutable call from parent work to child work. */
  createCall(input: {
    callId?: string
    parentWorkId: string
    childWorkId: string
    callerBotId: string
    calleeBotId: string
    returnAddress: string
    roomId?: string | null
  }): CallRecord
  /** Read one call by id. */
  getCall(callId: string): CallRecord | undefined
  /** Settle an open call once with a result reference. */
  settleCall(callId: string, status: string, resultRef?: string): CallRecord
  /** Add a directed wait, rejecting call/ask cycles. */
  addWait(input: {
    waitId?: string
    workId: string
    kind: string
    targetId: string
    targetWorkId?: string | null
    required?: boolean
  }): { readonly waitId: string; readonly created: boolean }
  /** Resolve an open wait. */
  resolveWait(waitId: string): void
  /** Test whether adding a wait edge would form a cycle. */
  detectWaitCycle(workId: string, targetWorkId: string, kinds?: readonly string[]): {
    readonly hasCycle: boolean
    readonly path: readonly string[]
  }
  /** Count open required waits that still block a work. */
  blockingRequiredWaitsFor(workId: string): number
  /** Close the database. */
  close(): void
}

/** Options for {@link openCoordination}. */
export interface CoordinationOptions {
  /** Directory containing `coordination.sqlite`. */
  readonly home: string
  /** Override the database path. */
  readonly path?: string
  /** Open the database read-only. */
  readonly readonly?: boolean
  /** Custom id generator, used in tests. */
  readonly idGenerator?: () => string
  /** Custom clock, used in tests. */
  readonly now?: () => number
}

function requireNonEmpty(value: string, name: string): void {
  if (typeof value !== 'string' || value === '') {
    throw new CoordinationError('coordination/invalid_input', `${name} must be a non-empty string`)
  }
}

/**
 * Open (or create) a group-chat coordination database.
 * @param options - home directory and database settings.
 * @returns the coordination handle.
 */
export function openCoordination(options: CoordinationOptions): CoordinationStore {
  const path = options.path ?? join(options.home, 'coordination.sqlite')
  mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path, { readOnly: options.readonly === true })
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(SCHEMA_SQL)
  const versionRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version') as
    | { readonly value: string }
    | undefined
  if (versionRow === undefined) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', String(SCHEMA_VERSION))
  } else if (Number(versionRow.value) > SCHEMA_VERSION) {
    db.close()
    throw new CoordinationError(
      'coordination/schema_newer',
      `Coordination database ${path} was written by a newer version (${versionRow.value})`,
    )
  }
  const id = options.idGenerator ?? (() => randomUUID())
  const now = options.now ?? (() => Date.now())

  const mapWork = (row: unknown): WorkRecord => {
    const record = row as Record<string, unknown>
    return {
      workId: String(record.work_id),
      botId: String(record.bot_id),
      kind: String(record.kind),
      status: String(record.status),
      revision: Number(record.revision),
      rootWorkId: String(record.root_work_id),
      parentWorkId: record.parent_work_id === null ? null : String(record.parent_work_id),
      roomId: record.room_id === null ? null : String(record.room_id),
      sessionId: record.session_id === null ? null : String(record.session_id),
      progressSignature: record.progress_signature === null ? null : String(record.progress_signature),
      stagnationCount: Number(record.stagnation_count),
    }
  }

  const mapCall = (row: unknown): CallRecord => {
    const record = row as Record<string, unknown>
    return {
      callId: String(record.call_id),
      parentWorkId: String(record.parent_work_id),
      childWorkId: String(record.child_work_id),
      callerBotId: String(record.caller_bot_id),
      calleeBotId: String(record.callee_bot_id),
      returnAddress: String(record.return_address),
      roomId: record.room_id === null ? null : String(record.room_id),
      status: String(record.status),
      resultRef: record.result_ref === null ? null : String(record.result_ref),
    }
  }

  const getWorkRow = (workId: string): WorkRecord | undefined => {
    const row = db.prepare('SELECT * FROM works WHERE work_id = ?').get(workId)
    return row === undefined ? undefined : mapWork(row)
  }

  const getWorkRaw = (workId: string): Record<string, unknown> | undefined => {
    const row = db.prepare('SELECT * FROM works WHERE work_id = ?').get(workId)
    return row === undefined ? undefined : row as Record<string, unknown>
  }

  const detectWaitCycle = (
    workId: string,
    targetWorkId: string,
    kinds: readonly string[] = ['call'],
  ): { readonly hasCycle: boolean; readonly path: readonly string[] } => {
    requireNonEmpty(workId, 'workId')
    requireNonEmpty(targetWorkId, 'targetWorkId')
    if (workId === targetWorkId) return { hasCycle: true, path: [workId, targetWorkId] }
    const kindSet = new Set(kinds)
    const openTargets = db.prepare(
      "SELECT target_work_id, kind FROM waits WHERE work_id = ? AND status = 'open' AND target_work_id IS NOT NULL",
    )
    const seen = new Set<string>([targetWorkId])
    const queue: Array<{ readonly id: string; readonly path: readonly string[] }> = [
      { id: targetWorkId, path: [workId, targetWorkId] },
    ]
    while (queue.length > 0) {
      const current = queue.shift()
      if (current === undefined) continue
      for (const edge of openTargets.all(current.id) as readonly Record<string, unknown>[]) {
        if (!kindSet.has(String(edge.kind))) continue
        const next = String(edge.target_work_id)
        if (next === workId) return { hasCycle: true, path: [...current.path, workId] }
        if (!seen.has(next)) {
          seen.add(next)
          queue.push({ id: next, path: [...current.path, next] })
        }
      }
    }
    return { hasCycle: false, path: [] }
  }

  return {
    createWork(input) {
      const workId = input.workId ?? `wk_${id()}`
      requireNonEmpty(workId, 'workId')
      requireNonEmpty(input.botId, 'botId')
      requireNonEmpty(input.logicalAddress, 'logicalAddress')
      const kind = input.kind
      if (!WORK_KINDS.includes(kind as typeof WORK_KINDS[number])) {
        throw new CoordinationError('coordination/invalid_input', `Unknown work kind ${kind}`)
      }
      const ts = now()
      db.prepare(`INSERT INTO works (
        work_id, work_ref, bot_id, kind, logical_address, status, priority, revision,
        root_work_id, parent_work_id, room_id, session_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        workId,
        input.workRef ?? null,
        input.botId,
        kind,
        input.logicalAddress,
        'queued',
        input.priority ?? 'background',
        1,
        input.rootWorkId ?? workId,
        input.parentWorkId ?? null,
        input.roomId ?? null,
        input.sessionId ?? null,
        ts,
        ts,
      )
      return getWorkRow(workId) as WorkRecord
    },

    getWork(workId) {
      return getWorkRow(workId)
    },

    setWorkStatus(workId, status, progressSignature) {
      const work = getWorkRaw(workId)
      if (work === undefined) {
        throw new CoordinationError('coordination/not_found', `Work ${workId} not found`)
      }
      if (!WORK_STATUSES.includes(status as typeof WORK_STATUSES[number])) {
        throw new CoordinationError('coordination/invalid_input', `Unknown work status ${status}`)
      }
      const revision = Number(work.revision) + 1
      const stagnation = progressSignature === undefined || progressSignature === work.progress_signature
        ? Number(work.stagnation_count) + 1
        : 0
      const priorSignature = work.progress_signature
      const signature: string | null = progressSignature === undefined
        ? (typeof priorSignature === 'string' ? priorSignature : null)
        : progressSignature
      db.prepare(`UPDATE works SET status = ?, revision = ?, progress_signature = ?,
        stagnation_count = ?, updated_at = ? WHERE work_id = ?`).run(
        status, revision, signature, stagnation, now(), workId,
      )
      return getWorkRow(workId) as WorkRecord
    },

    createCall(input) {
      requireNonEmpty(input.parentWorkId, 'parentWorkId')
      requireNonEmpty(input.childWorkId, 'childWorkId')
      requireNonEmpty(input.returnAddress, 'returnAddress')
      if (getWorkRow(input.parentWorkId) === undefined) {
        throw new CoordinationError('coordination/not_found', `Parent work ${input.parentWorkId} not found`)
      }
      if (getWorkRow(input.childWorkId) === undefined) {
        throw new CoordinationError('coordination/not_found', `Child work ${input.childWorkId} not found`)
      }
      const callId = input.callId ?? `call_${id()}`
      const ts = now()
      db.prepare(`INSERT INTO calls (
        call_id, parent_work_id, child_work_id, caller_bot_id, callee_bot_id,
        return_address, room_id, status, delivery_status, target_revision,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        callId, input.parentWorkId, input.childWorkId, input.callerBotId,
        input.calleeBotId, input.returnAddress, input.roomId ?? null,
        'open', 'pending', 1, ts, ts,
      )
      const row = db.prepare('SELECT * FROM calls WHERE call_id = ?').get(callId)
      return mapCall(row)
    },

    getCall(callId) {
      const row = db.prepare('SELECT * FROM calls WHERE call_id = ?').get(callId)
      return row === undefined ? undefined : mapCall(row)
    },

    settleCall(callId, status, resultRef) {
      requireNonEmpty(callId, 'callId')
      if (!CALL_STATUSES.includes(status as typeof CALL_STATUSES[number])) {
        throw new CoordinationError('coordination/invalid_input', `Unknown call status ${status}`)
      }
      const call = db.prepare('SELECT * FROM calls WHERE call_id = ?').get(callId) as Record<string, unknown> | undefined
      if (call === undefined) {
        throw new CoordinationError('coordination/not_found', `Call ${callId} not found`)
      }
      if (call.status !== 'open') {
        throw new CoordinationError('coordination/call_settled', `Call ${callId} already settled`)
      }
      const ts = now()
      db.prepare(`UPDATE calls SET status = ?, result_ref = ?, delivery_status = 'pending',
        updated_at = ?, settled_at = ? WHERE call_id = ? AND status = 'open'`).run(
        status, resultRef ?? null, ts, ts, callId,
      )
      const row = db.prepare('SELECT * FROM calls WHERE call_id = ?').get(callId)
      return mapCall(row)
    },

    addWait(input) {
      requireNonEmpty(input.workId, 'workId')
      requireNonEmpty(input.targetId, 'targetId')
      if (!WAIT_KINDS.includes(input.kind as typeof WAIT_KINDS[number])) {
        throw new CoordinationError('coordination/invalid_input', `Unknown wait kind ${input.kind}`)
      }
      const work = getWorkRow(input.workId)
      if (work === undefined) {
        throw new CoordinationError('coordination/not_found', `Work ${input.workId} not found`)
      }
      if (TERMINAL_WORK_STATUSES.has(work.status)) {
        throw new CoordinationError('coordination/work_terminal', `Cannot wait on terminal work ${input.workId}`)
      }
      const existing = db.prepare(
        "SELECT wait_id FROM waits WHERE work_id = ? AND kind = ? AND target_id = ? AND status = 'open'",
      ).get(input.workId, input.kind, input.targetId) as { readonly wait_id: string } | undefined
      if (existing !== undefined) return { waitId: existing.wait_id, created: false }

      const targetWorkId = input.targetWorkId ?? null
      if (targetWorkId !== null) {
        if (getWorkRow(targetWorkId) === undefined) {
          throw new CoordinationError('coordination/not_found', `Target work ${targetWorkId} not found`)
        }
        if (input.kind === 'call' || input.kind === 'ask') {
          const check = detectWaitCycle(input.workId, targetWorkId, [input.kind])
          if (check.hasCycle) {
            throw new CoordinationError(
              input.kind === 'call' ? 'coordination/wait_cycle' : 'coordination/ask_cycle',
              `Adding ${input.kind} wait ${input.workId} -> ${targetWorkId} would form a cycle`,
              { cycle: [...check.path] },
            )
          }
        }
      }
      const waitId = input.waitId ?? `wt_${id()}`
      const ts = now()
      db.prepare(`INSERT INTO waits (
        wait_id, work_id, kind, target_id, target_work_id, required, status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        waitId, input.workId, input.kind, input.targetId, targetWorkId,
        input.required === false ? 0 : 1, 'open', ts, ts,
      )
      return { waitId, created: true }
    },

    resolveWait(waitId) {
      requireNonEmpty(waitId, 'waitId')
      db.prepare(
        "UPDATE waits SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE wait_id = ? AND status = 'open'",
      ).run(now(), now(), waitId)
    },

    detectWaitCycle,

    blockingRequiredWaitsFor(workId) {
      const work = getWorkRow(workId)
      if (work === undefined) return 0
      if (work.kind === 'foreground') return 0
      const row = db.prepare(`
        SELECT COUNT(*) AS n FROM waits w
        LEFT JOIN works t ON t.work_id = w.target_work_id
        WHERE w.work_id = ?
          AND w.status = 'open'
          AND w.required = 1
          AND (
            w.kind <> 'call'
            OR (w.target_work_id IS NOT NULL AND t.work_id IS NOT NULL
              AND t.status NOT IN ('done','failed','stopped','paused','needs_verification','stopping'))
          )
      `).get(workId) as { readonly n: number }
      return Number(row.n)
    },

    close() {
      db.close()
    },
  }
}
