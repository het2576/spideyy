// Track import (PRD 10.1): pasted lists, playlist links and roadmap pages, all into an editable
// preview first. Roadmap fixtures are the real CampusX markup, saved, so no live network.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  parsePastedList,
  parseRoadmapPage,
  previewFromInput,
  previewItemCount,
  previewToText
} from '../../src/content/track-import'
import type { FetchText } from '../../src/content/net'

const fixture = (name: string): string => readFileSync(join(__dirname, '../fixtures/content', name), 'utf8')

const ROADMAP = 'https://ai-engineer-roadmap-2026.vercel.app/100-days/'

function fakeFetch(handler: (url: string) => string | null): FetchText {
  return async (url: string) => {
    const text = handler(url)
    return text === null ? { ok: false, status: 404, text: '' } : { ok: true, status: 200, text }
  }
}

describe('parsePastedList', () => {
  it('turns one line into one item and strips bullets and numbers', () => {
    const modules = parsePastedList('- Intro to MCP\n2. Build a server\n* Call it from Claude\n\n')
    expect(modules).toEqual([
      {
        name: null,
        items: [
          { title: 'Intro to MCP', url: null, estMinutes: null },
          { title: 'Build a server', url: null, estMinutes: null },
          { title: 'Call it from Claude', url: null, estMinutes: null }
        ]
      }
    ])
  })

  it('groups items under # headings or lines ending in a colon', () => {
    const modules = parsePastedList('# Basics\nTokens\nContext\nAgents:\nTool calling')
    expect(modules.map((module) => module.name)).toEqual(['Basics', 'Agents'])
    expect(modules[1].items.map((item) => item.title)).toEqual(['Tool calling'])
  })

  it('keeps a link on an item line', () => {
    const [module] = parsePastedList('Watch https://youtu.be/abc')
    expect(module.items[0]).toEqual({ title: 'Watch', url: 'https://youtu.be/abc', estMinutes: null })
  })
})

describe('parseRoadmapPage', () => {
  it('finds the six module links on the CampusX index page', () => {
    const page = parseRoadmapPage(fixture('roadmap-index.html'), ROADMAP)
    expect(page.title).toBe('100 Days of AI Engineering')
    expect(page.moduleLinks.map((link) => link.title)).toEqual([
      'LLM Fundamentals',
      'Building with LLM APIs',
      'Prompt Engineering',
      'RAG',
      'Agents',
      'Shipping to Production'
    ])
    expect(page.moduleLinks[0].url).toBe('https://ai-engineer-roadmap-2026.vercel.app/100-days/llm-fundamentals/')
  })

  it('reads unit titles from a module page, not the nested topics', () => {
    const page = parseRoadmapPage(fixture('roadmap-module.html'), `${ROADMAP}llm-fundamentals/`)
    expect(page.title).toBe('LLM Fundamentals')
    expect(page.modules).toHaveLength(1)
    expect(page.modules[0].items.map((item) => item.title)).toEqual([
      'What an LLM Does',
      'Tokens, Context and Latency',
      'Beyond Text: Images, Audio and PDFs',
      'Controlling Output',
      'Where LLMs Fail',
      'Choosing a Model'
    ])
  })

  it('falls back to headings and list items on a plain page', () => {
    const html = '<h1>My roadmap</h1><h2>Week 1</h2><ul><li>Tokens</li><li>Prompts</li></ul><h2>Week 2</h2><ol><li>RAG</li></ol>'
    const page = parseRoadmapPage(html, 'https://example.com/roadmap')
    expect(page.modules.map((module) => [module.name, module.items.map((item) => item.title)])).toEqual([
      ['Week 1', ['Tokens', 'Prompts']],
      ['Week 2', ['RAG']]
    ])
  })
})

describe('previewFromInput', () => {
  it('follows module links one level deep for a roadmap', async () => {
    const fetchText = fakeFetch((url) => (url === ROADMAP ? fixture('roadmap-index.html') : fixture('roadmap-module.html')))
    const preview = await previewFromInput({ input: ROADMAP, kind: 'roadmap' }, fetchText)
    expect(preview.name).toBe('100 Days of AI Engineering')
    expect(preview.modules).toHaveLength(6)
    expect(preview.modules[0].name).toBe('LLM Fundamentals')
    expect(previewItemCount(preview)).toBe(36)
  })

  it('reads a playlist link through the playlist page when the feed is down', async () => {
    const fetchText = fakeFetch((url) => (url.startsWith('https://www.youtube.com/playlist') ? fixture('youtube-playlist.html') : null))
    const preview = await previewFromInput(
      { input: 'https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi', kind: 'playlist' },
      fetchText
    )
    expect(preview.name).toBe('Neural networks')
    expect(preview.modules[0].items[0]).toMatchObject({ title: 'But what is a neural network? | Deep learning chapter 1', estMinutes: 19 })
  })

  it('treats pasted text as a list without any network', async () => {
    const preview = await previewFromInput({ input: 'a\nb', kind: 'custom', name: 'Mine' }, fakeFetch(() => null))
    expect(preview.name).toBe('Mine')
    expect(previewItemCount(preview)).toBe(2)
  })

  it('round trips through the editable text form', () => {
    const text = previewToText({
      name: 'x',
      kind: 'custom',
      sourceUrl: null,
      modules: [{ name: 'One', items: [{ title: 'a', url: null, estMinutes: null }] }]
    })
    expect(parsePastedList(text)).toEqual([{ name: 'One', items: [{ title: 'a', url: null, estMinutes: null }] }])
  })
})
