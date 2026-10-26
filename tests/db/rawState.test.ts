// loadRawState tests: rows in, RawState out, and the whole chain rows -> loadRawState ->
// buildSnapshot -> chooseNextAction producing the decision the PRD asks for.

import { beforeEach, describe, expect, it } from 'vitest'
import { chooseNextAction } from '../../src/core/decision'
import { isDownRanked } from '../../src/core/learning'
import { buildSnapshot } from '../../src/core/snapshot'
import { migrate, openDatabase } from '../../src/db/index'
import { loadRawState } from '../../src/db/rawState'
import * as learning from '../../src/db/repos/learning'
import { logModeChange, recordNudge } from '../../src/db/repos/system'
import * as tasks from '../../src/db/repos/tasks'
import { ensureSettingsDefaults, readSettings, setSetting } from '../../src/db/settings'
import type { DB } from '../../src/db/types'

const NOW = new Date('2026-10-19T20:00:00+05:30') // Monday evening in Asia/Kolkata
const AT = '2026-10-19T20:00:00+05:30'

let db: DB

function snapshotOf(now: Date = NOW) {
  return buildSnapshot(loadRawState(db, now), now, readSettings(db))
}

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
})

describe('loadRawState', () => {
  it('describes an empty database without inventing anything', () => {
    const raw = loadRawState(db, NOW)
    expect(raw.mode).toBe('free')
    expect(raw.modeSince).toBe(AT)
    expect(raw.availableMinutes).toBeNull()
    expect(raw.tasks).toEqual([])
    expect(raw.recentSkips).toEqual([])
    expect(raw.nudgesToday).toBe(0)
    expect(raw.lastNudgeAt).toBeNull()
    expect(chooseNextAction(snapshotOf())).toEqual({
      kind: 'rest',
      reason: 'nothing queued, add a task or goal'
    })
  })

  it('surfaces an overdue task as the first suggestion', () => {
    tasks.createTask(db, { title: 'Reply to the recruiter', priority: 1, dueAt: '2026-10-19T15:00:00+05:30' }, AT)
    const snapshot = snapshotOf()
    expect(snapshot.tasks.overdue.map((task) => task.title)).toEqual(['Reply to the recruiter'])
    const suggestion = chooseNextAction(snapshot)
    expect(suggestion).toMatchObject({ kind: 'task', title: 'Reply to the recruiter', reason: 'overdue, clear it first' })
  })

  it('reads the current mode from mode_log', () => {
    logModeChange(db, { mode: 'rest', at: AT, source: 'user' })
    expect(loadRawState(db, NOW).mode).toBe('rest')
    expect(snapshotOf().mode).toBe('rest')
    expect(chooseNextAction(snapshotOf())).toEqual({ kind: 'quiet', reason: 'rest mode, staying quiet' })
  })

  it('reads an expired timed mode as free', () => {
    logModeChange(db, { mode: 'deep', at: '2026-10-19T18:00:00+05:30', source: 'user' })
    setSetting(db, 'mode_expires_at', '2026-10-19T19:30:00+05:30')
    expect(loadRawState(db, NOW).mode).toBe('free')
  })

  it('lets available minutes expire on their own', () => {
    setSetting(db, 'available_minutes', '15')
    setSetting(db, 'available_until', '2026-10-19T21:00:00+05:30')
    expect(loadRawState(db, NOW).availableMinutes).toBe(15)

    setSetting(db, 'available_until', '2026-10-19T19:00:00+05:30')
    expect(loadRawState(db, NOW).availableMinutes).toBeNull()
    expect(loadRawState(db, NOW).availableUntil).toBeNull()
  })

  it('turns skip rows into the down-ranking input core expects', () => {
    const track = learning.createTrack(db, { name: 'Roadmap', kind: 'roadmap' }, AT)
    learning.insertItems(db, [{ bucket: 'track', trackId: track.id, title: 'One', position: 1 }])
    const item = learning.listItems(db, { trackId: track.id })[0]

    learning.recordItemSkip(db, item.id, 'not now', AT)
    expect(isDownRanked(item.id, loadRawState(db, NOW).recentSkips, NOW)).toBe(false)

    learning.recordItemSkip(db, item.id, 'still not now', '2026-10-19T20:30:00+05:30')
    const raw = loadRawState(db, NOW)
    expect(raw.recentSkips).toHaveLength(2)
    expect(raw.recentSkips[0]).toMatchObject({ itemId: item.id, trackId: track.id })
    expect(isDownRanked(item.id, raw.recentSkips, new Date('2026-10-19T21:00:00+05:30'))).toBe(true)
    expect(raw.activity.map((entry) => entry.type)).toContain('item_skipped')
  })

  it('counts idle nudges and quota nudges separately for today', () => {
    recordNudge(db, { ts: '2026-10-19T18:00:00+05:30', kind: 'idle', outcome: 'shown' })
    recordNudge(db, { ts: AT, kind: 'idle', outcome: 'shown' })
    recordNudge(db, { ts: AT, kind: 'quota', outcome: 'shown' })
    recordNudge(db, { ts: '2026-10-18T18:00:00+05:30', kind: 'idle', outcome: 'shown' })

    const raw = loadRawState(db, NOW)
    expect(raw.nudgesToday).toBe(2)
    expect(raw.quotaNudgesToday).toBe(1)
    expect(raw.lastNudgeAt).toBe(AT)
  })

  it('offers a topic suggestion that the format rules apply to', () => {
    learning.createTopic(db, { name: 'MCP', why: 'Tools speak it' }, AT)
    const suggestion = chooseNextAction(snapshotOf())
    expect(suggestion).toMatchObject({ kind: 'learn_topic', title: 'MCP', format: 'claude_session', estMinutes: 25 })
  })
})
