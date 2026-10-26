// View models for the panel. They only read: every number and title shown comes straight from the
// database or the decision engine (CLAUDE.md: never invent data in the UI).

import { startOfDay, toZonedIso } from '../core/dates'
import { streakInfo } from '../core/streak'
import { buildFacts } from '../core/drafts'
import { chooseNextAction, taskQueue } from '../core/decision'
import { buildSnapshot } from '../core/snapshot'
import type { Snapshot, Task } from '../core/types'
import { loadRawState } from '../db/rawState'
import * as contentRepo from '../db/repos/content'
import * as learningRepo from '../db/repos/learning'
import * as quotaRepo from '../db/repos/quotas'
import * as systemRepo from '../db/repos/system'
import { completionTimestamps } from '../db/repos/system'
import * as taskRepo from '../db/repos/tasks'
import { getSetting, readSettings, RUNTIME_KEYS, setSetting } from '../db/settings'
import type { DB } from '../db/types'
import { factRows } from '../drafts/drafter'
import type { DraftCard, LearnView, NowView, PlanView, PostsView, TaskRow } from '../shared/contract'
import { dueLabel } from './format'
import { storedMode } from './scheduler'
import { suggestionText } from './templates'
import { getPendingTrack } from './tracks'
import { previewItemCount, previewToText } from '../content/track-import'
import { charCount } from '../core/drafts'

export function snapshotOf(db: DB, now: Date): Snapshot {
  return buildSnapshot(loadRawState(db, now), now, readSettings(db))
}

export function nowView(db: DB, now: Date, llm: NowView['llm']): NowView {
  const snapshot = snapshotOf(db, now)
  const suggestion = chooseNextAction(snapshot)
  const stored = storedMode(db, now)
  const raw = loadRawState(db, now)
  const snooze = getSetting(db, RUNTIME_KEYS.snoozeUntil)
  return {
    suggestion,
    headline: suggestionText(suggestion),
    mode: stored.mode,
    modeSince: stored.since,
    modeEndsAt: stored.endsAt ? toZonedIso(stored.endsAt, snapshot.settings.timeZone) : null,
    availableMinutes: snapshot.availableMinutes,
    availableUntil: raw.availableUntil,
    snoozeUntil: snooze && new Date(snooze).getTime() > now.getTime() ? snooze : null,
    doneToday: snapshot.doneToday,
    streak: streakInfo(completionTimestamps(db), now, snapshot.settings.timeZone).current,
    urgent: { overdue: snapshot.tasks.overdue.length, dueSoon: snapshot.tasks.dueSoon.length },
    quotaBehind: snapshot.quotas.find((quota) => quota.behind) ?? null,
    // The next few after the one in the hero card, so Now shows what comes after it.
    upNext: taskQueue(snapshot.tasks)
      .filter((task) => !('taskId' in suggestion) || task.id !== suggestion.taskId)
      .slice(0, 3)
      .map((task) => ({
        ...task,
        dueLabel: dueLabel(task.dueAt, now, snapshot.settings.timeZone),
        overdue: task.dueAt !== null && new Date(task.dueAt).getTime() < now.getTime()
      })),
    llm
  }
}

const HIDDEN_DONE_KEY = 'done_hidden'

function hiddenDone(db: DB): Set<number> {
  try {
    const ids: unknown = JSON.parse(getSetting(db, HIDDEN_DONE_KEY) ?? '[]')
    return new Set(Array.isArray(ids) ? ids.filter((id): id is number => Number.isInteger(id)) : [])
  } catch {
    return new Set()
  }
}

/**
 * Takes finished tasks off the Done today list: one by id, or all of today's. They are only hidden,
 * never deleted, so Done today, the streak and post drafts still count them. Open tasks never hide.
 */
export function hideDoneTasks(db: DB, now: Date, id?: number): void {
  const tz = readSettings(db).timeZone
  const dayStart = toZonedIso(startOfDay(now, tz), tz)
  const doneToday = taskRepo
    .listTasks(db, { status: 'done' })
    .filter((task) => task.completedAt !== null && task.completedAt >= dayStart)
    .map((task) => task.id)
  const add = id === undefined ? doneToday : doneToday.filter((doneId) => doneId === id)
  // Only today's matter for the list, so older ids drop out and the setting stays small.
  const next = [...new Set([...hiddenDone(db), ...add])].filter((doneId) => doneToday.includes(doneId))
  setSetting(db, HIDDEN_DONE_KEY, JSON.stringify(next))
}

export function planView(db: DB, now: Date): PlanView {
  const snapshot = snapshotOf(db, now)
  const tz = snapshot.settings.timeZone
  const row = (task: Task): TaskRow => ({
    ...task,
    dueLabel: dueLabel(task.dueAt, now, tz),
    overdue: task.dueAt !== null && new Date(task.dueAt).getTime() < now.getTime()
  })
  const dayStart = toZonedIso(startOfDay(now, tz), tz)
  const all = taskRepo.listTasks(db)
  const hidden = hiddenDone(db)
  const open = (list: Task[]): TaskRow[] => list.filter((task) => task.status !== 'doing').map(row)
  return {
    overdue: open(snapshot.tasks.overdue),
    dueSoon: open(snapshot.tasks.dueSoon),
    doing: all.filter((task) => task.status === 'doing').map(row),
    projects: open(snapshot.tasks.projects),
    other: open(snapshot.tasks.other),
    doneToday: all
      .filter((task) => task.status === 'done' && task.completedAt !== null && task.completedAt >= dayStart && !hidden.has(task.id))
      .map(row),
    quotas: snapshot.quotas,
    goals: taskRepo.listGoals(db).filter((goal) => goal.status === 'active').map((goal) => ({ id: goal.id, title: goal.title, horizon: goal.horizon }))
  }
}

export function learnView(db: DB, now: Date): LearnView {
  const snapshot = snapshotOf(db, now)
  const settings = snapshot.settings
  const sessions = learningRepo.listTopicSessions(db)
  const sources = contentRepo.listSources(db)
  const items = learningRepo.listItems(db)
  const pending = getPendingTrack(db)

  return {
    topics: learningRepo.listTopics(db).map((topic) => {
      const done = sessions.filter((session) => session.topicId === topic.id && session.status === 'done')
      return {
        id: topic.id,
        name: topic.name,
        why: topic.why,
        level: topic.level,
        active: topic.active,
        weight: topic.weight,
        lastTouchedAt: topic.lastTouchedAt,
        sessionsDone: done.length,
        lastOutput: done.find((session) => session.outputNote)?.outputNote ?? null
      }
    }),
    tracks: learningRepo.listTracks(db).map((track) => {
      const own = items.filter((item) => item.trackId === track.id)
      const progress = snapshot.learning.tracks.find((entry) => entry.id === track.id)
      const next = own.find((item) => item.status === 'queued' || item.status === 'doing') ?? null
      return {
        id: track.id,
        name: track.name,
        kind: track.kind,
        active: track.active,
        weight: track.weight,
        targetPerWeek: track.targetPerWeek,
        requireProject: track.requireProject,
        done: own.filter((item) => item.status === 'done').length,
        total: own.length,
        doneThisWeek: progress?.doneThisWeek ?? 0,
        next: next ? { id: next.id, title: next.title, module: next.module, estMinutes: next.estMinutes, url: next.url } : null,
        sourceUrl: track.sourceUrl
      }
    }),
    pending: pending
      ? {
          name: pending.preview.name,
          kind: pending.preview.kind,
          sourceUrl: pending.preview.sourceUrl,
          text: previewToText(pending.preview),
          items: previewItemCount(pending.preview),
          modules: pending.preview.modules.length
        }
      : null,
    sources: sources.map((source) => ({
      id: source.id,
      type: source.type,
      name: source.name,
      feedUrl: source.feedUrl,
      bucket: source.bucket,
      lastCheckedAt: source.lastCheckedAt,
      queued: items.filter((item) => item.sourceId === source.id && item.status === 'queued').length
    })),
    grow: items
      .filter((item) => item.bucket === 'grow' && (item.status === 'queued' || item.status === 'doing'))
      .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '') || a.position - b.position)
      .slice(0, 12)
      .map((item) => ({
        id: item.id,
        title: item.title,
        url: item.url,
        estMinutes: item.estMinutes,
        source: sources.find((source) => source.id === item.sourceId)?.name ?? null,
        publishedAt: item.publishedAt,
        long: item.estMinutes !== null && item.estMinutes > settings.shortVideoMaxMin
      })),
    watchlist: contentRepo.listWatchlist(db),
    longVideosThisWeek: snapshot.learning.longVideosThisWeek,
    longVideoCap: settings.longVideoCapPerWeek,
    shortVideoMaxMin: settings.shortVideoMaxMin
  }
}

export function draftCard(draft: systemRepo.DraftRow): DraftCard {
  return { id: draft.id, platform: draft.platform, body: draft.body, status: draft.status, createdAt: draft.createdAt, chars: charCount(draft.body) }
}

export function postsView(db: DB, now: Date): PostsView {
  const snapshot = snapshotOf(db, now)
  return {
    drafts: systemRepo.listDrafts(db).filter((draft) => draft.status !== 'discarded').slice(0, 20).map(draftCard),
    facts: buildFacts(factRows(db, now), null),
    quota: snapshot.quotas.find((quota) => quotaRepo.getQuota(db, quota.id)?.kind === 'post') ?? null
  }
}
