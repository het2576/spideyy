// Repositories for `quotas` and `quota_log` (PRD section 7). Week windows are computed in core;
// these functions only take explicit ranges so the clock is never read here.

import type { Quota, QuotaKind, QuotaLogEntry, TaskKind } from '../../core/types'
import { logActivity } from './system'
import type { DB } from '../types'

type QuotaRow = { id: number; name: string; kind: QuotaKind; target_per_week: number; active: number }

function toQuota(row: QuotaRow): Quota {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    targetPerWeek: row.target_per_week,
    active: row.active === 1
  }
}

const SELECT_QUOTA = 'SELECT id, name, kind, target_per_week, active FROM quotas'

export function createQuota(
  db: DB,
  input: { name: string; kind: QuotaKind; targetPerWeek: number; active?: boolean }
): Quota {
  const result = db
    .prepare('INSERT INTO quotas (name, kind, target_per_week, active) VALUES (?, ?, ?, ?)')
    .run(input.name, input.kind, input.targetPerWeek, input.active === false ? 0 : 1)
  return getQuota(db, Number(result.lastInsertRowid)) as Quota
}

export function getQuota(db: DB, id: number): Quota | null {
  const row = db.prepare<QuotaRow>(`${SELECT_QUOTA} WHERE id = ?`).get(id)
  return row ? toQuota(row) : null
}

export function listQuotas(db: DB, filter: { activeOnly?: boolean } = {}): Quota[] {
  const clause = filter.activeOnly ? ' WHERE active = 1' : ''
  return db
    .prepare<QuotaRow>(`${SELECT_QUOTA}${clause} ORDER BY id`)
    .all()
    .map(toQuota)
}

export function findQuotasByName(db: DB, name: string): Quota[] {
  return db
    .prepare<QuotaRow>(`${SELECT_QUOTA} WHERE name = ? COLLATE NOCASE ORDER BY id`)
    .all(name)
    .map(toQuota)
}

export function updateQuota(
  db: DB,
  id: number,
  patch: Partial<{ name: string; kind: QuotaKind; targetPerWeek: number; active: boolean }>
): Quota | null {
  const columns: string[] = []
  const params: unknown[] = []
  if (patch.name !== undefined) {
    columns.push('name = ?')
    params.push(patch.name)
  }
  if (patch.kind !== undefined) {
    columns.push('kind = ?')
    params.push(patch.kind)
  }
  if (patch.targetPerWeek !== undefined) {
    columns.push('target_per_week = ?')
    params.push(patch.targetPerWeek)
  }
  if (patch.active !== undefined) {
    columns.push('active = ?')
    params.push(patch.active ? 1 : 0)
  }
  if (columns.length === 0) return getQuota(db, id)
  params.push(id)
  db.prepare(`UPDATE quotas SET ${columns.join(', ')} WHERE id = ?`).run(...params)
  return getQuota(db, id)
}

export function logQuota(db: DB, quotaId: number, at: string, note?: string | null): number {
  const result = db
    .prepare('INSERT INTO quota_log (quota_id, logged_at, note) VALUES (?, ?, ?)')
    .run(quotaId, at, note ?? null)
  return Number(result.lastInsertRowid)
}

/**
 * Range filtering compares the stored ISO strings. That is chronologically correct as long as
 * every row was written with the same offset, which holds because the app has one timezone.
 */
export function listQuotaLog(
  db: DB,
  filter: { quotaId?: number; from?: string; to?: string } = {}
): QuotaLogEntry[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.quotaId !== undefined) {
    where.push('quota_id = ?')
    params.push(filter.quotaId)
  }
  if (filter.from) {
    where.push('logged_at >= ?')
    params.push(filter.from)
  }
  if (filter.to) {
    where.push('logged_at <= ?')
    params.push(filter.to)
  }
  const clause = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  return db
    .prepare<{ quota_id: number; logged_at: string }>(
      `SELECT quota_id, logged_at FROM quota_log${clause} ORDER BY logged_at`
    )
    .all(...params)
    .map((row) => ({ quotaId: row.quota_id, loggedAt: row.logged_at }))
}

export function countQuotaThisWeek(db: DB, quotaId: number, from: string, to: string): number {
  const row = db
    .prepare<{ count: number }>(
      'SELECT COUNT(*) AS count FROM quota_log WHERE quota_id = ? AND logged_at >= ? AND logged_at <= ?'
    )
    .get(quotaId, from, to)
  return row?.count ?? 0
}

/**
 * Completing a task can move a quota by itself. The PRD line reads "auto-log a quota if kind =
 * career or project_ship applies", but quota kinds do not include 'career', so we map the task
 * kind to the quota kind that tracks that work. 'learn' is included so a finished learning item
 * moves the learn_items quota.
 */
const TASK_KIND_TO_QUOTA: Partial<Record<TaskKind, QuotaKind>> = {
  career: 'outreach',
  project: 'project_ship',
  learn: 'learn_items'
}

/** Logs the first active quota of the given kind, if any. Returns the quota it credited. */
export function autoLogQuotaByKind(db: DB, kind: QuotaKind, at: string, ref?: string): Quota | null {
  const row = db
    .prepare<QuotaRow>(`${SELECT_QUOTA} WHERE kind = ? AND active = 1 ORDER BY id LIMIT 1`)
    .get(kind)
  if (!row) return null
  const quota = toQuota(row)
  logQuota(db, quota.id, at)
  logActivity(db, {
    ts: at,
    type: 'quota_logged',
    ref: String(quota.id),
    detail: JSON.stringify({ name: quota.name, kind: quota.kind, auto: true, ref: ref ?? null })
  })
  return quota
}

export function autoLogQuotaForTaskKind(db: DB, taskKind: TaskKind, at: string, ref?: string): Quota[] {
  const quotaKind = TASK_KIND_TO_QUOTA[taskKind]
  if (!quotaKind) return []
  const quota = autoLogQuotaByKind(db, quotaKind, at, ref)
  return quota ? [quota] : []
}
