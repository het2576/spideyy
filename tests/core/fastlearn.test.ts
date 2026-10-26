// Fast learn format selection and link rules (PRD 10.0). Cases 18 to 22 of section 15.1.
import { describe, expect, it } from 'vitest'
import { buildShortVideoLink, canOfferLongVideo, chooseFormat, claudePrompt, notebooklmInstruction, planForFormat } from '../../src/core/fastlearn'
import type { FormatContext } from '../../src/core/fastlearn'
import { item, session, settings, topic } from './fixtures'

function context(overrides: Partial<FormatContext> = {}): FormatContext {
  return {
    settings: settings(),
    longVideosThisWeek: 0,
    availableMinutes: null,
    localHour: 20,
    lastSession: null,
    growItems: [],
    ...overrides
  }
}

describe('chooseFormat', () => {
  it('18. a new topic returns a Claude session at 25 minutes', () => {
    const plan = chooseFormat(topic({ id: 1, level: 'new' }), context())
    expect(plan.format).toBe('claude_session')
    expect(plan.estMinutes).toBe(25)
  })

  it('19. with 15 available minutes it never returns a build', () => {
    const plan = chooseFormat(topic({ id: 1, level: 'building' }), context({ availableMinutes: 15 }))
    expect(['short_video', 'claude_session']).toContain(plan.format)
    expect(plan.estMinutes).toBeLessThanOrEqual(15)
  })

  it('20. after a session that was not a build the next suggestion is a build', () => {
    const last = session({ id: 1, topicId: 1, format: 'read' })
    const plan = chooseFormat(topic({ id: 1, level: 'building' }), context({ lastSession: last }))
    expect(plan.format).toBe('build')
  })

  it('does not force a build when there is no time for one', () => {
    const last = session({ id: 1, topicId: 1, format: 'read' })
    const plan = chooseFormat(topic({ id: 1, level: 'building' }), context({ lastSession: last, availableMinutes: 10 }))
    expect(plan.format).not.toBe('build')
  })

  it('basics prefers a build', () => {
    expect(chooseFormat(topic({ id: 1, level: 'basics' }), context()).format).toBe('build')
  })

  it('a comfortable topic falls back to reading', () => {
    expect(chooseFormat(topic({ id: 1, level: 'comfortable' }), context()).format).toBe('read')
  })

  it('late night avoids a setup heavy build', () => {
    const plan = chooseFormat(topic({ id: 1, level: 'building' }), context({ localHour: 1 }))
    expect(plan.format).not.toBe('build')
  })
})

describe('short video links', () => {
  const feedItem = item({
    id: 1,
    bucket: 'grow',
    title: 'MCP explained in 10 minutes',
    url: 'https://youtu.be/abc',
    estMinutes: 12
  })

  it('21. uses a feed link when one matches and is short enough', () => {
    const plan = chooseFormat(
      topic({ id: 1, name: 'MCP', level: 'new' }),
      context({ availableMinutes: 15, growItems: [feedItem] })
    )
    expect(plan.link).toBe('https://youtu.be/abc')
  })

  it('21. falls back to a code-built search url, never an arbitrary link', () => {
    const plan = chooseFormat(
      topic({ id: 1, name: 'MCP', level: 'new' }),
      context({ availableMinutes: 15, growItems: [] })
    )
    expect(plan.link).toBe(buildShortVideoLink('MCP', [], 15))
    expect(plan.link).toMatch(/^https:\/\/www\.youtube\.com\/results\?search_query=/)
  })

  it('22. a feed item longer than the short cap is never used as a short video', () => {
    const long = item({
      id: 2,
      bucket: 'grow',
      title: 'MCP deep dive',
      url: 'https://youtu.be/long',
      estMinutes: 50
    })
    const plan = chooseFormat(
      topic({ id: 1, name: 'MCP', level: 'new' }),
      context({ availableMinutes: 15, growItems: [long] })
    )
    expect(plan.link).not.toBe('https://youtu.be/long')
    expect(plan.estMinutes).toBeLessThanOrEqual(15)
  })

  it('22. respects the long video cap per week', () => {
    expect(canOfferLongVideo(0, settings({ longVideoCapPerWeek: 1 }))).toBe(true)
    expect(canOfferLongVideo(1, settings({ longVideoCapPerWeek: 1 }))).toBe(false)
  })
})

describe('prompt templates', () => {
  it('builds the Claude session prompt with the topic and the minutes', () => {
    const prompt = claudePrompt('MCP servers', 25)
    expect(prompt).toContain('MCP servers')
    expect(prompt).toContain('25')
  })

  it('builds the NotebookLM instruction with the topic', () => {
    expect(notebooklmInstruction('MCP servers')).toContain('MCP servers')
  })
})

describe('planForFormat (one tap format switch, PRD 10.0)', () => {
  const context: FormatContext = {
    settings: settings(),
    longVideosThisWeek: 0,
    availableMinutes: null,
    localHour: 21,
    lastSession: null,
    growItems: []
  }
  const mcp = topic({ id: 3, name: 'MCP' })

  it('gives a Claude session the code-built prompt and the default session length', () => {
    const plan = planForFormat(mcp, 'claude_session', context)
    expect(plan).toMatchObject({ format: 'claude_session', estMinutes: 25, link: null })
    expect(plan.prompt).toBe(claudePrompt('MCP', 25))
  })

  it('gives a build a tiny-demo prompt, never a link', () => {
    const plan = planForFormat(mcp, 'build', context)
    expect(plan.format).toBe('build')
    expect(plan.link).toBeNull()
    expect(plan.prompt).toMatch(/30 to 60 lines/)
  })

  it('gives a short video only a feed item or a code-built search link', () => {
    const plan = planForFormat(mcp, 'short_video', context)
    expect(plan.link).toBe('https://www.youtube.com/results?search_query=MCP%20explained%20short')
    expect(plan.estMinutes).toBeLessThanOrEqual(15)
  })

  it('gives NotebookLM an instruction that names no made-up source', () => {
    const plan = planForFormat(mcp, 'notebooklm', context)
    expect(plan.link).toBe('https://notebooklm.google.com/')
    expect(plan.prompt).toMatch(/official MCP docs/)
  })

  it('gives a read a search for the official quickstart, about 10 minutes', () => {
    const plan = planForFormat(mcp, 'read', context)
    expect(plan.link).toBe('https://www.google.com/search?q=MCP%20official%20docs%20quickstart')
    expect(plan.estMinutes).toBe(10)
  })

  it('caps every format to the time available', () => {
    expect(planForFormat(mcp, 'claude_session', { ...context, availableMinutes: 15 }).estMinutes).toBe(15)
  })
})
