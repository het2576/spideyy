// Repositories for `tasks` and `goals` (PRD section 7). Timestamps are passed in, never read here.

import type { Quota, Task, TaskKind, TaskStatus } from '../../core/types'
import { autoLogQuotaForTaskKind } from './quotas'
import { logActivity } from './system'
import type { DB } from '../types'

type TaskRow = {
  id: number
  title: string
  kind: TaskKind
  status: TaskStatus
  priority: number
  due_at: string | null
  est_minutes: number | null
  project: string | null
  notes: string | null
  created_at: string
  updated_at: string
  completed_at: string | null
}

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    status: row.status,
    priority: row.priority,
    dueAt: row.due_at,
    estMinutes: row.est_minutes,
    project: row.project,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at
  }
}

const SELECT_TASK =
  'SELECT id, title, kind, status, priority, due_at, est_minutes, project, notes, created_at, updated_at, completed_at FROM tasks'

export type NewTask = {
  title: string
  kind?: TaskKind
  status?: TaskStatus
  priority?: number
  dueAt?: string | null
  estMinutes?: number | null
  project?: string | null
  notes?: string | null
}

export type TaskPatch = Partial<Omit<NewTask, 'title'>> & { title?: string }

export function createTask(db: DB, input: NewTask, at: string): Task {
  const result = db
    .prepare(
      `INSERT INTO tasks (title, kind, status, priority, due_at, est_minutes, project, notes, created_at, updated_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .run(
      input.title,
      input.kind ?? 'task',
      input.status ?? 'todo',
      input.priority ?? 2,
      input.dueAt ?? null,
      input.estMinutes ?? null,
      input.project ?? null,
      input.notes ?? null,
      at,
      at
    )
  return getTask(db, Number(result.lastInsertRowid)) as Task
}

export function getTask(db: DB, id: number): Task | null {
  const row = db.prepare<TaskRow>(`${SELECT_TASK} WHERE id = ?`).get(id)
  return row ? toTask(row) : null
}

export function listTasks(
  db: DB,
  filter: { status?: TaskStatus; kind?: TaskKind; limit?: number } = {}
): Task[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.status) {
    where.push('status = ?')
    params.push(filter.status)
  }
  if (filter.kind) {
    where.push('kind = ?')
    params.push(filter.kind)
  }
  const clause = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  const limit = filter.limit && filter.limit > 0 ? ` LIMIT ${Math.trunc(filter.limit)}` : ''
  return db
    .prepare<TaskRow>(`${SELECT_TASK}${clause} ORDER BY id DESC${limit}`)
    .all(...params)
    .map(toTask)
}

/** Exact title match first, then a substring match. Used when the model names a task instead of an id. */
export function findTasksByTitle(db: DB, title: string): Task[] {
  const exact = db
    .prepare<TaskRow>(`${SELECT_TASK} WHERE title = ? COLLATE NOCASE AND status NOT IN ('done','dropped') ORDER BY id`)
    .all(title)
    .map(toTask)
  if (exact.length > 0) return exact

  return db
    .prepare<TaskRow>(
      `${SELECT_TASK} WHERE title LIKE ? COLLATE NOCASE AND status NOT IN ('done','dropped') ORDER BY id LIMIT 5`
    )
    .all(`%${title}%`)
    .map(toTask)
}

export function updateTask(db: DB, id: number, patch: TaskPatch, at: string): Task | null {
  const columns: string[] = []
  const params: unknown[] = []
  const push = (column: string, value: unknown): void => {
    columns.push(`${column} = ?`)
    params.push(value)
  }

  if (patch.title !== undefined) push('title', patch.title)
  if (patch.kind !== undefined) push('kind', patch.kind)
  if (patch.status !== undefined) push('status', patch.status)
  if (patch.priority !== undefined) push('priority', patch.priority)
  if (patch.dueAt !== undefined) push('due_at', patch.dueAt)
  if (patch.estMinutes !== undefined) push('est_minutes', patch.estMinutes)
  if (patch.project !== undefined) push('project', patch.project)
  if (patch.notes !== undefined) push('notes', patch.notes)

  if (columns.length === 0) return getTask(db, id)

  // Setting status done through update must also stamp completed_at, the same as completeTask.
  if (patch.status === 'done') push('completed_at', at)
  if (patch.status && patch.status !== 'done') {
    columns.push('completed_at = NULL')
  }
  push('updated_at', at)
  params.push(id)

  db.prepare(`UPDATE tasks SET ${columns.join(', ')} WHERE id = ?`).run(...params)
  return getTask(db, id)
}

/**
 * One transaction: mark done, stamp the time, write the activity row, and auto-log a quota when the
 * task kind maps to one (PRD P3). Returns null when the task does not exist.
 */
export function completeTask(
  db: DB,
  id: number,
  at: string
): { task: Task; autoLoggedQuotas: Quota[] } | null {
  const run = db.transaction((): { task: Task; autoLoggedQuotas: Quota[] } | null => {
    const before = getTask(db, id)
    if (!before) return null
    if (before.status === 'done') return { task: before, autoLoggedQuotas: [] }

    db.prepare(`UPDATE tasks SET status = 'done', completed_at = ?, updated_at = ? WHERE id = ?`).run(at, at, id)
    logActivity(db, {
      ts: at,
      type: 'task_done',
      ref: String(id),
      detail: JSON.stringify({ title: before.title, kind: before.kind })
    })
    const autoLoggedQuotas = autoLogQuotaForTaskKind(db, before.kind, at, `task:${id}`)
    return { task: getTask(db, id) as Task, autoLoggedQuotas }
  })

  return run()
}

// --- goals ----------------------------------------------------------------

export type GoalHorizon = 'week' | 'month' | 'quarter' | 'long'
export type Goal = {
  id: number
  title: string
  horizon: GoalHorizon
  why: string | null
  status: string
  createdAt: string
}

type GoalRow = { id: number; title: string; horizon: GoalHorizon; why: string | null; status: string; created_at: string }

function toGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    title: row.title,
    horizon: row.horizon,
    why: row.why,
    status: row.status,
    createdAt: row.created_at
  }
}

export function createGoal(
  db: DB,
  input: { title: string; horizon: GoalHorizon; why?: string | null; status?: string },
  at: string
): Goal {
  const result = db
    .prepare('INSERT INTO goals (title, horizon, why, status, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(input.title, input.horizon, input.why ?? null, input.status ?? 'active', at)
  return getGoal(db, Number(result.lastInsertRowid)) as Goal
}

export function getGoal(db: DB, id: number): Goal | null {
  const row = db
    .prepare<GoalRow>('SELECT id, title, horizon, why, status, created_at FROM goals WHERE id = ?')
    .get(id)
  return row ? toGoal(row) : null
}

export function listGoals(db: DB, filter: { status?: string } = {}): Goal[] {
  const clause = filter.status ? ' WHERE status = ?' : ''
  const params = filter.status ? [filter.status] : []
  return db
    .prepare<GoalRow>(`SELECT id, title, horizon, why, status, created_at FROM goals${clause} ORDER BY id`)
    .all(...params)
    .map(toGoal)
}
