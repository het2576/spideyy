// Spidey's bubbles: what it says on its own, and what each button does.
//
// Every suggestion comes from chooseNextAction; the model only phrases it (PRD 8.1). Every button
// writes through the same tools chat uses, so the panel, voice and the bubble can never disagree.
//
// Bubble buttons (PRD 5.2, 10.0, 10.4): Start, Not now, Wrong on every nudge; Done and Skip on
// anything learnable; format chips plus Copy prompt and Open link on topic suggestions; after a
// learning Done, "what did you build or note?", then an offer to draft a post (PRD 11.1).
import { clipboard, shell } from 'electron'
import { phraseSuggestion } from '../src/agent/orchestrator'
import { startSession, topicPlan } from '../src/agent/sessions'
import { briefingText, suggestionText, wrapUpText } from '../src/agent/templates'
import { callTool } from '../src/agent/tools'
import { startOfDay } from '../src/core/dates'
import { chooseNextAction } from '../src/core/decision'
import { wrongStreak } from '../src/core/schedule'
import { buildSnapshot } from '../src/core/snapshot'
import type { LearnFormat, LearnPlan, Snapshot, Suggestion } from '../src/core/types'
import { draftPosts } from '../src/drafts/drafter'
import { loadRawState } from '../src/db/rawState'
import * as contentRepo from '../src/db/repos/content'
import * as learningRepo from '../src/db/repos/learning'
import * as quotaRepo from '../src/db/repos/quotas'
import * as systemRepo from '../src/db/repos/system'
import * as taskRepo from '../src/db/repos/tasks'
import { getSetting, readSettings, setSetting } from '../src/db/settings'
import type { Bubble, BubbleAction, BubbleActionId, PanelTab } from '../src/shared/contract'
import { emit } from './bus'
import { sendChat } from './chat'
import { db, provider, stamp, timeZone, toolContext } from './context'
import { celebrate, petMoment, setPetFlag } from './pet'
import { currentPet } from './pets'
import { getMode, setMode } from './state'
import { currentStreak, finishedMoment, isFirstToday } from './streak'
import { onVoiceReply, playMoment, speak } from './voice'
import { nudgeMoment } from '../src/voice/voicepack'
import { noteBubble } from './roam'
import { openPanel } from './windows'

type Context =
  | { kind: 'suggestion'; suggestion: Suggestion; nudgeId: number | null; plan: LearnPlan | null }
  | { kind: 'started'; taskId?: number; sessionId?: number; itemId?: number; title: string }
  | { kind: 'note'; sessionId?: number; itemId?: number; title: string }
  | { kind: 'wrong_question' }
  | { kind: 'draft_question'; platform: 'x' | 'linkedin' }
  | { kind: 'plain' }

const contexts = new Map<string, { bubble: Bubble; context: Context }>()
let counter = 0

export const FORMAT_LABEL: Record<LearnFormat, string> = {
  claude_session: 'Claude',
  build: 'Build',
  short_video: 'Short video',
  notebooklm: 'NotebookLM',
  read: 'Read'
}
const FORMAT_ORDER: LearnFormat[] = ['claude_session', 'build', 'short_video', 'notebooklm', 'read']

// --- showing ---------------------------------------------------------------------

export function show(bubble: Omit<Bubble, 'id'>, context: Context = { kind: 'plain' }): string {
  const id = `b${++counter}`
  const full: Bubble = { ...bubble, id }
  noteBubble()
  contexts.set(id, { bubble: full, context })
  if (contexts.size > 40) contexts.delete(contexts.keys().next().value as string)
  emit('bubble.show', full)
  if (bubble.tone === 'nudge' || bubble.tone === 'question') setPetFlag('nudging', true, 6000)
  if (bubble.tone === 'celebrate') celebrate()
  return id
}

function update(id: string, patch: Partial<Bubble>, context?: Context): void {
  const entry = contexts.get(id)
  if (!entry) return
  const bubble = { ...entry.bubble, ...patch, id }
  contexts.set(id, { bubble, context: context ?? entry.context })
  emit('bubble.show', bubble)
}

function hide(id: string): void {
  emit('bubble.hide', id)
}

export function info(text: string, actions: BubbleAction[] = [], warning?: string): string {
  return show({ text, tone: 'info', actions, ...(warning ? { warning } : {}) })
}

onVoiceReply((text, warning) => {
  show({ text, tone: 'reply', actions: [{ id: 'open_panel', label: 'Open chat', style: 'quiet', payload: 'chat' }], ...(warning ? { warning } : {}) })
})

// --- suggestions -------------------------------------------------------------------

export function snapshotNow(now: Date = new Date()): Snapshot {
  return buildSnapshot(loadRawState(db(), now), now, readSettings(db()))
}

function metaFor(suggestion: Suggestion): string | undefined {
  switch (suggestion.kind) {
    case 'task':
      return /overdue/.test(suggestion.reason) ? 'Overdue' : /due/.test(suggestion.reason) ? 'Due soon' : 'Next up'
    case 'project':
      return 'Project'
    case 'learn_topic':
      return `${FORMAT_LABEL[suggestion.format]}, ${suggestion.estMinutes} min`
    case 'learn_track':
      return suggestion.estMinutes ? `From your track, ${suggestion.estMinutes} min` : 'From your track'
    case 'learn_grow':
      return suggestion.estMinutes ? `New in your feed, ${suggestion.estMinutes} min` : 'New in your feed'
    case 'quota':
      return 'Weekly goal'
    case 'chill':
      return 'Day done'
    case 'rest':
      return 'Rest'
    case 'quiet':
      return undefined
  }
}

const NUDGE_TAIL: BubbleAction[] = [
  { id: 'not_now', label: 'Not now', style: 'quiet' },
  { id: 'wrong', label: 'Wrong', style: 'quiet' }
]

function suggestionActions(suggestion: Suggestion, plan: LearnPlan | null): BubbleAction[] {
  switch (suggestion.kind) {
    case 'task':
    case 'project':
      return [{ id: 'start', label: 'Start', style: 'primary' }, ...NUDGE_TAIL]
    case 'learn_topic': {
      const extra: BubbleAction[] = []
      if (plan?.prompt) extra.push({ id: 'copy_prompt', label: 'Copy prompt' })
      if (plan?.link) extra.push({ id: 'open_link', label: plan.format === 'short_video' ? 'Open search' : 'Open' })
      return [{ id: 'start', label: 'Start', style: 'primary' }, ...extra, ...NUDGE_TAIL]
    }
    case 'learn_track':
    case 'learn_grow':
      return [{ id: 'start', label: 'Start', style: 'primary' }, { id: 'done', label: 'Done' }, { id: 'skip', label: 'Skip' }, ...NUDGE_TAIL]
    case 'quota':
      return [{ id: 'start', label: 'Start', style: 'primary' }, ...NUDGE_TAIL]
    case 'chill':
      return [{ id: 'start', label: 'Watch it', style: 'primary' }, { id: 'dismiss', label: 'Not now', style: 'quiet' }]
    case 'rest':
    case 'quiet':
      return [{ id: 'dismiss', label: 'Okay', style: 'primary' }]
  }
}

function planFromSuggestion(suggestion: Suggestion): LearnPlan | null {
  if (suggestion.kind !== 'learn_topic') return null
  return topicPlan(db(), new Date(), suggestion.topicId, suggestion.format)
}

export type Trigger = 'idle' | 'briefing' | 'manual'

/**
 * Decide, phrase, record and show. Returns false when there was nothing worth saying (quiet modes,
 * or an idle nudge that would only say "rest").
 */
export async function presentSuggestion(trigger: Trigger, now: Date = new Date()): Promise<boolean> {
  const snapshot = snapshotNow(now)
  const suggestion = chooseNextAction(snapshot)
  if (suggestion.kind === 'quiet') return false
  if (trigger === 'idle' && (suggestion.kind === 'rest' || suggestion.kind === 'chill')) return false

  setPetFlag('thinking', true)
  let phrased: string
  try {
    phrased = (await phraseSuggestion({ provider: provider(), suggestion, snapshot })).text
  } finally {
    setPetFlag('thinking', false)
  }
  const text = trigger === 'briefing' ? briefingText(snapshot, phrased) : phrased
  if (trigger === 'briefing') petMoment('waving')

  const kind = trigger === 'briefing' ? 'briefing' : suggestion.kind === 'quota' ? 'quota' : 'idle'
  const nudgeId = trigger === 'manual' ? null : systemRepo.recordNudge(db(), { ts: stamp(now), kind, payload: JSON.stringify(suggestion), outcome: 'shown' })

  const plan = planFromSuggestion(suggestion)
  show(
    {
      text,
      tone: 'nudge',
      meta: trigger === 'briefing' ? 'Today' : metaFor(suggestion),
      actions: suggestionActions(suggestion, plan),
      ...(suggestion.kind === 'learn_topic' ? { formats: { current: suggestion.format, options: FORMAT_ORDER } } : {})
    },
    { kind: 'suggestion', suggestion, nudgeId, plan }
  )
  // Only moments the data backs up get a clip: a lesson is queued, a task really is overdue, the streak is waiting.
  const opener = nudgeMoment({
    kind: suggestion.kind,
    overdue: /overdue/.test('reason' in suggestion ? suggestion.reason : ''),
    estMinutes: 'estMinutes' in suggestion && typeof suggestion.estMinutes === 'number' ? suggestion.estMinutes : null,
    streak: currentStreak(now)
  })
  if (getMode() === 'free') speak(text, opener ?? undefined)
  return true
}

// --- scheduled moments -----------------------------------------------------------------

export function wrapUp(now: Date = new Date()): void {
  const snapshot = snapshotNow(now)
  const since = stamp(startOfDay(now, timeZone()))
  const done = taskRepo.listTasks(db(), { status: 'done' }).filter((task) => task.completedAt !== null && task.completedAt >= since)
  const text = wrapUpText(snapshot, done.map((task) => task.title))
  systemRepo.recordNudge(db(), { ts: stamp(now), kind: 'wrapup', payload: JSON.stringify({ text }), outcome: 'shown' })
  const something = done.length + snapshot.doneToday.learningItems > 0
  show({
    text,
    tone: 'info',
    meta: 'Wrap-up',
    actions: something
      ? [{ id: 'draft_post', label: 'Draft a post', style: 'primary', payload: 'x' }, { id: 'dismiss', label: 'Good night', style: 'quiet' }]
      : [{ id: 'dismiss', label: 'Good night', style: 'primary' }]
  })
  petMoment('waving')
  speak(text, 'goodnight')
}

export function restMessage(now: Date = new Date()): void {
  // PRD 6.3 step 2 wording, and 6.6: one gentle rest message per night at most.
  systemRepo.recordNudge(db(), { ts: stamp(now), kind: 'rest', payload: null, outcome: 'shown' })
  playMoment('late')
  show({ text: 'It is late. Sleep, I will plan tomorrow.', tone: 'info', meta: 'Rest', actions: [{ id: 'set_mode', label: 'Rest now', style: 'primary', payload: 'rest' }, { id: 'dismiss', label: 'Five more minutes', style: 'quiet' }] })
}

export function deepCheckIn(minutes: number): void {
  const doing = taskRepo.listTasks(db(), { status: 'doing', limit: 1 })[0]
  show(
    {
      text: `${minutes} minutes of deep work done. How did it go?`,
      tone: 'question',
      meta: 'Check-in',
      sticky: true,
      actions: [
        ...(doing ? [{ id: 'done' as const, label: 'Finished it', style: 'primary' as const }] : []),
        { id: 'keep_going', label: 'Keep going 30 min', style: doing ? undefined : 'primary' },
        { id: 'dismiss', label: 'Take a break', style: 'quiet' }
      ]
    },
    doing ? { kind: 'started', taskId: doing.id, title: doing.title } : { kind: 'plain' }
  )
}

export function askMode(): void {
  // PRD 5.3: one question, only when the guess is uncertain.
  show({
    text: 'In class or free?',
    tone: 'question',
    sticky: true,
    actions: [
      { id: 'set_mode', label: 'In class', payload: 'class' },
      { id: 'set_mode', label: 'Free', style: 'primary', payload: 'free' }
    ]
  })
}

// --- button handlers ---------------------------------------------------------------------

function setOutcome(context: Context, outcome: systemRepo.NudgeOutcome): void {
  if (context.kind === 'suggestion' && context.nudgeId !== null) systemRepo.setNudgeOutcome(db(), context.nudgeId, outcome)
}

function changed(scope: string): void {
  emit('data.changed', scope)
}

function startedBubble(text: string, context: Extract<Context, { kind: 'started' }>): void {
  show({ text, tone: 'info', meta: 'Started', actions: [{ id: 'done', label: 'Done', style: 'primary' }, ...(context.taskId ? [] : [{ id: 'skip' as const, label: 'Skip', style: 'quiet' as const }])] }, context)
}

async function start(context: Extract<Context, { kind: 'suggestion' }>): Promise<void> {
  const { suggestion } = context
  setOutcome(context, 'accepted')
  // Off it goes: the Running row, once, when you start the thing.
  petMoment('running')
  switch (suggestion.kind) {
    case 'task':
    case 'project': {
      await callTool('update_task', { id: suggestion.taskId, status: 'doing' }, toolContext())
      setMode('deep', suggestion.estMinutes ? { minutes: suggestion.estMinutes } : {})
      startedBubble(`On it: ${suggestion.title}. Deep work is on, I will check in later.`, { kind: 'started', taskId: suggestion.taskId, title: suggestion.title })
      break
    }
    case 'learn_topic':
      beginTopic(context.plan ?? topicPlan(db(), new Date(), suggestion.topicId, suggestion.format))
      break
    case 'learn_track':
    case 'learn_grow': {
      const item = learningRepo.setItemStatus(db(), suggestion.itemId, 'doing')
      if (item?.url) void shell.openExternal(item.url)
      setMode('deep', { minutes: suggestion.estMinutes ?? 25 })
      startedBubble(`Enjoy: ${suggestion.title}. Tap Done when you finish.`, { kind: 'started', itemId: suggestion.itemId, title: suggestion.title })
      break
    }
    case 'quota': {
      const quota = quotaRepo.getQuota(db(), suggestion.quotaId)
      openPanel(quota?.kind === 'post' ? 'posts' : 'plan')
      break
    }
    case 'chill': {
      const item = contentRepo.listWatchlist(db()).find((entry) => entry.title === suggestion.title)
      if (item) contentRepo.updateWatchItem(db(), item.id, { status: 'watching' })
      info(`Enjoy ${suggestion.title}.`)
      break
    }
    default:
      break
  }
  changed('suggestion')
}

/** Starts a topic session: prompt on the clipboard or link opened, Deep work on, a Done bubble. */
function beginTopic(plan: LearnPlan): number {
  const session = startSession(db(), new Date(), plan)
  if (plan.prompt) clipboard.writeText(plan.prompt)
  if (plan.link) void shell.openExternal(plan.link)
  setMode('deep', { minutes: plan.estMinutes })
  const how = plan.prompt ? (plan.format === 'notebooklm' ? 'Steps copied for NotebookLM.' : 'Prompt copied, paste it into Claude.') : plan.link ? 'Opened it for you.' : ''
  startedBubble(`${plan.topicName} for ${plan.estMinutes} minutes. ${how} Tap Done when you finish.`.replace(/\s+/g, ' '), {
    kind: 'started',
    sessionId: session.id,
    title: plan.topicName
  })
  changed('learning')
  return session.id
}

/** The Learn tab's Start button: exactly the bubble's path. */
export function startTopic(topicId: number, format: LearnFormat): number {
  return beginTopic(topicPlan(db(), new Date(), topicId, format))
}

/** The Now card's buttons act on the current decision through the same handlers as a bubble. */
export async function actOnSuggestion(action: 'start' | 'not_now' | 'wrong' | 'done' | 'skip'): Promise<void> {
  const suggestion = chooseNextAction(snapshotNow())
  if (suggestion.kind === 'quiet') return
  const id = `p${++counter}`
  const context: Context = { kind: 'suggestion', suggestion, nudgeId: null, plan: planFromSuggestion(suggestion) }
  contexts.set(id, { bubble: { id, text: '', tone: 'info', actions: [] }, context })
  await onBubbleAction(id, action)
}

/** Learning Done asks for the tiny output first (PRD 10.0 anti tutorial hell). */
function askForNote(target: { sessionId?: number; itemId?: number; title: string }): void {
  show(
    {
      text: `Nice. What did you build or note from ${target.title}?`,
      tone: 'question',
      sticky: true,
      input: { placeholder: 'One line is enough' },
      actions: [
        { id: 'answer', label: 'Save', style: 'primary' },
        { id: 'skip', label: 'No note', style: 'quiet' }
      ]
    },
    { kind: 'note', ...target }
  )
}

export function offerDraft(): void {
  show({
    text: 'Logged. Want a post draft from it?',
    tone: 'celebrate',
    actions: [
      { id: 'draft_post', label: 'Draft for X', style: 'primary', payload: 'x' },
      { id: 'draft_post', label: 'LinkedIn', payload: 'linkedin' },
      { id: 'dismiss', label: 'Not now', style: 'quiet' }
    ]
  })
}

async function finishLearning(target: { sessionId?: number; itemId?: number; title: string }, note: string | null): Promise<void> {
  const ctx = toolContext()
  const firstToday = isFirstToday()
  if (target.sessionId) {
    await callTool('complete_learning_session', { sessionId: target.sessionId, ...(note ? { outputNote: note } : {}) }, ctx)
  } else if (target.itemId) {
    await callTool('mark_item_done', { itemId: target.itemId }, ctx)
    if (note) {
      systemRepo.logActivity(db(), { ts: stamp(), type: 'learning_note', ref: String(target.itemId), detail: JSON.stringify({ title: target.title, outputNote: note }) })
    }
  }
  if (getMode() === 'deep') setMode('free')
  celebrate()
  playMoment(finishedMoment(firstToday))
  changed('learning')
  offerDraft()
}

async function done(context: Context): Promise<void> {
  if (context.kind === 'suggestion') {
    setOutcome(context, 'accepted')
    const { suggestion } = context
    if (suggestion.kind === 'task' || suggestion.kind === 'project') return done({ kind: 'started', taskId: suggestion.taskId, title: suggestion.title })
    if (suggestion.kind === 'learn_track' || suggestion.kind === 'learn_grow') return askForNote({ itemId: suggestion.itemId, title: suggestion.title })
    return
  }
  if (context.kind !== 'started') return
  if (context.taskId) {
    const firstToday = isFirstToday()
    const result = (await callTool('complete_task', { id: context.taskId }, toolContext())) as { task: { kind: string } }
    if (getMode() === 'deep') setMode('free')
    celebrate()
    playMoment(finishedMoment(firstToday))
    changed('tasks')
    if (result.task.kind === 'project' || result.task.kind === 'career') offerDraft()
    else info(`Done: ${context.title}.`)
    return
  }
  askForNote({ sessionId: context.sessionId, itemId: context.itemId, title: context.title })
}

async function skip(context: Context): Promise<void> {
  const ctx = toolContext()
  if (context.kind === 'suggestion') {
    setOutcome(context, 'dismissed')
    const { suggestion } = context
    if (suggestion.kind === 'learn_track' || suggestion.kind === 'learn_grow') await callTool('skip_item', { itemId: suggestion.itemId }, ctx)
  } else if (context.kind === 'started') {
    if (context.itemId) {
      learningRepo.setItemStatus(db(), context.itemId, 'queued')
      await callTool('skip_item', { itemId: context.itemId }, ctx)
    }
    if (context.sessionId) learningRepo.updateTopicSession(db(), context.sessionId, { status: 'skipped' })
    if (getMode() === 'deep') setMode('free')
  } else if (context.kind === 'note') {
    await finishLearning(context, null)
    return
  }
  changed('learning')
  info('Skipped. No problem, that never counts against you.')
}

async function wrong(context: Extract<Context, { kind: 'suggestion' }>): Promise<void> {
  setOutcome(context, 'wrong')
  const { suggestion } = context
  // A Wrong on a learning item is a dismissal, which feeds the down-rank rule (PRD 6.3).
  if (suggestion.kind === 'learn_track' || suggestion.kind === 'learn_grow') {
    learningRepo.recordItemSkip(db(), suggestion.itemId, 'wrong', stamp())
  }
  const since = stamp(startOfDay(new Date(), timeZone()))
  const outcomes = systemRepo.listNudges(db(), { kind: 'idle', from: since }).map((row) => row.outcome)
  const today = since.slice(0, 10)
  if (wrongStreak(outcomes) >= 2 && getSetting(db(), 'wrong_asked_on') !== today) {
    setSetting(db(), 'wrong_asked_on', today)
    show(
      {
        text: 'Two misses in a row, so idle nudges are off for today. What is off?',
        tone: 'question',
        sticky: true,
        input: { placeholder: 'Wrong time, wrong task, too many...' },
        actions: [
          { id: 'answer', label: `Tell ${currentPet().name}`, style: 'primary' },
          { id: 'dismiss', label: 'Never mind', style: 'quiet' }
        ]
      },
      { kind: 'wrong_question' }
    )
    return
  }
  info('Got it, noted as wrong.')
}

async function answer(context: Context, text: string): Promise<void> {
  const value = text.trim()
  if (context.kind === 'note') return finishLearning(context, value === '' ? null : value)
  if (value === '') return
  if (context.kind === 'draft_question') return draftFromBubble(context.platform, value)
  if (context.kind === 'wrong_question') {
    systemRepo.saveProfileFact(db(), 'nudge_feedback', value, stamp())
    info('Thanks. I will keep quiet for the rest of today.')
    return
  }
  const outcome = await sendChat(value)
  show({ text: outcome.reply, tone: 'reply', actions: [{ id: 'open_panel', label: 'Open chat', style: 'quiet', payload: 'now' }] })
}

async function switchFormat(id: string, context: Extract<Context, { kind: 'suggestion' }>, format: LearnFormat): Promise<void> {
  const { suggestion } = context
  if (suggestion.kind !== 'learn_topic') return
  const plan = topicPlan(db(), new Date(), suggestion.topicId, format)
  const next: Suggestion = { ...suggestion, format, estMinutes: plan.estMinutes, reason: plan.reason, link: plan.link, prompt: plan.prompt }
  update(
    id,
    {
      text: suggestionText(next),
      meta: metaFor(next),
      actions: suggestionActions(next, plan),
      formats: { current: format, options: FORMAT_ORDER }
    },
    { ...context, suggestion: next, plan }
  )
}

export async function onBubbleAction(id: string, action: BubbleActionId, payload?: string, input?: string): Promise<void> {
  const entry = contexts.get(id)
  const context = entry?.context ?? { kind: 'plain' }

  // These change the bubble in place instead of closing it.
  if (action === 'format' && context.kind === 'suggestion' && payload) return switchFormat(id, context, payload as LearnFormat)
  if (action === 'copy_prompt' && context.kind === 'suggestion') {
    const prompt = context.plan?.prompt
    if (prompt) clipboard.writeText(prompt)
    if (entry) update(id, { actions: entry.bubble.actions.map((item) => (item.id === 'copy_prompt' ? { ...item, label: 'Copied' } : item)) })
    return
  }
  if (action === 'open_link' && context.kind === 'suggestion') {
    if (context.plan?.link) void shell.openExternal(context.plan.link)
    return
  }

  hide(id)
  contexts.delete(id)
  try {
    switch (action) {
      case 'start':
        if (context.kind === 'suggestion') await start(context)
        break
      case 'not_now':
        setOutcome(context, 'snoozed')
        await callTool('snooze_nudges', { minutes: 120 }, toolContext())
        info('Okay. Quiet for 2 hours.')
        break
      case 'wrong':
        if (context.kind === 'suggestion') await wrong(context)
        break
      case 'done':
        await done(context)
        break
      case 'skip':
        await skip(context)
        break
      case 'answer':
        await answer(context, input ?? '')
        break
      case 'open_panel':
        openPanel((payload as PanelTab | undefined) ?? 'now')
        break
      case 'draft_post':
        await draftFromBubble(payload === 'linkedin' ? 'linkedin' : 'x')
        break
      case 'set_mode':
        if (payload === 'class' || payload === 'free' || payload === 'deep' || payload === 'rest') setMode(payload)
        break
      case 'keep_going':
        setMode('deep', { minutes: 30 })
        info('Another 30 minutes. I will check in after.')
        break
      case 'dismiss':
        setOutcome(context, 'dismissed')
        break
      default:
        break
    }
  } catch (error) {
    info('That did not work.', [], error instanceof Error ? error.message : String(error))
  }
}

async function draftFromBubble(platform: 'x' | 'linkedin', note?: string): Promise<void> {
  setPetFlag('thinking', true)
  try {
    const result = await draftPosts({ db: db(), now: new Date(), provider: provider(), platform, userNotes: note ?? null })
    if (result.kind === 'question') {
      if (note) {
        info('Still too little to write about without guessing. Finish something and I will draft it.')
        return
      }
      show(
        {
          text: result.question,
          tone: 'question',
          sticky: true,
          input: { placeholder: 'One thing you figured out' },
          actions: [{ id: 'answer', label: 'Draft it', style: 'primary' }, { id: 'dismiss', label: 'Not now', style: 'quiet' }]
        },
        { kind: 'draft_question', platform }
      )
      return
    }
    changed('posts')
    openPanel('posts')
  } finally {
    setPetFlag('thinking', false)
  }
}

export function onBubbleClosed(id: string): void {
  contexts.delete(id)
}
