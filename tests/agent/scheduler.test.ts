// Scheduler policy with a fake clock and a real in-memory database (PRD P5): cap, gap, snooze,
// wrongs, sleep window, mode gating, deep work expiry and restart safety. "Restart" is simply
// asking again: every decision is read back from the database, nothing lives in memory.
import { beforeEach, describe, expect, it } from 'vitest'
import { decideTick, wrapUpOnRest } from '../../src/agent/scheduler'
import { migrate, openDatabase } from '../../src/db/index'
import * as system from '../../src/db/repos/system'
import * as tasks from '../../src/db/repos/tasks'
import { ensureSettingsDefaults, setSetting, RUNTIME_KEYS } from '../../src/db/settings'
import type { DB } from '../../src/db/types'
import type { Mode } from '../../src/core/types'

let db: DB
const at = (iso: string): Date => new Date(iso)
const iso = (date: Date): string => {
  // The repos store local time with offset; IST is +05:30 and has no DST.
  const local = new Date(date.getTime() + 330 * 60000)
  return `${local.toISOString().slice(0, 19)}+05:30`
}
const present = { idleSeconds: 5, locked: false }
const idleFor = (minutes: number) => ({ idleSeconds: minutes * 60, locked: false })

function mode(next: Mode, since: string): void {
  system.logModeChange(db, { mode: next, at: since, source: 'user' })
}

/** What electron/scheduler.ts does after an action: the nudge row is the memory. */
function fire(kind: system.NudgeKind, when: Date, outcome: system.NudgeOutcome = 'shown'): number {
  return system.recordNudge(db, { ts: iso(when), kind, outcome })
}

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, at('2026-10-20T09:00:00+05:30'))
  ensureSettingsDefaults(db)
  mode('free', '2026-10-20T09:00:00+05:30')
})

describe('briefing', () => {
  it('fires on the first Free moment and never twice, even across a restart', () => {
    const evening = at('2026-10-20T18:00:00+05:30')
    expect(decideTick(db, evening, present)).toEqual({ kind: 'briefing' })
    fire('briefing', evening)
    // A restart is a fresh read of the same database.
    expect(decideTick(db, at('2026-10-20T18:01:00+05:30'), present).kind).not.toBe('briefing')
    expect(decideTick(db, at('2026-10-21T00:30:00+05:30'), present).kind).not.toBe('briefing')
    expect(decideTick(db, at('2026-10-21T18:00:00+05:30'), present)).toEqual({ kind: 'briefing' })
  })

  it('waits until Het is at the Mac', () => {
    expect(decideTick(db, at('2026-10-20T18:00:00+05:30'), idleFor(3)).kind).not.toBe('briefing')
  })

  it('waits while in class', () => {
    mode('class', '2026-10-20T10:00:00+05:30')
    expect(decideTick(db, at('2026-10-20T12:00:00+05:30'), present)).toMatchObject({ kind: 'none' })
  })
})

describe('idle nudges', () => {
  beforeEach(() => fire('briefing', at('2026-10-20T17:00:00+05:30')))

  it('fire only after the idle threshold', () => {
    expect(decideTick(db, at('2026-10-20T18:00:00+05:30'), idleFor(5))).toMatchObject({ kind: 'none', reason: 'not idle' })
    expect(decideTick(db, at('2026-10-20T18:00:00+05:30'), idleFor(11))).toEqual({ kind: 'idle' })
  })

  it('respect the 45 minute gap and the cap of 4 a day', () => {
    let clock = at('2026-10-20T18:00:00+05:30')
    for (let count = 0; count < 4; count++) {
      expect(decideTick(db, clock, idleFor(11))).toEqual({ kind: 'idle' })
      fire('idle', clock)
      const soon = new Date(clock.getTime() + 20 * 60000)
      expect(decideTick(db, soon, idleFor(11))).toMatchObject({ kind: 'none', reason: expect.stringMatching(/45 minutes|cap/) })
      clock = new Date(clock.getTime() + 50 * 60000)
    }
    expect(decideTick(db, clock, idleFor(11))).toMatchObject({ kind: 'none', reason: expect.stringMatching(/cap/) })
  })

  it('stay quiet during a snooze', () => {
    setSetting(db, RUNTIME_KEYS.snoozeUntil, '2026-10-20T20:00:00+05:30')
    expect(decideTick(db, at('2026-10-20T19:00:00+05:30'), idleFor(11))).toMatchObject({ kind: 'none', reason: 'snoozed' })
    expect(decideTick(db, at('2026-10-20T20:05:00+05:30'), idleFor(11))).toEqual({ kind: 'idle' })
  })

  it('stop for the day after two Wrong answers in a row', () => {
    fire('idle', at('2026-10-20T18:00:00+05:30'), 'wrong')
    fire('idle', at('2026-10-20T19:00:00+05:30'), 'wrong')
    expect(decideTick(db, at('2026-10-20T20:00:00+05:30'), idleFor(11))).toMatchObject({ kind: 'none', reason: expect.stringMatching(/wrong/) })
  })

  it('never run in Deep work, Class or Rest', () => {
    for (const quiet of ['deep', 'class', 'rest'] as const) {
      mode(quiet, '2026-10-20T19:00:00+05:30')
      expect(decideTick(db, at('2026-10-20T19:10:00+05:30'), idleFor(30)).kind).toBe('none')
    }
  })

  it('never run while the screen is locked', () => {
    expect(decideTick(db, at('2026-10-20T19:00:00+05:30'), { idleSeconds: 3600, locked: true })).toMatchObject({ kind: 'none', reason: 'locked' })
  })
})

describe('sleep window', () => {
  it('allows one gentle rest message per night and no task nudges', () => {
    fire('briefing', at('2026-10-20T17:00:00+05:30'))
    const late = at('2026-10-21T03:00:00+05:30')
    expect(decideTick(db, late, present)).toEqual({ kind: 'rest' })
    fire('rest', late)
    expect(decideTick(db, at('2026-10-21T03:30:00+05:30'), present).kind).toBe('none')
    expect(decideTick(db, at('2026-10-21T03:30:00+05:30'), idleFor(30)).kind).toBe('none')
  })
})

describe('wrap-up', () => {
  beforeEach(() => fire('briefing', at('2026-10-20T17:00:00+05:30')))

  it('fires once after 01:00 when something happened', () => {
    const task = tasks.createTask(db, { title: 'Ship it' }, '2026-10-20T20:00:00+05:30')
    tasks.completeTask(db, task.id, '2026-10-20T22:00:00+05:30')
    const late = at('2026-10-21T01:10:00+05:30')
    expect(decideTick(db, late, present)).toEqual({ kind: 'wrapup' })
    fire('wrapup', late)
    expect(decideTick(db, at('2026-10-21T01:40:00+05:30'), present).kind).not.toBe('wrapup')
  })

  it('does not fire on time alone when nothing happened', () => {
    expect(decideTick(db, at('2026-10-21T01:10:00+05:30'), present).kind).not.toBe('wrapup')
  })

  it('fires when Rest mode is set, once per day', () => {
    expect(wrapUpOnRest(db, at('2026-10-20T23:00:00+05:30'))).toBe(true)
    fire('wrapup', at('2026-10-20T23:00:00+05:30'))
    expect(wrapUpOnRest(db, at('2026-10-21T00:30:00+05:30'))).toBe(false)
  })
})

describe('deep work', () => {
  it('expires after the default 90 minutes with a check-in', () => {
    mode('deep', '2026-10-20T23:00:00+05:30')
    expect(decideTick(db, at('2026-10-21T00:20:00+05:30'), present).kind).not.toBe('expire')
    expect(decideTick(db, at('2026-10-21T00:31:00+05:30'), present)).toEqual({ kind: 'expire', from: 'deep', minutes: 90 })
  })

  it('uses an explicit length like "deep work for an hour"', () => {
    mode('deep', '2026-10-20T23:00:00+05:30')
    setSetting(db, RUNTIME_KEYS.modeExpiresAt, '2026-10-21T00:00:00+05:30')
    expect(decideTick(db, at('2026-10-21T00:01:00+05:30'), present)).toEqual({ kind: 'expire', from: 'deep', minutes: 60 })
  })
})
