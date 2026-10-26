// Drafter (PRD 11 and 15.2): X drafts stay within 280, nothing outside the logged facts survives,
// thin facts get one question, and Mark as posted moves the post quota.
import { beforeEach, describe, expect, it } from 'vitest'
import { THIN_QUESTION, draftPosts, markPosted } from '../../src/drafts/drafter'
import { charCount, unsupportedDetails } from '../../src/core/drafts'
import { migrate, openDatabase } from '../../src/db/index'
import * as quotas from '../../src/db/repos/quotas'
import * as system from '../../src/db/repos/system'
import * as tasks from '../../src/db/repos/tasks'
import { ensureSettingsDefaults } from '../../src/db/settings'
import type { DB } from '../../src/db/types'
import { FailingLLM, FakeLLM } from '../agent/fakeLlm'

const NOW = new Date('2026-10-22T23:00:00+05:30')
const AT = '2026-10-22T22:00:00+05:30'
let db: DB

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
})

function finish(title: string): void {
  const task = tasks.createTask(db, { title, kind: 'project' }, AT)
  tasks.completeTask(db, task.id, AT)
}

const variants = (...texts: string[]): { text: string } => ({ text: JSON.stringify({ variants: texts.map((text) => ({ text })) }) })

describe('draftPosts', () => {
  it('asks one question instead of guessing when the log is thin', async () => {
    const result = await draftPosts({ db, now: NOW, provider: new FakeLLM(), platform: 'x' })
    expect(result).toEqual({ kind: 'question', question: THIN_QUESTION })
    expect(system.listDrafts(db)).toHaveLength(0)
  })

  it('saves two grounded X variants from the model', async () => {
    finish('Built a tiny MCP server with one tool')
    const provider = new FakeLLM([variants('built a tiny mcp server today, one tool, works', 'one tool. one tiny MCP server. done')])
    const result = await draftPosts({ db, now: NOW, provider, platform: 'x' })
    expect(result.kind).toBe('drafts')
    if (result.kind !== 'drafts') return
    expect(result.drafts).toHaveLength(2)
    expect(result.usedLLM).toBe(true)
    expect(provider.calls[0].system).toContain('Built a tiny MCP server with one tool')
    for (const draft of result.drafts) {
      expect(charCount(draft.body)).toBeLessThanOrEqual(280)
      expect(unsupportedDetails(draft.body, result.facts)).toEqual([])
    }
  })

  it('re-asks once when an X variant is too long, then truncates safely', async () => {
    finish('Built a tiny MCP server with one tool')
    const long = 'built a tiny mcp server with one tool '.repeat(12)
    const provider = new FakeLLM([variants(long), variants(long)])
    const result = await draftPosts({ db, now: NOW, provider, platform: 'x' })
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[1].messages[0].content).toMatch(/280 or fewer/)
    if (result.kind !== 'drafts') throw new Error('expected drafts')
    expect(charCount(result.drafts[0].body)).toBeLessThanOrEqual(280)
  })

  it('drops a variant that invents a detail and falls back to the facts', async () => {
    finish('Built a tiny MCP server with one tool')
    const provider = new FakeLLM([variants('built an MCP server, 10x faster, shipped on Vercel')])
    const result = await draftPosts({ db, now: NOW, provider, platform: 'x' })
    if (result.kind !== 'drafts') throw new Error('expected drafts')
    expect(result.usedLLM).toBe(false)
    expect(result.drafts[0].body).toContain('Built a tiny MCP server with one tool')
    expect(result.drafts[0].body).not.toContain('Vercel')
  })

  it('still drafts from a template when the model is down', async () => {
    finish('Fixed the Loopwire bug')
    const result = await draftPosts({ db, now: NOW, provider: new FailingLLM(), platform: 'linkedin', userNotes: 'race condition in the queue' })
    if (result.kind !== 'drafts') throw new Error('expected drafts')
    expect(result.drafts[0].platform).toBe('linkedin')
    expect(result.drafts[0].body).toContain('Fixed the Loopwire bug')
    expect(result.drafts[0].body).toContain('race condition in the queue')
    expect(result.drafts[0].body).not.toMatch(/[—–]/)
  })

  it('only uses the last 24 hours by default', async () => {
    const old = tasks.createTask(db, { title: 'Something from last week' }, '2026-10-15T10:00:00+05:30')
    tasks.completeTask(db, old.id, '2026-10-15T10:00:00+05:30')
    finish('Built a tiny MCP server with one tool')
    const result = await draftPosts({ db, now: NOW, provider: null, platform: 'x' })
    if (result.kind !== 'drafts') throw new Error('expected drafts')
    expect(result.facts).not.toContain('last week')
  })
})

describe('markPosted', () => {
  it('marks the draft posted and logs the post quota once', async () => {
    quotas.createQuota(db, { name: 'Posts', kind: 'post', targetPerWeek: 3 })
    finish('Built a tiny MCP server with one tool')
    const result = await draftPosts({ db, now: NOW, provider: null, platform: 'x' })
    if (result.kind !== 'drafts') throw new Error('expected drafts')
    const id = result.drafts[0].id

    expect(markPosted(db, id, NOW)?.status).toBe('posted')
    markPosted(db, id, NOW)
    expect(quotas.listQuotaLog(db)).toHaveLength(1)
    expect(system.listActivity(db, { type: 'post_marked_posted' })).toHaveLength(1)
  })
})
