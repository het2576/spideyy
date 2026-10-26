// Grow feed polling (PRD 10.2): fetch each source, store new items by external_id, every 6 hours
// and on demand. YouTube sources fall back to the channel or playlist page when the feed is down.

import { toZonedIso } from '../core/dates'
import * as contentRepo from '../db/repos/content'
import * as learningRepo from '../db/repos/learning'
import { readSettings } from '../db/settings'
import type { DB } from '../db/types'
import type { FetchText } from './net'
import { parseFeed, type FeedItem } from './rss'
import { pageUrlForFeed, parseYoutubePage } from './youtube-resolve'

export const POLL_HOURS = 6
/** PRD 10.2: duration is not in the feed, so 20 minutes until Het corrects it. */
export const DEFAULT_ITEM_MINUTES = 20
/** A source added today should offer its latest videos, not its whole back catalogue. */
export const FIRST_SYNC_LIMIT = 5

type SourceRef = { type: contentRepo.ContentSourceType; feedUrl: string | null }

export function syncDue(lastCheckedAt: string | null, now: Date): boolean {
  if (lastCheckedAt === null) return true
  return now.getTime() - new Date(lastCheckedAt).getTime() >= POLL_HOURS * 60 * 60 * 1000
}

/** Items plus the feed or page title. Throws with a short reason when nothing could be read. */
export async function fetchSourceList(source: SourceRef, fetchText: FetchText): Promise<{ title: string | null; items: FeedItem[] }> {
  if (!source.feedUrl) throw new Error('this source has no feed url')

  const feed = await fetchText(source.feedUrl)
  if (feed.ok) {
    const parsed = parseFeed(feed.text)
    if (parsed.items.length > 0) return parsed
  }

  const isYoutube = source.type === 'youtube_channel' || source.type === 'youtube_playlist'
  const page = isYoutube ? pageUrlForFeed(source.feedUrl) : null
  if (page) {
    const response = await fetchText(page)
    if (response.ok) {
      const parsed = parseYoutubePage(response.text)
      if (parsed.items.length > 0) return parsed
    }
  }

  throw new Error(feed.ok ? 'the feed had no items' : `the feed answered ${feed.status}`)
}

export async function fetchSourceItems(source: SourceRef, fetchText: FetchText): Promise<FeedItem[]> {
  return (await fetchSourceList(source, fetchText)).items
}

function newestFirst(items: FeedItem[]): FeedItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const at = a.item.publishedAt ? new Date(a.item.publishedAt).getTime() : null
      const bt = b.item.publishedAt ? new Date(b.item.publishedAt).getTime() : null
      if (at !== null && bt !== null && at !== bt) return bt - at
      return a.index - b.index
    })
    .map(({ item }) => item)
}

export type SyncResult = { sourceId: number; added: number; error?: string }

export async function syncSource(
  db: DB,
  source: contentRepo.ContentSource,
  fetchText: FetchText,
  now: Date
): Promise<SyncResult> {
  const at = toZonedIso(now, readSettings(db).timeZone)
  const firstSync = source.lastCheckedAt === null

  let items: FeedItem[]
  try {
    items = newestFirst(await fetchSourceItems(source, fetchText))
  } catch (error) {
    // Stamp the check anyway so a dead feed is retried in six hours, not every scheduler tick.
    contentRepo.touchSource(db, source.id, at)
    return { sourceId: source.id, added: 0, error: error instanceof Error ? error.message : String(error) }
  }

  const fresh = items.filter((item) => !learningRepo.findItemByExternalId(db, item.externalId))
  const take = firstSync ? fresh.slice(0, FIRST_SYNC_LIMIT) : fresh
  const start = learningRepo.listItems(db, { bucket: 'grow' }).reduce((max, item) => Math.max(max, item.position), 0)

  const added = learningRepo.insertItems(
    db,
    take.map((item, index) => ({
      bucket: 'grow' as const,
      title: item.title,
      url: item.url,
      estMinutes: item.estMinutes ?? DEFAULT_ITEM_MINUTES,
      position: start + index + 1,
      sourceId: source.id,
      externalId: item.externalId,
      publishedAt: item.publishedAt
    }))
  )
  contentRepo.touchSource(db, source.id, at)
  return { sourceId: source.id, added }
}

/** Every Grow source that is due (or all of them when forced). Chill sources are stored, not polled. */
export async function syncAll(db: DB, fetchText: FetchText, now: Date, force = false): Promise<SyncResult[]> {
  const results: SyncResult[] = []
  for (const source of contentRepo.listSources(db, { bucket: 'grow' })) {
    if (!source.feedUrl || source.type === 'manual') continue
    if (!force && !syncDue(source.lastCheckedAt, now)) continue
    results.push(await syncSource(db, source, fetchText, now))
  }
  return results
}
