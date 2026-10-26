// Scheduler policy tests (PRD 5.3, 6.6 and P5). Everything runs against a fixed clock in
// Asia/Kolkata, so the tests never depend on the machine time.
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DAY_PROFILE,
  briefingDue,
  guessMode,
  logicalDayStart,
  modeExpiresAt,
  restNudgeDue,
  wrapUpDue,
  wrongStreak
} from '../../src/core/schedule'

const TZ = 'Asia/Kolkata'
const SLEEP = { sleepStart: '02:30', sleepEnd: '08:00' }
const at = (iso: string): Date => new Date(iso)

describe('guessMode', () => {
  it('guesses class in the middle of a weekday, confidently', () => {
    const guess = guessMode(at('2026-10-20T12:00:00+05:30'), DEFAULT_DAY_PROFILE, SLEEP, TZ) // Tuesday noon
    expect(guess.mode).toBe('class')
    expect(guess.confident).toBe(true)
  })

  it('is unsure near the end of class, so the app asks one question', () => {
    const guess = guessMode(at('2026-10-20T16:40:00+05:30'), DEFAULT_DAY_PROFILE, SLEEP, TZ)
    expect(guess.mode).toBe('class')
    expect(guess.confident).toBe(false)
  })

  it('is unsure just after class ends', () => {
    const guess = guessMode(at('2026-10-20T17:20:00+05:30'), DEFAULT_DAY_PROFILE, SLEEP, TZ)
    expect(guess.mode).toBe('free')
    expect(guess.confident).toBe(false)
  })

  it('guesses free on a weekday evening, confidently', () => {
    const guess = guessMode(at('2026-10-20T21:00:00+05:30'), DEFAULT_DAY_PROFILE, SLEEP, TZ)
    expect(guess).toMatchObject({ mode: 'free', confident: true })
  })

  it('guesses free on a weekend afternoon', () => {
    const guess = guessMode(at('2026-10-24T12:00:00+05:30'), DEFAULT_DAY_PROFILE, SLEEP, TZ) // Saturday
    expect(guess).toMatchObject({ mode: 'free', confident: true })
  })

  it('guesses rest inside the sleep window', () => {
    const guess = guessMode(at('2026-10-20T03:30:00+05:30'), DEFAULT_DAY_PROFILE, SLEEP, TZ)
    expect(guess).toMatchObject({ mode: 'rest', confident: true })
  })

  it('respects custom class days and hours', () => {
    const profile = { classDays: [1, 3], classStart: '10:00', classEnd: '14:00' }
    expect(guessMode(at('2026-10-20T12:00:00+05:30'), profile, SLEEP, TZ).mode).toBe('free') // Tuesday
    expect(guessMode(at('2026-10-21T12:00:00+05:30'), profile, SLEEP, TZ).mode).toBe('class') // Wednesday
  })
})

describe('logicalDayStart', () => {
  it('starts the day at the end of the sleep window, not at midnight', () => {
    const start = logicalDayStart(at('2026-10-20T00:45:00+05:30'), '08:00', TZ)
    expect(start.toISOString()).toBe(at('2026-10-19T08:00:00+05:30').toISOString())
  })

  it('rolls over once the sleep window ends', () => {
    const start = logicalDayStart(at('2026-10-20T09:00:00+05:30'), '08:00', TZ)
    expect(start.toISOString()).toBe(at('2026-10-20T08:00:00+05:30').toISOString())
  })
})

describe('briefingDue', () => {
  const base = {
    now: at('2026-10-20T18:00:00+05:30'),
    mode: 'free' as const,
    sleepWindow: false,
    lastBriefingAt: null,
    sleepEnd: '08:00',
    timeZone: TZ
  }

  it('fires on the first free moment of the day', () => {
    expect(briefingDue(base)).toBe(true)
  })

  it('never fires twice in one day, which is what makes restarts safe', () => {
    expect(briefingDue({ ...base, lastBriefingAt: '2026-10-20T17:55:00+05:30' })).toBe(false)
  })

  it('fires again the next day', () => {
    expect(briefingDue({ ...base, lastBriefingAt: '2026-10-19T18:00:00+05:30' })).toBe(true)
  })

  it('treats a late night session as the same day', () => {
    expect(
      briefingDue({ ...base, now: at('2026-10-21T00:30:00+05:30'), lastBriefingAt: '2026-10-20T18:00:00+05:30' })
    ).toBe(false)
  })

  it('waits while in class, deep work or rest', () => {
    for (const mode of ['class', 'deep', 'rest'] as const) expect(briefingDue({ ...base, mode })).toBe(false)
  })

  it('stays quiet in the sleep window', () => {
    expect(briefingDue({ ...base, sleepWindow: true })).toBe(false)
  })
})

describe('wrapUpDue', () => {
  const base = {
    now: at('2026-10-20T22:00:00+05:30'),
    trigger: 'tick' as const,
    lastWrapUpAt: null,
    activityToday: 2,
    sleepEnd: '08:00',
    timeZone: TZ
  }

  it('fires when Rest mode is set', () => {
    expect(wrapUpDue({ ...base, trigger: 'rest_set' })).toBe(true)
  })

  it('does not fire on a tick before 01:00', () => {
    expect(wrapUpDue(base)).toBe(false)
  })

  it('fires on a tick after 01:00 when something happened', () => {
    expect(wrapUpDue({ ...base, now: at('2026-10-21T01:05:00+05:30') })).toBe(true)
  })

  it('needs activity for the time based trigger', () => {
    expect(wrapUpDue({ ...base, now: at('2026-10-21T01:05:00+05:30'), activityToday: 0 })).toBe(false)
  })

  it('fires once per day, whichever trigger comes first', () => {
    const fired = '2026-10-20T23:00:00+05:30'
    expect(wrapUpDue({ ...base, trigger: 'rest_set', lastWrapUpAt: fired })).toBe(false)
    expect(wrapUpDue({ ...base, now: at('2026-10-21T01:05:00+05:30'), lastWrapUpAt: fired })).toBe(false)
  })
})

describe('modeExpiresAt', () => {
  it('ends deep work after the default minutes', () => {
    const expiry = modeExpiresAt({
      mode: 'deep',
      modeSince: '2026-10-20T23:00:00+05:30',
      explicitExpiresAt: null,
      deepDefaultMin: 90
    })
    expect(expiry?.toISOString()).toBe(at('2026-10-21T00:30:00+05:30').toISOString())
  })

  it('prefers an explicit expiry such as "deep work for an hour"', () => {
    const expiry = modeExpiresAt({
      mode: 'deep',
      modeSince: '2026-10-20T23:00:00+05:30',
      explicitExpiresAt: '2026-10-21T00:00:00+05:30',
      deepDefaultMin: 90
    })
    expect(expiry?.toISOString()).toBe(at('2026-10-21T00:00:00+05:30').toISOString())
  })

  it('does not expire free mode on its own', () => {
    expect(
      modeExpiresAt({ mode: 'free', modeSince: '2026-10-20T23:00:00+05:30', explicitExpiresAt: null, deepDefaultMin: 90 })
    ).toBeNull()
  })
})

describe('wrongStreak', () => {
  it('counts consecutive Wrong answers, newest first', () => {
    expect(wrongStreak(['wrong', 'wrong', 'accepted'])).toBe(2)
  })

  it('ignores nudges that were shown but never answered', () => {
    expect(wrongStreak(['wrong', 'shown', null, 'wrong'])).toBe(2)
  })

  it('resets on any real answer', () => {
    expect(wrongStreak(['wrong', 'snoozed', 'wrong'])).toBe(1)
    expect(wrongStreak(['accepted', 'wrong', 'wrong'])).toBe(0)
  })
})

describe('restNudgeDue', () => {
  const base = {
    now: at('2026-10-21T03:00:00+05:30'),
    mode: 'free' as const,
    sleepWindow: true,
    lastRestAt: null,
    sleepStart: '02:30',
    timeZone: TZ
  }

  it('allows one gentle rest message inside the sleep window', () => {
    expect(restNudgeDue(base)).toBe(true)
  })

  it('only once per night', () => {
    expect(restNudgeDue({ ...base, lastRestAt: '2026-10-21T02:40:00+05:30' })).toBe(false)
  })

  it('is fresh again the next night', () => {
    expect(restNudgeDue({ ...base, lastRestAt: '2026-10-20T02:40:00+05:30' })).toBe(true)
  })

  it('never outside the sleep window or outside free mode', () => {
    expect(restNudgeDue({ ...base, sleepWindow: false })).toBe(false)
    expect(restNudgeDue({ ...base, mode: 'deep' })).toBe(false)
  })
})
