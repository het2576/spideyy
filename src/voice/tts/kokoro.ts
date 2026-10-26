// Kokoro text to speech (PRD 9.2 upgrade path: a natural free voice). Kokoro is an open 82M model
// that runs on this Mac, so reply text never leaves it and there is no key or bill.
// The model itself lives in a child process (electron/kokoro.ts); this class only splits the reply
// into sentences, synthesizes the next one while the current one plays, and stops on barge-in.

import { VoiceError, type TTSProvider } from '../types'
import { speakable } from './macos-say'
import { afplayPlayer, type Player } from './sarvam'

export const KOKORO_DEFAULT_VOICE = 'af_heart'

/** Voices from Kokoro-82M v1.0, best graded first: American (a) and British (b), female (f) and male (m). */
export const KOKORO_VOICES: readonly { id: string; label: string }[] = [
  { id: 'af_heart', label: 'Heart (US woman, warm)' },
  { id: 'af_bella', label: 'Bella (US woman, bright)' },
  { id: 'af_nicole', label: 'Nicole (US woman, soft)' },
  { id: 'af_sarah', label: 'Sarah (US woman)' },
  { id: 'af_sky', label: 'Sky (US woman, light)' },
  { id: 'am_michael', label: 'Michael (US man)' },
  { id: 'am_fenrir', label: 'Fenrir (US man, deep)' },
  { id: 'am_puck', label: 'Puck (US man, playful)' },
  { id: 'bf_emma', label: 'Emma (UK woman)' },
  { id: 'bm_george', label: 'George (UK man)' }
]

const SENTENCE_END = /(?<=[.!?])\s+/

/** Sentences, each at most `max` characters; long ones break on a comma or space, never mid-word. */
export function splitForSpeech(text: string, max = 220): string[] {
  const out: string[] = []
  for (const sentence of text.trim().split(SENTENCE_END)) {
    let rest = sentence.trim()
    while (rest.length > max) {
      const window = rest.slice(0, max)
      const cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf(' '))
      const at = cut > 0 ? cut : max
      out.push(rest.slice(0, at).replace(/,$/, '').trim())
      rest = rest.slice(at).trim()
    }
    if (rest !== '') out.push(rest)
  }
  return out
}

export type SentenceSynth = (text: string, voice: string) => Promise<Uint8Array>

export class SentenceTTS implements TTSProvider {
  name = 'sentence'
  private run = 0
  private playback: { stop(): void } | null = null

  constructor(private readonly options: { synth: SentenceSynth; player?: Player }) {}

  /** Resolves when playback ends or is stopped; rejects when the model could not speak. */
  async speak(text: string, opts: { voice?: string; rate?: number } = {}): Promise<void> {
    this.stop()
    const parts = splitForSpeech(speakable(text))
    if (parts.length === 0) return
    const mine = ++this.run
    const voice = opts.voice ?? KOKORO_DEFAULT_VOICE
    const player = this.options.player ?? afplayPlayer

    let next = this.options.synth(parts[0], voice)
    for (let i = 0; i < parts.length; i++) {
      let wav: Uint8Array
      try {
        wav = await next
      } catch (error) {
        if (this.run !== mine) return
        throw error instanceof VoiceError ? error : new VoiceError(error instanceof Error ? error.message : 'Kokoro failed')
      }
      if (this.run !== mine) return
      // Start the next sentence while this one plays, so there is no gap between them.
      next = i + 1 < parts.length ? this.options.synth(parts[i + 1], voice) : Promise.resolve(new Uint8Array())
      next.catch(() => undefined)
      const playback = player.play(wav)
      this.playback = playback
      await playback.done
      if (this.run !== mine) return
    }
  }

  stop(): void {
    this.run++
    this.playback?.stop()
    this.playback = null
  }
}
