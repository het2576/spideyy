// M6 tool paths with the network injected: a link becomes an editable preview (never a silent
// import), a channel is resolved and fetched, saving the edited preview creates ordered items, and
// a duration can be corrected after the fact.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { callTool, createToolContext } from '../../src/agent/tools'
import { clearPendingTrack, getPendingTrack, saveTrack } from '../../src/agent/tracks'
import type { FetchText } from '../../src/content/net'
import { migrate, openDatabase } from '../../src/db/index'
import * as content from '../../src/db/repos/content'
import * as learning from '../../src/db/repos/learning'
import { ensureSettingsDefaults } from '../../src/db/settings'
import type { DB } from '../../src/db/types'

const NOW = new Date('2026-10-22T20:00:00+05:30')
const fixture = (name: string): string => readFileSync(join(__dirname, '../fixtures/content', name), 'utf8')
const ROADMAP = 'https://ai-engineer-roadmap-2026.vercel.app/100-days/'

const web: FetchText = async (url) => {
  if (url === ROADMAP) return { ok: true, status: 200, text: fixture('roadmap-index.html') }
  if (url.startsWith(ROADMAP)) return { ok: true, status: 200, text: fixture('roadmap-module.html') }
  if (url === 'https://www.youtube.com/@Fireship') return { ok: true, status: 200, text: fixture('youtube-handle.html') }
  if (url.startsWith('https://www.youtube.com/feeds/videos.xml')) return { ok: true, status: 200, text: fixture('youtube-feed.xml') }
  return { ok: false, status: 404, text: '' }
}

let db: DB

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
})

describe('add_learning_track with a link', () => {
  it('parks an editable preview and saves nothing yet', async () => {
    const ctx = createToolContext(db, NOW, { fetchText: web })
    const result = (await callTool('add_learning_track', { name: 'CampusX', kind: 'roadmap', sourceUrlOrList: ROADMAP }, ctx)) as {
      track: unknown
      preview: { modules: number; items: number; text: string }
    }
    expect(result.track).toBeNull()
    expect(result.preview).toMatchObject({ modules: 6, items: 36 })
    expect(learning.listTracks(db)).toHaveLength(0)
    expect(getPendingTrack(db)?.preview.modules[0].name).toBe('LLM Fundamentals')
  })

  it('saves the edited text as a track with modules in order', () => {
    const saved = saveTrack(db, NOW, {
      name: 'CampusX',
      kind: 'roadmap',
      sourceUrl: ROADMAP,
      text: '# LLM Fundamentals\nWhat an LLM Does\nTokens\n\n# RAG\nChunking',
      options: { targetPerWeek: 4 }
    })
    expect(saved.itemCount).toBe(3)
    expect(learning.listModules(db, saved.track.id).map((module) => module.name)).toEqual(['LLM Fundamentals', 'RAG'])
    const items = learning.listItems(db, { trackId: saved.track.id })
    expect(items.map((item) => [item.title, item.module, item.position])).toEqual([
      ['What an LLM Does', 'LLM Fundamentals', 1],
      ['Tokens', 'LLM Fundamentals', 2],
      ['Chunking', 'RAG', 3]
    ])
    expect(learning.getTrack(db, saved.track.id)?.targetPerWeek).toBe(4)
    clearPendingTrack(db)
    expect(getPendingTrack(db)).toBeNull()
  })

  it('refuses an empty track', () => {
    expect(() => saveTrack(db, NOW, { name: 'x', kind: 'custom', sourceUrl: null, text: '\n\n' })).toThrow(/no items/)
  })
})

describe('add_content_source with the network', () => {
  it('resolves a handle, stores the feed and fetches the newest videos', async () => {
    const ctx = createToolContext(db, NOW, { fetchText: web })
    const result = (await callTool('add_content_source', { type: 'youtube_channel', urlOrHandle: '@Fireship', bucket: 'grow' }, ctx)) as {
      source: content.ContentSource
      added: number
    }
    expect(result.source.name).toBe('Fireship')
    expect(result.source.feedUrl).toBe('https://www.youtube.com/feeds/videos.xml?channel_id=UCsBjURrPoezykLs9EqgamOA')
    expect(result.added).toBe(2)
    expect(learning.listItems(db, { bucket: 'grow' })).toHaveLength(2)
  })

  it('does not add the same channel twice', async () => {
    const ctx = createToolContext(db, NOW, { fetchText: web })
    await callTool('add_content_source', { type: 'youtube_channel', urlOrHandle: '@Fireship', bucket: 'grow' }, ctx)
    await callTool('add_content_source', { type: 'youtube_channel', urlOrHandle: '@Fireship', bucket: 'grow' }, ctx)
    expect(content.listSources(db)).toHaveLength(1)
  })

  it('explains what to paste when a link is not a feed', async () => {
    const ctx = createToolContext(db, NOW, { fetchText: web })
    await expect(
      Promise.resolve(callTool('add_content_source', { type: 'podcast_rss', urlOrHandle: 'https://example.com/nope', bucket: 'grow' }, ctx))
    ).rejects.toThrow(/RSS link/)
  })
})

describe('set_item_minutes', () => {
  it('corrects the item that was just finished', () => {
    const ctx = createToolContext(db, NOW)
    learning.insertItems(db, [{ bucket: 'grow', title: 'Long talk', estMinutes: 20, position: 1 }])
    const item = learning.listItems(db)[0]
    callTool('mark_item_done', { itemId: item.id }, ctx)
    const result = callTool('set_item_minutes', { minutes: 50 }, ctx) as { item: { estMinutes: number } }
    expect(result.item.estMinutes).toBe(50)
  })

  it('fails clearly when there is nothing to correct', () => {
    expect(() => callTool('set_item_minutes', { minutes: 50 }, createToolContext(db, NOW))).toThrow(/no recent item/)
  })
})
