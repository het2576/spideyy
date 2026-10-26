// The daily streak: consecutive local days with at least one thing finished (a task, a learning
// item, a topic session or a quota log). Pure: the caller passes the timestamps and the clock.
// A streak stays alive through today, so it only breaks once a whole day passes with nothing done.

import { localParts } from './dates'

export type StreakInfo = {
  /** Consecutive active days ending today, or ending yesterday if today has nothing yet. */
  current: number
  doneToday: boolean
  /** Days since the last active day (0 today, 1 yesterday), or null when nothing was ever done. */
  daysAway: number | null
}

function dayNumber(date: Date, timeZone: string): number {
  const parts = localParts(date, timeZone)
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000)
}

export function streakInfo(timestamps: readonly string[], now: Date, timeZone: string): StreakInfo {
  const days = new Set<number>()
  for (const ts of timestamps) {
    const date = new Date(ts)
    if (!Number.isNaN(date.getTime())) days.add(dayNumber(date, timeZone))
  }
  if (days.size === 0) return { current: 0, doneToday: false, daysAway: null }

  const today = dayNumber(now, timeZone)
  const doneToday = days.has(today)
  const newest = Math.max(...[...days].filter((day) => day <= today), -Infinity)
  if (newest === -Infinity) return { current: 0, doneToday: false, daysAway: null }

  const daysAway = today - newest
  let current = 0
  if (daysAway <= 1) {
    for (let day = newest; days.has(day); day--) current += 1
  }
  return { current, doneToday, daysAway }
}
