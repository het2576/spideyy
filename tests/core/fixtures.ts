// Shared test fixtures for src/core. Plain objects only, no DB, no clock.
import { buildSnapshot } from '../../src/core/snapshot'
import {
  DEFAULT_SETTINGS,
  type LearningItem,
  type LearningTrack,
  type RawState,
  type Settings,
  type Snapshot,
  type Task,
  type Topic,
  type TopicSession,
  type WatchItem,
  type Quota
} from '../../src/core/types'

export const TZ = 'Asia/Kolkata'

/** Monday 19 Oct 2026, 20:00 IST. */
export const MONDAY_EVENING = new Date('2026-10-19T20:00:00+05:30')

export function settings(overrides: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, timeZone: TZ, ...overrides }
}

export function raw(overrides: Partial<RawState> = {}): RawState {
  return {
    mode: 'free',
    modeSince: '2026-10-19T18:00:00+05:30',
    availableMinutes: null,
    availableUntil: null,
    tasks: [],
    quotas: [],
    quotaLog: [],
    topics: [],
    topicSessions: [],
    tracks: [],
    learningItems: [],
    watchlist: [],
    activity: [],
    recentSkips: [],
    quotaNudgesToday: 0,
    nudgesToday: 0,
    lastNudgeAt: null,
    ...overrides
  }
}

export function snapshot(overrides: Partial<RawState> = {}, over: Partial<Settings> = {}, now: Date = MONDAY_EVENING): Snapshot {
  return buildSnapshot(raw(overrides), now, settings(over))
}

export function task(over: Partial<Task> & { id: number }): Task {
  return {
    title: `task ${over.id}`,
    kind: 'task',
    status: 'todo',
    priority: 2,
    dueAt: null,
    estMinutes: null,
    project: null,
    notes: null,
    createdAt: '2026-10-18T10:00:00+05:30',
    updatedAt: '2026-10-18T10:00:00+05:30',
    completedAt: null,
    ...over
  }
}

export function track(over: Partial<LearningTrack> & { id: number }): LearningTrack {
  return {
    name: `track ${over.id}`,
    kind: 'playlist',
    active: true,
    weight: 1,
    targetPerWeek: null,
    requireProject: false,
    ...over
  }
}

export function item(over: Partial<LearningItem> & { id: number }): LearningItem {
  return {
    bucket: 'track',
    trackId: null,
    module: null,
    title: `item ${over.id}`,
    url: null,
    estMinutes: 20,
    position: over.id,
    status: 'queued',
    sourceId: null,
    publishedAt: null,
    doneAt: null,
    ...over
  }
}

export function topic(over: Partial<Topic> & { id: number }): Topic {
  return {
    name: `topic ${over.id}`,
    why: null,
    active: true,
    weight: 1,
    level: 'new',
    lastTouchedAt: null,
    ...over
  }
}

export function session(over: Partial<TopicSession> & { id: number; topicId: number }): TopicSession {
  return {
    format: 'claude_session',
    link: null,
    estMinutes: 25,
    status: 'done',
    outputNote: null,
    offeredAt: '2026-10-19T19:00:00+05:30',
    doneAt: '2026-10-19T19:30:00+05:30',
    ...over
  }
}

export function watch(over: Partial<WatchItem> & { id: number }): WatchItem {
  return {
    title: `watch ${over.id}`,
    kind: 'series',
    status: 'queued',
    lastEpisode: null,
    notes: null,
    ...over
  }
}

export function quota(over: Partial<Quota> & { id: number }): Quota {
  return {
    name: `quota ${over.id}`,
    kind: 'post',
    targetPerWeek: 3,
    active: true,
    ...over
  }
}
