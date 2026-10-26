// First-launch interview (PRD 12): each answer is saved immediately to the right tables, skips are
// free, nothing learning-related is seeded, and finishing creates the default quotas once.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ONBOARDING_STEPS,
  answerStep,
  dayProfile,
  finishOnboarding,
  isOnboarded,
  isSkip,
  parseScheduleAnswer
} from '../../src/agent/onboarding'
import { createToolContext, type ToolContext } from '../../src/agent/tools'
import { getPendingTrack } from '../../src/agent/tracks'
import type { FetchText } from '../../src/content/net'
import { migrate, openDatabase } from '../../src/db/index'
import * as content from '../../src/db/repos/content'
import * as learning from '../../src/db/repos/learning'
import * as quotas from '../../src/db/repos/quotas'
import * as system from '../../src/db/repos/system'
import * as tasks from '../../src/db/repos/tasks'
import { ensureSettingsDefaults, getSetting } from '../../src/db/settings'
import type { DB } from '../../src/db/types'
import { FakeLLM } from './fakeLlm'

const NOW = new Date('2026-10-22T20:00:00+05:30')
const fixture = (name: string): string => readFileSync(join(__dirname, '../fixtures/content', name), 'utf8')
const web: FetchText = async (url) => {
  if (url === 'https://www.youtube.com/@Fireship') return { ok: true, status: 200, text: fixture('youtube-handle.html') }
  if (url.startsWith('https://www.youtube.com/feeds/videos.xml')) return { ok: true, status: 200, text: fixture('youtube-feed.xml') }
  return { ok: false, status: 404, text: '' }
}

let db: DB
let ctx: ToolContext

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
  ctx = createToolContext(db, NOW, { fetchText: web })
})

describe('the question list', () => {
  it('asks the six PRD questions plus the optional track question, in order', () => {
    expect(ONBOARDING_STEPS.map((step) => step.id)).toEqual(['goals', 'role', 'topics', 'sources', 'track', 'watchlist', 'schedule'])
    expect(ONBOARDING_STEPS.find((step) => step.id === 'track')?.optional).toBe(true)
  })

  it('treats short refusals as a skip', () => {
    for (const answer of ['', 'skip', 'Skip.', 'no', 'none', 'nah', 'later']) expect(isSkip(answer)).toBe(true)
    expect(isSkip('MCP')).toBe(false)
  })
})

describe('answerStep', () => {
  it('saves goals as quarter goals and a profile fact', async () => {
    const result = await answerStep(ctx, 'goals', 'land a remote AI internship\nship 2 projects; post weekly')
    expect(tasks.listGoals(db).map((goal) => [goal.title, goal.horizon])).toEqual([
      ['land a remote AI internship', 'quarter'],
      ['ship 2 projects', 'quarter'],
      ['post weekly', 'quarter']
    ])
    expect(system.getProfileFact(db, 'top_goals')?.value).toContain('remote AI internship')
    expect(result.saved).toEqual(['3 goals'])
  })

  it('saves the target role and the remote preference', async () => {
    await answerStep(ctx, 'role', 'AI engineer intern, remote, anywhere')
    expect(system.getProfileFact(db, 'target_role')?.value).toBe('AI engineer intern, remote, anywhere')
    expect(system.getProfileFact(db, 'remote_preference')?.value).toBe('remote')
  })

  it('adds named topics', async () => {
    await answerStep(ctx, 'topics', 'MCP, evals and RAG')
    expect(learning.listTopics(db).map((topic) => topic.name)).toEqual(['MCP', 'evals', 'RAG'])
  })

  it('offers topic ideas from the goals on a skip, without saving them', async () => {
    await answerStep(ctx, 'goals', 'land a remote AI internship')
    const provider = new FakeLLM([{ text: '["MCP", "Evals", "RAG"]' }])
    const result = await answerStep({ ...ctx, provider }, 'topics', 'skip')
    expect(result.topicSuggestions).toEqual(['MCP', 'Evals', 'RAG'])
    expect(learning.listTopics(db)).toHaveLength(0)
    expect(provider.calls[0].messages[0].content).toContain('land a remote AI internship')
  })

  it('adds followed channels and reports links it could not use', async () => {
    const result = await answerStep(ctx, 'sources', '@Fireship\nhttps://example.com/not-a-feed')
    expect(content.listSources(db).map((source) => source.name)).toEqual(['Fireship'])
    expect(result.notes.join(' ')).toMatch(/example\.com/)
  })

  it('parks a pasted course list as a track preview for editing', async () => {
    await answerStep(ctx, 'track', 'Intro to agents\nTool calling\nMemory')
    expect(getPendingTrack(db)?.preview.modules[0].items).toHaveLength(3)
    expect(learning.listTracks(db)).toHaveLength(0)
  })

  it('adds series and movies to the watchlist', async () => {
    await answerStep(ctx, 'watchlist', 'Severance, Dark\nInterstellar (movie)')
    expect(content.listWatchlist(db).map((item) => [item.title, item.kind])).toEqual([
      ['Severance', 'series'],
      ['Dark', 'series'],
      ['Interstellar', 'movie']
    ])
  })

  it('stores class hours and the sleep window as soft defaults', async () => {
    await answerStep(ctx, 'schedule', 'college 9 to 5 on weekdays, I sleep around 3 and wake at 10')
    expect(dayProfile(db)).toEqual({ classDays: [1, 2, 3, 4, 5], classStart: '09:00', classEnd: '17:00' })
    expect(getSetting(db, 'sleep_start')).toBe('03:00')
    expect(getSetting(db, 'sleep_end')).toBe('10:00')
  })

  it('saves nothing at all on a skip', async () => {
    for (const step of ONBOARDING_STEPS) await answerStep(ctx, step.id, 'skip')
    expect(tasks.listGoals(db)).toHaveLength(0)
    expect(learning.listTopics(db)).toHaveLength(0)
    expect(content.listSources(db)).toHaveLength(0)
    expect(content.listWatchlist(db)).toHaveLength(0)
  })
})

describe('parseScheduleAnswer', () => {
  it('reads plain hours the way people say them', () => {
    expect(parseScheduleAnswer('college till 4')).toMatchObject({ classStart: '09:00', classEnd: '16:00' })
    expect(parseScheduleAnswer('classes 10am-3pm mon to sat')).toMatchObject({
      classStart: '10:00',
      classEnd: '15:00',
      classDays: [1, 2, 3, 4, 5, 6]
    })
    expect(parseScheduleAnswer('sleep 2:30 to 8')).toMatchObject({ sleepStart: '02:30', sleepEnd: '08:00' })
    expect(parseScheduleAnswer('I sleep at 1am')).toMatchObject({ sleepStart: '01:00' })
    expect(parseScheduleAnswer('no idea')).toEqual({})
  })
})

describe('finishOnboarding', () => {
  it('creates the four default quotas once and marks onboarding done', () => {
    expect(isOnboarded(db)).toBe(false)
    finishOnboarding(db, NOW)
    finishOnboarding(db, NOW)
    expect(quotas.listQuotas(db).map((quota) => [quota.kind, quota.targetPerWeek])).toEqual([
      ['post', 3],
      ['outreach', 5],
      ['learn_items', 4],
      ['project_ship', 1]
    ])
    expect(isOnboarded(db)).toBe(true)
  })

  it('never seeds anything learning related', () => {
    const summary = finishOnboarding(db, NOW)
    expect(learning.listTopics(db)).toHaveLength(0)
    expect(learning.listTracks(db)).toHaveLength(0)
    expect(summary).toMatchObject({ goals: 0, topics: 0, sources: 0, tracks: 0, watchlist: 0, quotas: 4 })
  })
})
