// The voice pack: short prerecorded clips (mp3) that Spidey plays for fixed moments, before or
// instead of the generated voice. The clips live in the user's data folder, never in the app or the
// repo. A manifest maps each moment to its clips. Only moments Spidey can detect truthfully have
// a name here: nothing claims a streak or a day count, because Spidey does not track those.

export const VOICE_EVENTS = [
  'firstlaunch', // first time Spidey starts on a day (afternoon or evening)
  'morning', // first start of a day, before noon
  'missed', // first start after a missed day
  'returned', // first start after several days away
  'streakday', // finished something and the streak grew
  'streak7', // the streak just reached 7 days
  'streak30', // the streak just reached 30 days
  'streaklonely', // a lesson is queued and the streak is waiting for today
  'quick', // a lesson that takes ten minutes or less
  'thinking', // a voice question was heard and is being worked on
  'nudge', // a lesson suggestion
  'overdue', // an overdue task is the next action
  'win', // something got finished
  'error', // the model could not be reached
  'thanks', // the user said thank you
  'encourage', // the user sounds stuck
  'late', // the rest message after the sleep window starts
  'goodnight' // the evening wrap-up
] as const

export type VoiceEvent = (typeof VOICE_EVENTS)[number]
export type VoiceManifest = Partial<Record<VoiceEvent, string[]>>

/** Reads manifest.json; unknown events, non-lists and empty lists are dropped. */
export function parseManifest(json: string): VoiceManifest {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return {}
  }
  if (typeof raw !== 'object' || raw === null) return {}
  const manifest: VoiceManifest = {}
  for (const event of VOICE_EVENTS) {
    const files = (raw as Record<string, unknown>)[event]
    if (Array.isArray(files)) {
      const names = files.filter((file): file is string => typeof file === 'string' && file !== '')
      if (names.length > 0) manifest[event] = names
    }
  }
  return manifest
}

/** A clip other than the one that just played, when there is one. `random` returns [0, 1). */
export function pickClip(clips: readonly string[], lastPlayed: string | null, random: () => number): string | null {
  if (clips.length === 0) return null
  const fresh = clips.filter((clip) => clip !== lastPlayed)
  const pool = fresh.length > 0 ? fresh : clips
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]
}

/** Moments a typed or spoken message itself announces. */
export function chatEvent(text: string): VoiceEvent | null {
  if (/\b(thanks|thank you|thx|cheers)\b/i.test(text)) return 'thanks'
  if (/\b(stuck|struggl\w*|too hard|so hard|can'?t do|give up|frustrat\w*)\b/i.test(text)) return 'encourage'
  return null
}

/** The greeting for the first start of the day, from how long the user was away and the local hour. */
export function greetingMoment(input: { daysAway: number | null; hour: number }): VoiceEvent {
  if (input.daysAway !== null && input.daysAway >= 3) return 'returned'
  if (input.daysAway === 2) return 'missed'
  return input.hour < 12 ? 'morning' : 'firstlaunch'
}

/** What to play after something got finished. `current` is the streak including this one. */
export function finishMoment(input: { current: number; firstToday: boolean }): VoiceEvent {
  if (input.firstToday && input.current === 30) return 'streak30'
  if (input.firstToday && input.current === 7) return 'streak7'
  if (input.firstToday && input.current >= 2) return 'streakday'
  return 'win'
}

/** The opener for a suggestion, or null when no clip is true for it. */
export function nudgeMoment(input: {
  kind: string
  overdue: boolean
  estMinutes: number | null
  streak: { current: number; doneToday: boolean }
}): VoiceEvent | null {
  if ((input.kind === 'task' || input.kind === 'project') && input.overdue) return 'overdue'
  if (input.kind !== 'learn_topic' && input.kind !== 'learn_track' && input.kind !== 'learn_grow') return null
  if (input.streak.current >= 2 && !input.streak.doneToday) return 'streaklonely'
  if (input.estMinutes !== null && input.estMinutes <= 10) return 'quick'
  return 'nudge'
}
