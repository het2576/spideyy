// Repositories for `content_sources` and `watchlist` (PRD section 7).
// Resolving an actual feed or playlist is M6 work; here we only store what we were given.

import type { WatchItem, WatchKind, WatchStatus } from '../../core/types'
import type { DB } from '../types'

export type ContentSourceType = 'youtube_channel' | 'youtube_playlist' | 'podcast_rss' | 'manual'
export type ContentBucket = 'grow' | 'chill'

export type ContentSource = {
  id: number
  type: ContentSourceType
  name: string
  feedUrl: string | null
  bucket: ContentBucket
  lastCheckedAt: string | null
}

type SourceRow = {
  id: number
  type: ContentSourceType
  name: string
  feed_url: string | null
  bucket: ContentBucket
  last_checked_at: string | null
}

function toSource(row: SourceRow): ContentSource {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    feedUrl: row.feed_url,
    bucket: row.bucket,
    lastCheckedAt: row.last_checked_at
  }
}

export function createSource(
  db: DB,
  input: { type: ContentSourceType; name: string; feedUrl?: string | null; bucket: ContentBucket }
): ContentSource {
  const result = db
    .prepare(
      'INSERT INTO content_sources (type, name, feed_url, bucket, last_checked_at) VALUES (?, ?, ?, ?, NULL)'
    )
    .run(input.type, input.name, input.feedUrl ?? null, input.bucket)
  return getSource(db, Number(result.lastInsertRowid)) as ContentSource
}

export function getSource(db: DB, id: number): ContentSource | null {
  const row = db
    .prepare<SourceRow>('SELECT id, type, name, feed_url, bucket, last_checked_at FROM content_sources WHERE id = ?')
    .get(id)
  return row ? toSource(row) : null
}

export function listSources(db: DB, filter: { bucket?: ContentBucket } = {}): ContentSource[] {
  const clause = filter.bucket ? ' WHERE bucket = ?' : ''
  const params = filter.bucket ? [filter.bucket] : []
  return db
    .prepare<SourceRow>(
      `SELECT id, type, name, feed_url, bucket, last_checked_at FROM content_sources${clause} ORDER BY id`
    )
    .all(...params)
    .map(toSource)
}

export function findSourceByFeedUrl(db: DB, feedUrl: string): ContentSource | null {
  const row = db
    .prepare<SourceRow>(
      'SELECT id, type, name, feed_url, bucket, last_checked_at FROM content_sources WHERE feed_url = ?'
    )
    .get(feedUrl)
  return row ? toSource(row) : null
}

export function touchSource(db: DB, id: number, at: string): void {
  db.prepare('UPDATE content_sources SET last_checked_at = ? WHERE id = ?').run(at, id)
}

// --- watchlist ------------------------------------------------------------

type WatchRow = {
  id: number
  title: string
  kind: WatchKind
  status: WatchStatus
  last_episode: string | null
  notes: string | null
}

function toWatch(row: WatchRow): WatchItem {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    status: row.status,
    lastEpisode: row.last_episode,
    notes: row.notes
  }
}

export function createWatchItem(
  db: DB,
  input: {
    title: string
    kind: WatchKind
    status?: WatchStatus
    lastEpisode?: string | null
    notes?: string | null
  }
): WatchItem {
  const result = db
    .prepare('INSERT INTO watchlist (title, kind, status, last_episode, notes) VALUES (?, ?, ?, ?, ?)')
    .run(input.title, input.kind, input.status ?? 'queued', input.lastEpisode ?? null, input.notes ?? null)
  return getWatchItem(db, Number(result.lastInsertRowid)) as WatchItem
}

export function getWatchItem(db: DB, id: number): WatchItem | null {
  const row = db
    .prepare<WatchRow>('SELECT id, title, kind, status, last_episode, notes FROM watchlist WHERE id = ?')
    .get(id)
  return row ? toWatch(row) : null
}

export function listWatchlist(db: DB, filter: { status?: WatchStatus } = {}): WatchItem[] {
  const clause = filter.status ? ' WHERE status = ?' : ''
  const params = filter.status ? [filter.status] : []
  return db
    .prepare<WatchRow>(`SELECT id, title, kind, status, last_episode, notes FROM watchlist${clause} ORDER BY id`)
    .all(...params)
    .map(toWatch)
}

export function updateWatchItem(
  db: DB,
  id: number,
  patch: Partial<{ title: string; kind: WatchKind; status: WatchStatus; lastEpisode: string | null; notes: string | null }>
): WatchItem | null {
  const columns: string[] = []
  const params: unknown[] = []
  if (patch.title !== undefined) {
    columns.push('title = ?')
    params.push(patch.title)
  }
  if (patch.kind !== undefined) {
    columns.push('kind = ?')
    params.push(patch.kind)
  }
  if (patch.status !== undefined) {
    columns.push('status = ?')
    params.push(patch.status)
  }
  if (patch.lastEpisode !== undefined) {
    columns.push('last_episode = ?')
    params.push(patch.lastEpisode)
  }
  if (patch.notes !== undefined) {
    columns.push('notes = ?')
    params.push(patch.notes)
  }
  if (columns.length === 0) return getWatchItem(db, id)
  params.push(id)
  db.prepare(`UPDATE watchlist SET ${columns.join(', ')} WHERE id = ?`).run(...params)
  return getWatchItem(db, id)
}

/** Removes a source and the queued items it brought in. Finished items stay as history. */
export function deleteSource(db: DB, id: number): void {
  db.transaction(() => {
    db.prepare("DELETE FROM learning_items WHERE source_id = ? AND status != 'done'").run(id)
    db.prepare('UPDATE learning_items SET source_id = NULL WHERE source_id = ?').run(id)
    db.prepare('DELETE FROM content_sources WHERE id = ?').run(id)
  })()
}

export function deleteWatchItem(db: DB, id: number): void {
  db.prepare('DELETE FROM watchlist WHERE id = ?').run(id)
}
