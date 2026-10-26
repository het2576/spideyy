// Nudge budget and gating tests (PRD 6.6 and 5.3).
import { describe, expect, it } from 'vitest'
import { canNudge } from '../../src/core/nudges'
import type { NudgePolicy, NudgeState } from '../../src/core/types'

const policy: NudgePolicy = { capPerDay: 4, minGapMin: 45, sleepStart: '02:30', sleepEnd: '08:00' }

const base: NudgeState = {
  mode: 'free',
  usedToday: 0,
  lastNudgeAt: null,
  snoozeUntil: null,
  wrongStreak: 0
}

const EVENING = new Date('2026-10-19T20:00:00+05:30')

describe('canNudge', () => {
  it('allows a nudge in free mode inside the budget', () => {
    expect(canNudge(base, policy, EVENING).allowed).toBe(true)
  })

  it('never nudges outside free mode', () => {
    for (const mode of ['class', 'deep', 'rest'] as const) {
      const decision = canNudge({ ...base, mode }, policy, EVENING)
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toMatch(/mode/i)
    }
  })

  it('stops at the daily cap', () => {
    const decision = canNudge({ ...base, usedToday: 4 }, policy, EVENING)
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toMatch(/cap/i)
  })

  it('enforces the minimum gap between nudges', () => {
    expect(canNudge({ ...base, lastNudgeAt: '2026-10-19T19:40:00+05:30' }, policy, EVENING).allowed).toBe(false)
    expect(canNudge({ ...base, lastNudgeAt: '2026-10-19T19:00:00+05:30' }, policy, EVENING).allowed).toBe(true)
  })

  it('respects a snooze', () => {
    const decision = canNudge({ ...base, snoozeUntil: '2026-10-19T22:00:00+05:30' }, policy, EVENING)
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toMatch(/snooze/i)
  })

  it('stops idle nudges for the day after two wrongs', () => {
    const decision = canNudge({ ...base, wrongStreak: 2 }, policy, EVENING)
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toMatch(/wrong/i)
  })

  it('stays silent during the sleep window', () => {
    const decision = canNudge(base, policy, new Date('2026-10-20T03:00:00+05:30'))
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toMatch(/sleep/i)
  })

  it('nudges again after the sleep window ends', () => {
    expect(canNudge(base, policy, new Date('2026-10-20T09:00:00+05:30')).allowed).toBe(true)
  })
})
