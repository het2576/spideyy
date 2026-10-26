// The mode, owned by the database (mode_log plus mode_expires_at). This module is the one writer in
// the main process, so the tray, the pet, the panel and the scheduler always agree.
import type { Mode } from '../src/core/types'
import { storedMode } from '../src/agent/scheduler'
import { callTool } from '../src/agent/tools'
import { currentMode, logModeChange, type ModeSource } from '../src/db/repos/system'
import { deleteSetting, RUNTIME_KEYS } from '../src/db/settings'
import { emit } from './bus'
import { db, stamp, toolContext } from './context'
import { setPetMode } from './pet'

export const MODES: Mode[] = ['class', 'free', 'deep', 'rest']
export const MODE_LABEL: Record<Mode, string> = { class: 'Class', free: 'Free', deep: 'Deep work', rest: 'Rest' }

type Listener = (mode: Mode, previous: Mode, source: ModeSource) => void
const listeners = new Set<Listener>()

export type ModeInfo = { mode: Mode; since: string; endsAt: Date | null; source: ModeSource | null }

/** The stored mode plus when it ends (an explicit length, or the deep work default). */
export function modeInfo(): ModeInfo {
  const stored = storedMode(db(), new Date())
  return { ...stored, source: currentMode(db())?.source ?? null }
}

export function getMode(): Mode {
  return modeInfo().mode
}

export function onModeChange(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Switches mode. User changes go through the set_mode tool so chat, tray and voice share one path;
 * the scheduler's guesses and expiries are logged with their own source (PRD 7 mode_log.source).
 */
export function setMode(next: Mode, options: { minutes?: number; source?: ModeSource } = {}): void {
  const previous = getMode()
  const source = options.source ?? 'user'
  if (source === 'user') {
    void callTool('set_mode', options.minutes ? { mode: next, minutes: options.minutes } : { mode: next }, toolContext())
  } else {
    if (previous !== next) logModeChange(db(), { mode: next, at: stamp(), source })
    deleteSetting(db(), RUNTIME_KEYS.modeExpiresAt)
  }
  announce(previous, source)
}

/** Tells everyone the mode may have changed, e.g. after a chat turn ran set_mode. */
export function announce(previous: Mode, source: ModeSource = 'user'): void {
  const current = getMode()
  setPetMode(current)
  emit('mode.changed', current)
  if (current !== previous) for (const listener of listeners) listener(current, previous, source)
}
