// The daily streak (src/core/streak.ts) read from the database, plus the voice moments it drives.
import { streakInfo, type StreakInfo } from '../src/core/streak'
import { completionTimestamps } from '../src/db/repos/system'
import { finishMoment, type VoiceEvent } from '../src/voice/voicepack'
import { db, timeZone } from './context'

export function currentStreak(now: Date = new Date()): StreakInfo {
  return streakInfo(completionTimestamps(db()), now, timeZone())
}

/** Call before something is finished: true when nothing else was finished yet today. */
export function isFirstToday(): boolean {
  return !currentStreak().doneToday
}

/** Call after it is finished: the clip that fits, from the streak including the new item. */
export function finishedMoment(firstToday: boolean): VoiceEvent {
  return finishMoment({ current: currentStreak().current, firstToday })
}
