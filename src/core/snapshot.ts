// buildSnapshot: turns raw rows plus an injected clock into everything the decision engine needs
// (PRD 6.1). No clock reads, no database, no randomness. Callers pass plain objects.

import {
  DEFAULT_TIME_ZONE,
  isSleepWindow,
  localParts,
  minutesOfDay,
  parseTimeOfDay,
  startOfDay,
  startOfWeek,
  toZonedIso
} from './dates'
import { pickGrowItem, pickTrackItem, rotationTopics, selectLearningSource, type LearningCandidate } from './learning'
import { computeQuotaStatus, countLoggedThisWeek } from './quotas'
import type {
  DoneToday,
  LearningItem,
  LearningTarget,
  LearningTrack,
  RawState,
  Settings,
  Snapshot,
  SnapshotLearning,
  SnapshotTasks,
  Task,
  TopicSession,
  TrackProgress
} from './types'

const DUE_SOON_WINDOW_MS = 24 * 60 * 60 * 1000
const NIGHT_END_HOUR = 6

function byPriorityThenDue(a: Task, b: Task): number {
  if (a.priority !== b.priority) return a.priority - b.priority
  const aDue = a.dueAt ? new Date(a.dueAt).getTime() : Number.POSITIVE_INFINITY
  const bDue = b.dueAt ? new Date(b.dueAt).getTime() : Number.POSITIVE_INFINITY
  return aDue - bDue || a.id - b.id
}

function byUpdatedDesc(a: Task, b: Task): number {
  const aUpdated = new Date(a.updatedAt).getTime()
  const bUpdated = new Date(b.updatedAt).getTime()
  return bUpdated - aUpdated || a.id - b.id
}

function bucketTasks(tasks: Task[], now: Date): SnapshotTasks {
  const buckets: SnapshotTasks = { overdue: [], dueSoon: [], projects: [], other: [] }
  const nowMs = now.getTime()

  for (const task of tasks) {
    if (task.status === 'done' || task.status === 'dropped') continue
    const dueMs = task.dueAt ? new Date(task.dueAt).getTime() : null

    if (dueMs !== null && dueMs < nowMs) buckets.overdue.push(task)
    else if (dueMs !== null && dueMs <= nowMs + DUE_SOON_WINDOW_MS) buckets.dueSoon.push(task)
    else if (task.kind === 'project') buckets.projects.push(task)
    else buckets.other.push(task)
  }

  buckets.overdue.sort(byPriorityThenDue)
  buckets.dueSoon.sort(byPriorityThenDue)
  buckets.projects.sort(byUpdatedDesc)
  buckets.other.sort(byUpdatedDesc)
  return buckets
}

function within(from: Date, to: Date, iso: string | null): boolean {
  if (!iso) return false
  const at = new Date(iso).getTime()
  return at >= from.getTime() && at <= to.getTime()
}

function doneToday(raw: RawState, now: Date, dayStart: Date): DoneToday {
  const tasks = raw.tasks.filter(
    (task) => task.status === 'done' && within(dayStart, now, task.completedAt)
  )
  const sessions = raw.topicSessions.filter(
    (session) => session.status === 'done' && within(dayStart, now, session.doneAt)
  )

  const minutes =
    tasks.reduce((sum, task) => sum + (task.estMinutes ?? 0), 0) +
    sessions.reduce((sum, session) => sum + session.estMinutes, 0)

  return { tasks: tasks.length, learningItems: sessions.length, minutesLogged: minutes }
}

function latestSessionByTopic(sessions: TopicSession[]): Record<number, TopicSession> {
  const byTopic: Record<number, TopicSession> = {}
  for (const session of sessions) {
    if (session.status === 'skipped' || session.status === 'offered') continue
    const current = byTopic[session.topicId]
    if (!current || new Date(session.offeredAt).getTime() >= new Date(current.offeredAt).getTime()) {
      byTopic[session.topicId] = session
    }
  }
  return byTopic
}

function trackProgress(raw: RawState, weekStart: Date): TrackProgress[] {
  return raw.tracks
    .filter((track) => track.active)
    .sort((a, b) => a.id - b.id)
    .map((track: LearningTrack) => {
      const items = raw.learningItems.filter((item) => item.trackId === track.id)
      const done = items.filter((item) => item.status === 'done').length
      const doneThisWeek = items.filter(
        (item) => item.status === 'done' && item.doneAt !== null && new Date(item.doneAt).getTime() >= weekStart.getTime()
      ).length
      return {
        id: track.id,
        name: track.name,
        done,
        total: items.length,
        targetPerWeek: track.targetPerWeek,
        doneThisWeek
      }
    })
}

function buildLearning(
  raw: RawState,
  settings: Settings,
  now: Date,
  weekStart: Date
): SnapshotLearning {
  const primaryTopics = rotationTopics(raw.topics)
  const growItems = raw.learningItems.filter((item) => item.bucket === 'grow' && item.status === 'queued')

  const trackPicks = raw.tracks
    .filter((track) => track.active)
    .sort((a, b) => a.id - b.id)
    .map((track) => ({
      track,
      item: pickTrackItem(raw.learningItems, track.id, raw.recentSkips, now, raw.availableMinutes)
    }))
    .filter((pick): pick is { track: LearningTrack; item: LearningItem } => pick.item !== null)

  const growPick = pickGrowItem(raw.learningItems, raw.recentSkips, now, raw.availableMinutes)

  const candidates: LearningCandidate[] = []
  const targets: LearningTarget[] = []

  for (const topic of primaryTopics) {
    candidates.push({ kind: 'topic', refId: topic.id, weight: topic.weight })
    targets.push({ kind: 'topic', topic })
  }
  for (const pick of trackPicks) {
    candidates.push({ kind: 'track', refId: pick.track.id, weight: pick.track.weight })
    targets.push({ kind: 'track', item: pick.item })
  }
  if (growPick) {
    candidates.push({ kind: 'grow', refId: 0, weight: settings.growWeight })
    targets.push({ kind: 'grow', item: growPick })
  }

  const chosen = selectLearningSource(candidates, settings.learnRotation)
  const chosenIndex = chosen ? candidates.indexOf(chosen) : -1
  const next = chosenIndex >= 0 ? targets[chosenIndex] ?? null : null

  const nextTopic = next?.kind === 'topic' ? next.topic : primaryTopics[0] ?? null
  const nextTrackItem = next?.kind === 'track' ? next.item : trackPicks[0]?.item ?? null
  const nextGrow = next?.kind === 'grow' ? next.item : growPick

  const chill =
    raw.watchlist.find((item) => item.status === 'watching') ??
    raw.watchlist.find((item) => item.status === 'queued') ??
    null

  const longVideosThisWeek = raw.learningItems.filter(
    (item) =>
      item.status === 'done' &&
      item.estMinutes !== null &&
      item.estMinutes > settings.shortVideoMaxMin &&
      item.doneAt !== null &&
      new Date(item.doneAt).getTime() >= weekStart.getTime()
  ).length

  return {
    nextTopic,
    nextTrackItem,
    nextGrow,
    next,
    growItems,
    longVideosThisWeek,
    nextChill: chill,
    tracks: trackProgress(raw, weekStart),
    learnRotation: settings.learnRotation,
    recentSkips: raw.recentSkips,
    lastSessionByTopic: latestSessionByTopic(raw.topicSessions)
  }
}

export function buildSnapshot(raw: RawState, now: Date, settings: Settings): Snapshot {
  const timeZone = settings.timeZone || DEFAULT_TIME_ZONE
  const parts = localParts(now, timeZone)
  const dayStart = startOfDay(now, timeZone)
  const weekStart = startOfWeek(now, timeZone)

  const lateHourMinutes = parseTimeOfDay(settings.lateHour) ?? 90
  const lateNight = parts.hour < NIGHT_END_HOUR && minutesOfDay(now, timeZone) >= lateHourMinutes

  const quotas = raw.quotas
    .filter((quota) => quota.active)
    .map((quota) =>
      computeQuotaStatus(
        quota,
        countLoggedThisWeek(raw.quotaLog, quota.id, weekStart, now),
        now,
        timeZone
      )
    )

  return {
    now: toZonedIso(now, timeZone),
    localHour: parts.hour,
    weekday: parts.weekday,
    mode: raw.mode,
    modeSince: raw.modeSince,
    availableMinutes: raw.availableMinutes,
    sleepWindow: isSleepWindow(now, settings.sleepStart, settings.sleepEnd, timeZone),
    lateNight,
    settings,
    tasks: bucketTasks(raw.tasks, now),
    doneToday: doneToday(raw, now, dayStart),
    learning: buildLearning(raw, settings, now, weekStart),
    quotas,
    quotaNudgesToday: raw.quotaNudgesToday,
    nudgeBudget: {
      usedToday: raw.nudgesToday,
      cap: settings.nudgeCapPerDay,
      lastAt: raw.lastNudgeAt
    }
  }
}
