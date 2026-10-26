// Grow feed sync into learning_items (PRD 10.2): dedupe by external_id, default 20 minutes when the
// feed has no duration, poll every 6 hours, and a fresh source does not flood the queue.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { FetchText } from '../../src/content/net'
import { FIRST_SYNC_LIMIT, POLL_HOURS, syncDue, syncSource } from '../../src/content/sync'
import { migrate, openDatabase } from '../../src/db/index'
import * as content from '../../src/db/repos/content'
import * as learning from '../../src/db/repos/learning'
import { ensureSettingsDefaults } from '../../src/db/settings'
import type { DB } from '../../src/db/types'

const NOW = new Date('2026-10-22T10:00:00+05:30')
const fixture = (name: string): string => readFileSync(join(__dirname, '../fixtures/content', name), 'utf8')
const serve = (text: string): FetchText => async () => ({ ok: true, status: 200, text })

let db: DB

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
})

function channel(): content.ContentSource {
  return content.createSource(db, {
    type: 'youtube_channel',
    name: 'Fireship',
    feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCsBjURrPoezykLs9EqgamOA',
    bucket: 'grow'
  })
}

describe('syncSource', () => {
  it('stores new videos in the Grow bucket with a 20 minute default', async () => {
    const source = channel()
    const result = await syncSource(db, source, serve(fixture('youtube-feed.xml')), NOW)
    expect(result.added).toBe(2)

    const items = learning.listItems(db, { bucket: 'grow' })
    expect(items.map((item) => item.title)).toContain('Did Google just dethrone OpenAI & Anthropic?')
    expect(items.every((item) => item.estMinutes === 20 && item.sourceId === source.id)).toBe(true)
    expect(content.getSource(db, source.id)?.lastCheckedAt).toBe('2026-10-22T10:00:00+05:30')
  })

  it('never stores the same video twice', async () => {
    const source = channel()
    await syncSource(db, source, serve(fixture('youtube-feed.xml')), NOW)
    const again = await syncSource(db, source, serve(fixture('youtube-feed.xml')), NOW)
    expect(again.added).toBe(0)
    expect(learning.listItems(db, { bucket: 'grow' })).toHaveLength(2)
  })

  it('keeps real durations from a podcast feed', async () => {
    const source = content.createSource(db, { type: 'podcast_rss', name: 'Pod', feedUrl: 'https://example.com/pod.xml', bucket: 'grow' })
    await syncSource(db, source, serve(fixture('podcast-feed.xml')), NOW)
    expect(learning.listItems(db, { bucket: 'grow' }).map((item) => item.estMinutes).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([13, 14, 63])
  })

  it('only takes the newest few on a first sync so the queue is not flooded', async () => {
    const entries = Array.from({ length: 9 }, (_, index) =>
      `<entry><yt:videoId>vid${index}</yt:videoId><title>Video ${index}</title><link rel="alternate" href="https://www.youtube.com/watch?v=vid${index}"/><published>2026-10-${String(20 - index).padStart(2, '0')}T10:00:00+00:00</published></entry>`
    ).join('')
    const feed = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Many</title>${entries}</feed>`
    const result = await syncSource(db, channel(), serve(feed), NOW)
    expect(result.added).toBe(FIRST_SYNC_LIMIT)
    expect(learning.listItems(db, { bucket: 'grow' }).map((item) => item.title)).toContain('Video 0')
  })

  it('reports a failure without throwing', async () => {
    const failing: FetchText = async () => ({ ok: false, status: 404, text: '' })
    const source = content.createSource(db, { type: 'podcast_rss', name: 'Down', feedUrl: 'https://example.com/down.xml', bucket: 'grow' })
    const result = await syncSource(db, source, failing, NOW)
    expect(result.added).toBe(0)
    expect(result.error).toMatch(/404|no items/i)
  })
})

describe('syncDue', () => {
  it(`polls every ${POLL_HOURS} hours`, () => {
    expect(syncDue(null, NOW)).toBe(true)
    expect(syncDue('2026-10-22T05:00:00+05:30', NOW)).toBe(false)
    expect(syncDue('2026-10-22T03:30:00+05:30', NOW)).toBe(true)
  })
})
