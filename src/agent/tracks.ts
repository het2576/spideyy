// Saving an edited track preview (PRD 10.1: "show me a preview and let me edit before saving").
// A link never becomes a track directly: add_learning_track parks the preview here, the panel shows
// it as editable text, and only the saved text becomes rows.

import { toZonedIso } from '../core/dates'
import type { TrackKind } from '../core/types'
import { parsePastedList, previewItemCount, type TrackPreview } from '../content/track-import'
import * as learningRepo from '../db/repos/learning'
import { deleteSetting, getSetting, readSettings, RUNTIME_KEYS, setSetting } from '../db/settings'
import type { DB } from '../db/types'

export type TrackOptions = { weight?: number; targetPerWeek?: number | null; requireProject?: boolean }
export type PendingTrack = { preview: TrackPreview; options: TrackOptions }

export function setPendingTrack(db: DB, pending: PendingTrack): void {
  setSetting(db, RUNTIME_KEYS.pendingTrack, JSON.stringify(pending))
}

export function getPendingTrack(db: DB): PendingTrack | null {
  const raw = getSetting(db, RUNTIME_KEYS.pendingTrack)
  if (!raw) return null
  try {
    return JSON.parse(raw) as PendingTrack
  } catch {
    return null
  }
}

export function clearPendingTrack(db: DB): void {
  deleteSetting(db, RUNTIME_KEYS.pendingTrack)
}

/** Creates the track, its modules and its items in one transaction. Item order is kept. */
export function saveTrack(
  db: DB,
  now: Date,
  input: { name: string; kind: TrackKind; sourceUrl: string | null; text: string; options?: TrackOptions }
): { track: learningRepo.LearningTrackRow; itemCount: number } {
  const modules = parsePastedList(input.text)
  if (previewItemCount({ modules }) === 0) throw new Error('the track has no items, add at least one line')
  const at = toZonedIso(now, readSettings(db).timeZone)

  return db.transaction(() => {
    const track = learningRepo.createTrack(
      db,
      {
        name: input.name,
        kind: input.kind,
        sourceUrl: input.sourceUrl,
        weight: input.options?.weight,
        targetPerWeek: input.options?.targetPerWeek ?? null,
        requireProject: input.options?.requireProject
      },
      at
    )
    let position = 0
    modules.forEach((module, index) => {
      if (module.name) learningRepo.createModule(db, { trackId: track.id, name: module.name, position: index + 1 })
      learningRepo.insertItems(
        db,
        module.items.map((item) => ({
          bucket: 'track' as const,
          trackId: track.id,
          module: module.name,
          title: item.title,
          url: item.url,
          estMinutes: item.estMinutes,
          position: ++position
        }))
      )
    })
    return { track, itemCount: position }
  })()
}
