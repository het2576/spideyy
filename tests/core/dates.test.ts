// Relative date parsing and timezone helpers (PRD 6.3, 13.3).
import { describe, expect, it } from 'vitest'
import { dueForChoice, isSleepWindow, parseRelativeDate, startOfWeek, toZonedIso } from '../../src/core/dates'

const TZ = 'Asia/Kolkata'
const MONDAY_EVENING = new Date('2026-10-19T20:00:00+05:30')

describe('parseRelativeDate', () => {
  it('parses tonight as 21:00 the same day', () => {
    expect(parseRelativeDate('tonight', MONDAY_EVENING, TZ)).toBe('2026-10-19T21:00:00+05:30')
  })

  it('parses tomorrow as 09:00 the next day', () => {
    expect(parseRelativeDate('tomorrow', MONDAY_EVENING, TZ)).toBe('2026-10-20T09:00:00+05:30')
  })

  it('parses tomorrow morning as 09:00', () => {
    expect(parseRelativeDate('tomorrow morning', MONDAY_EVENING, TZ)).toBe('2026-10-20T09:00:00+05:30')
  })

  it('parses tomorrow evening as 18:00', () => {
    expect(parseRelativeDate('tomorrow evening', MONDAY_EVENING, TZ)).toBe('2026-10-20T18:00:00+05:30')
  })

  it('parses an explicit time on a relative day', () => {
    expect(parseRelativeDate('tomorrow 6pm', MONDAY_EVENING, TZ)).toBe('2026-10-20T18:00:00+05:30')
  })

  it('parses in 2 hours', () => {
    expect(parseRelativeDate('in 2 hours', MONDAY_EVENING, TZ)).toBe('2026-10-19T22:00:00+05:30')
  })

  it('parses in 30 minutes', () => {
    expect(parseRelativeDate('in 30 minutes', MONDAY_EVENING, TZ)).toBe('2026-10-19T20:30:00+05:30')
  })

  it('parses a weekday name as the next occurrence at 09:00', () => {
    expect(parseRelativeDate('friday', MONDAY_EVENING, TZ)).toBe('2026-10-23T09:00:00+05:30')
    expect(parseRelativeDate('by friday', MONDAY_EVENING, TZ)).toBe('2026-10-23T09:00:00+05:30')
  })

  it('treats a weekday already passed this week as next week', () => {
    expect(parseRelativeDate('monday', MONDAY_EVENING, TZ)).toBe('2026-10-26T09:00:00+05:30')
  })

  it('returns null for text with no date in it', () => {
    expect(parseRelativeDate('buy a domain', MONDAY_EVENING, TZ)).toBeNull()
    expect(parseRelativeDate('', MONDAY_EVENING, TZ)).toBeNull()
  })

  it('uses the injected timezone, not the machine one', () => {
    const utcNoon = new Date('2026-10-19T12:00:00Z')
    expect(parseRelativeDate('tonight', utcNoon, TZ)).toBe('2026-10-19T21:00:00+05:30')
    expect(parseRelativeDate('tonight', utcNoon, 'UTC')).toBe('2026-10-19T21:00:00+00:00')
  })
})

describe('timezone helpers', () => {
  it('formats an instant with its local offset', () => {
    expect(toZonedIso(new Date('2026-10-19T15:30:00Z'), TZ)).toBe('2026-10-19T21:00:00+05:30')
  })

  it('detects the sleep window across midnight', () => {
    expect(isSleepWindow(new Date('2026-10-20T03:00:00+05:30'), '02:30', '08:00', TZ)).toBe(true)
    expect(isSleepWindow(new Date('2026-10-20T01:00:00+05:30'), '02:30', '08:00', TZ)).toBe(false)
    expect(isSleepWindow(new Date('2026-10-20T12:00:00+05:30'), '02:30', '08:00', TZ)).toBe(false)
  })

  it('finds the start of the week as Monday midnight local time', () => {
    expect(toZonedIso(startOfWeek(MONDAY_EVENING, TZ), TZ)).toBe('2026-10-19T00:00:00+05:30')
    expect(toZonedIso(startOfWeek(new Date('2026-10-25T23:00:00+05:30'), TZ), TZ)).toBe('2026-10-19T00:00:00+05:30')
  })
})

describe('dueForChoice (the Today, Tomorrow and Pick date buttons)', () => {
  const night = new Date('2026-10-24T23:10:00+05:30')
  it('today means by the end of today, never already overdue', () => {
    expect(dueForChoice('today', night, 'Asia/Kolkata')).toBe('2026-10-24T23:59:00+05:30')
  })
  it('tomorrow means by the end of tomorrow', () => {
    expect(dueForChoice('tomorrow', night, 'Asia/Kolkata')).toBe('2026-10-25T23:59:00+05:30')
  })
  it('a picked date means by the end of that day', () => {
    expect(dueForChoice('2026-11-02', night, 'Asia/Kolkata')).toBe('2026-11-02T23:59:00+05:30')
  })
  it('anything else is no deadline', () => {
    expect(dueForChoice('soon', night, 'Asia/Kolkata')).toBeNull()
    expect(dueForChoice('2026-13-40', night, 'Asia/Kolkata')).toBeNull()
  })
})
