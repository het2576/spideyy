// RSS and Atom parsing for the Grow feed (PRD 10.2): YouTube channel and playlist feeds (Atom) and
// podcast feeds (RSS 2.0). Pure string in, plain objects out.
//
// Feeds are small and regular, so a few targeted patterns are enough; no XML dependency. Anything
// that is not a feed (YouTube answers some feed URLs with an HTML error page) parses to no items.

export type FeedItem = {
  externalId: string
  title: string
  url: string | null
  publishedAt: string | null
  estMinutes: number | null
}

export type Feed = { title: string | null; items: FeedItem[] }

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) return String.fromCodePoint(parseInt(code.slice(2), 16))
    if (code.startsWith('#')) return String.fromCodePoint(Number(code.slice(1)))
    return NAMED_ENTITIES[code.toLowerCase()] ?? whole
  })
}

function escapeName(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Text of the first <name>...</name> in a block, CDATA unwrapped and entities decoded. */
function tagText(block: string, name: string): string | null {
  const match = block.match(new RegExp(`<${escapeName(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeName(name)}>`, 'i'))
  if (!match) return null
  const inner = match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim()
  const text = decodeEntities(inner)
  return text === '' ? null : text
}

function attrOf(tag: string, attr: string): string | null {
  const match = tag.match(new RegExp(`\\s${attr}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'))
  return match ? decodeEntities(match[2] ?? match[3] ?? '') : null
}

function blocks(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, 'gi'))].map((match) => match[0])
}

/** "1:02:30", "14:10" or seconds ("754") to whole minutes, at least one. */
export function parseDuration(text: string | null): number | null {
  if (!text) return null
  const trimmed = text.trim()
  if (!/^\d+(?::\d{1,2}){0,2}$/.test(trimmed)) return null
  const seconds = trimmed.split(':').reduce((total, part) => total * 60 + Number(part), 0)
  return seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null
}

function atomLink(entry: string): string | null {
  const links = [...entry.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0])
  const alternate = links.find((link) => (attrOf(link, 'rel') ?? 'alternate') === 'alternate')
  return attrOf(alternate ?? links[0] ?? '', 'href')
}

function rssDate(text: string | null): string | null {
  if (!text) return null
  const time = new Date(text).getTime()
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

function parseAtom(xml: string): Feed {
  const head = xml.split(/<entry[\s>]/i)[0]
  const items: FeedItem[] = []
  for (const entry of blocks(xml, 'entry')) {
    const title = tagText(entry, 'title') ?? tagText(entry, 'media:title')
    const externalId = tagText(entry, 'yt:videoId') ?? tagText(entry, 'id')
    if (!title || !externalId) continue
    items.push({
      externalId,
      title,
      url: atomLink(entry),
      publishedAt: tagText(entry, 'published') ?? tagText(entry, 'updated'),
      estMinutes: null
    })
  }
  return { title: tagText(head, 'title'), items }
}

function parseRss(xml: string): Feed {
  const head = xml.split(/<item[\s>]/i)[0]
  const items: FeedItem[] = []
  for (const item of blocks(xml, 'item')) {
    const title = tagText(item, 'title')
    if (!title) continue
    const link = tagText(item, 'link')
    const enclosure = item.match(/<enclosure\b[^>]*>/i)?.[0] ?? null
    items.push({
      externalId: tagText(item, 'guid') ?? link ?? title,
      title,
      url: link ?? (enclosure ? attrOf(enclosure, 'url') : null),
      publishedAt: rssDate(tagText(item, 'pubDate')),
      estMinutes: parseDuration(tagText(item, 'itunes:duration'))
    })
  }
  return { title: tagText(head, 'title'), items }
}

export function parseFeed(xml: string): Feed {
  if (/<feed[\s>]/i.test(xml)) return parseAtom(xml)
  if (/<rss[\s>]|<channel[\s>]/i.test(xml)) return parseRss(xml)
  return { title: null, items: [] }
}
