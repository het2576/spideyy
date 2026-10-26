// Repositories for topics, topic_sessions, learning_tracks, learning_items and track_modules
// (PRD section 7). Row writes only; activity_log and quota side effects are orchestrated by the
// caller, except for skips, where the log IS the down-ranking data and is written in one
// transaction with the row update.

import type {
  LearningBucket,
  LearningItem,
  LearningItemStatus,
  LearningTrack,
  LearnFormat,
  Topic,
  TopicLevel,
  TopicSession,
  TopicSessionStatus,
  TrackKind
} from '../../core/types'
import { logActivity } from './system'
import type { DB } from '../types'

// --- topics ---------------------------------------------------------------

type TopicRow = {
  id: number
  name: string
  why: string | null
  active: number
  weight: number
  level: TopicLevel
  last_touched_at: string | null
}

function toTopic(row: TopicRow): Topic {
  return {
    id: row.id,
    name: row.name,
    why: row.why,
    active: row.active === 1,
    weight: row.weight,
    level: row.level,
    lastTouchedAt: row.last_touched_at
  }
}

const SELECT_TOPIC = 'SELECT id, name, why, active, weight, level, last_touched_at FROM topics'

export type NewTopic = { name: string; why?: string | null; level?: TopicLevel; weight?: number; active?: boolean }

export function createTopic(db: DB, input: NewTopic, at: string): Topic {
  const result = db
    .prepare('INSERT INTO topics (name, why, active, weight, level, last_touched_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)')
    .run(input.name, input.why ?? null, input.active === false ? 0 : 1, input.weight ?? 1, input.level ?? 'new', at)
  return getTopic(db, Number(result.lastInsertRowid)) as Topic
}

export function getTopic(db: DB, id: number): Topic | null {
  const row = db.prepare<TopicRow>(`${SELECT_TOPIC} WHERE id = ?`).get(id)
  return row ? toTopic(row) : null
}

export function listTopics(db: DB, filter: { activeOnly?: boolean } = {}): Topic[] {
  const clause = filter.activeOnly ? ' WHERE active = 1' : ''
  return db
    .prepare<TopicRow>(`${SELECT_TOPIC}${clause} ORDER BY id`)
    .all()
    .map(toTopic)
}

export function findTopicsByName(db: DB, name: string): Topic[] {
  return db
    .prepare<TopicRow>(`${SELECT_TOPIC} WHERE name = ? COLLATE NOCASE ORDER BY id`)
    .all(name)
    .map(toTopic)
}

export function updateTopic(
  db: DB,
  id: number,
  patch: Partial<{ name: string; why: string | null; active: boolean; weight: number; level: TopicLevel; lastTouchedAt: string | null }>
): Topic | null {
  const columns: string[] = []
  const params: unknown[] = []
  if (patch.name !== undefined) {
    columns.push('name = ?')
    params.push(patch.name)
  }
  if (patch.why !== undefined) {
    columns.push('why = ?')
    params.push(patch.why)
  }
  if (patch.active !== undefined) {
    columns.push('active = ?')
    params.push(patch.active ? 1 : 0)
  }
  if (patch.weight !== undefined) {
    columns.push('weight = ?')
    params.push(patch.weight)
  }
  if (patch.level !== undefined) {
    columns.push('level = ?')
    params.push(patch.level)
  }
  if (patch.lastTouchedAt !== undefined) {
    columns.push('last_touched_at = ?')
    params.push(patch.lastTouchedAt)
  }
  if (columns.length === 0) return getTopic(db, id)
  params.push(id)
  db.prepare(`UPDATE topics SET ${columns.join(', ')} WHERE id = ?`).run(...params)
  return getTopic(db, id)
}

export function touchTopic(db: DB, id: number, at: string): void {
  db.prepare('UPDATE topics SET last_touched_at = ? WHERE id = ?').run(at, id)
}

// --- topic_sessions -------------------------------------------------------

type SessionRow = {
  id: number
  topic_id: number
  format: LearnFormat
  link: string | null
  est_minutes: number
  status: TopicSessionStatus
  output_note: string | null
  offered_at: string
  done_at: string | null
}

function toSession(row: SessionRow): TopicSession {
  return {
    id: row.id,
    topicId: row.topic_id,
    format: row.format,
    link: row.link,
    estMinutes: row.est_minutes,
    status: row.status,
    outputNote: row.output_note,
    offeredAt: row.offered_at,
    doneAt: row.done_at
  }
}

const SELECT_SESSION =
  'SELECT id, topic_id, format, link, est_minutes, status, output_note, offered_at, done_at FROM topic_sessions'

export type NewTopicSession = {
  topicId: number
  format: LearnFormat
  link?: string | null
  estMinutes: number
  status?: TopicSessionStatus
  outputNote?: string | null
}

export function createTopicSession(db: DB, input: NewTopicSession, offeredAt: string): TopicSession {
  const result = db
    .prepare(
      'INSERT INTO topic_sessions (topic_id, format, link, est_minutes, status, output_note, offered_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)'
    )
    .run(
      input.topicId,
      input.format,
      input.link ?? null,
      input.estMinutes,
      input.status ?? 'offered',
      input.outputNote ?? null,
      offeredAt
    )
  return getTopicSession(db, Number(result.lastInsertRowid)) as TopicSession
}

export function getTopicSession(db: DB, id: number): TopicSession | null {
  const row = db.prepare<SessionRow>(`${SELECT_SESSION} WHERE id = ?`).get(id)
  return row ? toSession(row) : null
}

export function listTopicSessions(
  db: DB,
  filter: { topicId?: number; status?: TopicSessionStatus; since?: string; limit?: number } = {}
): TopicSession[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.topicId !== undefined) {
    where.push('topic_id = ?')
    params.push(filter.topicId)
  }
  if (filter.status) {
    where.push('status = ?')
    params.push(filter.status)
  }
  if (filter.since) {
    where.push('offered_at >= ?')
    params.push(filter.since)
  }
  const clause = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  const limit = filter.limit && filter.limit > 0 ? ` LIMIT ${Math.trunc(filter.limit)}` : ''
  return db
    .prepare<SessionRow>(`${SELECT_SESSION}${clause} ORDER BY offered_at DESC, id DESC${limit}`)
    .all(...params)
    .map(toSession)
}

export function updateTopicSession(
  db: DB,
  id: number,
  patch: Partial<{ status: TopicSessionStatus; outputNote: string | null; link: string | null; doneAt: string | null }>
): TopicSession | null {
  const columns: string[] = []
  const params: unknown[] = []
  if (patch.status !== undefined) {
    columns.push('status = ?')
    params.push(patch.status)
  }
  if (patch.outputNote !== undefined) {
    columns.push('output_note = ?')
    params.push(patch.outputNote)
  }
  if (patch.link !== undefined) {
    columns.push('link = ?')
    params.push(patch.link)
  }
  if (patch.doneAt !== undefined) {
    columns.push('done_at = ?')
    params.push(patch.doneAt)
  }
  if (columns.length === 0) return getTopicSession(db, id)
  params.push(id)
  db.prepare(`UPDATE topic_sessions SET ${columns.join(', ')} WHERE id = ?`).run(...params)
  return getTopicSession(db, id)
}

export function completeTopicSession(
  db: DB,
  id: number,
  doneAt: string,
  outputNote?: string | null
): TopicSession | null {
  const session = getTopicSession(db, id)
  if (!session) return null
  const updated = updateTopicSession(db, id, {
    status: 'done',
    doneAt,
    ...(outputNote === undefined ? {} : { outputNote })
  })
  touchTopic(db, session.topicId, doneAt)
  return updated
}

/** Most recent session on a topic that actually happened (not merely offered). */
export function lastSessionForTopic(db: DB, topicId: number): TopicSession | null {
  const row = db
    .prepare<SessionRow>(
      `${SELECT_SESSION} WHERE topic_id = ? AND status IN ('doing','done') ORDER BY offered_at DESC, id DESC LIMIT 1`
    )
    .get(topicId)
  return row ? toSession(row) : null
}

// --- learning_tracks ------------------------------------------------------

type TrackRow = {
  id: number
  name: string
  kind: TrackKind
  source_url: string | null
  active: number
  weight: number
  target_per_week: number | null
  require_project: number
  created_at: string
}

export type LearningTrackRow = LearningTrack & { sourceUrl: string | null; createdAt: string }

function toTrack(row: TrackRow): LearningTrackRow {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    active: row.active === 1,
    weight: row.weight,
    targetPerWeek: row.target_per_week,
    requireProject: row.require_project === 1,
    sourceUrl: row.source_url,
    createdAt: row.created_at
  }
}

const SELECT_TRACK =
  'SELECT id, name, kind, source_url, active, weight, target_per_week, require_project, created_at FROM learning_tracks'

export type NewTrack = {
  name: string
  kind: TrackKind
  sourceUrl?: string | null
  weight?: number
  targetPerWeek?: number | null
  requireProject?: boolean
  active?: boolean
}

export function createTrack(db: DB, input: NewTrack, at: string): LearningTrackRow {
  const result = db
    .prepare(
      'INSERT INTO learning_tracks (name, kind, source_url, active, weight, target_per_week, require_project, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      input.name,
      input.kind,
      input.sourceUrl ?? null,
      input.active === false ? 0 : 1,
      input.weight ?? 1,
      input.targetPerWeek ?? null,
      input.requireProject ? 1 : 0,
      at
    )
  return getTrack(db, Number(result.lastInsertRowid)) as LearningTrackRow
}

export function getTrack(db: DB, id: number): LearningTrackRow | null {
  const row = db.prepare<TrackRow>(`${SELECT_TRACK} WHERE id = ?`).get(id)
  return row ? toTrack(row) : null
}

export function listTracks(db: DB, filter: { activeOnly?: boolean } = {}): LearningTrackRow[] {
  const clause = filter.activeOnly ? ' WHERE active = 1' : ''
  return db
    .prepare<TrackRow>(`${SELECT_TRACK}${clause} ORDER BY id`)
    .all()
    .map(toTrack)
}

export function updateTrack(
  db: DB,
  id: number,
  patch: Partial<{
    name: string
    active: boolean
    weight: number
    targetPerWeek: number | null
    requireProject: boolean
  }>
): LearningTrackRow | null {
  const columns: string[] = []
  const params: unknown[] = []
  if (patch.name !== undefined) {
    columns.push('name = ?')
    params.push(patch.name)
  }
  if (patch.active !== undefined) {
    columns.push('active = ?')
    params.push(patch.active ? 1 : 0)
  }
  if (patch.weight !== undefined) {
    columns.push('weight = ?')
    params.push(patch.weight)
  }
  if (patch.targetPerWeek !== undefined) {
    columns.push('target_per_week = ?')
    params.push(patch.targetPerWeek)
  }
  if (patch.requireProject !== undefined) {
    columns.push('require_project = ?')
    params.push(patch.requireProject ? 1 : 0)
  }
  if (columns.length === 0) return getTrack(db, id)
  params.push(id)
  db.prepare(`UPDATE learning_tracks SET ${columns.join(', ')} WHERE id = ?`).run(...params)
  return getTrack(db, id)
}

// --- learning_items -------------------------------------------------------

type ItemRow = {
  id: number
  bucket: LearningBucket
  track_id: number | null
  module: string | null
  title: string
  url: string | null
  est_minutes: number | null
  position: number
  status: LearningItemStatus
  skipped_at: string | null
  source_id: number | null
  external_id: string | null
  published_at: string | null
  done_at: string | null
}

function toItem(row: ItemRow): LearningItem {
  return {
    id: row.id,
    bucket: row.bucket,
    trackId: row.track_id,
    module: row.module,
    title: row.title,
    url: row.url,
    estMinutes: row.est_minutes,
    position: row.position,
    status: row.status,
    sourceId: row.source_id,
    publishedAt: row.published_at,
    doneAt: row.done_at
  }
}

const SELECT_ITEM =
  'SELECT id, bucket, track_id, module, title, url, est_minutes, position, status, skipped_at, source_id, external_id, published_at, done_at FROM learning_items'

export type NewLearningItem = {
  bucket: LearningBucket
  trackId?: number | null
  module?: string | null
  title: string
  url?: string | null
  estMinutes?: number | null
  position: number
  status?: LearningItemStatus
  sourceId?: number | null
  externalId?: string | null
  publishedAt?: string | null
}

/** Bulk insert for a pasted list or an import. Items whose external_id already exists are skipped. */
export function insertItems(db: DB, items: NewLearningItem[]): number {
  const insert = db.prepare(
    `INSERT INTO learning_items (bucket, track_id, module, title, url, est_minutes, position, status, skipped_at, source_id, external_id, published_at, done_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL)`
  )
  const run = db.transaction(() => {
    let inserted = 0
    for (const item of items) {
      if (item.externalId && findItemByExternalId(db, item.externalId)) continue
      insert.run(
        item.bucket,
        item.trackId ?? null,
        item.module ?? null,
        item.title,
        item.url ?? null,
        item.estMinutes ?? null,
        item.position,
        item.status ?? 'queued',
        item.sourceId ?? null,
        item.externalId ?? null,
        item.publishedAt ?? null
      )
      inserted += 1
    }
    return inserted
  })
  return run()
}

export function findItemByExternalId(db: DB, externalId: string): LearningItem | null {
  const row = db.prepare<ItemRow>(`${SELECT_ITEM} WHERE external_id = ? LIMIT 1`).get(externalId)
  return row ? toItem(row) : null
}

export function getLearningItem(db: DB, id: number): LearningItem | null {
  const row = db.prepare<ItemRow>(`${SELECT_ITEM} WHERE id = ?`).get(id)
  return row ? toItem(row) : null
}

export function listItems(
  db: DB,
  filter: {
    bucket?: LearningBucket
    trackId?: number
    status?: LearningItemStatus
    limit?: number
  } = {}
): LearningItem[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.bucket) {
    where.push('bucket = ?')
    params.push(filter.bucket)
  }
  if (filter.trackId !== undefined) {
    where.push('track_id = ?')
    params.push(filter.trackId)
  }
  if (filter.status) {
    where.push('status = ?')
    params.push(filter.status)
  }
  const clause = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
  const limit = filter.limit && filter.limit > 0 ? ` LIMIT ${Math.trunc(filter.limit)}` : ''
  return db
    .prepare<ItemRow>(`${SELECT_ITEM}${clause} ORDER BY position, id${limit}`)
    .all(...params)
    .map(toItem)
}

export function markLearningItemDone(db: DB, id: number, doneAt: string): LearningItem | null {
  const item = getLearningItem(db, id)
  if (!item) return null
  db.prepare(`UPDATE learning_items SET status = 'done', done_at = ? WHERE id = ?`).run(doneAt, id)
  return getLearningItem(db, id)
}

/**
 * Records a skip: stamps skipped_at and writes an activity row, in one transaction.
 *
 * The item stays 'queued'. Reading 6.7, a skip down-ranks an item for three days after the second
 * skip inside seven days; it does not remove it forever. The 'skipped' status is there for a hard
 * removal, which is a different action.
 */
export function recordItemSkip(
  db: DB,
  itemId: number,
  reason: string | null,
  at: string
): LearningItem | null {
  const item = getLearningItem(db, itemId)
  if (!item) return null
  const run = db.transaction(() => {
    db.prepare('UPDATE learning_items SET skipped_at = ? WHERE id = ?').run(at, itemId)
    logActivity(db, {
      ts: at,
      type: 'item_skipped',
      ref: String(itemId),
      detail: JSON.stringify({ trackId: item.trackId, reason: reason ?? null })
    })
  })
  run()
  return getLearningItem(db, itemId)
}

export function countTrackItems(db: DB, trackId: number): { total: number; done: number } {
  const row = db
    .prepare<{ total: number; done: number }>(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done FROM learning_items WHERE track_id = ?`
    )
    .get(trackId)
  return { total: row?.total ?? 0, done: row?.done ?? 0 }
}

// --- track_modules --------------------------------------------------------

export type TrackModule = { id: number; trackId: number; name: string; position: number; projectTaskId: number | null }

type ModuleRow = { id: number; track_id: number; name: string; position: number; project_task_id: number | null }

export function createModule(
  db: DB,
  input: { trackId: number; name: string; position: number; projectTaskId?: number | null }
): TrackModule {
  const result = db
    .prepare('INSERT INTO track_modules (track_id, name, position, project_task_id) VALUES (?, ?, ?, ?)')
    .run(input.trackId, input.name, input.position, input.projectTaskId ?? null)
  const row = db
    .prepare<ModuleRow>('SELECT id, track_id, name, position, project_task_id FROM track_modules WHERE id = ?')
    .get(Number(result.lastInsertRowid)) as ModuleRow
  return {
    id: row.id,
    trackId: row.track_id,
    name: row.name,
    position: row.position,
    projectTaskId: row.project_task_id
  }
}

export function listModules(db: DB, trackId: number): TrackModule[] {
  return db
    .prepare<ModuleRow>(
      'SELECT id, track_id, name, position, project_task_id FROM track_modules WHERE track_id = ? ORDER BY position, id'
    )
    .all(trackId)
    .map((row) => ({
      id: row.id,
      trackId: row.track_id,
      name: row.name,
      position: row.position,
      projectTaskId: row.project_task_id
    }))
}

// --- corrections and lookups used by the tools and the panel -----------------

/** "that one was 50 minutes" (PRD 10.2): one correction, stored per item. */
export function setItemEstMinutes(db: DB, id: number, minutes: number): LearningItem | null {
  db.prepare('UPDATE learning_items SET est_minutes = ? WHERE id = ?').run(minutes, id)
  return getLearningItem(db, id)
}

export function setItemStatus(db: DB, id: number, status: LearningItemStatus): LearningItem | null {
  db.prepare('UPDATE learning_items SET status = ? WHERE id = ?').run(status, id)
  return getLearningItem(db, id)
}

/** The item most recently finished, which is what "that one" means right after a Done. */
export function lastDoneItem(db: DB): LearningItem | null {
  const row = db
    .prepare<ItemRow>(`${SELECT_ITEM} WHERE status = 'done' AND done_at IS NOT NULL ORDER BY done_at DESC, id DESC LIMIT 1`)
    .get()
  return row ? toItem(row) : null
}

export function deleteTopic(db: DB, id: number): void {
  db.transaction(() => {
    db.prepare('DELETE FROM topic_sessions WHERE topic_id = ?').run(id)
    db.prepare('DELETE FROM topics WHERE id = ?').run(id)
  })()
}

export function deleteTrack(db: DB, id: number): void {
  db.transaction(() => {
    db.prepare('DELETE FROM learning_items WHERE track_id = ?').run(id)
    db.prepare('DELETE FROM track_modules WHERE track_id = ?').run(id)
    db.prepare('DELETE FROM learning_tracks WHERE id = ?').run(id)
  })()
}
