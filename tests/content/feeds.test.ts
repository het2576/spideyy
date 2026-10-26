// Feed parsing and YouTube resolution (PRD 10.2), against saved fixtures. No live network: every
// fetch goes through an injected fake.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDuration, parseFeed } from '../../src/content/rss'
import {
  classifyYoutube,
  extractChannelId,
  feedUrlFor,
  parseYoutubePage,
  resolveYoutube
} from '../../src/content/youtube-resolve'
import { fetchSourceItems } from '../../src/content/sync'
import type { FetchText } from '../../src/content/net'

const fixture = (name: string): string => readFileSync(join(__dirname, '../fixtures/content', name), 'utf8')

function fakeFetch(routes: Record<string, string | number>): FetchText & { calls: string[] } {
  const calls: string[] = []
  const fn = async (url: string) => {
    calls.push(url)
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix))
    if (!hit || typeof hit[1] === 'number') return { ok: false, status: typeof hit?.[1] === 'number' ? hit[1] : 404, text: '' }
    return { ok: true, status: 200, text: hit[1] }
  }
  return Object.assign(fn, { calls })
}

describe('parseFeed', () => {
  it('reads a YouTube Atom feed, entities and CDATA included', () => {
    const feed = parseFeed(fixture('youtube-feed.xml'))
    expect(feed.title).toBe('Fireship')
    expect(feed.items).toHaveLength(2)
    expect(feed.items[0]).toEqual({
      externalId: 'b2tjnxX8IHU',
      title: 'Did Google just dethrone OpenAI & Anthropic?',
      url: 'https://www.youtube.com/watch?v=b2tjnxX8IHU',
      publishedAt: '2026-10-21T17:00:06+00:00',
      estMinutes: null
    })
    expect(feed.items[1].title).toBe('The runtime wars are over... and Node won')
  })

  it('reads a podcast RSS feed with itunes durations', () => {
    const feed = parseFeed(fixture('podcast-feed.xml'))
    expect(feed.title).toBe('Latent Space Test Pod')
    expect(feed.items.map((item) => item.estMinutes)).toEqual([63, 13, 14])
    expect(feed.items[0].externalId).toBe('pod-ep-101')
    expect(feed.items[1].externalId).toBe('https://example.com/pod/small')
    expect(feed.items[2].externalId).toBe('https://example.com/pod/mcp')
    expect(feed.items[0].publishedAt).toBe('2026-10-20T08:00:00.000Z')
  })

  it('returns no items for something that is not a feed', () => {
    expect(parseFeed('<!DOCTYPE html><html><title>Error 404</title></html>').items).toEqual([])
  })
})

describe('parseDuration', () => {
  it('understands h:mm:ss, mm:ss and plain seconds', () => {
    expect(parseDuration('1:02:30')).toBe(63)
    expect(parseDuration('14:10')).toBe(14)
    expect(parseDuration('754')).toBe(13)
    expect(parseDuration('')).toBeNull()
    expect(parseDuration('soon')).toBeNull()
  })
})

describe('classifyYoutube', () => {
  it('recognises every link shape Het is likely to paste', () => {
    expect(classifyYoutube('@Fireship')).toEqual({ kind: 'handle', handle: 'Fireship' })
    expect(classifyYoutube('https://www.youtube.com/@Fireship/videos')).toEqual({ kind: 'handle', handle: 'Fireship' })
    expect(classifyYoutube('https://youtube.com/channel/UCsBjURrPoezykLs9EqgamOA')).toEqual({
      kind: 'channel',
      channelId: 'UCsBjURrPoezykLs9EqgamOA'
    })
    expect(classifyYoutube('UCsBjURrPoezykLs9EqgamOA')).toEqual({ kind: 'channel', channelId: 'UCsBjURrPoezykLs9EqgamOA' })
    expect(classifyYoutube('https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi')).toEqual({
      kind: 'playlist',
      playlistId: 'PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi'
    })
    expect(classifyYoutube('https://youtu.be/aircAruvnKk')).toEqual({ kind: 'video', videoId: 'aircAruvnKk' })
    expect(classifyYoutube('https://www.youtube.com/watch?v=aircAruvnKk&list=PLx')).toEqual({
      kind: 'playlist',
      playlistId: 'PLx'
    })
    expect(classifyYoutube('https://example.com/feed.xml')).toBeNull()
  })
})

describe('extractChannelId', () => {
  it('reads the owner from the canonical link, never a related channel', () => {
    expect(extractChannelId(fixture('youtube-handle.html'))).toBe('UCsBjURrPoezykLs9EqgamOA')
  })

  it('reads the owner of a video page from videoDetails', () => {
    const html = '<script>var x = {"videoDetails":{"videoId":"abc","title":"t","channelId":"UC1234567890123456789012"}};</script>'
    expect(extractChannelId(html)).toBe('UC1234567890123456789012')
  })

  it('returns null when nothing trustworthy is there', () => {
    expect(extractChannelId('<html><body>"channelId":"UCnotTheOwner00000000000"</body></html>')).toBeNull()
  })
})

describe('parseYoutubePage', () => {
  it('reads titles and real durations from a channel videos page', () => {
    const page = parseYoutubePage(fixture('youtube-channel-videos.html'))
    expect(page.title).toBe('Fireship')
    expect(page.items[0]).toMatchObject({
      externalId: 'b2tjnxX8IHU',
      title: 'Did Google just dethrone OpenAI and Anthropic?',
      url: 'https://www.youtube.com/watch?v=b2tjnxX8IHU',
      estMinutes: 7
    })
  })

  it('reads a playlist page in order', () => {
    const page = parseYoutubePage(fixture('youtube-playlist.html'))
    expect(page.title).toBe('Neural networks')
    expect(page.items[0].title).toBe('But what is a neural network? | Deep learning chapter 1')
    expect(page.items[0].estMinutes).toBe(19)
    expect(page.items).toHaveLength(4)
  })
})

describe('resolveYoutube', () => {
  it('turns a handle into a channel feed by reading the channel page', async () => {
    const fetchText = fakeFetch({ 'https://www.youtube.com/@Fireship': fixture('youtube-handle.html') })
    const resolved = await resolveYoutube('@Fireship', fetchText)
    expect(resolved).toEqual({
      type: 'youtube_channel',
      feedUrl: feedUrlFor({ kind: 'channel', channelId: 'UCsBjURrPoezykLs9EqgamOA' }),
      name: 'Fireship'
    })
  })

  it('asks for the channel id when the page gives nothing away', async () => {
    const fetchText = fakeFetch({ 'https://www.youtube.com/@Nobody': '<html></html>' })
    await expect(resolveYoutube('@Nobody', fetchText)).rejects.toThrow(/channel id/i)
  })

  it('needs no network for a playlist link', async () => {
    const fetchText = fakeFetch({})
    const resolved = await resolveYoutube('https://www.youtube.com/playlist?list=PLabc', fetchText)
    expect(resolved.feedUrl).toBe('https://www.youtube.com/feeds/videos.xml?playlist_id=PLabc')
    expect(fetchText.calls).toEqual([])
  })
})

describe('fetchSourceItems', () => {
  it('uses the RSS feed when it answers', async () => {
    const fetchText = fakeFetch({ 'https://www.youtube.com/feeds/videos.xml': fixture('youtube-feed.xml') })
    const items = await fetchSourceItems(
      { type: 'youtube_channel', feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCsBjURrPoezykLs9EqgamOA' },
      fetchText
    )
    expect(items).toHaveLength(2)
  })

  it('falls back to the channel videos page when the feed is down', async () => {
    const fetchText = fakeFetch({
      'https://www.youtube.com/feeds/videos.xml': 404,
      'https://www.youtube.com/channel/UCsBjURrPoezykLs9EqgamOA/videos': fixture('youtube-channel-videos.html')
    })
    const items = await fetchSourceItems(
      { type: 'youtube_channel', feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCsBjURrPoezykLs9EqgamOA' },
      fetchText
    )
    expect(items[0].externalId).toBe('b2tjnxX8IHU')
    expect(items[0].estMinutes).toBe(7)
  })

  it('falls back to the playlist page for a playlist feed', async () => {
    const fetchText = fakeFetch({
      'https://www.youtube.com/feeds/videos.xml': 500,
      'https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi': fixture('youtube-playlist.html')
    })
    const items = await fetchSourceItems(
      { type: 'youtube_playlist', feedUrl: 'https://www.youtube.com/feeds/videos.xml?playlist_id=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi' },
      fetchText
    )
    expect(items).toHaveLength(4)
  })

  it('reads a podcast feed', async () => {
    const fetchText = fakeFetch({ 'https://example.com/pod.xml': fixture('podcast-feed.xml') })
    const items = await fetchSourceItems({ type: 'podcast_rss', feedUrl: 'https://example.com/pod.xml' }, fetchText)
    expect(items).toHaveLength(3)
  })
})
