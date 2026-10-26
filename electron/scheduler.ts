// Runs the scheduler policy from src/agent/scheduler.ts every 30 seconds and carries out what it
// decides. Every decision is made from the database, so a restart never repeats a briefing
// (PRD P5); the actions record their nudge rows, which is what the next tick reads.
import { dayProfile, isOnboarded } from '../src/agent/onboarding'
import { decideTick, wrapUpOnRest } from '../src/agent/scheduler'
import { guessMode, logicalDayStart } from '../src/core/schedule'
import { syncAll } from '../src/content/sync'
import { getSetting, readSettings } from '../src/db/settings'
import { emit } from './bus'
import { askMode, deepCheckIn, presentSuggestion, restMessage, wrapUp } from './companion'
import { db, fetchText } from './context'
import { idleSeconds, isLocked } from './power'
import { modeInfo, onModeChange, setMode } from './state'

const TICK_MS = 30_000

let timer: NodeJS.Timeout | null = null
let busy = false
let polling = false

/**
 * The mode on login and wake. Free by default; with "Guess my mode" on in Settings, the PRD 5.3
 * soft guess from the day profile, with one question only when unsure. A choice made today stands.
 */
export function guessModeOnWake(now: Date = new Date()): void {
  if (!isOnboarded(db())) return
  const settings = readSettings(db())
  const info = modeInfo()
  const dayStart = logicalDayStart(now, settings.sleepEnd, settings.timeZone)
  if (info.source === 'user' && new Date(info.since).getTime() >= dayStart.getTime()) return

  if ((getSetting(db(), 'default_mode') ?? 'free') !== 'auto') {
    if (info.mode !== 'free') setMode('free', { source: 'default' })
    return
  }

  const guess = guessMode(now, dayProfile(db()), settings, settings.timeZone)
  if (guess.mode !== info.mode) setMode(guess.mode, { source: 'default' })
  if (!guess.confident) askMode()
}

async function pollFeeds(now: Date): Promise<void> {
  if (polling) return
  polling = true
  try {
    const results = await syncAll(db(), fetchText, now)
    if (results.some((result) => result.added > 0)) emit('data.changed', 'learning')
  } catch {
    // Feeds are best effort; the next poll tries again.
  } finally {
    polling = false
  }
}

export async function tick(now: Date = new Date()): Promise<void> {
  if (busy || !isOnboarded(db())) return
  busy = true
  try {
    void pollFeeds(now)
    const action = decideTick(db(), now, { idleSeconds: idleSeconds(), locked: isLocked() })
    switch (action.kind) {
      case 'expire':
        setMode('free', { source: 'expired' })
        if (action.from === 'deep') deepCheckIn(action.minutes)
        break
      case 'wrapup':
        wrapUp(now)
        break
      case 'rest':
        restMessage(now)
        break
      case 'briefing':
        await presentSuggestion('briefing', now)
        break
      case 'idle':
        await presentSuggestion('idle', now)
        break
      case 'none':
        break
    }
  } finally {
    busy = false
  }
}

export function startScheduler(): void {
  if (timer) return
  onModeChange((mode, _previous, source) => {
    if (mode === 'rest' && source !== 'expired' && wrapUpOnRest(db(), new Date())) wrapUp()
  })
  setTimeout(() => void tick(), 4000)
  timer = setInterval(() => void tick(), TICK_MS)
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer)
  timer = null
}
