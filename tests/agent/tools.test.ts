// Tool layer tests: every tool runs against an in-memory database with no LLM involved.
// Happy paths plus the validation and unknown-id failures that keep the model honest.

import { beforeEach, describe, expect, it } from 'vitest'
import {
  callTool,
  createToolContext,
  TOOL_NAMES,
  TOOLS,
  type ToolContext
} from '../../src/agent/tools'
import { migrate, openDatabase } from '../../src/db/index'
import * as content from '../../src/db/repos/content'
import * as learning from '../../src/db/repos/learning'
import * as quotas from '../../src/db/repos/quotas'
import * as system from '../../src/db/repos/system'
import * as tasks from '../../src/db/repos/tasks'
import { ensureSettingsDefaults, getSetting } from '../../src/db/settings'
import type { DB } from '../../src/db/types'

const NOW = new Date('2026-10-19T20:00:00+05:30') // Monday evening
const FRIDAY = new Date('2026-10-23T20:00:00+05:30')
const AT = '2026-10-19T20:00:00+05:30'

let db: DB
let ctx: ToolContext

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
  ctx = createToolContext(db, NOW)
})

describe('registry', () => {
  it('exposes the 25 tools from PRD 8.3 plus set_item_minutes for duration fixes (P6)', () => {
    expect(TOOL_NAMES).toHaveLength(26)
    expect(TOOL_NAMES).toContain('set_item_minutes')
    for (const name of TOOL_NAMES) {
      expect(TOOLS[name].schema).toBeDefined()
      expect(TOOLS[name].description.length).toBeGreaterThan(0)
    }
  })

  it('rejects an unknown tool', () => {
    expect(() => callTool('delete_everything', {}, ctx)).toThrow(/unknown tool/)
  })
})

describe('tasks', () => {
  it('parses a relative due date in code, not in the model', () => {
    const task = callTool('add_task', { title: 'Read one paper', dueAt: 'tonight' }, ctx) as { dueAt: string }
    expect(task.dueAt).toBe('2026-10-19T21:00:00+05:30')
  })

  it('refuses a date it does not understand', () => {
    expect(() => callTool('add_task', { title: 'Read one paper', dueAt: 'sometime later' }, ctx)).toThrow(
      /could not understand the date/
    )
  })

  it('names a project task after itself when no project is given', () => {
    const task = callTool('add_task', { title: 'Spidey M4', kind: 'project' }, ctx) as { project: string }
    expect(task.project).toBe('Spidey M4')
  })

  it('validates arguments', () => {
    expect(() => callTool('add_task', {}, ctx)).toThrow()
    expect(() => callTool('add_task', { title: 'x', priority: 9 }, ctx)).toThrow()
  })

  it('lists and filters tasks', () => {
    callTool('add_task', { title: 'One', kind: 'career' }, ctx)
    callTool('add_task', { title: 'Two' }, ctx)
    const career = callTool('list_tasks', { kind: 'career' }, ctx) as unknown[]
    expect(career).toHaveLength(1)
    expect(callTool('list_tasks', {}, ctx)).toHaveLength(2)
  })

  it('updates and completes a task, crediting the mapped quota', () => {
    const quota = quotas.createQuota(db, { name: 'Project ships', kind: 'project_ship', targetPerWeek: 2 })
    const task = callTool('add_task', { title: 'Ship it', kind: 'project' }, ctx) as { id: number }

    callTool('update_task', { id: task.id, priority: 1 }, ctx)
    expect((tasks.getTask(db, task.id) as { priority: number }).priority).toBe(1)

    const result = callTool('complete_task', { id: task.id }, ctx) as {
      task: { status: string }
      autoLoggedQuotas: { id: number }[]
    }
    expect(result.task.status).toBe('done')
    expect(result.autoLoggedQuotas.map((entry) => entry.id)).toEqual([quota.id])
  })

  it('fails loudly on an unknown task id', () => {
    expect(() => callTool('update_task', { id: 404, title: 'x' }, ctx)).toThrow(/no task with id 404/)
    expect(() => callTool('complete_task', { id: 404 }, ctx)).toThrow(/no task with id 404/)
  })
})

describe('suggestions and modes', () => {
  it('answers the empty database with a setup problem, not a rest verdict', () => {
    expect(callTool('suggest_next', {}, ctx)).toMatchObject({ kind: 'rest', reason: 'nothing queued, add a task or goal' })
  })

  it('treats availableMinutes as an ephemeral override', () => {
    callTool('add_task', { title: 'Long thing', kind: 'project', estMinutes: 120 }, ctx)
    const suggestion = callTool('suggest_next', { availableMinutes: 30 }, ctx) as { kind: string }
    expect(suggestion.kind).toBe('project')
    // The override is a what-if, so it is never written back to the settings table.
    expect(getSetting(db, 'available_minutes')).toBeNull()
  })

  it('sets and clears a timed mode', () => {
    const result = callTool('set_mode', { mode: 'deep', minutes: 90 }, ctx) as { expiresAt: string | null }
    expect(result.expiresAt).toBe('2026-10-19T21:30:00+05:30')
    expect(system.currentMode(db)?.mode).toBe('deep')
    expect(getSetting(db, 'mode_expires_at')).toBe('2026-10-19T21:30:00+05:30')

    callTool('set_mode', { mode: 'free' }, ctx)
    expect(getSetting(db, 'mode_expires_at')).toBeNull()
  })

  it('records an availability window that expires', () => {
    const result = callTool('set_available_minutes', { minutes: 45 }, ctx) as { availableUntil: string }
    expect(result.availableUntil).toBe('2026-10-19T20:45:00+05:30')
    expect(getSetting(db, 'available_minutes')).toBe('45')
  })

  it('snoozes nudges until a time', () => {
    const result = callTool('snooze_nudges', { minutes: 120 }, ctx) as { snoozeUntil: string }
    expect(result.snoozeUntil).toBe('2026-10-19T22:00:00+05:30')
    expect(getSetting(db, 'snooze_until')).toBe('2026-10-19T22:00:00+05:30')
  })

  it('suggests a behind quota late in the week', () => {
    quotas.createQuota(db, { name: 'Outreach', kind: 'outreach', targetPerWeek: 5 })
    const late = createToolContext(db, FRIDAY)
    expect(callTool('suggest_next', {}, late)).toMatchObject({ kind: 'quota', title: 'Outreach' })
  })
})

describe('learning', () => {
  it('turns a topic into a plan and records the offer', () => {
    const topic = callTool('add_topic', { name: 'MCP', why: 'Tools speak it' }, ctx) as { id: number }
    const plan = callTool('get_fast_learn_plan', { topic: 'MCP' }, ctx) as {
      format: string
      estMinutes: number
      prompt: string | null
      sessionId: number
      canOfferLongVideo: boolean
    }

    expect(plan.format).toBe('claude_session')
    expect(plan.estMinutes).toBe(25)
    expect(plan.prompt).toContain('Teach me MCP in 25 minutes.')
    expect(plan.canOfferLongVideo).toBe(true)

    const session = learning.getTopicSession(db, plan.sessionId)
    expect(session).toMatchObject({ topicId: topic.id, status: 'offered' })

    // mark_item_done with no id finishes what was last offered.
    const done = callTool('mark_item_done', {}, ctx) as { session: { status: string } | null }
    expect(done.session?.status).toBe('done')
    expect(system.listActivity(db, { type: 'learning_done' })).toHaveLength(1)
  })

  it('explains which topics it knows when the name does not match', () => {
    callTool('add_topic', { name: 'MCP' }, ctx)
    expect(() => callTool('get_fast_learn_plan', { topic: 'Kubernetes' }, ctx)).toThrow(/Known topics: MCP/)
  })

  it('refuses an ambiguous topic name', () => {
    callTool('add_topic', { name: 'Evals' }, ctx)
    callTool('add_topic', { name: 'Evals' }, ctx)
    expect(() => callTool('get_fast_learn_plan', { topic: 'Evals' }, ctx)).toThrow(/two topics match/)
  })

  it('completes a session with the output note', () => {
    callTool('add_topic', { name: 'MCP' }, ctx)
    const plan = callTool('get_fast_learn_plan', { topic: 'MCP' }, ctx) as { sessionId: number }
    const result = callTool('complete_learning_session', { outputNote: 'Built a tiny server' }, ctx) as {
      session: { status: string; outputNote: string | null }
    }
    expect(result.session.status).toBe('done')
    expect(result.session.outputNote).toBe('Built a tiny server')
    expect(system.listActivity(db, { type: 'learning_done' })).toHaveLength(1)
    expect(learning.getTopicSession(db, plan.sessionId)?.outputNote).toBe('Built a tiny server')
  })

  it('adds a track from a pasted list and from a link', () => {
    const pasted = callTool(
      'add_learning_track',
      { name: 'Playlist', kind: 'playlist', sourceUrlOrList: '- One\n2. Two\n# comment\n', targetPerWeek: 2 },
      ctx
    ) as { track: { id: number }; itemCount: number; imported: boolean }
    expect(pasted.imported).toBe(true)
    expect(pasted.itemCount).toBe(2)

    const queue = callTool('get_learning_queue', { bucket: 'track' }, ctx) as { items: { title: string }[] }
    expect(queue.items.map((item) => item.title)).toEqual(['One', 'Two'])

    const linked = callTool(
      'add_learning_track',
      { name: 'Roadmap', kind: 'roadmap', sourceUrlOrList: 'https://example.com/100-days' },
      ctx
    ) as { itemCount: number; imported: boolean }
    expect(linked.imported).toBe(false)
    expect(linked.itemCount).toBe(0)
  })

  it('skips an item without removing it from the queue', () => {
    const track = learning.createTrack(db, { name: 'Track', kind: 'course' }, AT)
    learning.insertItems(db, [{ bucket: 'track', trackId: track.id, title: 'One', position: 1 }])
    const item = learning.listItems(db, { trackId: track.id })[0]

    const skipped = callTool('skip_item', { itemId: item.id, reason: 'not today' }, ctx) as {
      item: { status: string }
    }
    expect(skipped.item.status).toBe('queued')
    expect(system.listActivity(db, { type: 'item_skipped' })).toHaveLength(1)
  })

  it('refuses to skip when nothing was offered', () => {
    expect(() => callTool('skip_item', {}, ctx)).toThrow(/nothing to skip/)
  })

  it('lists Grow and Chill queues', () => {
    const source = content.createSource(db, { type: 'youtube_channel', name: 'Feed', bucket: 'grow' })
    learning.insertItems(db, [
      { bucket: 'grow', title: 'Short one', estMinutes: 8, position: 1, sourceId: source.id }
    ])
    callTool('add_watchlist_item', { title: 'Severance', kind: 'series' }, ctx)

    const grow = callTool('get_learning_queue', { bucket: 'grow' }, ctx) as { items: { title: string }[] }
    expect(grow.items.map((item) => item.title)).toEqual(['Short one'])

    const chill = callTool('get_learning_queue', { bucket: 'chill' }, ctx) as { items: { title: string }[] }
    expect(chill.items.map((item) => item.title)).toEqual(['Severance'])
  })
})

describe('quotas, drafting and memory', () => {
  it('logs a quota by name and reports status', () => {
    quotas.createQuota(db, { name: 'Outreach', kind: 'outreach', targetPerWeek: 5 })
    const result = callTool('log_quota', { name: 'outreach', note: 'two DMs' }, ctx) as {
      status: { done: number; remaining: number; daysLeft: number; behind: boolean }
    }
    expect(result.status).toMatchObject({ done: 1, remaining: 4, daysLeft: 7, behind: false })
    expect(() => callTool('log_quota', {}, ctx)).toThrow()
  })

  it('reports every active quota', () => {
    quotas.createQuota(db, { name: 'Outreach', kind: 'outreach', targetPerWeek: 5 })
    quotas.createQuota(db, { name: 'Ships', kind: 'project_ship', targetPerWeek: 2 })
    const statuses = callTool('get_quota_status', {}, ctx) as { name: string }[]
    expect(statuses.map((status) => status.name)).toEqual(['Outreach', 'Ships'])
  })

  it('drafts a post from recent activity, offline from a template', async () => {
    const task = callTool('add_task', { title: 'Ship the M3 layer' }, ctx) as { id: number }
    callTool('complete_task', { id: task.id }, ctx)

    const result = (await callTool('draft_post', { platform: 'x', userNotes: 'Day 3' }, ctx)) as {
      kind: string
      drafts: { body: string; basedOn: string | null; status: string }[]
    }
    expect(result.kind).toBe('drafts')
    const [draft] = result.drafts
    expect(draft.status).toBe('draft')
    expect(draft.body).toContain('Day 3')
    expect(draft.body).toContain('Ship the M3 layer')
    expect(JSON.parse(draft.basedOn ?? '[]').length).toBeGreaterThan(0)
    expect(system.listActivity(db, { type: 'post_drafted' })).toHaveLength(1)
  })

  it('asks one question instead of drafting from nothing', async () => {
    const result = (await callTool('draft_post', { platform: 'x' }, ctx)) as { kind: string; question: string }
    expect(result).toMatchObject({ kind: 'question' })
  })

  it('remembers a stated fact and adds a goal', () => {
    const fact = callTool('save_profile_fact', { key: 'course', value: 'B.Tech CSE, 3rd year' }, ctx) as {
      key: string
      value: string
    }
    expect(fact.value).toBe('B.Tech CSE, 3rd year')
    expect(system.getProfileFact(db, 'course')?.value).toBe('B.Tech CSE, 3rd year')

    const goal = callTool('add_goal', { title: 'Ship something real', horizon: 'quarter' }, ctx) as {
      horizon: string
    }
    expect(goal.horizon).toBe('quarter')
    expect(tasks.listGoals(db)).toHaveLength(1)
  })

  it('rejects an empty profile fact', () => {
    expect(() => callTool('save_profile_fact', { key: 'x', value: '' }, ctx)).toThrow()
  })
})

describe('snapshot tool', () => {
  it('returns the snapshot the decision chain runs on', () => {
    const snapshot = callTool('get_today_snapshot', {}, ctx) as {
      localHour: number
      settings: { fastSessionMin: number }
      tasks: { overdue: unknown[] }
    }
    expect(snapshot.localHour).toBe(20)
    expect(snapshot.settings.fastSessionMin).toBe(25)
    expect(snapshot.tasks.overdue).toEqual([])
  })
})
