// loadRawState: reads the tables into exactly the plain object src/core/buildSnapshot expects.
//
// No clock reads: `now` is injected. The effective mode is *computed* here (an expired timed mode
// reads as free) rather than written back, so loading state never mutates the database.

import { startOfDay, toZonedIso } from '../core/dates'
import type { RawState, Skip } from '../core/types'
import { listWatchlist } from './repos/content'
import { listItems, listTopicSessions, listTopics, listTracks } from './repos/learning'
import { listQuotaLog, listQuotas } from './repos/quotas'
import { countNudges, currentMode, lastNudge, listActivity } from './repos/system'
import { listTasks } from './repos/tasks'
import { getSetting, readSettings, RUNTIME_KEYS } from './settings'
import type { DB } from './types'

const SKIP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

function parseTrackId(detail: string | null): number | null {
  if (!detail) return null
  try {
    const parsed = JSON.parse(detail) as { trackId?: number | null }
    return parsed.trackId ?? null
  } catch {
    return null
  }
}

export function loadRawState(db: DB, now: Date): RawState {
  const settings = readSettings(db)
  const timeZone = settings.timeZone
  const nowIso = toZonedIso(now, timeZone)
  const dayStart = toZonedIso(startOfDay(now, timeZone), timeZone)

  const modeRow = currentMode(db)
  const expiresAt = getSetting(db, RUNTIME_KEYS.modeExpiresAt)
  const modeExpired = expiresAt !== null && new Date(expiresAt).getTime() <= now.getTime()
  const mode = modeExpired ? 'free' : modeRow?.mode ?? 'free'
  const modeSince = modeExpired ? nowIso : modeRow?.startedAt ?? nowIso

  const availableUntilStored = getSetting(db, RUNTIME_KEYS.availableUntil)
  const availableUntilActive =
    availableUntilStored !== null && new Date(availableUntilStored).getTime() > now.getTime()
  const availableRaw = getSetting(db, RUNTIME_KEYS.availableMinutes)
  const availableMinutes =
    availableUntilActive && availableRaw !== null && Number.isFinite(Number(availableRaw))
      ? Number(availableRaw)
      : null

  const skipSince = toZonedIso(new Date(now.getTime() - SKIP_WINDOW_MS), timeZone)
  const recentSkips: Skip[] = listActivity(db, { type: 'item_skipped', since: skipSince, limit: 200 }).map((row) => ({
    itemId: Number(row.ref ?? 0),
    trackId: parseTrackId(row.detail),
    at: row.ts
  }))

  const lastIdle = lastNudge(db, { kind: 'idle', from: dayStart, to: nowIso })

  return {
    mode,
    modeSince,
    availableMinutes,
    availableUntil: availableUntilActive ? availableUntilStored : null,
    tasks: listTasks(db),
    quotas: listQuotas(db, { activeOnly: true }),
    quotaLog: listQuotaLog(db),
    topics: listTopics(db),
    topicSessions: listTopicSessions(db),
    tracks: listTracks(db),
    learningItems: listItems(db),
    watchlist: listWatchlist(db),
    activity: listActivity(db, { limit: 200 }).map((row) => ({ ts: row.ts, type: row.type })),
    recentSkips,
    quotaNudgesToday: countNudges(db, { kind: 'quota', from: dayStart, to: nowIso }),
    nudgesToday: countNudges(db, { kind: 'idle', from: dayStart, to: nowIso }),
    lastNudgeAt: lastIdle?.ts ?? null
  }
}
