// YouTube links to feeds (PRD 10.2). A channel handle is resolved by reading the channel id from
// the channel page; a playlist needs no network. If nothing trustworthy is found we ask for the
// channel id instead of guessing.
//
// The public RSS feeds have been flaky (404 and 500 for valid channels), so parseYoutubePage reads
// the same videos from the channel or playlist page as a fallback. That page also carries real
// durations, which the feed does not.

import type { FeedItem } from './rss'
import { parseDuration } from './rss'
import type { FetchText } from './net'

export type YoutubeRef =
  | { kind: 'handle'; handle: string }
  | { kind: 'channel'; channelId: string }
  | { kind: 'playlist'; playlistId: string }
  | { kind: 'video'; videoId: string }
  | { kind: 'legacy'; url: string }

export type ResolvedSource = { type: 'youtube_channel' | 'youtube_playlist'; feedUrl: string; name: string | null }

const CHANNEL_ID = /^UC[\w-]{22}$/
const FEED_BASE = 'https://www.youtube.com/feeds/videos.xml'

export function classifyYoutube(input: string): YoutubeRef | null {
  const value = input.trim()
  if (/^@[\w.-]+$/.test(value)) return { kind: 'handle', handle: value.slice(1) }
  if (CHANNEL_ID.test(value)) return { kind: 'channel', channelId: value }

  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
  } catch {
    return null
  }

  const host = url.hostname.replace(/^(www|m|music)\./, '')
  if (host === 'youtu.be') {
    const id = url.pathname.split('/')[1]
    return id ? { kind: 'video', videoId: id } : null
  }
  if (host !== 'youtube.com') return null

  const list = url.searchParams.get('list')
  if (list) return { kind: 'playlist', playlistId: list }

  const [first, second] = url.pathname.split('/').filter(Boolean)
  if (first === 'channel' && second && CHANNEL_ID.test(second)) return { kind: 'channel', channelId: second }
  if (first?.startsWith('@')) return { kind: 'handle', handle: first.slice(1) }
  if (first === 'watch' && url.searchParams.get('v')) return { kind: 'video', videoId: url.searchParams.get('v') as string }
  if ((first === 'shorts' || first === 'live') && second) return { kind: 'video', videoId: second }
  if ((first === 'c' || first === 'user') && second) return { kind: 'legacy', url: `https://www.youtube.com/${first}/${second}` }
  return null
}

export function feedUrlFor(ref: { kind: 'channel'; channelId: string } | { kind: 'playlist'; playlistId: string }): string {
  return ref.kind === 'channel' ? `${FEED_BASE}?channel_id=${ref.channelId}` : `${FEED_BASE}?playlist_id=${ref.playlistId}`
}

/** The HTML page that lists the same videos as a feed URL. Used when the feed is down. */
export function pageUrlForFeed(feedUrl: string): string | null {
  try {
    const url = new URL(feedUrl)
    const channel = url.searchParams.get('channel_id')
    if (channel) return `https://www.youtube.com/channel/${channel}/videos`
    const playlist = url.searchParams.get('playlist_id')
    if (playlist) return `https://www.youtube.com/playlist?list=${playlist}`
  } catch {
    return null
  }
  return null
}

/**
 * The owner's channel id. Only sources that name the page owner count: the canonical link, the
 * channel metadata, the page's own RSS link, a video's details or the itemprop meta. A bare
 * "channelId" anywhere on the page can belong to a recommended channel, so it is ignored.
 */
export function extractChannelId(html: string): string | null {
  const patterns = [
    /<link rel="canonical" href="https?:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/,
    /"channelMetadataRenderer":\{[^{}]*?"externalId":"(UC[\w-]{22})"/,
    /"externalId":"(UC[\w-]{22})"/,
    /application\/rss\+xml"[^>]*channel_id=(UC[\w-]{22})/,
    /"videoDetails":\{[^{}]*?"channelId":"(UC[\w-]{22})"/,
    /<meta itemprop="(?:channelId|identifier)" content="(UC[\w-]{22})"/
  ]
  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (match) return match[1]
  }
  return null
}

function readJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw
  }
}

function channelName(html: string): string | null {
  const meta = html.match(/"channelMetadataRenderer":\{"title":"((?:[^"\\]|\\.)*)"/)
  if (meta) return readJsonString(meta[1])
  const og = html.match(/<meta property="og:title" content="([^"]*)"/)
  return og ? og[1] : null
}

function initialData(html: string): unknown {
  const match = html.match(/(?:var ytInitialData|window\["ytInitialData"\])\s*=\s*(\{[\s\S]*?\});\s*<\/script>/)
  if (!match) return null
  try {
    return JSON.parse(match[1])
  } catch {
    return null
  }
}

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function walk(node: unknown, visit: (key: string, value: Json) => boolean): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (!isObject(node)) return
  for (const [key, value] of Object.entries(node)) {
    if (isObject(value) && visit(key, value)) continue
    walk(value, visit)
  }
}

function textOf(value: unknown): string | null {
  if (!isObject(value)) return null
  if (typeof value['content'] === 'string') return value['content']
  if (typeof value['simpleText'] === 'string') return value['simpleText']
  const runs = value['runs']
  if (Array.isArray(runs)) return runs.map((run) => (isObject(run) && typeof run['text'] === 'string' ? run['text'] : '')).join('')
  return null
}

function firstDuration(node: unknown): string | null {
  let found: string | null = null
  walk(node, (key, value) => {
    if (found) return true
    if (key === 'thumbnailBadgeViewModel' && typeof value['text'] === 'string' && /^\d+(:\d{2}){1,2}$/.test(value['text'])) {
      found = value['text']
      return true
    }
    return false
  })
  return found
}

/** Videos listed on a channel's videos page or a playlist page, in page order, with durations. */
export function parseYoutubePage(html: string): { title: string | null; items: FeedItem[] } {
  const data = initialData(html)
  if (!data) return { title: null, items: [] }

  let title: string | null = null
  const items: FeedItem[] = []
  const seen = new Set<string>()
  const add = (id: unknown, name: string | null, duration: string | null): void => {
    if (typeof id !== 'string' || !name || seen.has(id)) return
    seen.add(id)
    items.push({
      externalId: id,
      title: name,
      url: `https://www.youtube.com/watch?v=${id}`,
      publishedAt: null,
      estMinutes: parseDuration(duration)
    })
  }

  walk(data, (key, value) => {
    if ((key === 'channelMetadataRenderer' || key === 'playlistMetadataRenderer') && title === null) {
      title = typeof value['title'] === 'string' ? value['title'] : null
      return true
    }
    if (key === 'lockupViewModel') {
      if (value['contentType'] !== 'LOCKUP_CONTENT_TYPE_VIDEO') return true
      const metadata = isObject(value['metadata']) ? value['metadata']['lockupMetadataViewModel'] : null
      add(value['contentId'], isObject(metadata) ? textOf(metadata['title']) : null, firstDuration(value['contentImage']))
      return true
    }
    if (key === 'videoRenderer' || key === 'playlistVideoRenderer' || key === 'gridVideoRenderer') {
      add(value['videoId'], textOf(value['title']), textOf(value['lengthText']))
      return true
    }
    return false
  })

  return { title, items }
}

async function channelFromPage(url: string, fetchText: FetchText, label: string): Promise<ResolvedSource> {
  const page = await fetchText(url)
  const channelId = page.ok ? extractChannelId(page.text) : null
  if (!channelId) {
    throw new Error(
      `Could not find the channel id for ${label}. Paste the channel ID (it starts with UC) or a link to one of its videos.`
    )
  }
  return { type: 'youtube_channel', feedUrl: feedUrlFor({ kind: 'channel', channelId }), name: channelName(page.text) }
}

export async function resolveYoutube(input: string, fetchText: FetchText): Promise<ResolvedSource> {
  const ref = classifyYoutube(input)
  if (!ref) throw new Error(`"${input}" is not a YouTube channel, playlist or video link.`)

  switch (ref.kind) {
    case 'channel':
      return { type: 'youtube_channel', feedUrl: feedUrlFor(ref), name: null }
    case 'playlist':
      return { type: 'youtube_playlist', feedUrl: feedUrlFor(ref), name: null }
    case 'handle':
      return channelFromPage(`https://www.youtube.com/@${ref.handle}`, fetchText, `@${ref.handle}`)
    case 'video':
      return channelFromPage(`https://www.youtube.com/watch?v=${ref.videoId}`, fetchText, 'that video')
    case 'legacy':
      return channelFromPage(ref.url, fetchText, ref.url)
  }
}
