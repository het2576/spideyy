// Repository tests on an in-memory database. Every repo from PRD section 7 gets exercised, with
// the transactional side effects (activity rows, auto-logged quotas) checked explicitly.

import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, openDatabase } from '../../src/db/index'
import { bumpLearnRotation, ensureSettingsDefaults, readSettings, setSetting, systemTimeZone } from '../../src/db/settings'
import * as content from '../../src/db/repos/content'
import * as learning from '../../src/db/repos/learning'
import * as quotas from '../../src/db/repos/quotas'
import * as system from '../../src/db/repos/system'
import * as tasks from '../../src/db/repos/tasks'
import type { DB } from '../../src/db/types'

const NOW = new Date('2026-10-19T20:00:00+05:30')
const AT = '2026-10-19T20:00:00+05:30'
const WEEK_START = '2026-10-19T00:00:00+05:30'
const WEEK_END = '2026-10-25T23:59:59+05:30'

const TABLES = [
  'tasks',
  'goals',
  'quotas',
  'quota_log',
  'learning_tracks',
  'learning_items',
  'track_modules',
  'topics',
  'topic_sessions',
  'content_sources',
  'watchlist',
  'mode_log',
  'usage_sessions',
  'activity_log',
  'nudges',
  'drafts',
  'profile_facts',
  'settings',
  'messages'
]

let db: DB

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
})

describe('schema and settings', () => {
  it('creates every table from section 7', () => {
    const names = db
      .prepare<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name)
    expect(names).toEqual(expect.arrayContaining([...TABLES, 'schema_version']))
  })

  it('is idempotent: a second migrate applies nothing', () => {
    expect(migrate(db, NOW)).toEqual([])
  })

  it('seeds the settings defaults once', () => {
    const settings = readSettings(db)
    expect(settings.idleThresholdMin).toBe(10)
    expect(settings.sleepStart).toBe('02:30')
    expect(settings.shortVideoMaxMin).toBe(15)
    expect(settings.timeZone).toBe(systemTimeZone())
    expect(ensureSettingsDefaults(db)).toBe(0)
  })

  it('reads overrides back with the right types', () => {
    setSetting(db, 'nudge_cap_per_day', '7')
    setSetting(db, 'sleep_start', '03:15')
    const settings = readSettings(db)
    expect(settings.nudgeCapPerDay).toBe(7)
    expect(settings.sleepStart).toBe('03:15')
  })

  it('never lets learn_rotation go negative', () => {
    setSetting(db, 'learn_rotation', '-5')
    expect(readSettings(db).learnRotation).toBe(0)
  })

  it('advances the rotation counter', () => {
    expect(bumpLearnRotation(db)).toBe(1)
    expect(bumpLearnRotation(db)).toBe(2)
  })
})

describe('tasks and goals', () => {
  it('creates, reads, updates and lists tasks', () => {
    const task = tasks.createTask(
      db,
      { title: 'Write the M3 notes', kind: 'project', priority: 1, dueAt: AT, estMinutes: 45 },
      AT
    )
    expect(task).toMatchObject({ title: 'Write the M3 notes', kind: 'project', priority: 1, estMinutes: 45 })
    expect(tasks.getTask(db, task.id)?.title).toBe('Write the M3 notes')

    const updated = tasks.updateTask(db, task.id, { priority: 3, status: 'doing' }, '2026-10-19T20:30:00+05:30')
    expect(updated).toMatchObject({ priority: 3, status: 'doing' })

    expect(tasks.listTasks(db, { kind: 'project' })).toHaveLength(1)
    expect(tasks.listTasks(db, { kind: 'career' })).toHaveLength(0)
  })

  it('finds tasks by title, exact before substring', () => {
    tasks.createTask(db, { title: 'Email the professor' }, AT)
    tasks.createTask(db, { title: 'Email the professor again' }, AT)
    expect(tasks.findTasksByTitle(db, 'Email the professor')).toHaveLength(1)
    expect(tasks.findTasksByTitle(db, 'the professor')).toHaveLength(2)
  })

  it('stamps completed_at when status is set to done through update', () => {
    const task = tasks.createTask(db, { title: 'Small thing' }, AT)
    const updated = tasks.updateTask(db, task.id, { status: 'done' }, '2026-10-19T21:00:00+05:30')
    expect(updated?.completedAt).toBe('2026-10-19T21:00:00+05:30')
  })

  it('complete_task writes the activity row and credits the mapped quota in one transaction', () => {
    const quota = quotas.createQuota(db, { name: 'Project ships', kind: 'project_ship', targetPerWeek: 2 })
    const task = tasks.createTask(db, { title: 'Ship the thing', kind: 'project' }, AT)

    const result = tasks.completeTask(db, task.id, '2026-10-19T21:00:00+05:30')

    expect(result?.task.status).toBe('done')
    expect(result?.task.completedAt).toBe('2026-10-19T21:00:00+05:30')
    expect(result?.autoLoggedQuotas.map((entry) => entry.id)).toEqual([quota.id])
    expect(system.listActivity(db, { type: 'task_done' })).toHaveLength(1)
    expect(quotas.countQuotaThisWeek(db, quota.id, WEEK_START, WEEK_END)).toBe(1)
  })

  it('does not double-log a task that is already done', () => {
    const task = tasks.createTask(db, { title: 'Once only' }, AT)
    tasks.completeTask(db, task.id, AT)
    const second = tasks.completeTask(db, task.id, '2026-10-19T22:00:00+05:30')
    expect(second?.autoLoggedQuotas).toEqual([])
    expect(system.listActivity(db, { type: 'task_done' })).toHaveLength(1)
  })

  it('returns null for an unknown task', () => {
    expect(tasks.completeTask(db, 999, AT)).toBeNull()
  })

  it('creates and lists goals', () => {
    tasks.createGoal(db, { title: 'Ship something', horizon: 'quarter', why: 'Portfolio' }, AT)
    expect(tasks.listGoals(db)).toHaveLength(1)
    expect(tasks.listGoals(db, { status: 'done' })).toHaveLength(0)
  })
})

describe('quotas', () => {
  it('logs and counts entries inside the week window', () => {
    const quota = quotas.createQuota(db, { name: 'Outreach', kind: 'outreach', targetPerWeek: 5 })
    quotas.logQuota(db, quota.id, AT, 'messaged two people')
    quotas.logQuota(db, quota.id, '2026-10-11T20:00:00+05:30', 'last week, must not count')

    expect(quotas.countQuotaThisWeek(db, quota.id, WEEK_START, WEEK_END)).toBe(1)
    expect(quotas.listQuotaLog(db, { quotaId: quota.id })).toHaveLength(2)
  })

  it('finds quotas by name, case insensitively', () => {
    quotas.createQuota(db, { name: 'Outreach', kind: 'outreach', targetPerWeek: 5 })
    expect(quotas.findQuotasByName(db, 'outreach')).toHaveLength(1)
  })

  it('maps career tasks to the outreach quota and writes the auto activity row', () => {
    const quota = quotas.createQuota(db, { name: 'Outreach', kind: 'outreach', targetPerWeek: 5 })
    const logged = quotas.autoLogQuotaForTaskKind(db, 'career', AT, 'task:1')
    expect(logged.map((entry) => entry.id)).toEqual([quota.id])
    expect(system.listActivity(db, { type: 'quota_logged' })).toHaveLength(1)
  })

  it('does nothing when no quota of that kind exists', () => {
    expect(quotas.autoLogQuotaForTaskKind(db, 'career', AT)).toEqual([])
    expect(system.listActivity(db, { type: 'quota_logged' })).toHaveLength(0)
  })
})

describe('learning', () => {
  it('creates topics, sessions and updates levels', () => {
    const topic = learning.createTopic(db, { name: 'MCP', why: 'Tools everywhere' }, AT)
    expect(topic.level).toBe('new')
    learning.updateTopic(db, topic.id, { level: 'building', weight: 3 })
    expect(learning.getTopic(db, topic.id)).toMatchObject({ level: 'building', weight: 3 })

    const session = learning.createTopicSession(db, { topicId: topic.id, format: 'claude_session', estMinutes: 25 }, AT)
    expect(learning.lastSessionForTopic(db, topic.id)).toBeNull()

    const done = learning.completeTopicSession(db, session.id, '2026-10-19T21:00:00+05:30', 'Built a tiny server')
    expect(done).toMatchObject({ status: 'done', outputNote: 'Built a tiny server' })
    expect(learning.getTopic(db, topic.id)?.lastTouchedAt).toBe('2026-10-19T21:00:00+05:30')
    expect(learning.lastSessionForTopic(db, topic.id)?.id).toBe(session.id)
  })

  it('finds topics by name and reports how many matched', () => {
    learning.createTopic(db, { name: 'Evals' }, AT)
    learning.createTopic(db, { name: 'Evals' }, AT)
    expect(learning.findTopicsByName(db, 'evals')).toHaveLength(2)
    expect(learning.findTopicsByName(db, 'nothing')).toHaveLength(0)
  })

  it('inserts track items in order and dedupes by external id', () => {
    const track = learning.createTrack(db, { name: 'A playlist', kind: 'playlist', targetPerWeek: 3 }, AT)
    const inserted = learning.insertItems(db, [
      { bucket: 'track', trackId: track.id, title: 'One', position: 1 },
      { bucket: 'track', trackId: track.id, title: 'Two', position: 2 },
      { bucket: 'grow', title: 'Feed item', position: 1, externalId: 'abc123' }
    ])
    expect(inserted).toBe(3)

    // The same external id is skipped on a second import.
    expect(learning.insertItems(db, [{ bucket: 'grow', title: 'Feed item again', position: 9, externalId: 'abc123' }])).toBe(0)

    const items = learning.listItems(db, { trackId: track.id })
    expect(items.map((item) => item.title)).toEqual(['One', 'Two'])
    expect(learning.countTrackItems(db, track.id)).toEqual({ total: 2, done: 0 })
  })

  it('marks items done and records skips without dropping the item out of the queue', () => {
    const track = learning.createTrack(db, { name: 'Track', kind: 'course' }, AT)
    learning.insertItems(db, [
      { bucket: 'track', trackId: track.id, title: 'One', position: 1 },
      { bucket: 'track', trackId: track.id, title: 'Two', position: 2 }
    ])
    const [first, second] = learning.listItems(db, { trackId: track.id })

    const done = learning.markLearningItemDone(db, first.id, AT)
    expect(done).toMatchObject({ status: 'done', doneAt: AT })
    expect(learning.countTrackItems(db, track.id)).toEqual({ total: 2, done: 1 })

    const skipped = learning.recordItemSkip(db, second.id, 'not today', AT)
    expect(skipped?.status).toBe('queued')
    const skips = system.listActivity(db, { type: 'item_skipped' })
    expect(skips).toHaveLength(1)
    expect(JSON.parse(skips[0].detail ?? '{}')).toMatchObject({ trackId: track.id, reason: 'not today' })
  })

  it('stores and lists track modules', () => {
    const track = learning.createTrack(db, { name: 'Roadmap', kind: 'roadmap' }, AT)
    learning.createModule(db, { trackId: track.id, name: 'Fundamentals', position: 1 })
    expect(learning.listModules(db, track.id).map((module) => module.name)).toEqual(['Fundamentals'])
  })
})

describe('content', () => {
  it('stores sources and finds them by feed url', () => {
    const source = content.createSource(db, {
      type: 'youtube_channel',
      name: 'AI Jason',
      feedUrl: 'https://www.youtube.com/@AIJasonZ',
      bucket: 'grow'
    })
    expect(content.findSourceByFeedUrl(db, 'https://www.youtube.com/@AIJasonZ')?.id).toBe(source.id)
    content.touchSource(db, source.id, AT)
    expect(content.getSource(db, source.id)?.lastCheckedAt).toBe(AT)
    expect(content.listSources(db, { bucket: 'chill' })).toHaveLength(0)
  })

  it('stores and updates watchlist items', () => {
    const item = content.createWatchItem(db, { title: 'Severance', kind: 'series' })
    expect(item.status).toBe('queued')
    const updated = content.updateWatchItem(db, item.id, { status: 'watching', lastEpisode: 'S1E1' })
    expect(updated).toMatchObject({ status: 'watching', lastEpisode: 'S1E1' })
  })
})

describe('system repos', () => {
  it('closes the previous mode row when the mode changes', () => {
    system.logModeChange(db, { mode: 'free', at: '2026-10-19T19:00:00+05:30', source: 'user' })
    system.logModeChange(db, { mode: 'deep', at: AT, source: 'user' })

    const rows = db
      .prepare<{ mode: string; ended_at: string | null }>('SELECT mode, ended_at FROM mode_log ORDER BY id')
      .all()
    expect(rows[0]).toEqual({ mode: 'free', ended_at: AT })
    expect(rows[1]).toEqual({ mode: 'deep', ended_at: null })
    expect(system.currentMode(db)?.mode).toBe('deep')
  })

  it('counts nudges inside a window and records outcomes', () => {
    const id = system.recordNudge(db, { ts: AT, kind: 'idle', payload: '{}', outcome: 'shown' })
    system.recordNudge(db, { ts: '2026-10-19T18:00:00+05:30', kind: 'quota', payload: '{}' })
    system.recordNudge(db, { ts: '2026-10-18T18:00:00+05:30', kind: 'idle' })

    expect(system.countNudges(db, { kind: 'idle', from: '2026-10-19T00:00:00+05:30', to: AT })).toBe(1)
    expect(system.lastNudge(db, { kind: 'idle' })?.id).toBe(id)
    system.setNudgeOutcome(db, id, 'accepted')
    expect(system.listNudges(db, { limit: 1 })[0].outcome).toBe('accepted')
  })

  it('creates drafts and moves their status', () => {
    const draft = system.createDraft(db, { platform: 'x', body: 'hello', basedOn: [1, 2], at: AT })
    expect(JSON.parse(draft.basedOn ?? '[]')).toEqual([1, 2])
    expect(system.setDraftStatus(db, draft.id, 'posted')?.status).toBe('posted')
    expect(system.listDrafts(db, { status: 'draft' })).toHaveLength(0)
  })

  it('upserts profile facts and trims messages', () => {
    system.saveProfileFact(db, 'timezone', 'Asia/Kolkata', AT)
    system.saveProfileFact(db, 'timezone', 'UTC', '2026-10-19T21:00:00+05:30')
    expect(system.getProfileFact(db, 'timezone')?.value).toBe('UTC')
    expect(system.listProfileFacts(db)).toHaveLength(1)

    for (let index = 0; index < 15; index += 1) {
      system.appendMessage(db, { ts: AT, role: 'user', content: `message ${index}` })
    }
    const recent = system.listMessages(db, 12)
    expect(recent).toHaveLength(12)
    expect(recent[0].content).toBe('message 3')
    expect(system.clearMessages(db)).toBe(15)
  })

  it('tracks usage sessions', () => {
    const id = system.openUsageSession(db, AT)
    system.closeUsageSession(db, id, '2026-10-19T21:00:00+05:30')
    const row = db.prepare<{ end_ts: string }>('SELECT end_ts FROM usage_sessions WHERE id = ?').get(id)
    expect(row?.end_ts).toBe('2026-10-19T21:00:00+05:30')
  })
})
