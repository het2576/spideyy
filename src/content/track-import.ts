// Track import (PRD 10.1). Three inputs, one editable preview:
//   - a pasted list, one item per line, with optional "# Module" headings
//   - a YouTube playlist link, through its feed or the playlist page
//   - a roadmap page URL, best effort: headings and list items, or repeated <details> units, and
//     one level of module links when the page is an index of modules
//
// Nothing is saved here. The caller shows previewToText() for editing, then saves the edited text.

import { parse, type HTMLElement } from 'node-html-parser'
import type { TrackKind } from '../core/types'
import type { FetchText } from './net'
import { fetchSourceList } from './sync'
import { classifyYoutube, feedUrlFor } from './youtube-resolve'

export type PreviewItem = { title: string; url: string | null; estMinutes: number | null }
export type PreviewModule = { name: string | null; items: PreviewItem[] }
export type TrackPreview = { name: string; kind: TrackKind; sourceUrl: string | null; modules: PreviewModule[] }

const MAX_MODULE_PAGES = 15

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

// --- pasted list ------------------------------------------------------------

export function parsePastedList(text: string): PreviewModule[] {
  const modules: PreviewModule[] = []
  let current: PreviewModule = { name: null, items: [] }

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '') continue

    const heading = line.match(/^#{1,6}\s+(.+)$/) ?? (/https?:\/\//.test(line) ? null : line.match(/^(.+):$/))
    if (heading) {
      if (current.items.length > 0) modules.push(current)
      current = { name: clean(heading[1]), items: [] }
      continue
    }

    const body = line.replace(/^(?:[-*•]|\d+[.)])\s*/, '')
    const url = body.match(/https?:\/\/\S+/)?.[0] ?? null
    const title = clean(url ? body.replace(url, '') : body) || url
    if (title) current.items.push({ title, url, estMinutes: null })
  }

  if (current.items.length > 0) modules.push(current)
  return modules
}

export function previewToText(preview: TrackPreview): string {
  return preview.modules
    .map((module) => {
      const items = module.items.map((item) => (item.url ? `${item.title} ${item.url}` : item.title)).join('\n')
      return module.name ? `# ${module.name}\n${items}` : items
    })
    .join('\n\n')
}

export function previewItemCount(preview: { modules: PreviewModule[] }): number {
  return preview.modules.reduce((sum, module) => sum + module.items.length, 0)
}

// --- roadmap pages ----------------------------------------------------------

function ancestors(element: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  let node = element.parentNode as HTMLElement | null
  while (node && node.tagName) {
    out.push(node)
    node = node.parentNode as HTMLElement | null
  }
  return out
}

function labelOf(element: HTMLElement): string {
  const named = element.querySelectorAll('*').find((child) => /(^|[\s_-])(title|name)(\s|$|[_-])/.test(child.getAttribute('class') ?? ''))
  return clean((named ?? element).text)
}

/** Links one or more segments below the page itself, preferring the ones grouped in one list. */
function moduleLinksOf(root: HTMLElement, baseUrl: string): { title: string; url: string }[] {
  let base: URL
  try {
    base = new URL(baseUrl)
  } catch {
    return []
  }
  const basePath = base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`

  type Hit = { url: string; title: string | null; list: HTMLElement | null }
  const hits: Hit[] = []
  for (const anchor of root.querySelectorAll('a[href]')) {
    let url: URL
    try {
      url = new URL(anchor.getAttribute('href') ?? '', base)
    } catch {
      continue
    }
    if (url.origin !== base.origin || !url.pathname.startsWith(basePath) || url.pathname === basePath) continue
    url.hash = ''
    const title = labelOf(anchor)
    const list = ancestors(anchor).find((node) => node.tagName === 'OL' || node.tagName === 'UL') ?? null
    hits.push({ url: url.toString(), title: title && !/^\d+$/.test(title) ? title : null, list })
  }

  // The modules of an index page usually sit together in one list; stray links elsewhere do not.
  const byList = new Map<HTMLElement, Set<string>>()
  for (const hit of hits) {
    if (!hit.list) continue
    const urls = byList.get(hit.list) ?? new Set<string>()
    urls.add(hit.url)
    byList.set(hit.list, urls)
  }
  const bestList = [...byList.entries()].sort((a, b) => b[1].size - a[1].size)[0]
  const chosen = bestList && bestList[1].size >= 3 ? bestList[0] : null

  const order: string[] = []
  const titles = new Map<string, string>()
  for (const hit of hits) {
    // A call to action elsewhere ("Start Day 1") may link the same page; the list names it best.
    if (chosen && hit.list !== chosen) continue
    if (!order.includes(hit.url)) order.push(hit.url)
    if (hit.title && !titles.has(hit.url)) titles.set(hit.url, hit.title)
  }
  const links = order.filter((url) => titles.has(url)).map((url) => ({ url, title: titles.get(url) as string }))
  return links.length >= 3 ? links : []
}

/** Repeated top-level <details> blocks (the units), ignoring one-off sections and nested topics. */
function detailsUnits(root: HTMLElement): PreviewItem[] {
  const topLevel = root.querySelectorAll('details').filter((node) => !ancestors(node).some((parent) => parent.tagName === 'DETAILS'))
  const groups = new Map<string, HTMLElement[]>()
  for (const node of topLevel) {
    const key = node.getAttribute('class') ?? ''
    groups.set(key, [...(groups.get(key) ?? []), node])
  }
  const biggest = [...groups.values()].sort((a, b) => b.length - a.length)[0] ?? []
  if (biggest.length < 2) return []
  return biggest
    .map((node) => node.querySelector('summary'))
    .filter((summary): summary is HTMLElement => summary !== null)
    .map((summary) => ({ title: labelOf(summary), url: null, estMinutes: null }))
    .filter((item) => item.title !== '')
}

function headingModules(root: HTMLElement): PreviewModule[] {
  const modules: PreviewModule[] = []
  let current: PreviewModule = { name: null, items: [] }
  for (const node of root.querySelectorAll('h2, h3, li')) {
    if (node.tagName === 'LI') {
      if (node.querySelector('li')) continue // a parent of a nested list, its children count instead
      const title = clean(node.text)
      const href = node.querySelector('a')?.getAttribute('href') ?? null
      if (title) current.items.push({ title, url: href && /^https?:\/\//.test(href) ? href : null, estMinutes: null })
      continue
    }
    if (current.items.length > 0) modules.push(current)
    current = { name: clean(node.text) || null, items: [] }
  }
  if (current.items.length > 0) modules.push(current)
  return modules
}

export function parseRoadmapPage(
  html: string,
  baseUrl: string
): { title: string | null; modules: PreviewModule[]; moduleLinks: { title: string; url: string }[] } {
  const root = parse(html)
  for (const noise of root.querySelectorAll('script, style, noscript, svg, nav, footer')) noise.remove()
  const title = clean(root.querySelector('h1')?.text ?? '') || null

  const moduleLinks = moduleLinksOf(root, baseUrl)
  const units = detailsUnits(root)
  const modules = units.length > 0 ? [{ name: title, items: units }] : headingModules(root)
  return { title, modules, moduleLinks }
}

// --- one entry point ----------------------------------------------------------

export async function previewFromInput(
  input: { input: string; kind: TrackKind; name?: string },
  fetchText: FetchText
): Promise<TrackPreview> {
  const value = input.input.trim()

  if (!/^https?:\/\//i.test(value)) {
    return { name: input.name ?? 'My track', kind: input.kind, sourceUrl: null, modules: parsePastedList(value) }
  }

  const youtube = classifyYoutube(value)
  if (youtube?.kind === 'playlist') {
    const feedUrl = feedUrlFor(youtube)
    const list = await fetchSourceList({ type: 'youtube_playlist', feedUrl }, fetchText)
    return {
      name: input.name ?? list.title ?? 'Playlist',
      kind: input.kind,
      sourceUrl: value,
      modules: [{ name: null, items: list.items.map((item) => ({ title: item.title, url: item.url, estMinutes: item.estMinutes })) }]
    }
  }

  const page = await fetchText(value)
  if (!page.ok) throw new Error(`that page answered ${page.status}, paste the list as text instead`)
  const parsed = parseRoadmapPage(page.text, value)

  let modules = parsed.modules
  if (parsed.moduleLinks.length > 0) {
    modules = []
    for (const link of parsed.moduleLinks.slice(0, MAX_MODULE_PAGES)) {
      const sub = await fetchText(link.url)
      const items = sub.ok ? parseRoadmapPage(sub.text, link.url).modules.flatMap((module) => module.items) : []
      modules.push({ name: link.title, items: items.length > 0 ? items : [{ title: link.title, url: link.url, estMinutes: null }] })
    }
  }

  return { name: input.name ?? parsed.title ?? value, kind: input.kind, sourceUrl: value, modules }
}
