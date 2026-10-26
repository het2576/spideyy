// Every renderer request, one handler per key of the shared Api contract. The mapped type below makes
// a missing or misnamed handler a compile error.
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ONBOARDING_STEPS, answerStep, finishOnboarding, isOnboarded } from '../src/agent/onboarding'
import { topicPlan } from '../src/agent/sessions'
import { callTool } from '../src/agent/tools'
import { clearPendingTrack, getPendingTrack, saveTrack, setPendingTrack } from '../src/agent/tracks'
import { draftCard, hideDoneTasks, learnView, nowView, planView, postsView } from '../src/agent/views'
import { dueLabel, splitTaskText } from '../src/agent/format'
import { previewFromInput, previewItemCount, previewToText } from '../src/content/track-import'
import { syncAll } from '../src/content/sync'
import { classifyYoutube } from '../src/content/youtube-resolve'
import { dueForChoice } from '../src/core/dates'
import type { Task } from '../src/core/types'
import { deleteAll, exportAll } from '../src/db/data'
import * as contentRepo from '../src/db/repos/content'
import * as learningRepo from '../src/db/repos/learning'
import * as quotaRepo from '../src/db/repos/quotas'
import * as systemRepo from '../src/db/repos/system'
import { deleteSetting, getSetting, listSettings, RUNTIME_KEYS, SETTINGS_DEFAULTS, setSetting } from '../src/db/settings'
import { draftPosts, markPosted } from '../src/drafts/drafter'
import { parseVoiceMap, petKokoroVoice, petSarvamSpeaker } from '../src/voice/pet-voice'
import { KOKORO_VOICES } from '../src/voice/tts/kokoro'
import { SARVAM_TTS_VOICES } from '../src/voice/tts/sarvam'
import { API_CHANNEL, type ApiIn, type ApiName, type ApiOut, type SettingsView, type TaskRow } from '../src/shared/contract'
import { emit } from './bus'
import { warmKokoro } from './kokoro'
import { sendChat } from './chat'
import { actOnSuggestion, info, offerDraft, onBubbleAction, onBubbleClosed, startTopic } from './companion'
import { db, fetchText, stamp, timeZone, toolContext } from './context'
import { databasePath } from './db'
import { saveKey, status as llmStatus } from './llm'
import { canLaunchAtLogin, launchAtLogin, setLaunchAtLogin } from './login'
import { accessoryFor, celebrate, petMoment, setPetOverride } from './pet'
import { guessModeOnWake } from './scheduler'
import { clearSecret, loadSecret, saveSecret } from './secrets'
import { registerHotkey } from './shortcuts'
import { getMode, setMode } from './state'
import { refreshTray, popupPetMenu } from './tray'
import { announcePet, currentPet, listPets } from './pets'
import { setDragging } from './roam'
import { activePetVoice, handleClip, installedVoices, recorderFailed, sarvamVoice, speak, startRecording, stopRecording, toggleVoice, whisperBinary, whisperModel, speakTypedReply, stopSpeaking } from './voice'
import { closePanel, getPetWindow, movePet, openPanel, savePetPosition, setPetInteractive, setShowOverFullscreen, togglePanel } from './windows'

type Handlers = { [K in ApiName]: (input: ApiIn<K>) => ApiOut<K> | Promise<ApiOut<K>> }

const ok = { ok: true } as const
let drag: { windowX: number; windowY: number; cursorX: number; cursorY: number } | null = null

function changed(scope: string): void {
  emit('data.changed', scope)
  refreshTray()
}

function taskRow(task: Task): TaskRow {
  return { ...task, dueLabel: dueLabel(task.dueAt, new Date(), timeZone()), overdue: task.dueAt !== null && new Date(task.dueAt).getTime() < Date.now() }
}

/** Settings the panel may write, with the shape each must have. Secrets never go through here. */
const NUMBER_KEYS = new Set(['idle_threshold_min', 'nudge_cap_per_day', 'nudge_min_gap_min', 'deep_default_min', 'grow_weight', 'fast_session_min', 'short_video_max_min', 'long_video_cap_per_week', 'tts_rate'])
const TIME_KEYS = new Set(['sleep_start', 'sleep_end', 'late_hour'])
const CHOICES: Record<string, string[]> = {
  llm_provider: ['gemini', 'groq'],
  stt_provider: ['local_whisper', 'sarvam'],
  tts_provider: ['kokoro', 'macos_say', 'sarvam', 'fish', 'off'],
  chat_voice: ['on', 'off'],
  default_mode: ['free', 'auto'],
  voice_loudness: ['normal', 'louder', 'loudest'],
  sarvam_tts_model: Object.keys(SARVAM_TTS_VOICES),
  voice_replies: ['on', 'off'],
  pet_roam: ['on', 'off']
}
const FREE_KEYS = new Set(['hotkey', 'whisper_bin', 'whisper_model', 'sarvam_model', 'sarvam_speaker', 'kokoro_voice', 'fish_voice_id', 'tts_voice', 'time_zone', 'llm_model', 'pet'])

function validateSetting(key: string, value: string): string {
  const trimmed = value.trim()
  if (NUMBER_KEYS.has(key)) {
    const number = Number(trimmed)
    if (!Number.isInteger(number) || number < 0 || number > 1000) throw new Error(`${key} must be a whole number`)
    return String(number)
  }
  if (TIME_KEYS.has(key)) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) throw new Error(`${key} must look like 02:30`)
    return trimmed
  }
  if (CHOICES[key]) {
    if (!CHOICES[key].includes(trimmed)) throw new Error(`${key} must be one of ${CHOICES[key].join(', ')}`)
    return trimmed
  }
  // Per-pet Fish Audio voices: stored as clean JSON, whatever came in.
  if (key === 'fish_voices') return JSON.stringify(parseVoiceMap(trimmed || '{}'))
  if (FREE_KEYS.has(key)) {
    if (key === 'time_zone') new Intl.DateTimeFormat('en-US', { timeZone: trimmed }) // throws on an unknown zone
    return trimmed
  }
  throw new Error(`${key} is not a setting`)
}

async function settingsView(): Promise<SettingsView> {
  const values = listSettings(db())
  for (const key of Object.keys(values)) {
    if (key.startsWith('secret_') || Object.values(RUNTIME_KEYS).includes(key as never) || key === 'learn_rotation' || key === 'wrong_asked_on') delete values[key]
  }
  return {
    values: { ...SETTINGS_DEFAULTS, ...values },
    pets: listPets(),
    launchAtLogin: launchAtLogin(),
    launchAtLoginAvailable: canLaunchAtLogin(),
    showOverFullscreen: getSetting(db(), 'show_over_fullscreen') === 'on',
    llm: (() => {
      const current = llmStatus(db())
      return { provider: current.kind, model: current.model, hasKey: current.hasKey, ready: current.ready }
    })(),
    keys: {
      gemini: loadSecret(db(), 'gemini_api_key') !== null || Boolean(process.env['GEMINI_API_KEY']),
      groq: loadSecret(db(), 'groq_api_key') !== null || Boolean(process.env['GROQ_API_KEY']),
      sarvam: loadSecret(db(), 'sarvam_api_key') !== null || Boolean(process.env['SARVAM_API_KEY']),
      fish: loadSecret(db(), 'fish_api_key') !== null || Boolean(process.env['FISH_API_KEY'])
    },
    whisperBinary: whisperBinary(),
    whisperModel: whisperModel(),
    voices: await installedVoices(),
    petVoice: await activePetVoice(),
    kokoroVoices: [...KOKORO_VOICES],
    petKokoroVoice: petKokoroVoice(currentPet().id),
    sarvamVoices: SARVAM_TTS_VOICES,
    petSarvamSpeaker: petSarvamSpeaker(currentPet().id),
    quotas: quotaRepo.listQuotas(db()),
    dataPath: databasePath()
  }
}

const handlers: Handlers = {
  'app.info': () => ({
    mode: getMode(),
    pet: currentPet(),
    accessory: accessoryFor(getMode()),
    isDev: !app.isPackaged,
    version: app.getVersion(),
    onboarded: isOnboarded(db()),
    hotkey: getSetting(db(), 'hotkey') ?? 'Alt+Space',
    reducedMotion: false
  }),

  'pet.interactive': (interactive) => {
    setPetInteractive(Boolean(interactive))
    return ok
  },
  // A manual drag: the pet must be both draggable and clickable, and a CSS app-region drag would
  // swallow the click. The renderer reports screen points; main moves the window.
  'pet.dragStart': (point) => {
    const pet = getPetWindow()
    if (pet) {
      const [windowX, windowY] = pet.getPosition()
      drag = { windowX, windowY, cursorX: point.x, cursorY: point.y }
      setDragging(true)
    }
    return ok
  },
  'pet.dragMove': (point) => {
    if (drag) movePet(drag.windowX + point.x - drag.cursorX, drag.windowY + point.y - drag.cursorY)
    return ok
  },
  'pet.dragEnd': () => {
    drag = null
    setDragging(false)
    savePetPosition()
    return ok
  },
  'pet.click': () => {
    // A click is a hello: wave, and open straight into Chat (PRD 5.2: click the mascot to chat).
    petMoment('waving')
    togglePanel('chat')
    return ok
  },
  'pet.menu': () => {
    popupPetMenu()
    return ok
  },
  'pet.devState': (state) => {
    setPetOverride(state)
    return ok
  },
  'bubble.action': ({ bubbleId, action, payload, input }) => {
    void onBubbleAction(bubbleId, action, payload, input)
    return ok
  },
  'bubble.closed': ({ bubbleId }) => {
    onBubbleClosed(bubbleId)
    return ok
  },

  'panel.open': (input) => {
    openPanel(input && 'tab' in input ? input.tab : undefined)
    return ok
  },
  'panel.close': () => {
    closePanel()
    return ok
  },

  'now.get': () => {
    const current = llmStatus(db())
    return nowView(db(), new Date(), { ready: current.ready, model: current.model, provider: current.kind })
  },
  'mode.set': ({ mode, minutes }) => {
    setMode(mode, minutes ? { minutes } : {})
    changed('mode')
    return ok
  },
  'available.set': async ({ minutes }) => {
    if (minutes === null) {
      deleteSetting(db(), RUNTIME_KEYS.availableMinutes)
      deleteSetting(db(), RUNTIME_KEYS.availableUntil)
    } else {
      await callTool('set_available_minutes', { minutes }, toolContext())
    }
    changed('now')
    return ok
  },
  'nudges.snooze': async ({ minutes }) => {
    if (minutes === null) deleteSetting(db(), RUNTIME_KEYS.snoozeUntil)
    else await callTool('snooze_nudges', { minutes }, toolContext())
    changed('now')
    return ok
  },
  'suggestion.act': async ({ action }) => {
    await actOnSuggestion(action)
    changed('now')
    return ok
  },

  'chat.history': () =>
    systemRepo.listMessages(db(), 40).map((row) => ({ role: row.role === 'assistant' ? ('spidey' as const) : ('user' as const), text: row.content, ts: row.ts })),
  'chat.clear': () => {
    stopSpeaking()
    systemRepo.clearMessages(db())
    changed('chat')
    return ok
  },
  'chat.send': async ({ text }) => {
    // A new message interrupts whatever Spidey is still saying (barge-in, PRD 9.5).
    stopSpeaking()
    const outcome = await sendChat(text)
    speakTypedReply(outcome, text)
    changed('chat')
    return { reply: outcome.reply }
  },

  'plan.get': () => planView(db(), new Date()),
  'task.add': async ({ title, due, when, kind, estMinutes, priority }) => {
    // "fix the bug by tonight" from the quick add box: the date is parsed in code (PRD 8.3). A
    // button choice wins over words in the title, and the title keeps its words.
    const picked = when ? dueForChoice(when, new Date(), timeZone()) : null
    const split = picked ? { title, dueAt: picked } : due ? { title, dueAt: due } : splitTaskText(title, new Date(), timeZone())
    const task = (await callTool(
      'add_task',
      { title: split.title, ...(split.dueAt ? { dueAt: split.dueAt } : {}), ...(kind ? { kind } : {}), ...(estMinutes ? { estMinutes } : {}), ...(priority ? { priority } : {}) },
      toolContext()
    )) as Task
    changed('tasks')
    return taskRow(task)
  },
  'task.update': async ({ id, title, due: rawDue, when, status, priority, kind }) => {
    // A button choice becomes a deadline here; `when: null` clears it.
    const due = when === null ? null : when !== undefined ? (dueForChoice(when, new Date(), timeZone()) ?? undefined) : rawDue
    const task = (await callTool(
      'update_task',
      {
        id,
        ...(title !== undefined ? { title } : {}),
        ...(due !== undefined ? { dueAt: due } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(priority !== undefined ? { priority } : {}),
        ...(kind !== undefined ? { kind } : {})
      },
      toolContext()
    )) as Task
    changed('tasks')
    return taskRow(task)
  },
  'task.hideDone': ({ id }) => {
    hideDoneTasks(db(), new Date(), id)
    changed('tasks')
    return ok
  },
  'task.complete': async ({ id }) => {
    const result = (await callTool('complete_task', { id }, toolContext())) as { task: Task }
    celebrate()
    if (getMode() === 'deep') setMode('free')
    if (result.task.kind === 'project' || result.task.kind === 'career') offerDraft()
    changed('tasks')
    return ok
  },
  'quota.log': async ({ id }) => {
    await callTool('log_quota', { quotaId: id }, toolContext())
    changed('quotas')
    return ok
  },
  'goal.add': async ({ title, horizon }) => {
    await callTool('add_goal', { title, horizon }, toolContext())
    changed('goals')
    return ok
  },

  'learn.get': () => learnView(db(), new Date()),
  'topic.add': async ({ name, why }) => {
    await callTool('add_topic', { name, ...(why ? { why } : {}) }, toolContext())
    changed('learning')
    return ok
  },
  'topic.update': async ({ id, level, active, weight }) => {
    await callTool('set_topic', { topicId: id, ...(level ? { level } : {}), ...(active !== undefined ? { active } : {}), ...(weight ? { weight } : {}) }, toolContext())
    changed('learning')
    return ok
  },
  'topic.delete': ({ id }) => {
    learningRepo.deleteTopic(db(), id)
    changed('learning')
    return ok
  },
  'topic.plan': ({ id, format }) => topicPlan(db(), new Date(), id, format),
  'topic.start': ({ id, format }) => ({ sessionId: startTopic(id, format) }),
  'session.done': async ({ sessionId, note }) => {
    await callTool('complete_learning_session', { sessionId, ...(note.trim() ? { outputNote: note.trim() } : {}) }, toolContext())
    if (getMode() === 'deep') setMode('free')
    celebrate()
    offerDraft()
    changed('learning')
    return { draftOffered: true }
  },
  'item.done': async ({ id }) => {
    await callTool('mark_item_done', { itemId: id }, toolContext())
    celebrate()
    changed('learning')
    return ok
  },
  'item.skip': async ({ id }) => {
    await callTool('skip_item', { itemId: id }, toolContext())
    changed('learning')
    return ok
  },
  'item.minutes': async ({ id, minutes }) => {
    await callTool('set_item_minutes', { itemId: id, minutes }, toolContext())
    changed('learning')
    return ok
  },
  'track.preview': async ({ input, kind, name }) => {
    const preview = await previewFromInput({ input, kind, ...(name ? { name } : {}) }, fetchText)
    setPendingTrack(db(), { preview, options: {} })
    changed('learning')
    return { name: preview.name, kind: preview.kind, sourceUrl: preview.sourceUrl, text: previewToText(preview), items: previewItemCount(preview), modules: preview.modules.length }
  },
  'track.save': ({ name, kind, text, targetPerWeek, requireProject }) => {
    const pending = getPendingTrack(db())
    const saved = saveTrack(db(), new Date(), { name, kind, sourceUrl: pending?.preview.sourceUrl ?? null, text, options: { targetPerWeek, requireProject } })
    clearPendingTrack(db())
    changed('learning')
    return { items: saved.itemCount }
  },
  'track.discard': () => {
    clearPendingTrack(db())
    changed('learning')
    return ok
  },
  'track.update': async ({ id, active, weight, targetPerWeek, requireProject }) => {
    await callTool(
      'set_track',
      {
        trackId: id,
        ...(active !== undefined ? { active } : {}),
        ...(weight !== undefined ? { weight } : {}),
        ...(targetPerWeek !== undefined ? { targetPerWeek } : {}),
        ...(requireProject !== undefined ? { requireProject } : {})
      },
      toolContext()
    )
    changed('learning')
    return ok
  },
  'track.delete': ({ id }) => {
    learningRepo.deleteTrack(db(), id)
    changed('learning')
    return ok
  },
  'source.add': async ({ input, bucket, name }) => {
    const type = classifyYoutube(input) ? 'youtube_channel' : 'podcast_rss'
    const result = (await callTool('add_content_source', { type, urlOrHandle: input, bucket, ...(name ? { name } : {}) }, toolContext())) as {
      source: contentRepo.ContentSource
      added: number
      error?: string
    }
    changed('learning')
    return { name: result.source.name, added: result.added, ...(result.error ? { error: result.error } : {}) }
  },
  'source.refresh': async () => {
    const results = await syncAll(db(), fetchText, new Date(), true)
    changed('learning')
    return { added: results.reduce((sum, result) => sum + result.added, 0), errors: results.flatMap((result) => (result.error ? [result.error] : [])) }
  },
  'source.delete': ({ id }) => {
    contentRepo.deleteSource(db(), id)
    changed('learning')
    return ok
  },
  'watch.add': async ({ title, kind }) => {
    await callTool('add_watchlist_item', { title, kind }, toolContext())
    changed('learning')
    return ok
  },
  'watch.update': ({ id, status, lastEpisode }) => {
    contentRepo.updateWatchItem(db(), id, { ...(status ? { status } : {}), ...(lastEpisode !== undefined ? { lastEpisode } : {}) })
    changed('learning')
    return ok
  },
  'watch.delete': ({ id }) => {
    contentRepo.deleteWatchItem(db(), id)
    changed('learning')
    return ok
  },

  'posts.get': () => postsView(db(), new Date()),
  'posts.draft': async ({ platform, note }) => {
    const { provider } = toolContext()
    const result = await draftPosts({ db: db(), now: new Date(), provider: provider ?? null, platform, userNotes: note ?? null })
    changed('posts')
    return result.kind === 'question' ? { question: result.question } : { drafts: result.drafts.map(draftCard), usedLLM: result.usedLLM }
  },
  'posts.posted': ({ id }) => {
    markPosted(db(), id, new Date())
    celebrate()
    changed('posts')
    return ok
  },
  'posts.discard': ({ id }) => {
    systemRepo.setDraftStatus(db(), id, 'discarded')
    changed('posts')
    return ok
  },

  'settings.get': () => settingsView(),
  'settings.set': ({ key, value }) => {
    const clean = validateSetting(key, value)
    if (key === 'hotkey' && !registerHotkey(clean)) throw new Error(`${clean} is taken by another app, pick a different hotkey`)
    if (key === 'pet' && !listPets().some((pet) => pet.id === clean)) throw new Error(`no pet called ${clean}`)
    setSetting(db(), key, clean)
    if (key === 'pet') {
      announcePet()
      refreshTray()
    }
    if (key === 'tts_provider' && (clean === 'kokoro' || clean === 'fish')) warmKokoro()
    changed('settings')
    return ok
  },
  'settings.loginItem': ({ enabled }) => {
    setLaunchAtLogin(enabled)
    changed('settings')
    return ok
  },
  'settings.fullscreen': ({ enabled }) => {
    setSetting(db(), 'show_over_fullscreen', enabled ? 'on' : 'off')
    setShowOverFullscreen(enabled)
    changed('settings')
    return ok
  },
  'keys.save': ({ name, value }) => {
    if (name === 'sarvam' || name === 'fish') {
      const secret = name === 'fish' ? 'fish_api_key' : 'sarvam_api_key'
      if (value.trim() === '') {
        clearSecret(db(), secret)
        return { persisted: true }
      }
      return saveSecret(db(), secret, value)
    }
    const result = saveKey(db(), name, value)
    changed('settings')
    return { persisted: result.persisted }
  },
  'quota.save': ({ id, name, kind, targetPerWeek, active }) => {
    if (id) quotaRepo.updateQuota(db(), id, { name, kind, targetPerWeek, active })
    else quotaRepo.createQuota(db(), { name, kind, targetPerWeek, active })
    changed('quotas')
    return ok
  },
  'data.export': async () => {
    const parent = BrowserWindow.getFocusedWindow()
    const options = { defaultPath: join(app.getPath('downloads'), `spidey-export-${stamp().slice(0, 10)}.json`), filters: [{ name: 'JSON', extensions: ['json'] }] }
    const choice = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (choice.canceled || !choice.filePath) return { path: null }
    await writeFile(choice.filePath, JSON.stringify(exportAll(db(), stamp()), null, 2), 'utf8')
    return { path: choice.filePath }
  },
  'data.delete': ({ confirm }) => {
    if (confirm !== 'DELETE') throw new Error('type DELETE to confirm')
    deleteAll(db())
    for (const name of ['gemini_api_key', 'groq_api_key', 'sarvam_api_key', 'fish_api_key'] as const) clearSecret(db(), name)
    setMode('free', { source: 'default' })
    changed('all')
    openPanel('onboarding')
    return ok
  },
  'voice.test': async () => {
    const hasSarvam = Boolean(loadSecret(db(), 'sarvam_api_key') || process.env['SARVAM_API_KEY'])
    const usesSarvam = getSetting(db(), 'stt_provider') === 'sarvam' || getSetting(db(), 'tts_provider') === 'sarvam'
    if (getSetting(db(), 'tts_provider') === 'fish' && !(loadSecret(db(), 'fish_api_key') || process.env['FISH_API_KEY'])) return { ok: false, message: 'Add a Fish Audio key first.' }
    if (usesSarvam && !hasSarvam) return { ok: false, message: 'Add a Sarvam key first.' }
    let listening = 'Sarvam'
    if (getSetting(db(), 'stt_provider') !== 'sarvam') {
      const binary = whisperBinary()
      const model = whisperModel()
      if (!binary) return { ok: false, message: 'whisper-cli is not installed. See docs/voice-setup.md.' }
      if (!model) return { ok: false, message: 'No whisper model file found (ggml-*.bin). See docs/voice-setup.md.' }
      listening = binary
    }
    speak('Voice works. Press the hotkey and talk to me.')
    const provider = getSetting(db(), 'tts_provider')
    const speaking = provider === 'sarvam' ? `Sarvam, ${sarvamVoice().speaker}` : provider === 'macos_say' ? 'macOS say' : provider === 'fish' ? 'Fish Audio' : 'Kokoro'
    return { ok: true, message: `Listening with ${listening}, speaking with ${speaking}.` }
  },

  'onboarding.steps': () => ({ steps: ONBOARDING_STEPS, onboarded: isOnboarded(db()) }),
  'onboarding.answer': ({ step, answer }) => {
    const id = ONBOARDING_STEPS.find((entry) => entry.id === step)?.id
    if (!id) throw new Error(`unknown onboarding step ${step}`)
    return answerStep(toolContext(), id, answer)
  },
  'onboarding.addTopics': async ({ names }) => {
    for (const name of names) await callTool('add_topic', { name }, toolContext())
    changed('learning')
    return ok
  },
  'onboarding.finish': () => {
    const summary = finishOnboarding(db(), new Date())
    changed('all')
    guessModeOnWake()
    info('All set. I live here on the Dock now. Click me any time, or press the hotkey and talk.')
    return summary
  },
  'onboarding.restart': () => {
    openPanel('onboarding')
    return ok
  },

  'clipboard.write': ({ text }) => {
    clipboard.writeText(text)
    return ok
  },
  'shell.open': ({ url }) => {
    if (!/^https?:\/\//.test(url)) throw new Error('only web links open')
    void shell.openExternal(url)
    return ok
  },

  'voice.toggle': () => {
    toggleVoice()
    return ok
  },
  'voice.hold': ({ down }) => {
    if (down) void startRecording()
    else stopRecording()
    return ok
  },
  'voice.audio': ({ pcm, spoke }) => {
    void handleClip(pcm, spoke)
    return ok
  },
  'voice.error': ({ message }) => {
    recorderFailed(message)
    return ok
  }
}

export function registerApi(): void {
  ipcMain.handle(API_CHANNEL, async (_event, name: string, input: unknown) => {
    const handler = (handlers as Record<string, (input: unknown) => unknown>)[name]
    if (!handler) throw new Error(`unknown request ${name}`)
    return handler(input)
  })
}
