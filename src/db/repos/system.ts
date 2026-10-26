// Repositories for `mode_log`, `activity_log`, `nudges`, `drafts`, `profile_facts`, `messages` and
// `usage_sessions` (PRD section 7). Plain functions, no ORM. Timestamps come in as strings so the
// caller owns the clock and the timezone.

import type { Mode } from '../../core/types'
import type { DB } from '../types'

export type ModeSource = 'user' | 'default' | 'inferred' | 'expired'
export type ActivityRow = { id: number; ts: string; type: string; ref: string | null; detail: string | null }
export type NudgeKind = 'idle' | 'briefing' | 'wrapup' | 'quota' | 'rest'
export type NudgeOutcome = 'shown' | 'accepted' | 'snoozed' | 'dismissed' | 'wrong'
export type NudgeRow = {
  id: number
  ts: string
  kind: string
  payload: string | null
  outcome: NudgeOutcome | null
}
export type DraftRow = {
  id: number
  platform: 'x' | 'linkedin'
  body: string
  basedOn: string | null
  status: 'draft' | 'posted' | 'discarded'
  createdAt: string
}
export type ModeRow = { mode: Mode; startedAt: string; source: ModeSource }
export type ProfileFact = { key: string; value: string; updatedAt: string }
export type MessageRow = { id: number; ts: string; role: string; content: string }

// --- mode_log -------------------------------------------------------------

/** Records a mode change. The previously open row is closed at the same instant. */
export function logModeChange(
  db: DB,
  input: { mode: Mode; at: string; source: ModeSource }
): void {
  const run = db.transaction(() => {
    db.prepare('UPDATE mode_log SET ended_at = ? WHERE ended_at IS NULL').run(input.at)
    db.prepare('INSERT INTO mode_log (mode, started_at, ended_at, source) VALUES (?, ?, NULL, ?)').run(
      input.mode,
      input.at,
      input.source
    )
  })
  run()
}

export function currentMode(db: DB): ModeRow | null {
  const row = db
    .prepare<{ mode: Mode; started_at: string; source: ModeSource }>(
      'SELECT mode, started_at, source FROM mode_log WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'
    )
    .get()
  return row ? { mode: row.mode, startedAt: row.started_at, source: row.source } : null
}

export function modeHistory(db: DB, limit = 20): ModeRow[] {
  return db
    .prepare<{ mode: Mode; started_at: string; source: ModeSource }>(
      'SELECT mode, started_at, source FROM mode_log ORDER BY id DESC LIMIT ?'
    )
    .all(Math.trunc(limit))
    .map((row) => ({ mode: row.mode, startedAt: row.started_at, source: row.source }))
}

// --- activity_log ---------------------------------------------------------

export function logActivity(
  db: DB,
  input: { ts: string; type: string; ref?: string | null; detail?: string | null }
): number {
  const result = db
    .prepare('INSERT INTO activity_log (ts, type, ref, detail) VALUES (?, ?, ?, ?)')
    .run(input.ts, input.type, input.ref ?? null, input.detail ?? null)
  return Number(result.lastInsertRowid)
}

export function listActivity(
  db: DB,
  filter: { since?: string; until?: string; type?: string; limit?: number } = {}
): ActivityRow[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.type) {
    where.push('type = ?')
    params.push(filter.type)
  }
  if (filter.since) {
    where.push('ts >= ?')
    params.push(filter.since)
  }
  if (filter.until) {
    where.push('ts <= ?')
    params.push(filter.until)
  }
  const clause = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  const limit = filter.limit && filter.limit > 0 ? ` LIMIT ${Math.trunc(filter.limit)}` : ''
  return db.prepare<ActivityRow>(`SELECT id, ts, type, ref, detail FROM activity_log${clause} ORDER BY id DESC${limit}`).all(...params)
}

export function getActivity(db: DB, id: number): ActivityRow | null {
  return (
    db.prepare<ActivityRow>('SELECT id, ts, type, ref, detail FROM activity_log WHERE id = ?').get(id) ?? null
  )
}

// --- nudges ---------------------------------------------------------------

export function recordNudge(
  db: DB,
  input: { ts: string; kind: NudgeKind; payload?: string | null; outcome?: NudgeOutcome | null }
): number {
  const result = db
    .prepare('INSERT INTO nudges (ts, kind, payload, outcome) VALUES (?, ?, ?, ?)')
    .run(input.ts, input.kind, input.payload ?? null, input.outcome ?? null)
  return Number(result.lastInsertRowid)
}

export function setNudgeOutcome(db: DB, id: number, outcome: NudgeOutcome): void {
  db.prepare('UPDATE nudges SET outcome = ? WHERE id = ?').run(outcome, id)
}

export function listNudges(
  db: DB,
  filter: { kind?: NudgeKind; from?: string; to?: string; limit?: number } = {}
): NudgeRow[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.kind) {
    where.push('kind = ?')
    params.push(filter.kind)
  }
  if (filter.from) {
    where.push('ts >= ?')
    params.push(filter.from)
  }
  if (filter.to) {
    where.push('ts <= ?')
    params.push(filter.to)
  }
  const clause = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  const limit = filter.limit && filter.limit > 0 ? ` LIMIT ${Math.trunc(filter.limit)}` : ''
  // Ordered by time, not insertion, so lastNudge means the most recent nudge.
  return db
    .prepare<NudgeRow>(`SELECT id, ts, kind, payload, outcome FROM nudges${clause} ORDER BY ts DESC, id DESC${limit}`)
    .all(...params)
}

export function countNudges(db: DB, filter: { kind?: NudgeKind; from?: string; to?: string } = {}): number {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.kind) {
    where.push('kind = ?')
    params.push(filter.kind)
  }
  if (filter.from) {
    where.push('ts >= ?')
    params.push(filter.from)
  }
  if (filter.to) {
    where.push('ts <= ?')
    params.push(filter.to)
  }
  const clause = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  const row = db.prepare<{ count: number }>(`SELECT COUNT(*) AS count FROM nudges${clause}`).get(...params)
  return row?.count ?? 0
}

export function lastNudge(db: DB, filter: { kind?: NudgeKind; from?: string; to?: string } = {}): NudgeRow | null {
  const rows = listNudges(db, { ...filter, limit: 1 })
  return rows[0] ?? null
}

// --- drafts ---------------------------------------------------------------

export function createDraft(
  db: DB,
  input: { platform: 'x' | 'linkedin'; body: string; basedOn?: number[]; at: string }
): DraftRow {
  const result = db
    .prepare('INSERT INTO drafts (platform, body, based_on, status, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(input.platform, input.body, JSON.stringify(input.basedOn ?? []), 'draft', input.at)
  return getDraft(db, Number(result.lastInsertRowid)) as DraftRow
}

function toDraft(row: {
  id: number
  platform: 'x' | 'linkedin'
  body: string
  based_on: string | null
  status: 'draft' | 'posted' | 'discarded'
  created_at: string
}): DraftRow {
  return {
    id: row.id,
    platform: row.platform,
    body: row.body,
    basedOn: row.based_on,
    status: row.status,
    createdAt: row.created_at
  }
}

export function getDraft(db: DB, id: number): DraftRow | null {
  const row = db
    .prepare<{
      id: number
      platform: 'x' | 'linkedin'
      body: string
      based_on: string | null
      status: 'draft' | 'posted' | 'discarded'
      created_at: string
    }>('SELECT id, platform, body, based_on, status, created_at FROM drafts WHERE id = ?')
    .get(id)
  return row ? toDraft(row) : null
}

export function listDrafts(db: DB, filter: { status?: DraftRow['status'] } = {}): DraftRow[] {
  const clause = filter.status ? ' WHERE status = ?' : ''
  const params = filter.status ? [filter.status] : []
  return db
    .prepare<{
      id: number
      platform: 'x' | 'linkedin'
      body: string
      based_on: string | null
      status: 'draft' | 'posted' | 'discarded'
      created_at: string
    }>(`SELECT id, platform, body, based_on, status, created_at FROM drafts${clause} ORDER BY id DESC`)
    .all(...params)
    .map(toDraft)
}

export function setDraftStatus(db: DB, id: number, status: DraftRow['status']): DraftRow | null {
  db.prepare('UPDATE drafts SET status = ? WHERE id = ?').run(status, id)
  return getDraft(db, id)
}

// --- profile_facts --------------------------------------------------------

export function saveProfileFact(db: DB, key: string, value: string, at: string): ProfileFact {
  db.prepare(
    'INSERT INTO profile_facts (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run(key, value, at)
  return { key, value, updatedAt: at }
}

export function getProfileFact(db: DB, key: string): ProfileFact | null {
  const row = db
    .prepare<{ key: string; value: string; updated_at: string }>(
      'SELECT key, value, updated_at FROM profile_facts WHERE key = ?'
    )
    .get(key)
  return row ? { key: row.key, value: row.value, updatedAt: row.updated_at } : null
}

export function listProfileFacts(db: DB): ProfileFact[] {
  return db
    .prepare<{ key: string; value: string; updated_at: string }>(
      'SELECT key, value, updated_at FROM profile_facts ORDER BY key'
    )
    .all()
    .map((row) => ({ key: row.key, value: row.value, updatedAt: row.updated_at }))
}

// --- messages -------------------------------------------------------------

export function appendMessage(db: DB, input: { ts: string; role: string; content: string }): number {
  const result = db
    .prepare('INSERT INTO messages (ts, role, content) VALUES (?, ?, ?)')
    .run(input.ts, input.role, input.content)
  return Number(result.lastInsertRowid)
}

export function listMessages(db: DB, limit = 12): MessageRow[] {
  const rows = db
    .prepare<MessageRow>('SELECT id, ts, role, content FROM messages ORDER BY id DESC LIMIT ?')
    .all(Math.trunc(limit))
  return rows.reverse()
}

export function clearMessages(db: DB): number {
  return db.prepare('DELETE FROM messages').run().changes
}

// --- usage_sessions -------------------------------------------------------

export function openUsageSession(db: DB, startTs: string): number {
  const result = db.prepare('INSERT INTO usage_sessions (start_ts, end_ts) VALUES (?, NULL)').run(startTs)
  return Number(result.lastInsertRowid)
}

export function closeUsageSession(db: DB, id: number, endTs: string): void {
  db.prepare('UPDATE usage_sessions SET end_ts = ? WHERE id = ?').run(endTs, id)
}

// --- streak input ---------------------------------------------------------

/** When things were finished: tasks, learning items, topic sessions and quota logs. For the streak. */
export function completionTimestamps(db: DB): string[] {
  return db
    .prepare<{ ts: string }>(
      `SELECT completed_at AS ts FROM tasks WHERE status = 'done' AND completed_at IS NOT NULL
       UNION ALL SELECT done_at FROM learning_items WHERE status = 'done' AND done_at IS NOT NULL
       UNION ALL SELECT done_at FROM topic_sessions WHERE status = 'done' AND done_at IS NOT NULL
       UNION ALL SELECT logged_at FROM quota_log`
    )
    .all()
    .map((row) => row.ts)
}
