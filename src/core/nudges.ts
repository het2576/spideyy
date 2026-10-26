// Nudge gating (PRD 6.6 plus the mode rules in 5.3).
//
// A nudge is allowed only in Free mode, only outside the sleep window, only inside the daily cap,
// only when the minimum gap has passed, never during a snooze, and never after two Wrong answers
// in a row. Each refusal carries a reason so the app can explain itself in dev logs.

import { DEFAULT_TIME_ZONE, isSleepWindow, minutesBetween } from './dates'
import type { NudgeDecision, NudgePolicy, NudgeState } from './types'

export function canNudge(
  state: NudgeState,
  policy: NudgePolicy,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE
): NudgeDecision {
  if (state.mode !== 'free') {
    return { allowed: false, reason: `mode is ${state.mode}, nudges only run in free mode` }
  }

  if (isSleepWindow(now, policy.sleepStart, policy.sleepEnd, timeZone)) {
    return { allowed: false, reason: 'sleep window, stay quiet' }
  }

  if (state.snoozeUntil && new Date(state.snoozeUntil).getTime() > now.getTime()) {
    return { allowed: false, reason: 'snoozed' }
  }

  if (state.usedToday >= policy.capPerDay) {
    return { allowed: false, reason: `daily nudge cap of ${policy.capPerDay} reached` }
  }

  if (state.lastNudgeAt) {
    const since = minutesBetween(new Date(state.lastNudgeAt), now)
    if (since < policy.minGapMin) {
      return { allowed: false, reason: `wait ${policy.minGapMin} minutes between nudges` }
    }
  }

  if (state.wrongStreak >= 2) {
    return { allowed: false, reason: 'two wrong answers today, idle nudges are off' }
  }

  return { allowed: true, reason: 'ok' }
}
