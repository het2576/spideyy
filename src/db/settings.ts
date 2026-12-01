// Settings: the key/value table from the end of PRD section 7.
//
// Core wants camelCase typed settings, the table stores snake_case text, so this module owns the
// mapping in one place. Two additions beyond the PRD defaults list, both flagged in the summary:
// time_zone (core needs an explicit timezone to stay deterministic) and mode_expires_at /
// available_minutes / available_until, which are transient runtime values that the given schema
// has nowhere else to put.

import { DEFAULT_SETTINGS, type Settings } from '../core/types'
import type { DB } from './types'

export const SETTINGS_KEYS: Record<keyof Settings, string> = {
  idleThresholdMin: 'idle_threshold_min',
  nudgeCapPerDay: 'nudge_cap_per_day',
  nudgeMinGapMin: 'nudge_min_gap_min',
  sleepStart: 'sleep_start',
  sleepEnd: 'sleep_end',
  lateHour: 'late_hour',
  deepDefaultMin: 'deep_default_min',
  growWeight: 'grow_weight',
  fastSessionMin: 'fast_session_min',
  shortVideoMaxMin: 'short_video_max_min',
  longVideoCapPerWeek: 'long_video_cap_per_week',
  learnRotation: 'learn_rotation',
  timeZone: 'time_zone'
}

/** The Mac's own timezone, so deadlines and the day's reset follow where the user lives. */
export function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** Defaults from the end of PRD section 7, plus time_zone. */
export const SETTINGS_DEFAULTS: Record<string, string> = {
  idle_threshold_min: '10',
  nudge_cap_per_day: '4',
  nudge_min_gap_min: '45',
  sleep_start: '02:30',
  sleep_end: '08:00',
  late_hour: '01:30',
  deep_default_min: '90',
  grow_weight: '1',
  fast_session_min: '25',
  short_video_max_min: '15',
  long_video_cap_per_week: '1',
  learn_rotation: '0',
  hotkey: 'Alt+Space',
  llm_provider: 'gemini',
  llm_model: '',
  stt_provider: 'local_whisper',
  tts_provider: 'kokoro',
  // Voice details the PRD leaves to Settings (9.2, P7): whisper paths, the say voice and rate,
  // the Sarvam model, and one switch for spoken replies.
  whisper_bin: '',
  whisper_model: '',
  sarvam_model: 'saaras:v4',
  sarvam_tts_model: 'bulbul:v3',
  sarvam_speaker: 'shubh',
  kokoro_voice: 'af_heart',
  fish_voice_id: '',
  tts_voice: '',
  tts_rate: '190',
  voice_replies: 'on',
  // Typed chat replies are spoken too (never in Class mode); the speaker button in Chat flips it.
  chat_voice: 'on',
  // The mode at login and wake: Free, or 'auto' to guess it from the day profile (PRD 5.3).
  default_mode: 'free',
  // Spoken replies and voice pack clips get a little boost (src/voice/gain.ts).
  voice_loudness: 'louder',
  show_over_fullscreen: 'off',
  pet: 'noir-webling-red',
  pet_roam: 'on',
  time_zone: systemTimeZone()
}

/** Runtime keys that are not settings defaults but live in the same table. */
export const RUNTIME_KEYS = {
  availableMinutes: 'available_minutes',
  availableUntil: 'available_until',
  modeExpiresAt: 'mode_expires_at',
  snoozeUntil: 'snooze_until',
  pendingTrack: 'pending_track_preview'
} as const

export function getSetting(db: DB, key: string): string | null {
  const row = db.prepare<{ value: string }>('SELECT value FROM settings WHERE key = ?').get(key)
  return row?.value ?? null
}

export function setSetting(db: DB, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value)
}

export function deleteSetting(db: DB, key: string): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key)
}

export function listSettings(db: DB): Record<string, string> {
  const rows = db.prepare<{ key: string; value: string }>('SELECT key, value FROM settings').all()
  const out: Record<string, string> = {}
  for (const row of rows) out[row.key] = row.value
  return out
}

/** Inserts any missing default. Safe to call on every start. Returns how many rows were added. */
export function ensureSettingsDefaults(db: DB): number {
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
  const run = db.transaction(() => {
    let added = 0
    for (const [key, value] of Object.entries(SETTINGS_DEFAULTS)) {
      added += insert.run(key, value).changes
    }
    return added
  })
  return run()
}

/**
 * Reads every decision-relevant setting. Missing or unparseable values fall back to the default,
 * so a hand-edited database can never produce NaN in the decision chain.
 */
export function readSettings(db: DB): Settings {
  const stored = listSettings(db)

  const numberAt = (key: keyof Settings): number => {
    const raw = stored[SETTINGS_KEYS[key]]
    if (raw === undefined) return DEFAULT_SETTINGS[key] as number
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : (DEFAULT_SETTINGS[key] as number)
  }

  const stringAt = (key: keyof Settings): string => {
    const raw = stored[SETTINGS_KEYS[key]]
    return raw === undefined ? (DEFAULT_SETTINGS[key] as string) : raw
  }

  return {
    idleThresholdMin: numberAt('idleThresholdMin'),
    nudgeCapPerDay: numberAt('nudgeCapPerDay'),
    nudgeMinGapMin: numberAt('nudgeMinGapMin'),
    sleepStart: stringAt('sleepStart'),
    sleepEnd: stringAt('sleepEnd'),
    lateHour: stringAt('lateHour'),
    deepDefaultMin: numberAt('deepDefaultMin'),
    growWeight: numberAt('growWeight'),
    fastSessionMin: numberAt('fastSessionMin'),
    shortVideoMaxMin: numberAt('shortVideoMaxMin'),
    longVideoCapPerWeek: numberAt('longVideoCapPerWeek'),
    // learnRotation drives a weighted rotation, so it must never go negative.
    learnRotation: Math.max(0, Math.trunc(numberAt('learnRotation'))),
    timeZone: stringAt('timeZone')
  }
}

/** Advances the weekly rotation counter. Called when a learning item is offered or finished. */
export function bumpLearnRotation(db: DB): number {
  const next = readSettings(db).learnRotation + 1
  setSetting(db, SETTINGS_KEYS.learnRotation, String(next))
  return next
}
