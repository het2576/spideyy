// Audio helpers shared by the renderer recorder and the main process (PRD 9.3). Pure typed-array
// code: no DOM, no Node, so both sides and the tests can use it.

export const TARGET_RATE = 16000

/** Box-filter decimation. Good enough for speech recognition, and cheap. */
export function downsample(input: Float32Array, inputRate: number, outputRate = TARGET_RATE): Float32Array {
  if (outputRate >= inputRate) return input
  const ratio = inputRate / outputRate
  const length = Math.floor(input.length / ratio)
  const out = new Float32Array(length)
  for (let index = 0; index < length; index++) {
    const start = Math.floor(index * ratio)
    const end = Math.min(input.length, Math.floor((index + 1) * ratio))
    let sum = 0
    for (let cursor = start; cursor < end; cursor++) sum += input[cursor]
    out[index] = sum / Math.max(1, end - start)
  }
  return out
}

export function floatTo16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length)
  for (let index = 0; index < input.length; index++) {
    const sample = Math.max(-1, Math.min(1, input[index]))
    out[index] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff)
  }
  return out
}

/** 16 bit mono PCM in a canonical 44 byte RIFF/WAVE header. */
export function encodeWav(samples: Int16Array, sampleRate = TARGET_RATE): Uint8Array {
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const write = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index))
  }

  write(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  write(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let index = 0; index < samples.length; index++) view.setInt16(44 + index * 2, samples[index], true)

  return new Uint8Array(buffer)
}

export function rms(frame: Float32Array): number {
  if (frame.length === 0) return 0
  let sum = 0
  for (const sample of frame) sum += sample * sample
  return Math.sqrt(sum / frame.length)
}

export type DetectorVerdict = 'continue' | 'silence' | 'no_speech' | 'max'

export type DetectorOptions = {
  sampleRate: number
  threshold?: number // RMS above this counts as speech
  silenceMs?: number // PRD 9.3: 1.5 seconds
  maxMs?: number // PRD 9.3: 30 seconds
  noSpeechMs?: number // give up when nothing is said at all
}

/** Energy threshold auto-stop (PRD 9.3). Feed it frames in order; it answers when to stop. */
export class SilenceDetector {
  elapsedMs = 0
  private quietMs = 0
  private heardSpeech = false
  private readonly options: Required<DetectorOptions>

  constructor(options: DetectorOptions) {
    this.options = { threshold: 0.015, silenceMs: 1500, maxMs: 30000, noSpeechMs: 6000, ...options }
  }

  get spoke(): boolean {
    return this.heardSpeech
  }

  push(frame: Float32Array): DetectorVerdict {
    const frameMs = (frame.length / this.options.sampleRate) * 1000
    this.elapsedMs += frameMs

    if (rms(frame) >= this.options.threshold) {
      this.heardSpeech = true
      this.quietMs = 0
    } else {
      this.quietMs += frameMs
    }

    if (this.elapsedMs >= this.options.maxMs) return 'max'
    if (this.heardSpeech && this.quietMs >= this.options.silenceMs) return 'silence'
    if (!this.heardSpeech && this.elapsedMs >= this.options.noSpeechMs) return 'no_speech'
    return 'continue'
  }
}
