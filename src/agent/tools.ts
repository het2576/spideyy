// Every tool from PRD 8.3 as a zod-validated function that calls repos and core.
// No raw SQL from the model, and no LLM anywhere in this file.
//
// Timestamps are produced here from the injected `now` plus the configured timezone, so the whole
// tool layer stays testable and deterministic.

import { z } from 'zod'
import { parseRelativeDate, startOfWeek, toZonedIso } from '../core/dates'
import { chooseNextAction } from '../core/decision'
import { canOfferLongVideo, chooseFormat, type FormatContext } from '../core/fastlearn'
import { buildSnapshot } from '../core/snapshot'
import { computeQuotaStatus } from '../core/quotas'
import type {
  LearningItem,
  Mode,
  Quota,
  RawState,
  Snapshot,
  Suggestion,
  Task,
  Topic,
  TopicSession,
  WatchItem
} from '../core/types'
import type { FetchText } from '../content/net'
import { previewFromInput, previewItemCount, previewToText } from '../content/track-import'
import { syncSource } from '../content/sync'
import { classifyYoutube, resolveYoutube } from '../content/youtube-resolve'
import { parseFeed } from '../content/rss'
import { draftPosts, type DraftResult } from '../drafts/drafter'
import { loadRawState } from '../db/rawState'
import * as contentRepo from '../db/repos/content'
import * as learningRepo from '../db/repos/learning'
import * as quotaRepo from '../db/repos/quotas'
import * as systemRepo from '../db/repos/system'
import * as taskRepo from '../db/repos/tasks'
import { bumpLearnRotation, deleteSetting, readSettings, RUNTIME_KEYS, setSetting } from '../db/settings'
import type { DB } from '../db/types'
import type { LLMProvider } from './llm/types'
import { saveTrack, setPendingTrack } from './tracks'

/**
 * Everything a tool may touch. `fetchText` and `provider` are optional: without them the network
 * and drafting tools fall back to their offline behaviour, which is what the tests exercise.
 */
export type ToolContext = { db: DB; now: Date; fetchText?: FetchText; provider?: LLMProvider | null }

export function createToolContext(
  db: DB,
  now: Date = new Date(),
  extras: { fetchText?: FetchText; provider?: LLMProvider | null } = {}
): ToolContext {
  return { db, now, ...extras }
}

// --- shared helpers -------------------------------------------------------

function clock(ctx: ToolContext): { at: string; timeZone: string } {
  const timeZone = readSettings(ctx.db).timeZone
  return { at: toZonedIso(ctx.now, timeZone), timeZone }
}

function snapshotFor(ctx: ToolContext, override: Partial<RawState> = {}): Snapshot {
  const settings = readSettings(ctx.db)
  const raw = { ...loadRawState(ctx.db, ctx.now), ...override }
  return buildSnapshot(raw, ctx.now, settings)
}

const ISO_LIKE = /^\d{4}-\d{2}-\d{2}/

/** Due dates are parsed in code, never by the model (PRD 8.3). */
function resolveDueAt(input: string, now: Date, timeZone: string): string {
  const trimmed = input.trim()
  if (ISO_LIKE.test(trimmed)) return trimmed
  const parsed = parseRelativeDate(trimmed, now, timeZone)
  if (!parsed) throw new Error(`could not understand the date "${input}"`)
  return parsed
}

function addMinutesIso(now: Date, minutes: number, timeZone: string): string {
  return toZonedIso(new Date(now.getTime() + minutes * 60000), timeZone)
}

type Offered = { kind: 'session'; session: TopicSession } | { kind: 'item'; item: LearningItem }

/** "the item I was last offered" (PRD 8.3): newest open session, else the item marked doing. */
function lastOffered(ctx: ToolContext): Offered | null {
  const sessions = [
    ...learningRepo.listTopicSessions(ctx.db, { status: 'offered', limit: 5 }),
    ...learningRepo.listTopicSessions(ctx.db, { status: 'doing', limit: 5 })
  ].sort((a, b) => new Date(b.offeredAt).getTime() - new Date(a.offeredAt).getTime() || b.id - a.id)
  if (sessions[0]) return { kind: 'session', session: sessions[0] }

  const item = learningRepo.listItems(ctx.db, { status: 'doing', limit: 1 })[0]
  return item ? { kind: 'item', item } : null
}

function completeItem(
  ctx: ToolContext,
  item: LearningItem,
  at: string
): { item: LearningItem; quota: Quota | null } {
  const done = learningRepo.markLearningItemDone(ctx.db, item.id, at)
  systemRepo.logActivity(ctx.db, {
    ts: at,
    type: 'learning_done',
    ref: String(item.id),
    detail: JSON.stringify({ title: item.title, bucket: item.bucket, trackId: item.trackId })
  })
  const quota = quotaRepo.autoLogQuotaByKind(ctx.db, 'learn_items', at, `item:${item.id}`)
  bumpLearnRotation(ctx.db)
  return { item: done ?? item, quota }
}

function requireTask(db: DB, id: number): Task {
  const task = taskRepo.getTask(db, id)
  if (!task) throw new Error(`no task with id ${id}`)
  return task
}

function requireTopic(db: DB, name: string): Topic {
  const matches = learningRepo.findTopicsByName(db, name)
  if (matches.length === 0) {
    const all = learningRepo.listTopics(db).map((topic) => topic.name)
    throw new Error(`no topic called "${name}". Known topics: ${all.length > 0 ? all.join(', ') : 'none'}`)
  }
  if (matches.length > 1) throw new Error(`two topics match "${name}", be more specific`)
  return matches[0]
}

function requireQuota(db: DB, id: number | undefined, name: string | undefined): Quota {
  if (id !== undefined) {
    const quota = quotaRepo.getQuota(db, id)
    if (!quota) throw new Error(`no quota with id ${id}`)
    return quota
  }
  const matches = quotaRepo.findQuotasByName(db, name ?? '')
  if (matches.length === 0) throw new Error(`no quota called "${name}"`)
  if (matches.length > 1) throw new Error(`two quotas match "${name}", use the id`)
  return matches[0]
}

// --- schemas --------------------------------------------------------------

const modeSchema = z.enum(['class', 'free', 'deep', 'rest'])
const taskKindSchema = z.enum(['task', 'project', 'career', 'learn', 'other'])
const taskStatusSchema = z.enum(['todo', 'doing', 'done', 'dropped'])
const horizonSchema = z.enum(['week', 'month', 'quarter', 'long'])
const trackKindSchema = z.enum(['roadmap', 'playlist', 'course', 'custom'])
const topicLevelSchema = z.enum(['new', 'basics', 'building', 'comfortable'])
const learningBucketSchema = z.enum(['track', 'grow'])
const sourceTypeSchema = z.enum(['youtube_channel', 'youtube_playlist', 'podcast_rss', 'manual'])

export const getTodaySnapshotSchema = z.object({})
export const suggestNextSchema = z.object({ availableMinutes: z.number().int().positive().optional() })
export const addTaskSchema = z.object({
  title: z.string().min(1),
  kind: taskKindSchema.optional(),
  priority: z.number().int().min(1).max(3).optional(),
  dueAt: z.string().min(1).optional(),
  estMinutes: z.number().int().positive().optional(),
  project: z.string().min(1).optional(),
  notes: z.string().optional()
})
export const updateTaskSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1).optional(),
  kind: taskKindSchema.optional(),
  status: taskStatusSchema.optional(),
  priority: z.number().int().min(1).max(3).optional(),
  dueAt: z.string().min(1).nullable().optional(),
  estMinutes: z.number().int().positive().nullable().optional(),
  project: z.string().nullable().optional(),
  notes: z.string().nullable().optional()
})
export const completeTaskSchema = z.object({ id: z.number().int().positive() })
export const listTasksSchema = z.object({
  status: taskStatusSchema.optional(),
  kind: taskKindSchema.optional(),
  limit: z.number().int().positive().max(200).optional()
})
export const setModeSchema = z.object({
  mode: modeSchema,
  minutes: z.number().int().positive().optional()
})
export const setAvailableMinutesSchema = z.object({ minutes: z.number().int().positive() })
export const markItemDoneSchema = z.object({ itemId: z.number().int().positive().optional() })
export const skipItemSchema = z.object({
  itemId: z.number().int().positive().optional(),
  reason: z.string().optional()
})
export const addLearningTrackSchema = z.object({
  name: z.string().min(1),
  kind: trackKindSchema,
  sourceUrlOrList: z.string().min(1),
  weight: z.number().int().positive().optional(),
  targetPerWeek: z.number().int().positive().nullable().optional(),
  requireProject: z.boolean().optional()
})
export const setTrackSchema = z.object({
  trackId: z.number().int().positive(),
  active: z.boolean().optional(),
  weight: z.number().int().positive().optional(),
  targetPerWeek: z.number().int().positive().nullable().optional(),
  requireProject: z.boolean().optional()
})
export const addTopicSchema = z.object({ name: z.string().min(1), why: z.string().optional() })
export const setTopicSchema = z.object({
  topicId: z.number().int().positive(),
  active: z.boolean().optional(),
  weight: z.number().int().positive().optional(),
  level: topicLevelSchema.optional()
})
export const getFastLearnPlanSchema = z.object({ topic: z.string().min(1) })
export const completeLearningSessionSchema = z.object({
  sessionId: z.number().int().positive().optional(),
  outputNote: z.string().optional()
})
export const getLearningQueueSchema = z.object({
  bucket: z.union([learningBucketSchema, z.literal('chill')]),
  limit: z.number().int().positive().max(50).default(5)
})
export const addContentSourceSchema = z.object({
  type: sourceTypeSchema,
  urlOrHandle: z.string().min(1),
  name: z.string().min(1).optional(),
  bucket: z.union([learningBucketSchema, z.literal('chill')])
})
export const setItemMinutesSchema = z.object({
  itemId: z.number().int().positive().optional(),
  minutes: z.number().int().positive().max(600)
})
export const addWatchlistItemSchema = z.object({ title: z.string().min(1), kind: z.enum(['series', 'movie']) })
export const logQuotaSchema = z
  .object({
    quotaId: z.number().int().positive().optional(),
    name: z.string().min(1).optional(),
    note: z.string().optional()
  })
  .refine((args) => args.quotaId !== undefined || args.name !== undefined, {
    message: 'give either quotaId or name'
  })
export const getQuotaStatusSchema = z.object({})
export const snoozeNudgesSchema = z.object({ minutes: z.number().int().positive() })
export const draftPostSchema = z.object({
  platform: z.enum(['x', 'linkedin']),
  activityIds: z.array(z.number().int().positive()).optional(),
  userNotes: z.string().optional()
})
export const saveProfileFactSchema = z.object({ key: z.string().min(1), value: z.string().min(1) })
export const addGoalSchema = z.object({
  title: z.string().min(1),
  horizon: horizonSchema,
  why: z.string().optional()
})

// --- tools ----------------------------------------------------------------

export function getTodaySnapshot(ctx: ToolContext, raw: unknown): Snapshot {
  getTodaySnapshotSchema.parse(raw)
  return snapshotFor(ctx)
}

export function suggestNext(ctx: ToolContext, raw: unknown): Suggestion {
  const args = suggestNextSchema.parse(raw)
  const snapshot =
    args.availableMinutes === undefined
      ? snapshotFor(ctx)
      : snapshotFor(ctx, { availableMinutes: args.availableMinutes })
  return chooseNextAction(snapshot)
}

export function addTask(ctx: ToolContext, raw: unknown): Task {
  const args = addTaskSchema.parse(raw)
  const { at, timeZone } = clock(ctx)
  const dueAt = args.dueAt === undefined ? null : resolveDueAt(args.dueAt, ctx.now, timeZone)
  const kind = args.kind ?? 'task'
  return taskRepo.createTask(
    ctx.db,
    {
      title: args.title,
      kind,
      priority: args.priority,
      dueAt,
      estMinutes: args.estMinutes ?? null,
      project: kind === 'project' ? args.project ?? args.title : args.project ?? null,
      notes: args.notes ?? null
    },
    at
  )
}

export function updateTask(ctx: ToolContext, raw: unknown): Task {
  const args = updateTaskSchema.parse(raw)
  const { at, timeZone } = clock(ctx)
  requireTask(ctx.db, args.id)

  const patch: taskRepo.TaskPatch = {}
  if (args.title !== undefined) patch.title = args.title
  if (args.kind !== undefined) patch.kind = args.kind
  if (args.status !== undefined) patch.status = args.status
  if (args.priority !== undefined) patch.priority = args.priority
  if (args.dueAt !== undefined) {
    patch.dueAt = args.dueAt === null ? null : resolveDueAt(args.dueAt, ctx.now, timeZone)
  }
  if (args.estMinutes !== undefined) patch.estMinutes = args.estMinutes
  if (args.project !== undefined) patch.project = args.project
  if (args.notes !== undefined) patch.notes = args.notes

  const updated = taskRepo.updateTask(ctx.db, args.id, patch, at)
  if (!updated) throw new Error(`no task with id ${args.id}`)
  return updated
}

export function completeTask(
  ctx: ToolContext,
  raw: unknown
): { task: Task; autoLoggedQuotas: Quota[] }
{
  const args = completeTaskSchema.parse(raw)
  const { at } = clock(ctx)
  const result = taskRepo.completeTask(ctx.db, args.id, at)
  if (!result) throw new Error(`no task with id ${args.id}`)
  return result
}

export function listTasks(ctx: ToolContext, raw: unknown): Task[] {
  const args = listTasksSchema.parse(raw)
  return taskRepo.listTasks(ctx.db, args)
}

export function setMode(ctx: ToolContext, raw: unknown): { mode: Mode; modeSince: string; expiresAt: string | null } {
  const args = setModeSchema.parse(raw)
  const { at, timeZone } = clock(ctx)
  const current = systemRepo.currentMode(ctx.db)

  if (current?.mode !== args.mode) {
    systemRepo.logModeChange(ctx.db, { mode: args.mode, at, source: 'user' })
  }

  // `minutes` is read as "this mode lasts this long", implemented with the 'expired' mode source
  // the schema already provides for it.
  let expiresAt: string | null = null
  if (args.minutes !== undefined) {
    expiresAt = addMinutesIso(ctx.now, args.minutes, timeZone)
    setSetting(ctx.db, RUNTIME_KEYS.modeExpiresAt, expiresAt)
  } else {
    deleteSetting(ctx.db, RUNTIME_KEYS.modeExpiresAt)
  }

  return { mode: args.mode, modeSince: at, expiresAt }
}

export function setAvailableMinutes(
  ctx: ToolContext,
  raw: unknown
): { availableMinutes: number; availableUntil: string }
{
  const args = setAvailableMinutesSchema.parse(raw)
  const { timeZone } = clock(ctx)
  const until = addMinutesIso(ctx.now, args.minutes, timeZone)
  setSetting(ctx.db, RUNTIME_KEYS.availableMinutes, String(args.minutes))
  setSetting(ctx.db, RUNTIME_KEYS.availableUntil, until)
  return { availableMinutes: args.minutes, availableUntil: until }
}

export function markItemDone(
  ctx: ToolContext,
  raw: unknown
): { item: LearningItem | null; session: TopicSession | null; quota: Quota | null }
{
  const args = markItemDoneSchema.parse(raw)
  const { at } = clock(ctx)

  if (args.itemId !== undefined) {
    const item = learningRepo.getLearningItem(ctx.db, args.itemId)
    if (!item) throw new Error(`no learning item with id ${args.itemId}`)
    const completed = completeItem(ctx, item, at)
    return { item: completed.item, session: null, quota: completed.quota }
  }

  const offered = lastOffered(ctx)
  if (!offered) throw new Error('nothing was offered recently, pass an itemId')

  if (offered.kind === 'session') {
    const session = learningRepo.completeTopicSession(ctx.db, offered.session.id, at)
    systemRepo.logActivity(ctx.db, {
      ts: at,
      type: 'learning_done',
      ref: `session:${offered.session.id}`,
      detail: JSON.stringify({
        topicId: offered.session.topicId,
        topic: learningRepo.getTopic(ctx.db, offered.session.topicId)?.name ?? null,
        format: offered.session.format
      })
    })
    const quota = quotaRepo.autoLogQuotaByKind(ctx.db, 'learn_items', at, `session:${offered.session.id}`)
    bumpLearnRotation(ctx.db)
    return { item: null, session, quota }
  }

  const completed = completeItem(ctx, offered.item, at)
  return { item: completed.item, session: null, quota: completed.quota }
}

export function skipItem(ctx: ToolContext, raw: unknown): { item: LearningItem } {
  const args = skipItemSchema.parse(raw)
  const { at } = clock(ctx)

  let itemId = args.itemId
  if (itemId === undefined) {
    const offered = lastOffered(ctx)
    if (!offered || offered.kind !== 'item') {
      throw new Error('nothing to skip, pass an itemId')
    }
    itemId = offered.item.id
  }

  const item = learningRepo.recordItemSkip(ctx.db, itemId, args.reason ?? null, at)
  if (!item) throw new Error(`no learning item with id ${itemId}`)
  bumpLearnRotation(ctx.db)
  return { item }
}

type AddTrackResult = {
  track: learningRepo.LearningTrackRow | null
  itemCount: number
  imported: boolean
  preview?: { name: string; modules: number; items: number; text: string }
  message?: string
}

/**
 * A pasted list is saved straight away. A link becomes an editable preview first (PRD 10.1): the
 * panel shows it, Het edits, and saving it creates the track. Without network access a link is
 * stored as the track source with no items, as in M3.
 */
export function addLearningTrack(ctx: ToolContext, raw: unknown): AddTrackResult | Promise<AddTrackResult> {
  const args = addLearningTrackSchema.parse(raw)
  const value = args.sourceUrlOrList.trim()
  const options = { weight: args.weight, targetPerWeek: args.targetPerWeek ?? null, requireProject: args.requireProject }

  if (/^https?:\/\//i.test(value)) {
    const fetchText = ctx.fetchText
    if (!fetchText) {
      const { at } = clock(ctx)
      const track = learningRepo.createTrack(
        ctx.db,
        { name: args.name, kind: args.kind, sourceUrl: value, ...options, targetPerWeek: options.targetPerWeek },
        at
      )
      return { track, itemCount: 0, imported: false }
    }
    return previewFromInput({ input: value, kind: args.kind, name: args.name }, fetchText).then((preview) => {
      const text = previewToText(preview)
      setPendingTrack(ctx.db, { preview, options })
      return {
        track: null,
        itemCount: 0,
        imported: false,
        preview: { name: preview.name, modules: preview.modules.length, items: previewItemCount(preview), text },
        message: 'Preview ready in the Learn tab. Nothing is saved until Het checks and saves it.'
      }
    })
  }

  const saved = saveTrack(ctx.db, ctx.now, { name: args.name, kind: args.kind, sourceUrl: null, text: value, options })
  return { track: saved.track, itemCount: saved.itemCount, imported: true }
}

export function setTrack(ctx: ToolContext, raw: unknown): learningRepo.LearningTrackRow {
  const args = setTrackSchema.parse(raw)
  if (!learningRepo.getTrack(ctx.db, args.trackId)) throw new Error(`no track with id ${args.trackId}`)
  const updated = learningRepo.updateTrack(ctx.db, args.trackId, {
    ...(args.active === undefined ? {} : { active: args.active }),
    ...(args.weight === undefined ? {} : { weight: args.weight }),
    ...(args.targetPerWeek === undefined ? {} : { targetPerWeek: args.targetPerWeek }),
    ...(args.requireProject === undefined ? {} : { requireProject: args.requireProject })
  })
  if (!updated) throw new Error(`no track with id ${args.trackId}`)
  return updated
}

export function addTopic(ctx: ToolContext, raw: unknown): Topic {
  const args = addTopicSchema.parse(raw)
  const { at } = clock(ctx)
  return learningRepo.createTopic(ctx.db, { name: args.name, why: args.why ?? null }, at)
}

export function setTopic(ctx: ToolContext, raw: unknown): Topic {
  const args = setTopicSchema.parse(raw)
  if (!learningRepo.getTopic(ctx.db, args.topicId)) throw new Error(`no topic with id ${args.topicId}`)
  const updated = learningRepo.updateTopic(ctx.db, args.topicId, {
    ...(args.active === undefined ? {} : { active: args.active }),
    ...(args.weight === undefined ? {} : { weight: args.weight }),
    ...(args.level === undefined ? {} : { level: args.level })
  })
  if (!updated) throw new Error(`no topic with id ${args.topicId}`)
  return updated
}

export function getFastLearnPlan(
  ctx: ToolContext,
  raw: unknown
): ReturnType<typeof chooseFormat> & { sessionId: number; canOfferLongVideo: boolean }
{
  const args = getFastLearnPlanSchema.parse(raw)
  const { at } = clock(ctx)
  const topic = requireTopic(ctx.db, args.topic)
  const snapshot = snapshotFor(ctx)

  const context: FormatContext = {
    settings: snapshot.settings,
    longVideosThisWeek: snapshot.learning.longVideosThisWeek,
    availableMinutes: snapshot.availableMinutes,
    localHour: snapshot.localHour,
    lastSession: learningRepo.lastSessionForTopic(ctx.db, topic.id),
    growItems: snapshot.learning.growItems
  }
  const plan = chooseFormat(topic, context)

  // Recording the offer is what lets complete_learning_session default to it, and what feeds
  // "learn then use" next time. Offered sessions do not count as done work.
  const session = learningRepo.createTopicSession(
    ctx.db,
    { topicId: topic.id, format: plan.format, link: plan.link, estMinutes: plan.estMinutes },
    at
  )
  bumpLearnRotation(ctx.db)

  return {
    ...plan,
    sessionId: session.id,
    canOfferLongVideo: canOfferLongVideo(snapshot.learning.longVideosThisWeek, snapshot.settings)
  }
}

export function completeLearningSession(
  ctx: ToolContext,
  raw: unknown
): { session: TopicSession; quota: Quota | null }
{
  const args = completeLearningSessionSchema.parse(raw)
  const { at } = clock(ctx)

  let session = args.sessionId === undefined ? null : learningRepo.getTopicSession(ctx.db, args.sessionId)
  if (args.sessionId !== undefined && !session) throw new Error(`no session with id ${args.sessionId}`)

  if (!session) {
    const offered = lastOffered(ctx)
    if (!offered) throw new Error('no session was offered recently, pass a sessionId')
    if (offered.kind === 'session') session = offered.session
    else throw new Error('the last thing offered was a track item, use mark_item_done')
  }

  const done = learningRepo.completeTopicSession(ctx.db, session.id, at, args.outputNote ?? null)
  systemRepo.logActivity(ctx.db, {
    ts: at,
    type: 'learning_done',
    ref: `session:${session.id}`,
    detail: JSON.stringify({
      topicId: session.topicId,
      topic: learningRepo.getTopic(ctx.db, session.topicId)?.name ?? null,
      format: session.format,
      outputNote: args.outputNote ?? null
    })
  })
  const quota = quotaRepo.autoLogQuotaByKind(ctx.db, 'learn_items', at, `session:${session.id}`)
  bumpLearnRotation(ctx.db)
  return { session: done ?? session, quota }
}

export function getLearningQueue(
  ctx: ToolContext,
  raw: unknown
): { bucket: string; items: { id: number; title: string; estMinutes: number | null; url: string | null }[] }
{
  const args = getLearningQueueSchema.parse(raw)

  if (args.bucket === 'chill') {
    return {
      bucket: 'chill',
      items: contentRepo
        .listWatchlist(ctx.db)
        .filter((item) => item.status !== 'done')
        .slice(0, args.limit)
        .map((item) => ({ id: item.id, title: item.title, estMinutes: null, url: null }))
    }
  }

  const items = learningRepo.listItems(ctx.db, { bucket: args.bucket, status: 'queued', limit: args.limit })
  return {
    bucket: args.bucket,
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      estMinutes: item.estMinutes,
      url: item.url
    }))
  }
}

type AddSourceResult = { source: contentRepo.ContentSource; added: number; error?: string }

/**
 * Stores a Grow or Chill source. With network access a YouTube link or handle is resolved to its
 * feed (PRD 10.2) and a podcast feed is checked, then the first fetch runs right away.
 */
export function addContentSource(
  ctx: ToolContext,
  raw: unknown
): contentRepo.ContentSource | Promise<AddSourceResult> {
  const args = addContentSourceSchema.parse(raw)
  const value = args.urlOrHandle.trim()
  const bucket = args.bucket === 'chill' ? 'chill' : 'grow'
  const fetchText = ctx.fetchText

  if (!fetchText || args.type === 'manual') {
    const isUrl = /^https?:\/\//i.test(value)
    return contentRepo.createSource(ctx.db, { type: args.type, name: args.name ?? value, feedUrl: isUrl ? value : null, bucket })
  }

  return (async () => {
    let type: contentRepo.ContentSourceType
    let feedUrl = value
    let name = args.name ?? null
    if (classifyYoutube(value)) {
      const resolved = await resolveYoutube(value, fetchText)
      type = resolved.type
      feedUrl = resolved.feedUrl
      name = name ?? resolved.name
    } else {
      const response = await fetchText(value)
      const feed = response.ok ? parseFeed(response.text) : { title: null, items: [] }
      if (feed.items.length === 0) throw new Error(`no feed found at ${value}, paste the RSS link of the podcast`)
      type = 'podcast_rss'
      name = name ?? feed.title
    }

    const existing = contentRepo.findSourceByFeedUrl(ctx.db, feedUrl)
    if (existing) return { source: existing, added: 0 }
    const source = contentRepo.createSource(ctx.db, { type, name: name ?? value, feedUrl, bucket })
    if (bucket === 'chill') return { source, added: 0 }
    const sync = await syncSource(ctx.db, source, fetchText, ctx.now)
    const fresh = contentRepo.getSource(ctx.db, source.id) ?? source
    return sync.error ? { source: fresh, added: sync.added, error: sync.error } : { source: fresh, added: sync.added }
  })()
}

/** "that one was 50 minutes" (PRD 10.2, P6). Defaults to the item in progress, else the last finished one. */
export function setItemMinutes(ctx: ToolContext, raw: unknown): { item: LearningItem } {
  const args = setItemMinutesSchema.parse(raw)
  const target =
    args.itemId !== undefined
      ? learningRepo.getLearningItem(ctx.db, args.itemId)
      : (learningRepo.listItems(ctx.db, { status: 'doing', limit: 1 })[0] ?? learningRepo.lastDoneItem(ctx.db))
  if (!target) throw new Error(args.itemId !== undefined ? `no learning item with id ${args.itemId}` : 'no recent item, pass an itemId')
  const item = learningRepo.setItemEstMinutes(ctx.db, target.id, args.minutes)
  return { item: item ?? target }
}

export function addWatchlistItem(ctx: ToolContext, raw: unknown): WatchItem {
  const args = addWatchlistItemSchema.parse(raw)
  return contentRepo.createWatchItem(ctx.db, { title: args.title, kind: args.kind })
}

export function logQuota(
  ctx: ToolContext,
  raw: unknown
): { quota: Quota; status: ReturnType<typeof computeQuotaStatus> }
{
  const args = logQuotaSchema.parse(raw)
  const { at } = clock(ctx)
  const quota = requireQuota(ctx.db, args.quotaId, args.name)
  quotaRepo.logQuota(ctx.db, quota.id, at, args.note ?? null)
  systemRepo.logActivity(ctx.db, {
    ts: at,
    type: 'quota_logged',
    ref: String(quota.id),
    detail: JSON.stringify({ name: quota.name, kind: quota.kind, auto: false })
  })
  return { quota, status: quotaStatusFor(ctx, quota) }
}

function quotaStatusFor(ctx: ToolContext, quota: Quota): ReturnType<typeof computeQuotaStatus> {
  const { timeZone } = clock(ctx)
  const weekStart = toZonedIso(startOfWeek(ctx.now, timeZone), timeZone)
  const nowIso = toZonedIso(ctx.now, timeZone)
  const done = quotaRepo.countQuotaThisWeek(ctx.db, quota.id, weekStart, nowIso)
  return computeQuotaStatus(quota, done, ctx.now, timeZone)
}

export function getQuotaStatus(ctx: ToolContext, raw: unknown): ReturnType<typeof computeQuotaStatus>[] {
  getQuotaStatusSchema.parse(raw)
  return quotaRepo.listQuotas(ctx.db, { activeOnly: true }).map((quota) => quotaStatusFor(ctx, quota))
}

export function snoozeNudges(ctx: ToolContext, raw: unknown): { snoozeUntil: string } {
  const args = snoozeNudgesSchema.parse(raw)
  const { timeZone } = clock(ctx)
  const snoozeUntil = addMinutesIso(ctx.now, args.minutes, timeZone)
  setSetting(ctx.db, RUNTIME_KEYS.snoozeUntil, snoozeUntil)
  return { snoozeUntil }
}

/**
 * Build-in-public drafts (PRD 11). Facts come only from the activity log and Het's note; thin facts
 * return one question instead of a draft. Never posts anything.
 */
export function draftPost(ctx: ToolContext, raw: unknown): Promise<DraftResult> {
  const args = draftPostSchema.parse(raw)
  return draftPosts({
    db: ctx.db,
    now: ctx.now,
    provider: ctx.provider ?? null,
    platform: args.platform,
    activityIds: args.activityIds,
    userNotes: args.userNotes ?? null
  })
}

export function saveProfileFact(ctx: ToolContext, raw: unknown): systemRepo.ProfileFact {
  const args = saveProfileFactSchema.parse(raw)
  const { at } = clock(ctx)
  return systemRepo.saveProfileFact(ctx.db, args.key, args.value, at)
}

export function addGoal(ctx: ToolContext, raw: unknown): taskRepo.Goal {
  const args = addGoalSchema.parse(raw)
  const { at } = clock(ctx)
  return taskRepo.createGoal(ctx.db, { title: args.title, horizon: args.horizon, why: args.why ?? null }, at)
}

// --- registry -------------------------------------------------------------

export const TOOL_NAMES = [
  'get_today_snapshot',
  'suggest_next',
  'add_task',
  'update_task',
  'complete_task',
  'list_tasks',
  'set_mode',
  'set_available_minutes',
  'mark_item_done',
  'skip_item',
  'add_learning_track',
  'set_track',
  'add_topic',
  'set_topic',
  'get_fast_learn_plan',
  'complete_learning_session',
  'get_learning_queue',
  'add_content_source',
  'add_watchlist_item',
  'log_quota',
  'get_quota_status',
  'snooze_nudges',
  'draft_post',
  'save_profile_fact',
  'add_goal',
  'set_item_minutes'
] as const

export type ToolName = (typeof TOOL_NAMES)[number]

export type ToolDescriptor = {
  name: ToolName
  description: string
  schema: z.ZodType
  // A tool returns its result, or a promise of it for the ones that touch the network or the model.
  run: (ctx: ToolContext, args: unknown) => unknown
}

export const TOOLS: Record<ToolName, ToolDescriptor> = {
  get_today_snapshot: {
    name: 'get_today_snapshot',
    description: 'The full snapshot the decision engine works from.',
    schema: getTodaySnapshotSchema,
    run: getTodaySnapshot
  },
  suggest_next: {
    name: 'suggest_next',
    description: 'Run the decision chain and return the next Suggestion.',
    schema: suggestNextSchema,
    run: suggestNext
  },
  add_task: {
    name: 'add_task',
    description: 'Add a task. Relative dates like "tonight" are parsed in code.',
    schema: addTaskSchema,
    run: addTask
  },
  update_task: {
    name: 'update_task',
    description: 'Change fields on an existing task.',
    schema: updateTaskSchema,
    run: updateTask
  },
  complete_task: {
    name: 'complete_task',
    description: 'Mark a task done. Also logs activity and may credit a quota.',
    schema: completeTaskSchema,
    run: completeTask
  },
  list_tasks: {
    name: 'list_tasks',
    description: 'List tasks, optionally filtered. Use this before acting on a task name.',
    schema: listTasksSchema,
    run: listTasks
  },
  set_mode: {
    name: 'set_mode',
    description: 'Switch mode, optionally for a fixed number of minutes.',
    schema: setModeSchema,
    run: setMode
  },
  set_available_minutes: {
    name: 'set_available_minutes',
    description: 'Declare how much time is free right now. Expires on its own.',
    schema: setAvailableMinutesSchema,
    run: setAvailableMinutes
  },
  mark_item_done: {
    name: 'mark_item_done',
    description: 'Finish the item that was last offered, or a specific one.',
    schema: markItemDoneSchema,
    run: markItemDone
  },
  skip_item: {
    name: 'skip_item',
    description: 'Skip an item. Two skips inside a week down-rank it for three days.',
    schema: skipItemSchema,
    run: skipItem
  },
  add_learning_track: {
    name: 'add_learning_track',
    description: 'Add a track from a pasted list (saved now) or a playlist or roadmap link (preview first, Het saves it).',
    schema: addLearningTrackSchema,
    run: addLearningTrack
  },
  set_track: {
    name: 'set_track',
    description: 'Change a track: active, weight, weekly target or the project gate.',
    schema: setTrackSchema,
    run: setTrack
  },
  add_topic: {
    name: 'add_topic',
    description: 'Add a loose subject to learn, like MCP or evals.',
    schema: addTopicSchema,
    run: addTopic
  },
  set_topic: {
    name: 'set_topic',
    description: 'Change a topic: active, weight or level.',
    schema: setTopicSchema,
    run: setTopic
  },
  get_fast_learn_plan: {
    name: 'get_fast_learn_plan',
    description: 'Pick a fast-learn format for a topic and return the plan. Links are never invented.',
    schema: getFastLearnPlanSchema,
    run: getFastLearnPlan
  },
  complete_learning_session: {
    name: 'complete_learning_session',
    description: 'Finish the session that was last offered, with an optional output note.',
    schema: completeLearningSessionSchema,
    run: completeLearningSession
  },
  get_learning_queue: {
    name: 'get_learning_queue',
    description: 'What is next in a track, in Grow, or in Chill.',
    schema: getLearningQueueSchema,
    run: getLearningQueue
  },
  add_content_source: {
    name: 'add_content_source',
    description: 'Follow a YouTube channel, playlist or podcast feed. Resolves the feed and fetches new items.',
    schema: addContentSourceSchema,
    run: addContentSource
  },
  add_watchlist_item: {
    name: 'add_watchlist_item',
    description: 'Add a series or film for the Chill bucket.',
    schema: addWatchlistItemSchema,
    run: addWatchlistItem
  },
  log_quota: {
    name: 'log_quota',
    description: 'Log one unit against a weekly quota.',
    schema: logQuotaSchema,
    run: logQuota
  },
  get_quota_status: {
    name: 'get_quota_status',
    description: 'Every active quota with progress and whether it is behind.',
    schema: getQuotaStatusSchema,
    run: getQuotaStatus
  },
  snooze_nudges: {
    name: 'snooze_nudges',
    description: 'Silence nudges for a while.',
    schema: snoozeNudgesSchema,
    run: snoozeNudges
  },
  draft_post: {
    name: 'draft_post',
    description: 'Draft X or LinkedIn posts from logged activity only. May return one question when facts are thin.',
    schema: draftPostSchema,
    run: draftPost
  },
  save_profile_fact: {
    name: 'save_profile_fact',
    description: 'Remember a fact only when it was stated.',
    schema: saveProfileFactSchema,
    run: saveProfileFact
  },
  add_goal: {
    name: 'add_goal',
    description: 'Add a goal with a horizon.',
    schema: addGoalSchema,
    run: addGoal
  },
  set_item_minutes: {
    name: 'set_item_minutes',
    description: 'Correct how long a learning item takes, as in "that one was 50 minutes". Defaults to the latest item.',
    schema: setItemMinutesSchema,
    run: setItemMinutes
  }
}

export function callTool(name: string, args: unknown, ctx: ToolContext): unknown {
  const tool = TOOLS[name as ToolName]
  if (!tool) throw new Error(`unknown tool: ${name}`)
  return tool.run(ctx, args)
}

/** Schemas for the LLM. Kept here so there is one source of truth for tool shapes. */
export function toolSchemas(): { name: ToolName; description: string; schema: z.ZodType }[] {
  return TOOL_NAMES.map((name) => ({
    name,
    description: TOOLS[name].description,
    schema: TOOLS[name].schema
  }))
}


