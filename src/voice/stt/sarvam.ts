// Sarvam speech to text (PRD 9.2 upgrade path, good for Hinglish and Indian accents). Audio leaves
// the Mac only when this provider is chosen in Settings (PRD 14).
//
// Checked against docs.sarvam.ai on 2026-10-22: POST /speech-to-text, multipart form with `file`,
// `model` (saaras:v4 default) and `language_code` ("unknown" auto-detects), header
// `api-subscription-key`, response { transcript, language_code }.

import { VoiceError, type STTProvider } from '../types'

export const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text'
export const SARVAM_DEFAULT_MODEL = 'saaras:v4'

export class SarvamSTT implements STTProvider {
  name = 'sarvam'

  constructor(
    private readonly options: { apiKey: string | null; model?: string; fetchImpl?: typeof fetch; timeoutMs?: number }
  ) {}

  async transcribe(audio: { data: Uint8Array; mime: 'audio/wav'; sampleRate: 16000 }): Promise<{ text: string; lang?: string }> {
    if (!this.options.apiKey) throw new VoiceError('No Sarvam key. Add one in Settings, Voice.')

    const form = new FormData()
    // Copy into a fresh ArrayBuffer so the Blob never aliases a pooled Node buffer.
    form.append('file', new Blob([audio.data.slice().buffer as ArrayBuffer], { type: audio.mime }), 'clip.wav')
    form.append('model', this.options.model ?? SARVAM_DEFAULT_MODEL)
    form.append('language_code', 'unknown')

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 15000)
    try {
      const response = await (this.options.fetchImpl ?? fetch)(SARVAM_STT_URL, {
        method: 'POST',
        headers: { 'api-subscription-key': this.options.apiKey },
        body: form,
        signal: controller.signal
      })
      const body = (await response.json().catch(() => ({}))) as { transcript?: unknown; language_code?: unknown; error?: unknown }
      if (!response.ok) throw new VoiceError(`Sarvam answered ${response.status}`)
      const text = typeof body.transcript === 'string' ? body.transcript.trim() : ''
      return typeof body.language_code === 'string' ? { text, lang: body.language_code } : { text }
    } catch (error) {
      if (error instanceof VoiceError) throw error
      throw new VoiceError(controller.signal.aborted ? 'Sarvam took too long' : 'Could not reach Sarvam')
    } finally {
      clearTimeout(timer)
    }
  }
}
