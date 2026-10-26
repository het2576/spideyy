// Voice provider contracts, exactly as PRD 9.1 writes them. Both sides are swappable (PRD 3.7).
// Uint8Array stands in for Buffer so the type has no Node dependency; a Buffer is a Uint8Array.

export interface STTProvider {
  name: string
  transcribe(audio: { data: Uint8Array; mime: 'audio/wav'; sampleRate: 16000 }): Promise<{ text: string; lang?: string }>
}

export interface TTSProvider {
  name: string
  /** Resolves when finished or stopped. */
  speak(text: string, opts?: { voice?: string; rate?: number }): Promise<void>
  /** Used for barge-in. */
  stop(): void
}

export class VoiceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VoiceError'
  }
}
