import { describe, expect, it } from 'vitest'
import { streakInfo } from '../../src/core/streak'

const tz = 'UTC'
const now = new Date('2026-10-23T10:00:00Z')
const at = (day: string) => `${day}T12:00:00Z`

describe('streakInfo', () => {
  it('is zero with no activity', () => {
    expect(streakInfo([], now, tz)).toEqual({ current: 0, doneToday: false, daysAway: null })
  })

  it('counts consecutive days ending today', () => {
    const info = streakInfo([at('2026-10-21'), at('2026-10-22'), at('2026-10-23')], now, tz)
    expect(info).toEqual({ current: 3, doneToday: true, daysAway: 0 })
  })

  it('keeps the streak alive through today when yesterday was the last active day', () => {
    const info = streakInfo([at('2026-10-21'), at('2026-10-22')], now, tz)
    expect(info).toEqual({ current: 2, doneToday: false, daysAway: 1 })
  })

  it('breaks after a missed day and reports how long away', () => {
    const info = streakInfo([at('2026-10-19'), at('2026-10-20')], now, tz)
    expect(info).toEqual({ current: 0, doneToday: false, daysAway: 3 })
  })

  it('counts several items on one day once and ignores unsorted order', () => {
    const info = streakInfo([at('2026-10-23'), '2026-10-23T01:00:00Z', at('2026-10-22')], now, tz)
    expect(info.current).toBe(2)
  })

  it('uses the local day, not UTC', () => {
    // 23:30 UTC on the 22nd is already the 23rd in Kolkata (UTC+5:30).
    const info = streakInfo(['2026-10-22T23:30:00Z'], new Date('2026-10-23T10:00:00Z'), 'Asia/Kolkata')
    expect(info).toEqual({ current: 1, doneToday: true, daysAway: 0 })
  })

  it('skips timestamps that are not dates', () => {
    expect(streakInfo(['nonsense', at('2026-10-23')], now, tz).current).toBe(1)
  })
})
