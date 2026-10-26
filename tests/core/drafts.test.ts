// Draft guards (PRD 11 and 15.2): X length, no facts outside the supplied ones, safe truncation,
// JSON parsing of the model output, and the "too thin, ask one question" rule.
import { describe, expect, it } from 'vitest'
import {
  X_LIMIT,
  buildFacts,
  charCount,
  isThin,
  parseDraftVariants,
  safeTruncate,
  unsupportedDetails
} from '../../src/core/drafts'

describe('charCount and safeTruncate', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(charCount('ok 🚀')).toBe(4)
  })

  it('leaves short text alone', () => {
    expect(safeTruncate('shipped it', X_LIMIT)).toBe('shipped it')
  })

  it('cuts at a word boundary and stays inside the limit', () => {
    const long = 'built a tiny mcp server today '.repeat(20).trim()
    const cut = safeTruncate(long, X_LIMIT)
    expect(charCount(cut)).toBeLessThanOrEqual(X_LIMIT)
    expect(cut.endsWith('...')).toBe(true)
    expect(cut).not.toMatch(/\s\.\.\.$/)
  })
})

describe('unsupportedDetails', () => {
  const facts = 'Finished: Build a tiny MCP server with one tool\nNote: used the Python SDK, took 40 minutes'

  it('passes a draft that only restates the facts', () => {
    expect(unsupportedDetails('built a tiny MCP server, took 40 minutes with the Python SDK', facts)).toEqual([])
  })

  it('flags numbers that are not in the facts', () => {
    expect(unsupportedDetails('built an MCP server, 3x faster than before', facts)).toContain('3')
  })

  it('flags proper nouns that are not in the facts', () => {
    expect(unsupportedDetails('built an MCP server and shipped it to Vercel', facts)).toContain('Vercel')
  })

  it('does not flag a capital at the start of a sentence', () => {
    expect(unsupportedDetails('Today I built a tiny MCP server. Simple.', facts)).toEqual([])
  })
})

describe('parseDraftVariants', () => {
  it('reads the JSON shape from the draft prompt', () => {
    expect(parseDraftVariants('{"variants":[{"text":"a"},{"text":"b"}]}')).toEqual(['a', 'b'])
  })

  it('tolerates a fenced code block', () => {
    expect(parseDraftVariants('```json\n{"variants":[{"text":"a"}]}\n```')).toEqual(['a'])
  })

  it('returns nothing for prose', () => {
    expect(parseDraftVariants('here is your post: hello')).toEqual([])
  })
})

describe('buildFacts and isThin', () => {
  it('turns activity rows into plain fact lines', () => {
    const facts = buildFacts(
      [
        { id: 1, ts: '2026-10-20T22:00:00+05:30', type: 'task_done', detail: JSON.stringify({ title: 'Fix the Loopwire bug' }) },
        {
          id: 2,
          ts: '2026-10-20T23:00:00+05:30',
          type: 'learning_done',
          detail: JSON.stringify({ title: 'MCP explained', outputNote: 'tools are just JSON schemas' })
        }
      ],
      'it finally works'
    )
    expect(facts).toContain('Fix the Loopwire bug')
    expect(facts).toContain('tools are just JSON schemas')
    expect(facts).toContain('it finally works')
  })

  it('says a title once even when a done row and a note row both carry it', () => {
    const facts = buildFacts(
      [
        { id: 1, ts: 't', type: 'learning_done', detail: JSON.stringify({ title: 'MCP explained' }) },
        { id: 2, ts: 't', type: 'learning_note', detail: JSON.stringify({ title: 'MCP explained', outputNote: 'servers expose tools' }) }
      ],
      null
    )
    expect(facts).toBe('Learned: MCP explained\nWhat I built or noted: servers expose tools')
  })

  it('skips rows that carry nothing a post could use', () => {
    const facts = buildFacts([{ id: 3, ts: '2026-10-20T22:00:00+05:30', type: 'quota_logged', detail: '{}' }], null)
    expect(facts).toBe('')
  })

  it('calls the facts thin when there is too little to write about', () => {
    expect(isThin('')).toBe(true)
    expect(isThin('Finished: notes')).toBe(true)
    expect(isThin('Finished: Build a tiny MCP server with one tool')).toBe(false)
  })
})
