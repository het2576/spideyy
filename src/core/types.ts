// Core types. Pure data only: no imports from electron, db, agent or voice (PRD 13.3).
// Field names mirror the SQLite columns in PRD section 7, mapped to camelCase for TypeScript.
// Time is always an ISO string. Anything that needs "now" receives it as an argument.
//
// Three fields on Snapshot go slightly beyond the list in PRD 6.1 because the decision chain
// cannot work without them: settings (format choice needs the numbers), quotaNudgesToday (the
// "one quota suggestion per day" cap) and lateNight (the late hour rule in 6.4).

export type Mode = 'class' | 'free' | 'deep' | 'rest'

export type TaskKind = 'task' | 'project' | 'career' | 'learn' | 'other'
export type TaskStatus = 'todo' | 'doing' | 'done' | 'dropped'

export type Task = {
  id: number
  title: string
  kind: TaskKind
  status: TaskStatus
  priority: number // 1 high, 2 normal, 3 low
  dueAt: string | null
  estMinutes: number | null
  project: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export type QuotaKind = 'post' | 'outreach' | 'learn_items' | 'project_ship' | 'custom'

export type Quota = {
  id: number
  name: string
  kind: QuotaKind
  targetPerWeek: number
  active: boolean
}

export type QuotaLogEntry = {
  quotaId: number
  loggedAt: string
}

export type QuotaStatus = {
  id: number
  name: string
  target: number
  done: number
  remaining: number
  daysLeft: number
  behind: boolean
}

export type TopicLevel = 'new' | 'basics' | 'building' | 'comfortable'

export type Topic = {
  id: number
  name: string
  why: string | null
  active: boolean
  weight: number
  level: TopicLevel
  lastTouchedAt: string | null
}

export type LearnFormat = 'build' | 'claude_session' | 'short_video' | 'notebooklm' | 'read'

export type TopicSessionStatus = 'offered' | 'doing' | 'done' | 'skipped'

export type TopicSession = {
  id: number
  topicId: number
  format: LearnFormat
  link: string | null
  estMinutes: number
  status: TopicSessionStatus
  outputNote: string | null
  offeredAt: string
  doneAt: string | null
}

export type LearningBucket = 'track' | 'grow'
export type LearningItemStatus = 'queued' | 'doing' | 'done' | 'skipped'

export type LearningItem = {
  id: number
  bucket: LearningBucket
  trackId: number | null
  module: string | null
  title: string
  url: string | null
  estMinutes: number | null
  position: number
  status: LearningItemStatus
  sourceId: number | null
  publishedAt: string | null
  doneAt: string | null
}

export type TrackKind = 'roadmap' | 'playlist' | 'course' | 'custom'

export type LearningTrack = {
  id: number
  name: string
  kind: TrackKind
  active: boolean
  weight: number
  targetPerWeek: number | null
  requireProject: boolean
}

export type TrackProgress = {
  id: number
  name: string
  done: number
  total: number
  targetPerWeek: number | null
  doneThisWeek: number
}

export type WatchKind = 'series' | 'movie'
export type WatchStatus = 'watching' | 'queued' | 'done'

export type WatchItem = {
  id: number
  title: string
  kind: WatchKind
  status: WatchStatus
  lastEpisode: string | null
  notes: string | null
}

export type Skip = {
  itemId: number
  trackId: number | null
  at: string
}

/** Settings keys from the end of PRD section 7, in camelCase. */
export type Settings = {
  idleThresholdMin: number
  nudgeCapPerDay: number
  nudgeMinGapMin: number
  sleepStart: string // "02:30"
  sleepEnd: string // "08:00"
  lateHour: string // "01:30"
  deepDefaultMin: number
  growWeight: number
  fastSessionMin: number
  shortVideoMaxMin: number
  longVideoCapPerWeek: number
  learnRotation: number
  timeZone: string // injected so core stays deterministic and testable
}

export const DEFAULT_SETTINGS: Settings = {
  idleThresholdMin: 10,
  nudgeCapPerDay: 4,
  nudgeMinGapMin: 45,
  sleepStart: '02:30',
  sleepEnd: '08:00',
  lateHour: '01:30',
  deepDefaultMin: 90,
  growWeight: 1,
  fastSessionMin: 25,
  shortVideoMaxMin: 15,
  longVideoCapPerWeek: 1,
  learnRotation: 0,
  timeZone: 'Asia/Kolkata'
}

export type ActivityEntry = {
  ts: string
  type: string
}

/** Everything buildSnapshot needs, as plain objects. Time and settings come in separately. */
export type RawState = {
  mode: Mode
  modeSince: string
  availableMinutes: number | null
  availableUntil: string | null
  tasks: Task[]
  quotas: Quota[]
  quotaLog: QuotaLogEntry[]
  topics: Topic[]
  topicSessions: TopicSession[]
  tracks: LearningTrack[]
  learningItems: LearningItem[]
  watchlist: WatchItem[]
  activity: ActivityEntry[]
  recentSkips: Skip[]
  quotaNudgesToday: number
  nudgesToday: number
  lastNudgeAt: string | null
}

export type SnapshotTasks = {
  overdue: Task[]
  dueSoon: Task[]
  projects: Task[]
  other: Task[]
}

export type DoneToday = {
  tasks: number
  learningItems: number
  minutesLogged: number
}

export type LearningTarget =
  | { kind: 'topic'; topic: Topic }
  | { kind: 'track'; item: LearningItem }
  | { kind: 'grow'; item: LearningItem }

export type SnapshotLearning = {
  nextTopic: Topic | null
  nextTrackItem: LearningItem | null
  nextGrow: LearningItem | null
  next: LearningTarget | null
  growItems: LearningItem[]
  longVideosThisWeek: number
  nextChill: WatchItem | null
  tracks: TrackProgress[]
  learnRotation: number
  recentSkips: Skip[]
  lastSessionByTopic: Record<number, TopicSession>
}

export type NudgeBudget = {
  usedToday: number
  cap: number
  lastAt: string | null
}

export type Snapshot = {
  now: string
  localHour: number
  weekday: number // 1 = Monday
  mode: Mode
  modeSince: string
  availableMinutes: number | null
  sleepWindow: boolean
  lateNight: boolean
  settings: Settings
  tasks: SnapshotTasks
  doneToday: DoneToday
  learning: SnapshotLearning
  quotas: QuotaStatus[]
  quotaNudgesToday: number
  nudgeBudget: NudgeBudget
}

export type LearnPlan = {
  topicId: number
  topicName: string
  format: LearnFormat
  estMinutes: number
  link: string | null
  prompt: string | null
  reason: string
}

export type Suggestion =
  | { kind: 'quiet'; reason: string }
  | { kind: 'task' | 'project'; taskId: number; title: string; reason: string; estMinutes?: number }
  | {
      kind: 'learn_track' | 'learn_grow'
      itemId: number
      title: string
      reason: string
      estMinutes?: number
    }
  | {
      kind: 'learn_topic'
      topicId: number
      title: string
      format: LearnFormat
      reason: string
      estMinutes: number
      link?: string | null
      prompt?: string | null
    }
  | { kind: 'quota'; quotaId: number; title: string; reason: string }
  | { kind: 'chill'; title: string; reason: string }
  | { kind: 'rest'; reason: string }

/** Nudge gating inputs and outputs (PRD 6.6). */
export type NudgeState = {
  mode: Mode
  usedToday: number
  lastNudgeAt: string | null
  snoozeUntil: string | null
  wrongStreak: number
}

export type NudgePolicy = {
  capPerDay: number
  minGapMin: number
  sleepStart: string
  sleepEnd: string
}

export type NudgeDecision = {
  allowed: boolean
  reason: string
}
