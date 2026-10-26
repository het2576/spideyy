// Quota tests. Week is Monday to Sunday, daysLeft counts today (PRD 6.5).
import { describe, expect, it } from 'vitest'
import { computeQuotaStatus, isQuotaBehind } from '../../src/core/quotas'
import { quota } from './fixtures'

const MONDAY = new Date('2026-10-19T20:00:00+05:30')
const WEDNESDAY = new Date('2026-10-21T20:00:00+05:30')
const FRIDAY = new Date('2026-10-23T20:00:00+05:30')
const SUNDAY = new Date('2026-10-25T20:00:00+05:30')

describe('week accounting', () => {
  it('counts Monday as 7 days left including today', () => {
    const status = computeQuotaStatus(quota({ id: 1, targetPerWeek: 3 }), 0, MONDAY)
    expect(status.daysLeft).toBe(7)
    expect(status.remaining).toBe(3)
  })

  it('counts Sunday as 1 day left including today', () => {
    expect(computeQuotaStatus(quota({ id: 1 }), 0, SUNDAY).daysLeft).toBe(1)
  })

  it('subtracts what is already logged', () => {
    const status = computeQuotaStatus(quota({ id: 1, targetPerWeek: 3 }), 2, FRIDAY)
    expect(status.done).toBe(2)
    expect(status.remaining).toBe(1)
  })
})

describe('behind formula', () => {
  it('is never behind early in the week even with nothing done', () => {
    expect(isQuotaBehind(3, 7)).toBe(false)
    expect(isQuotaBehind(3, 5)).toBe(false)
    expect(isQuotaBehind(3, 4)).toBe(false)
  })

  it('is behind when remaining is at least daysLeft and three days or fewer remain', () => {
    expect(isQuotaBehind(3, 3)).toBe(true)
    expect(isQuotaBehind(1, 1)).toBe(true)
    expect(isQuotaBehind(2, 3)).toBe(false)
  })

  it('flags the status used by the decision chain', () => {
    expect(computeQuotaStatus(quota({ id: 1, targetPerWeek: 3 }), 0, FRIDAY).behind).toBe(true)
    expect(computeQuotaStatus(quota({ id: 1, targetPerWeek: 3 }), 0, WEDNESDAY).behind).toBe(false)
  })

  it('is never behind when the target is met', () => {
    expect(computeQuotaStatus(quota({ id: 1, targetPerWeek: 2 }), 2, SUNDAY).behind).toBe(false)
  })
})
