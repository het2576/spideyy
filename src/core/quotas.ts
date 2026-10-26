// Weekly quotas (PRD 6.5). Weeks run Monday to Sunday. daysLeft counts today, so on Sunday
// there is exactly one day left to fix a shortfall.

import { localParts } from './dates'
import type { Quota, QuotaLogEntry, QuotaStatus } from './types'

import { DEFAULT_TIME_ZONE } from './dates'

/**
 * Behind means: still a shortfall, and the shortfall is at least as large as the days left, and
 * there are three days or fewer left in the week.
 */
export function isQuotaBehind(remaining: number, daysLeft: number): boolean {
  if (remaining <= 0) return false
  return remaining >= daysLeft && daysLeft <= 3
}

/** Days left in the week including today. Monday gives 7, Sunday gives 1. */
export function daysLeftInWeek(date: Date, timeZone: string = DEFAULT_TIME_ZONE): number {
  return 8 - localParts(date, timeZone).weekday
}

export function countLoggedThisWeek(
  entries: QuotaLogEntry[],
  quotaId: number,
  weekStart: Date,
  now: Date
): number {
  const from = weekStart.getTime()
  const to = now.getTime()
  return entries.filter((entry) => {
    if (entry.quotaId !== quotaId) return false
    const at = new Date(entry.loggedAt).getTime()
    return at >= from && at <= to
  }).length
}

export function computeQuotaStatus(
  quota: Quota,
  doneThisWeek: number,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE
): QuotaStatus {
  const done = Math.max(0, doneThisWeek)
  const remaining = Math.max(0, quota.targetPerWeek - done)
  const daysLeft = daysLeftInWeek(now, timeZone)

  return {
    id: quota.id,
    name: quota.name,
    target: quota.targetPerWeek,
    done,
    remaining,
    daysLeft,
    behind: isQuotaBehind(remaining, daysLeft)
  }
}
