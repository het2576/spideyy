// Sarvam text to speech, Bulbul (PRD 9.2 upgrade path: natural Indian English and Hindi voices).
// Reply text leaves the Mac only when this provider is chosen in Settings (PRD 14).
//
// Checked against docs.sarvam.ai on 2026-10-22: POST /text-to-speech, JSON { text, language_code,
// model, speaker, pace, speech_sample_rate }, header `api-subscription-key`, response
// { audios: [base64 WAV] }. Text limit 2500 characters on bulbul:v3, 1500 on bulbul:v2.
// stop() aborts the request and kills playback, which is how the hotkey interrupts (PRD 9.5).

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VoiceError, type TTSProvider } from '../types'
import { speakable } from './macos-say'

export const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech'
export const SARVAM_TTS_DEFAULT_MODEL = 'bulbul:v3'
export const SARVAM_TTS_DEFAULT_SPEAKER = 'shubh'

/** Speakers per model, from the Sarvam docs. Names are lowercase and must match the model. */
export const SARVAM_TTS_VOICES: Record<string, readonly string[]> = {
  'bulbul:v3': [
    'shubh', 'aditya', 'ritu', 'priya', 'neha', 'rahul', 'pooja', 'rohan', 'simran', 'kavya', 'amit', 'dev', 'ishita',
    'shreya', 'ratan', 'varun', 'manan', 'sumit', 'roopa', 'kabir', 'aayan', 'ashutosh', 'advait', 'anand', 'tanya',
    'tarun', 'sunny', 'mani', 'gokul', 'vijay', 'shruti', 'suhani', 'mohit', 'kavitha', 'rehan', 'soham', 'rupali'
  ],
  'bulbul:v2': ['anushka', 'manisha', 'vidya', 'arya', 'abhilash', 'karun', 'hitesh']
}

const TEXT_LIMIT: Record<string, number> = { 'bulbul:v3': 2500, 'bulbul:v2': 1500 }

/** Settings keep a words per minute rate for `say`; 190 is normal speed, and Sarvam allows 0.5 to 2. */
export function paceFromRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1
  return Math.round(Math.min(2, Math.max(0.5, rate / 190)) * 100) / 100
}

export function sarvamTtsBody(text: string, opts: { model: string; speaker: string; pace: number }): Record<string, unknown> {
  return {
    text: text.slice(0, TEXT_LIMIT[opts.model] ?? 1500),
    language_code: 'en-IN',
    model: opts.model,
    speaker: opts.speaker,
    pace: opts.pace,
    speech_sample_rate: 24000
  }
}

/** Plays one WAV; `done` settles when playback ends or is stopped. Injected so tests play nothing. */
export type Player = { play(wav: Uint8Array): { done: Promise<void>; stop(): void } }

/** macOS `afplay` on a temp file, deleted afterwards. */
export const afplayPlayer: Player = {
  play(wav) {
    let child: ReturnType<typeof spawn> | null = null
    let stopped = false
    const done = (async () => {
      const dir = await mkdtemp(join(tmpdir(), 'spidey-tts-'))
      const file = join(dir, 'reply.wav')
      try {
        await writeFile(file, wav)
        if (stopped) return
        await new Promise<void>((resolve) => {
          child = spawn('afplay', [file], { stdio: 'ignore' })
          child.on('close', () => resolve())
          child.on('error', () => resolve())
        })
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })()
    return {
      done,
      stop: () => {
        stopped = true
        child?.kill('SIGTERM')
      }
    }
  }
}

export class SarvamTTS implements TTSProvider {
  name = 'sarvam'
  private controller: AbortController | null = null
  private playback: { stop(): void } | null = null

  constructor(
    private readonly options: {
      apiKey: string | null
      model: string
      speaker?: string
      fetchImpl?: typeof fetch
      player?: Player
      timeoutMs?: number
    }
  ) {}

  /** Resolves when playback ends or is stopped; rejects when the voice could not be fetched. */
  async speak(text: string, opts: { voice?: string; rate?: number } = {}): Promise<void> {
    this.stop()
    const line = speakable(text)
    if (line === '') return
    if (!this.options.apiKey) throw new VoiceError('No Sarvam key. Add one in Settings, Voice.')

    const controller = new AbortController()
    this.controller = controller
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 10000)
    let wav: Uint8Array
    try {
      const body = sarvamTtsBody(line, {
        model: this.options.model,
        speaker: opts.voice ?? this.options.speaker ?? SARVAM_TTS_DEFAULT_SPEAKER,
        pace: paceFromRate(opts.rate ?? 190)
      })
      const response = await (this.options.fetchImpl ?? fetch)(SARVAM_TTS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'api-subscription-key': this.options.apiKey },
        body: JSON.stringify(body),
        signal: controller.signal
      })
      const json = (await response.json().catch(() => ({}))) as { audios?: unknown }
      if (!response.ok) throw new VoiceError(`Sarvam answered ${response.status}`)
      const first = Array.isArray(json.audios) ? json.audios[0] : undefined
      if (typeof first !== 'string' || first === '') throw new VoiceError('Sarvam sent no audio')
      wav = Uint8Array.from(Buffer.from(first, 'base64'))
    } catch (error) {
      // Stopped on purpose (barge-in): nothing to say, nothing went wrong.
      if (controller.signal.aborted && this.controller !== controller) return
      if (error instanceof VoiceError) throw error
      throw new VoiceError(controller.signal.aborted ? 'Sarvam took too long' : 'Could not reach Sarvam')
    } finally {
      clearTimeout(timer)
    }
    if (this.controller !== controller) return

    const playback = (this.options.player ?? afplayPlayer).play(wav)
    this.playback = playback
    try {
      await playback.done
    } finally {
      if (this.playback === playback) this.playback = null
      if (this.controller === controller) this.controller = null
    }
  }

  stop(): void {
    this.controller?.abort()
    this.controller = null
    this.playback?.stop()
    this.playback = null
  }
}
