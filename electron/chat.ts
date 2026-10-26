// One chat turn, shared by the panel, the bubble answer field and push-to-talk. The pet thinks
// while the model works; finishing something makes it celebrate; any mode change a tool made is
// announced so the tray, the pet and the scheduler see it.
import { runTurn } from '../src/agent/orchestrator'
import { emit } from './bus'
import { db, fetchText, provider } from './context'
import { celebrate, petMoment, setPetFlag } from './pet'
import { announce, getMode } from './state'
import { finishedMoment, isFirstToday } from './streak'
import type { VoiceEvent } from '../src/voice/voicepack'

const FINISHING_TOOLS = new Set(['complete_task', 'mark_item_done', 'complete_learning_session', 'log_quota'])

const GREETING = /^(hi|hii+|hey+|hello|helo|yo|sup|namaste|good (morning|evening|night))\b/i

export type ChatOutcome = { reply: string; finished: boolean; fallback: boolean; moment?: VoiceEvent }

export async function sendChat(text: string, opts: { voice?: boolean } = {}): Promise<ChatOutcome> {
  const trimmed = text.trim()
  if (trimmed === '') return { reply: '', finished: false, fallback: false }

  const before = getMode()
  const firstToday = isFirstToday()
  emit('chat.append', { role: 'user', text: trimmed, ts: new Date().toISOString(), ...(opts.voice ? { voice: true } : {}) })
  setPetFlag('thinking', true)
  try {
    const result = await runTurn({ db: db(), provider: provider(), now: new Date(), text: trimmed, fetchText })
    const finished = result.toolRuns.some((run) => FINISHING_TOOLS.has(run.name) && run.error === undefined)
    emit('chat.append', { role: 'spidey', text: result.reply, ts: new Date().toISOString(), ...(opts.voice ? { voice: true } : {}) })
    if (result.toolRuns.length > 0) emit('data.changed', 'chat')
    if (finished) celebrate()
    // The model could not be reached: the pet's own "failed" row says so. A hello gets a wave.
    else if (result.fallback && result.error !== undefined) petMoment('failed')
    else if (GREETING.test(trimmed)) petMoment('waving')
    return { reply: result.reply, finished, fallback: result.fallback, ...(finished ? { moment: finishedMoment(firstToday) } : {}) }
  } finally {
    setPetFlag('thinking', false)
    announce(before)
  }
}
