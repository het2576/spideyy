// What the scheduler should do on one tick (PRD 6.6, P5). Database and clock in, one action out;
// electron/scheduler.ts carries it out. Kept here, with no Electron imports, so the whole policy
// runs against an in-memory database with a fake clock in tests, restart safety included.
//
// Order, first match wins:
//   expire    a timed mode (deep work) ran out           -> back to Free, deep work gets a check-in
//   wrapup    past 01:00 with activity, once per day     (Rest mode set is handled on the change)
//   rest      inside the sleep window, once per night
//   briefing  first Free moment of the day
//   idle      idle past the threshold in Free, gated by canNudge

import { isSleepWindow, toZonedIso } from '../core/dates'
import { canNudge } from '../core/nudges'
import { briefingDue, logicalDayStart, modeExpiresAt, restNudgeDue, wrapUpDue, wrongStreak } from '../core/schedule'
import type { Mode, NudgeDecision } from '../core/types'
import * as systemRepo from '../db/repos/system'
import { getSetting, readSettings, RUNTIME_KEYS } from '../db/settings'
import type { DB } from '../db/types'

/** Briefings and rest lines wait until Het is actually at the Mac. */
export const PRESENT_SECONDS = 120

export type TickAction =
  | { kind: 'expire'; from: Mode; minutes: number }
  | { kind: 'wrapup' }
  | { kind: 'rest' }
  | { kind: 'briefing' }
  | { kind: 'idle' }
  | { kind: 'none'; reason: string }

export type Presence = { idleSeconds: number; locked: boolean }

function lastAt(db: DB, kind: systemRepo.NudgeKind): string | null {
  return systemRepo.lastNudge(db, { kind })?.ts ?? null
}

export function storedMode(db: DB, now: Date): { mode: Mode; since: string; endsAt: Date | null } {
  const settings = readSettings(db)
  const row = systemRepo.currentMode(db)
  const mode = row?.mode ?? 'free'
  const since = row?.startedAt ?? toZonedIso(now, settings.timeZone)
  const endsAt = modeExpiresAt({
    mode,
    modeSince: since,
    explicitExpiresAt: getSetting(db, RUNTIME_KEYS.modeExpiresAt),
    deepDefaultMin: settings.deepDefaultMin
  })
  return { mode, since, endsAt }
}

/** canNudge inputs for today: idle and quota nudges count toward the cap and the gap. */
export function idleNudgeDecision(db: DB, now: Date, mode: Mode): NudgeDecision {
  const settings = readSettings(db)
  const dayStart = toZonedIso(logicalDayStart(now, settings.sleepEnd, settings.timeZone), settings.timeZone)
  const rows = systemRepo.listNudges(db, { from: dayStart }).filter((row) => row.kind === 'idle' || row.kind === 'quota')
  return canNudge(
    {
      mode,
      usedToday: rows.length,
      lastNudgeAt: rows[0]?.ts ?? null,
      snoozeUntil: getSetting(db, RUNTIME_KEYS.snoozeUntil),
      wrongStreak: wrongStreak(rows.filter((row) => row.kind === 'idle').map((row) => row.outcome))
    },
    { capPerDay: settings.nudgeCapPerDay, minGapMin: settings.nudgeMinGapMin, sleepStart: settings.sleepStart, sleepEnd: settings.sleepEnd },
    now,
    settings.timeZone
  )
}

export function decideTick(db: DB, now: Date, presence: Presence): TickAction {
  const settings = readSettings(db)
  const tz = settings.timeZone

  const stored = storedMode(db, now)
  if (stored.endsAt && stored.endsAt.getTime() <= now.getTime() && stored.mode !== 'free') {
    const minutes = Math.max(1, Math.round((stored.endsAt.getTime() - new Date(stored.since).getTime()) / 60000))
    return { kind: 'expire', from: stored.mode, minutes }
  }
  if (presence.locked) return { kind: 'none', reason: 'locked' }

  const mode = stored.mode
  const present = presence.idleSeconds < PRESENT_SECONDS
  const sleepWindow = isSleepWindow(now, settings.sleepStart, settings.sleepEnd, tz)
  const dayStartIso = toZonedIso(logicalDayStart(now, settings.sleepEnd, tz), tz)
  const activityToday = systemRepo
    .listActivity(db, { since: dayStartIso, limit: 50 })
    .filter((row) => row.type !== 'item_skipped').length

  if (present && wrapUpDue({ now, trigger: 'tick', lastWrapUpAt: lastAt(db, 'wrapup'), activityToday, sleepEnd: settings.sleepEnd, timeZone: tz })) {
    return { kind: 'wrapup' }
  }
  if (present && restNudgeDue({ now, mode, sleepWindow, lastRestAt: lastAt(db, 'rest'), sleepStart: settings.sleepStart, timeZone: tz })) {
    return { kind: 'rest' }
  }
  if (present && briefingDue({ now, mode, sleepWindow, lastBriefingAt: lastAt(db, 'briefing'), sleepEnd: settings.sleepEnd, timeZone: tz })) {
    return { kind: 'briefing' }
  }
  if (presence.idleSeconds < settings.idleThresholdMin * 60) return { kind: 'none', reason: 'not idle' }
  const decision = idleNudgeDecision(db, now, mode)
  return decision.allowed ? { kind: 'idle' } : { kind: 'none', reason: decision.reason }
}

/** PRD 6.6: Rest mode set triggers the wrap-up, unless today's already happened. */
export function wrapUpOnRest(db: DB, now: Date): boolean {
  const settings = readSettings(db)
  return wrapUpDue({ now, trigger: 'rest_set', lastWrapUpAt: lastAt(db, 'wrapup'), activityToday: 0, sleepEnd: settings.sleepEnd, timeZone: settings.timeZone })
}
