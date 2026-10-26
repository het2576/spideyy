// First-launch interview (PRD 12). One question at a time, text or voice; every answer is parsed
// in code and saved immediately. The model is only used for one optional thing: proposing 3 to 5
// topic ideas from the goals when Het skips the topics question, and those are never saved unless
// he accepts them.

import { toZonedIso } from '../core/dates'
import { DEFAULT_DAY_PROFILE, type DayProfile } from '../core/schedule'
import { previewFromInput, previewItemCount } from '../content/track-import'
import { classifyYoutube } from '../content/youtube-resolve'
import * as contentRepo from '../db/repos/content'
import * as learningRepo from '../db/repos/learning'
import * as quotaRepo from '../db/repos/quotas'
import * as systemRepo from '../db/repos/system'
import * as taskRepo from '../db/repos/tasks'
import { readSettings, setSetting } from '../db/settings'
import type { DB } from '../db/types'
import { withTimeout } from './llm/util'
import { setPendingTrack } from './tracks'
import { callTool, type ToolContext } from './tools'

export type OnboardingStepId = 'goals' | 'role' | 'topics' | 'sources' | 'track' | 'watchlist' | 'schedule'

export const ONBOARDING_STEPS: { id: OnboardingStepId; question: string; placeholder: string; optional?: boolean }[] = [
  { id: 'goals', question: 'What are your top goals for the next 3 months?', placeholder: 'One per line' },
  { id: 'role', question: 'What kind of role are you hunting for, and where?', placeholder: 'Remote AI engineer intern' },
  {
    id: 'topics',
    question: 'Which topics do you want to learn right now? Say a few, like MCP or evals, or skip and I will suggest some from your goals.',
    placeholder: 'MCP, evals, RAG'
  },
  {
    id: 'sources',
    question: 'Which YouTube channels, playlists or podcasts do you follow for tech and self-improvement? Paste links. Skip if you do not want any yet.',
    placeholder: '@channel or a link, one per line'
  },
  {
    id: 'track',
    question: 'Are you working through any specific course or roadmap right now? Paste a link or list, or skip.',
    placeholder: 'A playlist link, a roadmap page, or one item per line',
    optional: true
  },
  { id: 'watchlist', question: 'Which series are you watching or want to watch?', placeholder: 'Severance, Dark' },
  {
    id: 'schedule',
    question: 'Roughly when are you in college, and when do you usually sleep?',
    placeholder: 'College 9 to 5 on weekdays, sleep around 2:30 to 8'
  }
]

export type StepResult = { saved: string[]; notes: string[]; topicSuggestions?: string[]; trackPreview?: { items: number } }

export function isSkip(answer: string): boolean {
  return /^\s*(skip|no|none|nothing|nah|nope|later|not now|-)?\s*[.!]?\s*$/i.test(answer)
}

function splitList(text: string, alsoAnd = false): string[] {
  const separators = alsoAnd ? /[\n,;]|\s+and\s+/i : /[\n;]/
  return text
    .split(separators)
    .map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((part) => part !== '')
}

const DEFAULT_QUOTAS = [
  { name: 'Post on X or LinkedIn', kind: 'post' as const, targetPerWeek: 3 },
  { name: 'Cold outreach messages', kind: 'outreach' as const, targetPerWeek: 5 },
  { name: 'Learning sessions', kind: 'learn_items' as const, targetPerWeek: 4 },
  { name: 'Ship or update a project', kind: 'project_ship' as const, targetPerWeek: 1 }
]

// --- schedule ------------------------------------------------------------------

type TimeRole = 'class_start' | 'class_end' | 'sleep_start' | 'sleep_end'

/** Hours without am or pm, read the way people say them for each role. */
function toClock(hourText: string, minuteText: string | undefined, meridiem: string | undefined, role: TimeRole): string | null {
  let hour = Number(hourText)
  const minute = Number(minuteText ?? 0)
  if (hour > 23 || minute > 59) return null
  if (meridiem === 'pm' && hour < 12) hour += 12
  else if (meridiem === 'am' && hour === 12) hour = 0
  else if (!meridiem) {
    if (role === 'class_start' && hour >= 1 && hour <= 6) hour += 12
    if (role === 'class_end' && hour >= 1 && hour <= 8) hour += 12
    if (role === 'sleep_start' && hour >= 9 && hour <= 11) hour += 12
    if (role === 'sleep_start' && hour === 12) hour = 0
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(am|pm)?`
const RANGE = new RegExp(`${TIME}\\s*(?:to|-|till|until)\\s*${TIME}`)
const DAY_INDEX: Record<string, number> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 }

function parseDays(clause: string): number[] | null {
  if (/week\s?days/.test(clause)) return [1, 2, 3, 4, 5]
  if (/every\s?day|daily/.test(clause)) return [1, 2, 3, 4, 5, 6, 7]
  const range = clause.match(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*(?:to|-)\s*(mon|tue|wed|thu|fri|sat|sun)[a-z]*/)
  if (!range) return null
  const from = DAY_INDEX[range[1]]
  const to = DAY_INDEX[range[2]]
  return from <= to ? Array.from({ length: to - from + 1 }, (_, index) => from + index) : null
}

export type ScheduleAnswer = Partial<DayProfile & { sleepStart: string; sleepEnd: string }>

export function parseScheduleAnswer(text: string): ScheduleAnswer {
  const out: ScheduleAnswer = {}
  for (const clause of text.toLowerCase().split(/[,.;]|\s+and\s+/)) {
    if (/college|class|uni|school|lecture/.test(clause)) {
      const range = clause.match(RANGE)
      if (range) {
        out.classStart = toClock(range[1], range[2], range[3], 'class_start') ?? undefined
        out.classEnd = toClock(range[4], range[5], range[6], 'class_end') ?? undefined
      } else {
        const end = clause.match(new RegExp(`(?:till|until|to|upto)\\s*${TIME}`))
        if (end) {
          out.classStart = DEFAULT_DAY_PROFILE.classStart
          out.classEnd = toClock(end[1], end[2], end[3], 'class_end') ?? undefined
        }
      }
      const days = parseDays(clause)
      if (days) out.classDays = days
      continue
    }
    if (/sleep|bed/.test(clause)) {
      const range = clause.match(RANGE)
      if (range) {
        out.sleepStart = toClock(range[1], range[2], range[3], 'sleep_start') ?? undefined
        out.sleepEnd = toClock(range[4], range[5], range[6], 'sleep_end') ?? undefined
      } else {
        const at = clause.match(new RegExp(TIME))
        if (at) out.sleepStart = toClock(at[1], at[2], at[3], 'sleep_start') ?? undefined
      }
      continue
    }
    if (/wake|get up|up at/.test(clause)) {
      const at = clause.match(new RegExp(TIME))
      if (at) out.sleepEnd = toClock(at[1], at[2], at[3], 'sleep_end') ?? undefined
    }
  }
  for (const key of Object.keys(out) as (keyof ScheduleAnswer)[]) if (out[key] === undefined) delete out[key]
  return out
}

/** Soft defaults for the mode guess (PRD 5.3), never a schedule. */
export function dayProfile(db: DB): DayProfile {
  const read = (key: string): string | null => systemRepo.getProfileFact(db, key)?.value ?? null
  let classDays = DEFAULT_DAY_PROFILE.classDays
  try {
    const parsed = JSON.parse(read('class_days') ?? 'null') as unknown
    if (Array.isArray(parsed) && parsed.every((day) => typeof day === 'number')) classDays = parsed as number[]
  } catch {
    // keep the default
  }
  return {
    classDays,
    classStart: read('class_start') ?? DEFAULT_DAY_PROFILE.classStart,
    classEnd: read('class_end') ?? DEFAULT_DAY_PROFILE.classEnd
  }
}

// --- steps ---------------------------------------------------------------------

async function suggestTopics(ctx: ToolContext): Promise<string[]> {
  const goals = systemRepo.getProfileFact(ctx.db, 'top_goals')?.value ?? ''
  if (!ctx.provider || goals.trim() === '') return []
  try {
    const result = await withTimeout(
      ctx.provider.chat({
        system:
          'Suggest 3 to 5 short learning topic names (one to three words each) that serve these goals. Output a JSON array of strings only.',
        messages: [{ role: 'user', content: `Goals:\n${goals}` }],
        maxTokens: 120
      }),
      8000,
      'topics'
    )
    const match = (result.text ?? '').match(/\[[\s\S]*\]/)
    const parsed = match ? (JSON.parse(match[0]) as unknown) : []
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '' && item.length <= 40).slice(0, 5)
      : []
  } catch {
    return []
  }
}

export async function answerStep(ctx: ToolContext, step: OnboardingStepId, answer: string): Promise<StepResult> {
  const { db } = ctx
  const at = toZonedIso(ctx.now, readSettings(db).timeZone)
  const text = answer.trim()

  if (isSkip(text)) {
    if (step !== 'topics') return { saved: [], notes: [] }
    const topicSuggestions = await suggestTopics(ctx)
    return topicSuggestions.length > 0
      ? { saved: [], notes: [], topicSuggestions }
      : { saved: [], notes: ['No topics yet. Say "I want to learn MCP" any time.'] }
  }

  switch (step) {
    case 'goals': {
      const goals = splitList(text)
      for (const title of goals) taskRepo.createGoal(db, { title, horizon: 'quarter', why: null }, at)
      systemRepo.saveProfileFact(db, 'top_goals', text, at)
      return { saved: [`${goals.length} goal${goals.length === 1 ? '' : 's'}`], notes: [] }
    }
    case 'role': {
      systemRepo.saveProfileFact(db, 'target_role', text, at)
      if (/remote/i.test(text)) systemRepo.saveProfileFact(db, 'remote_preference', 'remote', at)
      return { saved: ['target role'], notes: [] }
    }
    case 'topics': {
      const names = splitList(text, true)
      for (const name of names) learningRepo.createTopic(db, { name, why: null }, at)
      return { saved: [`${names.length} topic${names.length === 1 ? '' : 's'}`], notes: [] }
    }
    case 'sources': {
      const notes: string[] = []
      let added = 0
      for (const token of text.split(/[\s,]+/).filter((part) => part !== '')) {
        try {
          await callTool(
            'add_content_source',
            { type: classifyYoutube(token) ? 'youtube_channel' : 'podcast_rss', urlOrHandle: token, bucket: 'grow' },
            ctx
          )
          added += 1
        } catch (error) {
          notes.push(`Could not add ${token}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return { saved: added > 0 ? [`${added} source${added === 1 ? '' : 's'}`] : [], notes }
    }
    case 'track': {
      const isUrl = /^https?:\/\//i.test(text)
      const kind = isUrl ? (classifyYoutube(text)?.kind === 'playlist' ? 'playlist' : 'roadmap') : 'course'
      if (isUrl && !ctx.fetchText) return { saved: [], notes: ['No network right now. Add the track later from the Learn tab.'] }
      const preview = await previewFromInput({ input: text, kind, ...(isUrl ? {} : { name: 'My course' }) }, ctx.fetchText ?? (async () => ({ ok: false, status: 0, text: '' })))
      setPendingTrack(db, { preview, options: {} })
      return { saved: [], notes: ['Check the preview in the Learn tab, then save it.'], trackPreview: { items: previewItemCount(preview) } }
    }
    case 'watchlist': {
      const items = splitList(text.replace(/,/g, '\n'))
      for (const raw of items) {
        const movie = /\((movie|film)\)/i.test(raw)
        const title = raw.replace(/\((movie|film|series|show)\)/gi, '').trim()
        if (title) contentRepo.createWatchItem(db, { title, kind: movie ? 'movie' : 'series' })
      }
      return { saved: [`${items.length} on the watchlist`], notes: [] }
    }
    case 'schedule': {
      const parsed = parseScheduleAnswer(text)
      systemRepo.saveProfileFact(db, 'schedule_note', text, at)
      if (parsed.classDays) systemRepo.saveProfileFact(db, 'class_days', JSON.stringify(parsed.classDays), at)
      if (parsed.classStart) systemRepo.saveProfileFact(db, 'class_start', parsed.classStart, at)
      if (parsed.classEnd) systemRepo.saveProfileFact(db, 'class_end', parsed.classEnd, at)
      if (parsed.sleepStart) setSetting(db, 'sleep_start', parsed.sleepStart)
      if (parsed.sleepEnd) setSetting(db, 'sleep_end', parsed.sleepEnd)
      const understood = Object.keys(parsed).length > 0
      return {
        saved: understood ? ['schedule hints'] : [],
        notes: understood ? [] : ['I kept your note but could not read times from it. Set them in Settings any time.']
      }
    }
  }
}

export function isOnboarded(db: DB): boolean {
  return systemRepo.getProfileFact(db, 'onboarded_at') !== null
}

export type OnboardingSummary = { goals: number; topics: number; sources: number; tracks: number; watchlist: number; quotas: number }

export function onboardingSummary(db: DB): OnboardingSummary {
  return {
    goals: taskRepo.listGoals(db).length,
    topics: learningRepo.listTopics(db).length,
    sources: contentRepo.listSources(db).length,
    tracks: learningRepo.listTracks(db).length,
    watchlist: contentRepo.listWatchlist(db).length,
    quotas: quotaRepo.listQuotas(db).length
  }
}

/** Default quotas (editable, created once), then the one-screen summary. Re-runnable. */
export function finishOnboarding(db: DB, now: Date): OnboardingSummary {
  const at = toZonedIso(now, readSettings(db).timeZone)
  if (quotaRepo.listQuotas(db).length === 0) {
    for (const quota of DEFAULT_QUOTAS) quotaRepo.createQuota(db, quota)
  }
  systemRepo.saveProfileFact(db, 'onboarded_at', at, at)
  return onboardingSummary(db)
}
