// The typed contract between the main process and the two renderer windows. Types only: both sides
// import it, so a renamed field or a missing handler is a compile error, not a silent IPC miss.
//
// Requests go renderer -> main through `Api` (invoke, one handler per key). Events go main ->
// renderer through `Events` (broadcast to the windows that subscribed).

import type { LearnFormat, Mode, QuotaKind, QuotaStatus, Suggestion, Task, TaskKind, TopicLevel, TrackKind, WatchItem, WatchKind, WatchStatus } from '../core/types'

export type { Mode, LearnFormat, Suggestion, Task, QuotaStatus, WatchItem, TopicLevel, TrackKind }

export type PetState = 'idle' | 'talking' | 'nudging' | 'celebrating' | 'listening' | 'thinking' | 'sleeping' | 'held'
export type Accessory = 'none' | 'glasses' | 'headband'
export type PetMoment = 'waving' | 'failed' | 'jumping' | 'running'
export type PanelTab = 'now' | 'chat' | 'plan' | 'learn' | 'posts' | 'settings' | 'onboarding'

// --- bubble ----------------------------------------------------------------------

export type BubbleActionId =
  | 'start'
  | 'not_now'
  | 'wrong'
  | 'done'
  | 'skip'
  | 'copy_prompt'
  | 'open_link'
  | 'format'
  | 'open_panel'
  | 'draft_post'
  | 'set_mode'
  | 'keep_going'
  | 'answer'
  | 'dismiss'

export type BubbleAction = { id: BubbleActionId; label: string; style?: 'primary' | 'quiet'; payload?: string }

export type Bubble = {
  id: string
  text: string
  tone: 'nudge' | 'reply' | 'info' | 'question' | 'celebrate'
  /** Small line above the text, e.g. "Learning, 25 min". */
  meta?: string
  actions: BubbleAction[]
  /** Learning bubbles: switch format with one tap (PRD 10.0). */
  formats?: { current: LearnFormat; options: LearnFormat[] }
  /** A one-line answer field, e.g. "what did you build or note?". */
  input?: { placeholder: string }
  /** Questions stay until answered; everything else fades after about 8 seconds (PRD 5.2). */
  sticky?: boolean
  /** Voice failed: show the text with a small warning (PRD 9.6). */
  warning?: string
}

// --- views -----------------------------------------------------------------------

export type AppInfo = {
  mode: Mode
  pet: PetInfo
  accessory: Accessory
  isDev: boolean
  version: string
  onboarded: boolean
  hotkey: string
  reducedMotion: boolean
}

export type NowView = {
  suggestion: Suggestion
  headline: string
  mode: Mode
  modeSince: string
  modeEndsAt: string | null
  availableMinutes: number | null
  availableUntil: string | null
  snoozeUntil: string | null
  doneToday: { tasks: number; learningItems: number; minutesLogged: number }
  /** Consecutive days with something finished, alive through today. */
  streak: number
  urgent: { overdue: number; dueSoon: number }
  quotaBehind: QuotaStatus | null
  /** Up to three open tasks that come after the suggestion, in the same order Spidey picks them. */
  upNext: TaskRow[]
  llm: { ready: boolean; model: string; provider: string }
}

export type TaskRow = Task & { dueLabel: string | null; overdue: boolean }

export type PlanView = {
  overdue: TaskRow[]
  dueSoon: TaskRow[]
  doing: TaskRow[]
  projects: TaskRow[]
  other: TaskRow[]
  doneToday: TaskRow[]
  quotas: QuotaStatus[]
  goals: { id: number; title: string; horizon: string }[]
}

export type TopicCard = {
  id: number
  name: string
  why: string | null
  level: TopicLevel
  active: boolean
  weight: number
  lastTouchedAt: string | null
  sessionsDone: number
  lastOutput: string | null
}

export type TrackCard = {
  id: number
  name: string
  kind: TrackKind
  active: boolean
  weight: number
  targetPerWeek: number | null
  requireProject: boolean
  done: number
  total: number
  doneThisWeek: number
  next: { id: number; title: string; module: string | null; estMinutes: number | null; url: string | null } | null
  sourceUrl: string | null
}

export type PendingTrackView = { name: string; kind: TrackKind; sourceUrl: string | null; text: string; items: number; modules: number }

export type SourceCard = {
  id: number
  type: string
  name: string
  feedUrl: string | null
  bucket: 'grow' | 'chill'
  lastCheckedAt: string | null
  queued: number
}

export type GrowItem = { id: number; title: string; url: string | null; estMinutes: number | null; source: string | null; publishedAt: string | null; long: boolean }

export type LearnView = {
  topics: TopicCard[]
  tracks: TrackCard[]
  pending: PendingTrackView | null
  sources: SourceCard[]
  grow: GrowItem[]
  watchlist: WatchItem[]
  longVideosThisWeek: number
  longVideoCap: number
  shortVideoMaxMin: number
}

export type FastPlan = {
  topicId: number
  topicName: string
  format: LearnFormat
  estMinutes: number
  link: string | null
  prompt: string | null
  reason: string
}

export type DraftCard = { id: number; platform: 'x' | 'linkedin'; body: string; status: 'draft' | 'posted' | 'discarded'; createdAt: string; chars: number }

export type PostsView = { drafts: DraftCard[]; facts: string; quota: QuotaStatus | null }

export type DraftResponse = { question: string } | { drafts: DraftCard[]; usedLLM: boolean }

export type ProviderStatus = { provider: 'gemini' | 'groq'; model: string; hasKey: boolean; ready: boolean }

/** A Codex-format pet: an 8 column sheet of 192 x 208 cells, plus Spidey's optional extras sheet. */
export type PetInfo = { id: string; name: string; description: string; source: 'builtin' | 'codex' | 'petdex'; url: string; extrasUrl: string | null }

export type SettingsView = {
  values: Record<string, string>
  pets: PetInfo[]
  launchAtLogin: boolean
  launchAtLoginAvailable: boolean
  showOverFullscreen: boolean
  llm: ProviderStatus
  keys: { gemini: boolean; groq: boolean; sarvam: boolean; fish: boolean }
  whisperBinary: string | null
  /** The model whisper will use: the setting if that file exists, else one found on disk. */
  whisperModel: string | null
  voices: { name: string; locale: string }[]
  /** The active pet's own voice, which replaces tts_voice while that pet is on. */
  petVoice: string | null
  /** Kokoro voices (free, on this Mac). */
  kokoroVoices: { id: string; label: string }[]
  /** The active pet's own Kokoro voice, which replaces kokoro_voice while that pet is on. */
  petKokoroVoice: string | null
  /** Sarvam Bulbul models and their speakers. */
  sarvamVoices: Record<string, readonly string[]>
  /** The active pet's own Sarvam speaker, which replaces sarvam_speaker while that pet is on. */
  petSarvamSpeaker: string | null
  quotas: { id: number; name: string; kind: QuotaKind; targetPerWeek: number; active: boolean }[]
  dataPath: string
}

/** One chat line. `ts` is when it was said; `voice` marks a line that came from push-to-talk. */
export type ChatMessage = { role: 'user' | 'spidey'; text: string; ts?: string; voice?: boolean }

export type OnboardingStep = { id: string; question: string; placeholder: string; optional?: boolean }
export type OnboardingAnswer = { saved: string[]; notes: string[]; topicSuggestions?: string[]; trackPreview?: { items: number } }
export type OnboardingSummary = { goals: number; topics: number; sources: number; tracks: number; watchlist: number; quotas: number }

// --- requests (renderer -> main) ------------------------------------------------------

type Req<I, O> = { in: I; out: O }
type Ok = { ok: true }

export type Api = {
  'app.info': Req<void, AppInfo>
  'pet.interactive': Req<boolean, Ok>
  'pet.dragStart': Req<{ x: number; y: number }, Ok>
  'pet.dragMove': Req<{ x: number; y: number }, Ok>
  'pet.dragEnd': Req<void, Ok>
  'pet.click': Req<void, Ok>
  'pet.menu': Req<void, Ok>
  'pet.devState': Req<PetState | null, Ok>
  'bubble.action': Req<{ bubbleId: string; action: BubbleActionId; payload?: string; input?: string }, Ok>
  'bubble.closed': Req<{ bubbleId: string }, Ok>

  'panel.open': Req<{ tab?: PanelTab } | void, Ok>
  'panel.close': Req<void, Ok>

  'now.get': Req<void, NowView>
  'mode.set': Req<{ mode: Mode; minutes?: number }, Ok>
  'available.set': Req<{ minutes: number | null }, Ok>
  'nudges.snooze': Req<{ minutes: number | null }, Ok>
  'suggestion.act': Req<{ action: 'start' | 'not_now' | 'wrong' | 'done' | 'skip' }, Ok>

  'chat.history': Req<void, ChatMessage[]>
  /** Forgets the conversation (what the model remembers too). Tasks and settings stay. */
  'chat.clear': Req<void, Ok>
  'chat.send': Req<{ text: string }, { reply: string }>

  'plan.get': Req<void, PlanView>
  /** `when` is a button choice: 'today', 'tomorrow' or a YYYY-MM-DD date (by the end of that day). */
  'task.add': Req<{ title: string; due?: string; when?: string; kind?: TaskKind; estMinutes?: number; priority?: number }, TaskRow>
  'task.update': Req<{ id: number; title?: string; due?: string | null; when?: string | null; status?: 'todo' | 'doing' | 'dropped'; priority?: number; kind?: TaskKind }, TaskRow>
  /** Hides finished tasks from Done today (one by id, or all). Counts and the streak keep them. */
  'task.hideDone': Req<{ id?: number }, Ok>
  'task.complete': Req<{ id: number }, Ok>
  'quota.log': Req<{ id: number }, Ok>
  'goal.add': Req<{ title: string; horizon: 'week' | 'month' | 'quarter' | 'long' }, Ok>

  'learn.get': Req<void, LearnView>
  'topic.add': Req<{ name: string; why?: string }, Ok>
  'topic.update': Req<{ id: number; level?: TopicLevel; active?: boolean; weight?: number }, Ok>
  'topic.delete': Req<{ id: number }, Ok>
  'topic.plan': Req<{ id: number; format?: LearnFormat }, FastPlan>
  'topic.start': Req<{ id: number; format: LearnFormat }, { sessionId: number }>
  'session.done': Req<{ sessionId: number; note: string }, { draftOffered: boolean }>
  'item.done': Req<{ id: number }, Ok>
  'item.skip': Req<{ id: number }, Ok>
  'item.minutes': Req<{ id: number; minutes: number }, Ok>
  'track.preview': Req<{ input: string; kind: TrackKind; name?: string }, PendingTrackView>
  'track.save': Req<{ name: string; kind: TrackKind; text: string; targetPerWeek: number | null; requireProject: boolean }, { items: number }>
  'track.discard': Req<void, Ok>
  'track.update': Req<{ id: number; active?: boolean; weight?: number; targetPerWeek?: number | null; requireProject?: boolean }, Ok>
  'track.delete': Req<{ id: number }, Ok>
  'source.add': Req<{ input: string; bucket: 'grow' | 'chill'; name?: string }, { name: string; added: number; error?: string }>
  'source.refresh': Req<void, { added: number; errors: string[] }>
  'source.delete': Req<{ id: number }, Ok>
  'watch.add': Req<{ title: string; kind: WatchKind }, Ok>
  'watch.update': Req<{ id: number; status?: WatchStatus; lastEpisode?: string | null }, Ok>
  'watch.delete': Req<{ id: number }, Ok>

  'posts.get': Req<void, PostsView>
  'posts.draft': Req<{ platform: 'x' | 'linkedin'; note?: string }, DraftResponse>
  'posts.posted': Req<{ id: number }, Ok>
  'posts.discard': Req<{ id: number }, Ok>

  'settings.get': Req<void, SettingsView>
  'settings.set': Req<{ key: string; value: string }, Ok>
  'settings.loginItem': Req<{ enabled: boolean }, Ok>
  'settings.fullscreen': Req<{ enabled: boolean }, Ok>
  'keys.save': Req<{ name: 'gemini' | 'groq' | 'sarvam' | 'fish'; value: string }, { persisted: boolean }>
  'quota.save': Req<{ id?: number; name: string; kind: QuotaKind; targetPerWeek: number; active: boolean }, Ok>
  'data.export': Req<void, { path: string | null }>
  'data.delete': Req<{ confirm: 'DELETE' }, Ok>
  'voice.test': Req<void, { ok: boolean; message: string }>

  'onboarding.steps': Req<void, { steps: OnboardingStep[]; onboarded: boolean }>
  'onboarding.answer': Req<{ step: string; answer: string }, OnboardingAnswer>
  'onboarding.addTopics': Req<{ names: string[] }, Ok>
  'onboarding.finish': Req<void, OnboardingSummary>
  'onboarding.restart': Req<void, Ok>

  'clipboard.write': Req<{ text: string }, Ok>
  'shell.open': Req<{ url: string }, Ok>

  'voice.toggle': Req<void, Ok>
  'voice.hold': Req<{ down: boolean }, Ok>
  'voice.audio': Req<{ pcm: ArrayBuffer; reason: string; spoke: boolean }, Ok>
  'voice.error': Req<{ message: string }, Ok>
}

export type ApiName = keyof Api
export type ApiIn<K extends ApiName> = Api[K]['in']
export type ApiOut<K extends ApiName> = Api[K]['out']

// --- events (main -> renderer) ---------------------------------------------------------

export type Events = {
  'pet.state': PetState
  'pet.accessory': Accessory
  'pet.skin': PetInfo
  'pet.walk': { direction: 1 | -1 } | null
  /** A one-off animation on top of the state: wave hello, a failed shrug, a jump. */
  'pet.moment': PetMoment
  'bubble.show': Bubble
  'bubble.hide': string
  'mode.changed': Mode
  'data.changed': string
  'chat.append': ChatMessage
  'panel.tab': PanelTab
  'voice.command': 'start' | 'stop' | 'cancel'
  'voice.level': number
}

export type EventName = keyof Events

export const API_CHANNEL = 'spidey:invoke'
export const EVENT_PREFIX = 'spidey:event:'

/** The surface preload exposes on window.spidey. */
export type SpideyBridge = {
  call<K extends ApiName>(name: K, ...input: ApiIn<K> extends void ? [] : [ApiIn<K>]): Promise<ApiOut<K>>
  on<E extends EventName>(event: E, listener: (payload: Events[E]) => void): () => void
}
