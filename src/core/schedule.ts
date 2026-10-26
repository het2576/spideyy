// Scheduler policy (PRD 5.3, 6.6 and P5): when the briefing, the wrap-up, the deep work check-in
// and the one gentle rest message are due, and what mode to guess on login.
//
// Pure: the scheduler in electron/ reads the clock and the database, then asks these functions.
// Nothing here fires anything, so restart safety is a property of the inputs (last fired times
// read back from the nudges table), not of in-memory timers.
//
// "Day" means the logical day, which starts when the sleep window ends (08:00 by default), not at
// midnight. Het's deep work runs past midnight, and a briefing at 00:30 would be wrong.

import { DEFAULT_TIME_ZONE, isSleepWindow, localParts, minutesOfDay, parseTimeOfDay, zonedInstant } from './dates'
import type { Mode } from './types'

/** Soft defaults from onboarding question 6. Never a timetable, only input for a guess. */
export type DayProfile = {
  classDays: number[] // ISO weekdays, 1 Monday
  classStart: string // "09:00"
  classEnd: string // "17:00"
}

/** PRD 2: "college until about 5 pm". */
export const DEFAULT_DAY_PROFILE: DayProfile = { classDays: [1, 2, 3, 4, 5], classStart: '09:00', classEnd: '17:00' }

/** PRD 6.6: the wrap-up fires when local time passes 01:00 with activity. */
export const WRAP_UP_TIME = '01:00'

/** How close to a class edge a guess stops being confident. */
const EDGE_MARGIN_MIN = 45

export type ModeGuess = { mode: Mode; confident: boolean; reason: string }

export function guessMode(
  now: Date,
  profile: DayProfile,
  sleep: { sleepStart: string; sleepEnd: string },
  timeZone: string = DEFAULT_TIME_ZONE
): ModeGuess {
  if (isSleepWindow(now, sleep.sleepStart, sleep.sleepEnd, timeZone)) {
    return { mode: 'rest', confident: true, reason: 'inside the sleep window' }
  }

  const { weekday } = localParts(now, timeZone)
  const start = parseTimeOfDay(profile.classStart)
  const end = parseTimeOfDay(profile.classEnd)
  if (!profile.classDays.includes(weekday) || start === null || end === null || start >= end) {
    return { mode: 'free', confident: true, reason: 'no class today' }
  }

  const minutes = minutesOfDay(now, timeZone)
  if (minutes >= start && minutes < end) {
    const nearEdge = minutes - start < EDGE_MARGIN_MIN || end - minutes <= EDGE_MARGIN_MIN
    return { mode: 'class', confident: !nearEdge, reason: 'usual college hours' }
  }

  const nearEdge = start - minutes <= EDGE_MARGIN_MIN && start > minutes
  const justAfter = minutes >= end && minutes - end < EDGE_MARGIN_MIN
  return { mode: 'free', confident: !(nearEdge || justAfter), reason: 'outside college hours' }
}

/** The most recent instant, at or before `now`, when the local clock read `time`. */
function lastOccurrence(now: Date, time: string, timeZone: string): Date {
  const minutes = parseTimeOfDay(time) ?? 0
  const parts = localParts(now, timeZone)
  const today = zonedInstant(parts.year, parts.month, parts.day, Math.floor(minutes / 60), minutes % 60, timeZone)
  if (today.getTime() <= now.getTime()) return today
  const yesterday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - 1))
  return zonedInstant(
    yesterday.getUTCFullYear(),
    yesterday.getUTCMonth() + 1,
    yesterday.getUTCDate(),
    Math.floor(minutes / 60),
    minutes % 60,
    timeZone
  )
}

/** Start of the logical day: the last time the sleep window ended. */
export function logicalDayStart(now: Date, sleepEnd: string, timeZone: string = DEFAULT_TIME_ZONE): Date {
  return lastOccurrence(now, sleepEnd, timeZone)
}

function before(iso: string | null, instant: Date): boolean {
  return iso === null || new Date(iso).getTime() < instant.getTime()
}

/** PRD 6.6: once per day, on the first moment in Free mode outside the sleep window. */
export function briefingDue(input: {
  now: Date
  mode: Mode
  sleepWindow: boolean
  lastBriefingAt: string | null
  sleepEnd: string
  timeZone: string
}): boolean {
  if (input.mode !== 'free' || input.sleepWindow) return false
  return before(input.lastBriefingAt, logicalDayStart(input.now, input.sleepEnd, input.timeZone))
}

/**
 * PRD 6.6: once per day, when the first of these happens: Rest mode is set, or local time passes
 * 01:00 with activity. "Passes 01:00" is read as between 01:00 and the end of the sleep window.
 */
export function wrapUpDue(input: {
  now: Date
  trigger: 'rest_set' | 'tick'
  lastWrapUpAt: string | null
  activityToday: number
  sleepEnd: string
  timeZone: string
}): boolean {
  const dayStart = logicalDayStart(input.now, input.sleepEnd, input.timeZone)
  if (!before(input.lastWrapUpAt, dayStart)) return false
  if (input.trigger === 'rest_set') return true

  const minutes = minutesOfDay(input.now, input.timeZone)
  const wrapAt = parseTimeOfDay(WRAP_UP_TIME) ?? 60
  const endAt = parseTimeOfDay(input.sleepEnd) ?? 8 * 60
  return minutes >= wrapAt && minutes < endAt && input.activityToday > 0
}

/** PRD 5.3: deep work auto-ends after the configured minutes, or the explicit length if one was given. */
export function modeExpiresAt(input: {
  mode: Mode
  modeSince: string
  explicitExpiresAt: string | null
  deepDefaultMin: number
}): Date | null {
  if (input.explicitExpiresAt !== null) return new Date(input.explicitExpiresAt)
  if (input.mode !== 'deep') return null
  return new Date(new Date(input.modeSince).getTime() + input.deepDefaultMin * 60000)
}

/**
 * Consecutive Wrong answers, newest first (PRD 6.6). A nudge that was shown and never answered is
 * neutral; any other answer breaks the streak.
 */
export function wrongStreak(outcomes: (string | null)[]): number {
  let streak = 0
  for (const outcome of outcomes) {
    if (outcome === null || outcome === 'shown') continue
    if (outcome !== 'wrong') break
    streak += 1
  }
  return streak
}

/** PRD 6.6: inside the sleep window, no task nudges and one gentle rest message at most per night. */
export function restNudgeDue(input: {
  now: Date
  mode: Mode
  sleepWindow: boolean
  lastRestAt: string | null
  sleepStart: string
  timeZone: string
}): boolean {
  if (!input.sleepWindow || input.mode !== 'free') return false
  return before(input.lastRestAt, lastOccurrence(input.now, input.sleepStart, input.timeZone))
}
