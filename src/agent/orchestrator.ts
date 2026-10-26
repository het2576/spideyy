// Orchestrator (PRD 8.1): build the snapshot, call the LLM with the system prompt plus the snapshot
// JSON plus the last 12 messages plus the tool schemas, run any tool calls through src/agent/tools.ts,
// and return one short reply.
//
// Everything is injected: the database, the provider and `now`. With no provider (no key yet) or a
// provider that fails or times out, the deterministic templates take over, because the product has
// to work with no LLM at all.

import { chooseNextAction } from '../core/decision'
import { toZonedIso } from '../core/dates'
import { buildSnapshot } from '../core/snapshot'
import type { Snapshot, Suggestion } from '../core/types'
import { loadRawState } from '../db/rawState'
import * as systemRepo from '../db/repos/system'
import * as taskRepo from '../db/repos/tasks'
import { getSetting, readSettings } from '../db/settings'
import type { DB } from '../db/types'
import type { FetchText } from '../content/net'
import { buildToolSchemas } from './llm/schema'
import type { LLMMessage, LLMProvider, LLMToolCall } from './llm/types'
import { withTimeout } from './llm/util'
import { loadPrompt, renderPrompt } from './prompts'
import { sanitizeReply } from './sanitize'
import { statusTodayText, suggestionText } from './templates'
import { callTool, createToolContext, type ToolContext } from './tools'

export const HISTORY_LIMIT = 12
export const MAX_TOOL_ITERATIONS = 4
// Generous: the pet shows it is thinking, and a busy model can take 10 s or more for a turn.
export const CHAT_TIMEOUT_MS = 30000
export const NUDGE_TIMEOUT_MS = 3000

const CHAT_MAX_TOKENS = 512
const NUDGE_MAX_TOKENS = 160

export type ToolRun = { id: string; name: string; args: unknown; result?: unknown; error?: string }

export type TurnResult = {
  reply: string
  toolRuns: ToolRun[]
  usedLLM: boolean
  fallback: boolean
  clarify?: string
  /** Why the model path failed, for dev logs. Never shown in the UI. */
  error?: string
}

export type TurnInput = {
  db: DB
  provider: LLMProvider | null
  now: Date
  text: string
  timeoutMs?: number
  fetchText?: FetchText
}

function snapshotFor(db: DB, now: Date): Snapshot {
  const settings = readSettings(db)
  return buildSnapshot(loadRawState(db, now), now, settings)
}

/** The character's name, kept in settings by the app when a pet is chosen ("Spidey" before that). */
function characterName(db: DB): string {
  return getSetting(db, 'pet_name') || 'Spidey'
}

function buildSystemPrompt(db: DB, snapshot: Snapshot): string {
  return `${renderPrompt(loadPrompt('system'), { name: characterName(db) })}\n\nCurrent snapshot JSON:\n${JSON.stringify(snapshot)}`
}

function looksLikeStatus(text: string): boolean {
  return /\bstatus\b|\brecap\b|\bsummary\b|\bwhat did i\b|\bhow is today\b|\bhow('s| is) my day\b/i.test(
    text
  )
}

function looksLikeNext(text: string): boolean {
  return /\bnext\b|\bwhat should i\b|\bnow what\b|\bwhat now\b|\bsuggest\b|\bwhat do i do\b/i.test(text)
}

/** A timeout or an overloaded or rate limited model: it is there, just busy. */
function modelBusy(failure: string | undefined): boolean {
  return failure !== undefined && /timed out|responded (429|503)|high demand|overloaded/i.test(failure)
}

/** Plain sentence fallback when there is no model to call, or the call failed. */
export function fallbackReply(text: string, snapshot: Snapshot, failure?: string): string {
  if (looksLikeStatus(text)) return statusTodayText(snapshot)
  if (looksLikeNext(text)) return sanitizeReply(suggestionText(chooseNextAction(snapshot)))
  if (modelBusy(failure)) return 'The model is busy right now, so try again in a minute. "Status today" and "what next" still work from your own data.'
  return 'I cannot reach the model right now. Ask me for "status today" and I will answer from your own data.'
}

function toolContent(run: ToolRun): string {
  return run.error !== undefined ? JSON.stringify({ error: run.error }) : JSON.stringify(run.result ?? null)
}

/**
 * The PRD rule is that a task named by title is resolved with list_tasks, and that two matches mean
 * one clarifying question. This is the deterministic backstop for when the model skips that step
 * and hands us a title where the schema wants an id.
 */
function resolveTitleReference(
  args: Record<string, unknown>,
  ctx: ToolContext
): { id?: number; clarify?: string } | null {
  const title = args['title']
  if (typeof title !== 'string' || title.trim() === '') return null
  if (typeof args['id'] === 'number') return null

  const wanted = title.trim()
  const matches = taskRepo.findTasksByTitle(ctx.db, wanted)
  if (matches.length === 0) return { clarify: `I do not see a task called "${wanted}".` }
  if (matches.length > 1) {
    return { clarify: `${matches.map((task) => `"${task.title}"`).join(' or ')}?` }
  }
  return { id: matches[0].id }
}

async function executeCall(call: LLMToolCall, ctx: ToolContext): Promise<{ run: ToolRun; clarify?: string }> {
  const args: Record<string, unknown> =
    call.args !== null && typeof call.args === 'object' ? { ...(call.args as Record<string, unknown>) } : {}
  const run: ToolRun = { id: call.id, name: call.name, args }

  if (call.name === 'complete_task' || call.name === 'update_task') {
    const resolution = resolveTitleReference(args, ctx)
    if (resolution?.clarify !== undefined) return { run, clarify: resolution.clarify }
    if (resolution?.id !== undefined) args['id'] = resolution.id
  }

  try {
    run.result = await callTool(call.name, args, ctx)
  } catch (error) {
    run.error = error instanceof Error ? error.message : String(error)
  }
  return { run }
}

function historyMessages(db: DB): LLMMessage[] {
  return systemRepo.listMessages(db, HISTORY_LIMIT).map((row) => ({
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: row.content
  }))
}

export async function runTurn(input: TurnInput): Promise<TurnResult> {
  const { db, provider, now } = input
  const text = input.text.trim()
  const timeZone = readSettings(db).timeZone
  const at = toZonedIso(now, timeZone)
  const ctx = createToolContext(db, now, { fetchText: input.fetchText, provider })
  const snapshot = snapshotFor(db, now)

  systemRepo.appendMessage(db, { ts: at, role: 'user', content: text })

  const toolRuns: ToolRun[] = []

  if (!provider || text === '') {
    const reply = text === '' ? statusTodayText(snapshot) : fallbackReply(text, snapshot)
    systemRepo.appendMessage(db, { ts: at, role: 'assistant', content: reply })
    return { reply, toolRuns, usedLLM: false, fallback: true }
  }

  const system = buildSystemPrompt(db, snapshot)
  const tools = buildToolSchemas()
  const messages: LLMMessage[] = historyMessages(db)
  const timeoutMs = input.timeoutMs ?? CHAT_TIMEOUT_MS

  let textOut = ''
  let clarify: string | undefined
  let fellBack = false
  let failure: string | undefined

  try {
    for (let round = 0; round <= MAX_TOOL_ITERATIONS; round++) {
      // The last round runs without tools, which forces the model to answer in words.
      const useTools = round < MAX_TOOL_ITERATIONS
      const result = await withTimeout(
        provider.chat({
          system,
          messages,
          ...(useTools ? { tools } : {}),
          maxTokens: CHAT_MAX_TOKENS
        }),
        timeoutMs,
        'chat'
      )
      textOut = result.text ?? ''
      if (!useTools) break

      const calls = result.toolCalls ?? []
      if (calls.length === 0) break

      messages.push({ role: 'assistant', content: textOut })
      let question: string | undefined
      for (const call of calls) {
        const executed = await executeCall(call, ctx)
        toolRuns.push(executed.run)
        messages.push({ role: 'tool', content: toolContent(executed.run), toolCallId: call.id })
        if (executed.clarify !== undefined) {
          question = executed.clarify
          break
        }
      }
      if (question !== undefined) {
        clarify = question
        textOut = question
        break
      }
    }
  } catch (error) {
    fellBack = true
    failure = error instanceof Error ? error.message : String(error)
    textOut = ''
  }

  const cleaned = sanitizeReply(textOut)
  const reply = cleaned === '' ? fallbackReply(text, snapshot, failure) : cleaned
  systemRepo.appendMessage(db, { ts: at, role: 'assistant', content: reply })

  return {
    reply,
    toolRuns,
    usedLLM: true,
    fallback: fellBack || cleaned === '',
    ...(clarify !== undefined ? { clarify } : {}),
    ...(failure !== undefined ? { error: failure } : {})
  }
}

export type PhraseResult = { text: string; usedLLM: boolean; fallback: boolean }

const TIME_WORDS =
  /\b(today|tonight|tomorrow|yesterday|morning|afternoon|evening|weekend|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d+)\b/gi

/**
 * The model may only rephrase (PRD 8.1). A phrasing is rejected, and the template used instead,
 * when it drops the title, introduces a time or number word the suggestion does not contain, or
 * slips into "you should" or "you must" (PRD 6.7 wording rule).
 */
export function faithfulPhrasing(text: string, suggestion: Suggestion): boolean {
  const lower = text.toLowerCase()
  const source = JSON.stringify(suggestion).toLowerCase()
  if ('title' in suggestion && suggestion.title && !lower.includes(suggestion.title.toLowerCase())) return false
  for (const word of text.match(TIME_WORDS) ?? []) {
    if (!source.includes(word.toLowerCase())) return false
  }
  return !/\byou (should|must|need to|have to)\b|\bshould have\b/.test(lower)
}

export type PhraseInput = {
  provider: LLMProvider | null
  suggestion: Suggestion
  snapshot: Snapshot
  timeoutMs?: number
}

/**
 * Nudge and briefing phrasing (PRD 8.5). The decision is already made by chooseNextAction; the model
 * only rewrites it. Short timeout, and any failure falls straight back to the template.
 */
export async function phraseSuggestion(input: PhraseInput): Promise<PhraseResult> {
  const template = sanitizeReply(suggestionText(input.suggestion))
  if (!input.provider) return { text: template, usedLLM: false, fallback: true }

  const system = renderPrompt(loadPrompt('nudge'), {
    kind: input.suggestion.kind,
    suggestion: JSON.stringify(input.suggestion),
    mode: input.snapshot.mode,
    localHour: input.snapshot.localHour
  })

  try {
    const result = await withTimeout(
      input.provider.chat({ system, messages: [], maxTokens: NUDGE_MAX_TOKENS }),
      input.timeoutMs ?? NUDGE_TIMEOUT_MS,
      'nudge'
    )
    const text = sanitizeReply(result.text ?? '')
    if (text === '' || !faithfulPhrasing(text, input.suggestion)) return { text: template, usedLLM: true, fallback: true }
    return { text, usedLLM: true, fallback: false }
  } catch {
    return { text: template, usedLLM: true, fallback: true }
  }
}
