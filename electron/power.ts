// System idle time, lock and unlock, sleep and wake, and the usage_sessions rows that v1.5 pattern
// learning will read (PRD 6.6, 13.2). Raw sessions never go to the model (PRD 14).
import { powerMonitor } from 'electron'
import { closeUsageSession, openUsageSession } from '../src/db/repos/system'
import { db, stamp } from './context'

let locked = false
let activeSince = Date.now()
let sessionId: number | null = null

function open(): void {
  if (sessionId === null) sessionId = openUsageSession(db(), stamp())
}

export function closeSession(): void {
  if (sessionId !== null) closeUsageSession(db(), sessionId, stamp())
  sessionId = null
}

/** onWake runs after an unlock or a resume: a fresh start, so the mode guess runs again. */
export function initPower(onWake: () => void): void {
  open()
  const sleep = (): void => {
    locked = true
    closeSession()
  }
  const wake = (): void => {
    locked = false
    activeSince = Date.now()
    open()
    onWake()
  }
  powerMonitor.on('lock-screen', sleep)
  powerMonitor.on('suspend', sleep)
  powerMonitor.on('unlock-screen', wake)
  powerMonitor.on('resume', wake)
}

export function isLocked(): boolean {
  return locked
}

/** Seconds without input. An unlock resets it, so coming back is never "idle" (PRD 6.6). */
export function idleSeconds(): number {
  if (locked) return 0
  const sinceWake = (Date.now() - activeSince) / 1000
  return Math.min(powerMonitor.getSystemIdleTime(), sinceWake)
}
