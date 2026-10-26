// Fish Audio text to speech (optional cloud voice). The voice is whatever model id Settings holds, so
// Spidey ships no voice of its own. Reply text leaves the Mac only when this provider is chosen (PRD 14).
//
// Checked against docs.fish.audio on 2026-10-23: POST /v1/tts, header `Authorization: Bearer <key>`,
// optional header `model` (s2.1-pro-free is the free developer tier), JSON { text, reference_id, format },
// response is the audio bytes.

import { VoiceError } from '../types'
import type { SentenceSynth } from './kokoro'

export const FISH_TTS_URL = 'https://api.fish.audio/v1/tts'
export const FISH_MODEL = 's2.1-pro-free'

export function fishBody(text: string, voiceId: string): Record<string, unknown> {
  return { text, reference_id: voiceId, format: 'wav', latency: 'balanced' }
}

/** A sentence to WAV bytes. Key and voice are read per call so Settings changes apply at once. */
export function makeFishSynth(options: {
  apiKey: () => string | null
  voiceId: () => string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): SentenceSynth {
  return async (text) => {
    const key = options.apiKey()
    if (!key) throw new VoiceError('No Fish Audio key. Add one in Settings, Voice.')
    const voiceId = options.voiceId().trim()
    if (voiceId === '') throw new VoiceError('No Fish Audio voice id. Paste one in Settings, Voice.')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000)
    try {
      const response = await (options.fetchImpl ?? fetch)(FISH_TTS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, model: FISH_MODEL },
        body: JSON.stringify(fishBody(text, voiceId)),
        signal: controller.signal
      })
      if (!response.ok) throw new VoiceError(`Fish Audio answered ${response.status}`)
      return new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      if (error instanceof VoiceError) throw error
      throw new VoiceError(controller.signal.aborted ? 'Fish Audio took too long' : 'Could not reach Fish Audio')
    } finally {
      clearTimeout(timer)
    }
  }
}
