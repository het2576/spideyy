// Learning selection: which topic, track or Grow item comes next (PRD 6.7).
//
// Three rules shape this:
//   1. Smooth weighted round robin across active topics, active tracks and Grow, driven by the
//      learnRotation counter. Deterministic: the same rotation and the same inputs give the same
//      pick, so there is no randomness anywhere in core.
//   2. A comfortable topic ranks last. It is only offered when it is the only thing left.
//   3. An item skipped twice inside seven days is down-ranked for three days after the last skip.

import { applyTimeFit } from './timefit'
import type { LearningItem, LearningTarget, Skip, Topic } from './types'

const DOWN_RANK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const DOWN_RANK_DURATION_MS = 3 * 24 * 60 * 60 * 1000
const DOWN_RANK_SKIP_COUNT = 2

export type LearningCandidate = {
  kind: 'topic' | 'track' | 'grow'
  refId: number
  weight: number
}

export function isDownRanked(itemId: number, skips: Skip[], now: Date): boolean {
  const recent = skips.filter((skip) => {
    if (skip.itemId !== itemId) return false
    const at = new Date(skip.at).getTime()
    return now.getTime() - at <= DOWN_RANK_WINDOW_MS
  })

  if (recent.length < DOWN_RANK_SKIP_COUNT) return false

  const lastSkipAt = Math.max(...recent.map((skip) => new Date(skip.at).getTime()))
  return now.getTime() - lastSkipAt < DOWN_RANK_DURATION_MS
}

/**
 * Smooth weighted round robin. Simulates `rotation` picks from zero, so the result depends only
 * on the weights and the counter. Ties go to the earliest candidate for determinism.
 */
export function smoothWeightedPick(weights: number[], rotation: number): number {
  if (weights.length === 0) return -1

  const credits = weights.map(() => 0)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let winner = 0

  for (let step = 0; step <= Math.max(0, rotation); step += 1) {
    for (let index = 0; index < weights.length; index += 1) credits[index] += weights[index]
    winner = 0
    for (let index = 1; index < weights.length; index += 1) {
      if (credits[index] > credits[winner]) winner = index
    }
    credits[winner] -= total
  }

  return winner
}

export function selectLearningSource(candidates: LearningCandidate[], rotation: number): LearningCandidate | null {
  if (candidates.length === 0) return null
  const index = smoothWeightedPick(
    candidates.map((candidate) => Math.max(1, candidate.weight)),
    rotation
  )
  return candidates[index] ?? null
}

/** A stable key for a target, used to prove the rotation does not repeat a source. */
export function sourceKey(target: LearningTarget | null): string {
  if (!target) return 'none'
  if (target.kind === 'topic') return `topic:${target.topic.id}`
  if (target.kind === 'track') return `track:${target.item.trackId ?? 0}`
  return 'grow'
}

function queuedById(items: LearningItem[], predicate: (item: LearningItem) => boolean): LearningItem[] {
  return items
    .filter((item) => item.status === 'queued' && predicate(item))
    .sort((a, b) => a.position - b.position || a.id - b.id)
}

function withoutDownRanked(items: LearningItem[], skips: Skip[], now: Date): LearningItem[] {
  const clean = items.filter((item) => !isDownRanked(item.id, skips, now))
  // Down-ranking is a preference, not a ban: if everything is down-ranked we still offer one.
  return clean.length > 0 ? clean : items
}

export function pickTrackItem(
  items: LearningItem[],
  trackId: number,
  skips: Skip[],
  now: Date,
  availableMinutes: number | null
): LearningItem | null {
  const candidates = withoutDownRanked(queuedById(items, (item) => item.trackId === trackId), skips, now)
  const fitted = applyTimeFit(candidates, availableMinutes)
  return fitted[0] ?? null
}

export function pickGrowItem(
  items: LearningItem[],
  skips: Skip[],
  now: Date,
  availableMinutes: number | null
): LearningItem | null {
  const queued = items
    .filter((item) => item.bucket === 'grow' && item.status === 'queued')
    .sort((a, b) => {
      const aTime = a.publishedAt ? new Date(a.publishedAt).getTime() : 0
      const bTime = b.publishedAt ? new Date(b.publishedAt).getTime() : 0
      return bTime - aTime || a.position - b.position || a.id - b.id
    })

  const fitted = applyTimeFit(withoutDownRanked(queued, skips, now), availableMinutes)
  return fitted[0] ?? null
}

/**
 * Topics that may take a turn in the rotation. Comfortable topics are held back unless they are
 * the only option, which is what makes them rank last (PRD 6.7).
 */
export function rotationTopics(topics: Topic[]): Topic[] {
  const active = topics.filter((topic) => topic.active).sort((a, b) => a.id - b.id)
  const primary = active.filter((topic) => topic.level !== 'comfortable')
  return primary.length > 0 ? primary : active
}
