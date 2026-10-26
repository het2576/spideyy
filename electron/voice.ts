// Push-to-talk (PRD 9). The global hotkey toggles recording; the panel mic button is press and
// hold. Recording happens in the pet window (getUserMedia), which streams nothing: it sends one
// 16 kHz PCM clip when it stops. Here the clip becomes a WAV, then text, then a normal chat turn,
// then speech. Any failure shows the text with a warning and never blocks the app (PRD 9.6).
import { app, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { getSetting } from '../src/db/settings'
import { encodeWav, TARGET_RATE } from '../src/voice/audio'
import { SarvamSTT, SARVAM_DEFAULT_MODEL } from '../src/voice/stt/sarvam'
import { findWhisperBinary, findWhisperModel, WhisperCppSTT } from '../src/voice/stt/whisper-cpp'
import { defaultVoice, fishVoiceFor, parseVoiceMap, petKokoroVoice, petSarvamSpeaker, petVoice, voicePackFor } from '../src/voice/pet-voice'
import { MacSayTTS, parseVoices } from '../src/voice/tts/macos-say'
import { KOKORO_DEFAULT_VOICE, KOKORO_VOICES, SentenceTTS } from '../src/voice/tts/kokoro'
import { afplayPlayer, SARVAM_TTS_DEFAULT_MODEL, SARVAM_TTS_DEFAULT_SPEAKER, SARVAM_TTS_VOICES, SarvamTTS, type Player } from '../src/voice/tts/sarvam'
import { amplifyWav, DEFAULT_LOUDNESS, gainFor } from '../src/voice/gain'
import type { STTProvider } from '../src/voice/types'
import { emitTo } from './bus'
import { sendChat, type ChatOutcome } from './chat'
import { getMode } from './state'
import { db } from './context'
import { cachedSynth, fileCache } from '../src/voice/tts/cache'
import { makeFishSynth } from '../src/voice/tts/fish'
import { kokoroSynth } from './kokoro'
import { playClip, stopClip } from './voicepack'
import { chatEvent, type VoiceEvent } from '../src/voice/voicepack'
import { setPetFlag } from './pet'
import { currentPet } from './pets'
import { loadSecret } from './secrets'
import { getPetWindow } from './windows'

const tts = new MacSayTTS()

/** The current pet's own Fish Audio voice (Settings), else the default voice id. */
function fishVoice(): string {
  // Noir Webling sounds like Spidey, so it reads Spidey's entry (voicePackFor).
  return fishVoiceFor(voicePackFor(currentPet().id), parseVoiceMap(setting('fish_voices', '{}')), setting('fish_voice_id', ''))
}

/** Settings, Voice loudness: a little louder than the voices come back, by default. */
function loudness(): number {
  return gainFor(setting('voice_loudness', DEFAULT_LOUDNESS))
}

// Every synthesized reply plays through this: the WAV is boosted (with a soft limiter) first.
const loudPlayer: Player = { play: (wav) => afplayPlayer.play(amplifyWav(wav, loudness())) }

const kokoro = new SentenceTTS({ synth: kokoroSynth, player: loudPlayer })
// Fish Audio costs credits per sentence, and Spidey repeats itself, so sentences are cached on disk.
const fish = new SentenceTTS({
  synth: cachedSynth(
    makeFishSynth({ apiKey: () => loadSecret(db(), 'fish_api_key') ?? process.env['FISH_API_KEY'] ?? null, voiceId: () => fishVoice() }),
    fileCache(join(app.getPath('userData'), 'tts-cache', 'fish')),
    () => fishVoice()
  ),
  player: loudPlayer
})
let cloud: SarvamTTS | null = null
let recording = false
let lastThinkingClip = 0
let speaking = false
let showReply: ((text: string, warning?: string) => void) | null = null

/** companion.ts installs this so voice replies land in a bubble without a circular import. */
export function onVoiceReply(fn: (text: string, warning?: string) => void): void {
  showReply = fn
}

function setting(key: string, fallback: string): string {
  const value = getSetting(db(), key)
  return value === null || value === '' ? fallback : value
}

export function voiceRepliesOn(): boolean {
  return setting('voice_replies', 'on') === 'on' && setting('tts_provider', 'kokoro') !== 'off'
}

export function isSpeaking(): boolean {
  return speaking
}

let voiceCache: { name: string; locale: string }[] | null = null

/** English and Hindi voices from `say -v ?`, read once. */
export async function installedVoices(): Promise<{ name: string; locale: string }[]> {
  if (voiceCache) return voiceCache
  try {
    const { stdout } = await promisify(execFile)('say', ['-v', '?'])
    voiceCache = parseVoices(stdout).filter((voice) => voice.locale.startsWith('en_') || voice.locale.startsWith('hi_'))
  } catch {
    voiceCache = []
  }
  return voiceCache
}

/** The active pet's own voice (Nezuko has one), or null to use the Settings voice. */
export async function activePetVoice(): Promise<string | null> {
  const voices = await installedVoices()
  return petVoice(currentPet().id, voices.map((voice) => voice.name))
}

/** The Sarvam model and speaker from Settings, with the active pet's own speaker winning. */
export function sarvamVoice(): { model: string; speaker: string } {
  const model = setting('sarvam_tts_model', SARVAM_TTS_DEFAULT_MODEL)
  const speakers = SARVAM_TTS_VOICES[model] ?? []
  const own = petSarvamSpeaker(currentPet().id)
  const chosen = own ?? setting('sarvam_speaker', SARVAM_TTS_DEFAULT_SPEAKER)
  // A speaker has to belong to the model; fall back to the model's first voice.
  return { model, speaker: speakers.includes(chosen) ? chosen : (speakers[0] ?? SARVAM_TTS_DEFAULT_SPEAKER) }
}

/** The Kokoro voice from Settings, with the active pet's own voice winning. */
function kokoroVoice(): string {
  const chosen = petKokoroVoice(currentPet().id) ?? setting('kokoro_voice', KOKORO_DEFAULT_VOICE)
  return KOKORO_VOICES.some((voice) => voice.id === chosen) ? chosen : KOKORO_DEFAULT_VOICE
}

function sarvamKey(): string | null {
  return loadSecret(db(), 'sarvam_api_key') ?? process.env['SARVAM_API_KEY'] ?? null
}

async function speakWithSay(text: string, rate: number): Promise<void> {
  const own = await activePetVoice()
  // Barge-in may have landed while the voice list loaded.
  if (!speaking) return
  const chosen = setting('tts_voice', '')
  // Albert and other novelty voices are what a stale setting tends to hold; use a natural one instead.
  const voice = own ?? (chosen === '' || chosen === 'Albert' ? defaultVoice((await installedVoices()).map((v) => v.name)) : chosen)
  await tts.speak(text, { ...(voice ? { voice } : {}), ...(Number.isFinite(rate) ? { rate } : {}) })
}

/** A voice pack clip on its own (no spoken text after it). Silent when replies are off or there is no clip. */
export function playMoment(event: VoiceEvent): void {
  if (!voiceRepliesOn()) return
  void playClip(event, loudness())
}

/**
 * Speaks `text`. One voice line per reply: with `opener`, a voice pack clip that fits the moment
 * plays instead of reading the text out (the text is still in the bubble and the chat). With no
 * clip for it, the text is spoken as usual.
 */
export function speak(text: string, opener?: VoiceEvent): void {
  if (!voiceRepliesOn() || text.trim() === '') return
  stopClip()
  speaking = true
  setPetFlag('talking', true)
  const rate = Number(setting('tts_rate', '190'))
  const run = async (): Promise<void> => {
    if (opener && (await playClip(opener, loudness()))) return
    // Barge-in may have landed while looking for a clip.
    if (!speaking) return
    const provider = setting('tts_provider', 'kokoro')
    if (provider === 'fish') {
      try {
        await fish.speak(text)
        return
      } catch {
        // Fall through to the free local voice, then the Mac voice (PRD 9.6).
        if (!speaking) return
      }
    }
    if (provider === 'kokoro' || provider === 'fish') {
      try {
        await kokoro.speak(text, { voice: kokoroVoice() })
        return
      } catch {
        // PRD 9.6: the model may still be loading or downloading; the Mac voice covers this reply.
        if (!speaking) return
      }
    }
    if (provider === 'sarvam') {
      const { model, speaker } = sarvamVoice()
      cloud = new SarvamTTS({ apiKey: sarvamKey(), model, player: loudPlayer })
      try {
        await cloud.speak(text, { voice: speaker, rate })
        return
      } catch {
        // PRD 9.6: voice never blocks. Sarvam failed, so the Mac voice says it instead.
        if (!speaking) return
      }
    }
    await speakWithSay(text, rate)
  }
  void run().finally(() => {
    speaking = false
    setPetFlag('talking', false)
  })
}

/** Barge-in (PRD 9.5): stop talking immediately. */
export function stopSpeaking(): void {
  stopClip()
  tts.stop()
  kokoro.stop()
  fish.stop()
  cloud?.stop()
  speaking = false
  setPetFlag('talking', false)
}

async function micAllowed(): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  const status = systemPreferences.getMediaAccessStatus('microphone')
  if (status === 'granted') return true
  if (status === 'denied' || status === 'restricted') return false
  return systemPreferences.askForMediaAccess('microphone')
}

export async function startRecording(): Promise<void> {
  if (recording) return
  if (!(await micAllowed())) {
    showReply?.('I cannot hear you yet. Allow the microphone for Spidey in System Settings, Privacy and Security.', 'Microphone is off')
    return
  }
  recording = true
  setPetFlag('listening', true)
  emitTo(getPetWindow(), 'voice.command', 'start')
}

export function stopRecording(): void {
  if (!recording) return
  emitTo(getPetWindow(), 'voice.command', 'stop')
}

/** The hotkey: stop speech if Spidey is talking, otherwise start or stop recording. */
export function toggleVoice(): void {
  if (speaking) {
    stopSpeaking()
    void startRecording()
    return
  }
  if (recording) stopRecording()
  else void startRecording()
}

export function sttProvider(): STTProvider {
  if (setting('stt_provider', 'local_whisper') === 'sarvam') {
    return new SarvamSTT({ apiKey: loadSecret(db(), 'sarvam_api_key') ?? process.env['SARVAM_API_KEY'] ?? null, model: setting('sarvam_model', SARVAM_DEFAULT_MODEL) })
  }
  return new WhisperCppSTT({ binary: setting('whisper_bin', '') || null, model: setting('whisper_model', '') || null })
}

/** The model file whisper will actually use: the setting if it exists, else one found on disk. */
export function whisperModel(): string | null {
  return findWhisperModel(setting('whisper_model', '') || null)
}

export function whisperBinary(): string | null {
  return findWhisperBinary(setting('whisper_bin', '') || null)
}

function latency(stages: Record<string, number>): void {
  if (process.env['NODE_ENV'] === 'production') return
  // PRD 9.5 targets: transcript under 2 s for a 5 s clip, reply under 3 s.
  console.log('[spidey voice]', Object.entries(stages).map(([name, ms]) => `${name} ${Math.round(ms)}ms`).join(', '))
}

/** The recorder finished: transcribe, run the turn, show and speak the reply. */
export async function handleClip(pcm: ArrayBuffer, spoke: boolean): Promise<void> {
  recording = false
  setPetFlag('listening', false)
  if (!spoke || pcm.byteLength < TARGET_RATE / 4) {
    showReply?.('I did not catch anything. Press the hotkey and talk, I stop when you pause.')
    return
  }

  const started = performance.now()
  setPetFlag('thinking', true)
  let text: string
  try {
    const wav = encodeWav(new Int16Array(pcm), TARGET_RATE)
    const audio = { data: wav, mime: 'audio/wav' as const, sampleRate: TARGET_RATE as 16000 }
    try {
      text = (await sttProvider().transcribe(audio)).text
    } catch (cloudError) {
      // The cloud key may be unreadable (Keychain not approved) or the network down: the local model needs neither.
      if (setting('stt_provider', 'local_whisper') !== 'sarvam') throw cloudError
      text = (await new WhisperCppSTT({ binary: setting('whisper_bin', '') || null, model: setting('whisper_model', '') || null }).transcribe(audio)).text
    }
  } catch (error) {
    setPetFlag('thinking', false)
    showReply?.('Voice did not work this time, so type it in the chat instead.', error instanceof Error ? error.message : 'Speech to text failed')
    return
  }
  const transcribed = performance.now()
  setPetFlag('thinking', false)

  if (text.trim() === '') {
    showReply?.('I heard you but could not make out the words. Try once more?')
    return
  }

  // "Hold on" only helps when the answer is slow, and it gets old fast, so: after 3 s, once per 10 min.
  const slow = setTimeout(() => {
    if (Date.now() - lastThinkingClip < 10 * 60000) return
    lastThinkingClip = Date.now()
    playMoment('thinking')
  }, 3000)
  const outcome = await sendChat(text, { voice: true }).finally(() => clearTimeout(slow))
  const replied = performance.now()
  latency({ stt: transcribed - started, reply: replied - transcribed })
  showReply?.(outcome.reply)
  speak(outcome.reply, replyOpener(outcome, text))
}

/** The clip that fits a chat reply: the model failed, something got finished, or the words themselves. */
function replyOpener(outcome: ChatOutcome, text: string): VoiceEvent | undefined {
  return outcome.fallback ? 'error' : (outcome.moment ?? chatEvent(text) ?? undefined)
}

/**
 * Typed chat replies are spoken as well, so typing and talking feel like the same Spidey. Off with
 * the speaker button in Chat, and never in Class mode, where a voice out of nowhere is the last
 * thing wanted (PRD 5.3).
 */
export function speakTypedReply(outcome: ChatOutcome, text: string): void {
  if (setting('chat_voice', 'on') !== 'on' || getMode() === 'class') return
  speak(outcome.reply, replyOpener(outcome, text))
}

export function recorderFailed(message: string): void {
  recording = false
  setPetFlag('listening', false)
  showReply?.('The microphone did not start, so type it in the chat instead.', message)
}

export function isRecording(): boolean {
  return recording
}
