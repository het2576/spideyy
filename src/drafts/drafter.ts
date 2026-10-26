// Build-in-public drafter (PRD 11). Turns real, logged work into posts so posting is a 20 second
// approval. Never auto-posts.
//
// Flow:
//   1. Facts come only from activity_log rows (last 24 hours by default) and Het's optional note.
//   2. Too thin: ask "what was the one thing you figured out?" and write nothing.
//   3. The model writes variants with draft.md (X: 2, LinkedIn: 1).
//   4. Code checks them: X over 280 gets one re-ask, then a safe truncate; any variant that names a
//      number or proper noun missing from the facts is dropped.
//   5. No model, or nothing survived: a plain template built from the same facts.

import type { LLMProvider } from '../agent/llm/types'
import { withTimeout } from '../agent/llm/util'
import { loadPrompt, renderPrompt } from '../agent/prompts'
import { sanitizeReply } from '../agent/sanitize'
import { toZonedIso } from '../core/dates'
import { X_LIMIT, buildFacts, charCount, isThin, parseDraftVariants, safeTruncate, unsupportedDetails, type FactRow } from '../core/drafts'
import { autoLogQuotaByKind } from '../db/repos/quotas'
import * as learningRepo from '../db/repos/learning'
import * as systemRepo from '../db/repos/system'
import { readSettings } from '../db/settings'
import type { DB } from '../db/types'

export type Platform = 'x' | 'linkedin'

export const THIN_QUESTION = 'What was the one thing you figured out?'
const DRAFT_TIMEOUT_MS = 15000
const WINDOW_MS = 24 * 60 * 60 * 1000

export type DraftResult =
  | { kind: 'question'; question: string }
  | { kind: 'drafts'; drafts: systemRepo.DraftRow[]; usedLLM: boolean; facts: string }

/** Learning sessions log a topic id, not a name. Give the drafter the name it can actually use. */
function enrich(db: DB, row: systemRepo.ActivityRow): FactRow {
  if (row.type !== 'learning_done' || !row.detail) return row
  try {
    const detail = JSON.parse(row.detail) as { title?: string; topic?: string; topicId?: number }
    if (detail.title || detail.topic || typeof detail.topicId !== 'number') return row
    const topic = learningRepo.getTopic(db, detail.topicId)
    return topic ? { ...row, detail: JSON.stringify({ ...detail, topic: topic.name }) } : row
  } catch {
    return row
  }
}

export function factRows(db: DB, now: Date, activityIds?: number[]): systemRepo.ActivityRow[] {
  if (activityIds && activityIds.length > 0) {
    return activityIds.map((id) => systemRepo.getActivity(db, id)).filter((row): row is systemRepo.ActivityRow => row !== null)
  }
  const since = toZonedIso(new Date(now.getTime() - WINDOW_MS), readSettings(db).timeZone)
  return systemRepo.listActivity(db, { since, limit: 30 })
}

function templateDraft(facts: string, platform: Platform): string {
  const lines = facts
    .split('\n')
    .map((line) => line.replace(/^(Finished|Learned|Project update|What I built or noted|My note):\s*/, ''))
    .filter((line) => line.trim() !== '')
  if (platform === 'x') return safeTruncate(`today:\n${lines.map((line) => `- ${line}`).join('\n')}`, X_LIMIT)
  return ['what i worked on today:', ...lines, 'building in public, one small step at a time.'].join('\n')
}

async function askModel(provider: LLMProvider, platform: Platform, facts: string, extra: string): Promise<string[]> {
  const system = renderPrompt(loadPrompt('draft'), { platform: platform === 'x' ? 'X' : 'LinkedIn', facts })
  const count = platform === 'x' ? 2 : 1
  const shape = platform === 'x' ? '' : ' Use 4 to 7 short lines.'
  const result = await withTimeout(
    provider.chat({
      system,
      messages: [{ role: 'user', content: `Write ${count} variant${count === 1 ? '' : 's'}.${shape}${extra}` }],
      maxTokens: 700
    }),
    DRAFT_TIMEOUT_MS,
    'draft'
  )
  return parseDraftVariants(result.text ?? '').map(sanitizeReply)
}

/** Model variants that pass the length and fact checks, after at most one re-ask for length. */
async function modelVariants(provider: LLMProvider, platform: Platform, facts: string): Promise<string[]> {
  let variants = await askModel(provider, platform, facts, '')
  if (platform === 'x' && variants.some((text) => charCount(text) > X_LIMIT)) {
    const lengths = variants.map((text) => charCount(text)).join(', ')
    const retry = await askModel(provider, platform, facts, ` Your last answer had ${lengths} characters. Every variant must be ${X_LIMIT} or fewer.`).catch(
      () => variants
    )
    variants = (retry.length > 0 ? retry : variants).map((text) => safeTruncate(text, X_LIMIT))
  }
  return variants.filter((text) => text !== '' && unsupportedDetails(text, facts).length === 0)
}

export async function draftPosts(input: {
  db: DB
  now: Date
  provider: LLMProvider | null
  platform: Platform
  activityIds?: number[]
  userNotes?: string | null
}): Promise<DraftResult> {
  const { db, now, platform } = input
  const rows = factRows(db, now, input.activityIds)
  const facts = buildFacts(rows.map((row) => enrich(db, row)), input.userNotes ?? null)
  if (isThin(facts)) return { kind: 'question', question: THIN_QUESTION }

  let texts: string[] = []
  let usedLLM = false
  if (input.provider) {
    try {
      texts = await modelVariants(input.provider, platform, facts)
      usedLLM = texts.length > 0
    } catch {
      texts = []
    }
  }
  if (texts.length === 0) texts = [templateDraft(facts, platform)]

  const at = toZonedIso(now, readSettings(db).timeZone)
  const basedOn = rows.map((row) => row.id)
  const drafts = texts.map((body) => systemRepo.createDraft(db, { platform, body, basedOn, at }))
  systemRepo.logActivity(db, {
    ts: at,
    type: 'post_drafted',
    ref: drafts.map((draft) => draft.id).join(','),
    detail: JSON.stringify({ platform, basedOn })
  })
  return { kind: 'drafts', drafts, usedLLM, facts }
}

/** "Mark as posted" (PRD 11.3): status, an activity row, and one unit of the post quota. */
export function markPosted(db: DB, draftId: number, now: Date): systemRepo.DraftRow | null {
  const at = toZonedIso(now, readSettings(db).timeZone)
  const draft = systemRepo.getDraft(db, draftId)
  if (!draft || draft.status === 'posted') return draft
  const updated = systemRepo.setDraftStatus(db, draftId, 'posted')
  systemRepo.logActivity(db, { ts: at, type: 'post_marked_posted', ref: String(draftId), detail: JSON.stringify({ platform: draft.platform }) })
  autoLogQuotaByKind(db, 'post', at, `draft:${draftId}`)
  return updated
}
