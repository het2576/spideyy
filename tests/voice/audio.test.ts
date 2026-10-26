// Audio helpers for push-to-talk (PRD 9.3): 16 kHz mono PCM, a WAV container, and the auto-stop
// rules (1.5 seconds of silence after speech, 30 seconds max).
import { describe, expect, it } from 'vitest'
import { SilenceDetector, downsample, encodeWav, floatTo16, rms } from '../../src/voice/audio'

describe('downsample', () => {
  it('turns 48 kHz into 16 kHz with a third of the samples', () => {
    const input = new Float32Array(48000).fill(0.5)
    const out = downsample(input, 48000, 16000)
    expect(out.length).toBe(16000)
    expect(out[100]).toBeCloseTo(0.5)
  })

  it('leaves 16 kHz alone', () => {
    const input = new Float32Array([0.1, 0.2])
    expect(Array.from(downsample(input, 16000, 16000))).toEqual(Array.from(input))
  })
})

describe('floatTo16', () => {
  it('clamps and scales to signed 16 bit', () => {
    expect(Array.from(floatTo16(new Float32Array([0, 1, -1, 2, -2])))).toEqual([0, 32767, -32768, 32767, -32768])
  })
})

describe('encodeWav', () => {
  it('writes a valid 44 byte header for 16 kHz mono 16 bit', () => {
    const wav = encodeWav(new Int16Array([1, 2, 3]), 16000)
    const view = new DataView(wav.buffer)
    const text = (offset: number): string => String.fromCharCode(...wav.slice(offset, offset + 4))
    expect(wav.length).toBe(44 + 6)
    expect(text(0)).toBe('RIFF')
    expect(text(8)).toBe('WAVE')
    expect(text(36)).toBe('data')
    expect(view.getUint32(4, true)).toBe(36 + 6)
    expect(view.getUint16(22, true)).toBe(1) // mono
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint16(34, true)).toBe(16) // bits
    expect(view.getUint32(40, true)).toBe(6)
    expect(view.getInt16(46, true)).toBe(2)
  })
})

describe('SilenceDetector', () => {
  const frame = (level: number): Float32Array => new Float32Array(1600).fill(level) // 100 ms at 16 kHz
  const make = (): SilenceDetector => new SilenceDetector({ sampleRate: 16000 })

  it('measures loudness', () => {
    expect(rms(frame(0.5))).toBeCloseTo(0.5)
  })

  it('stops after 1.5 seconds of silence once speech has started', () => {
    const detector = make()
    for (let i = 0; i < 5; i++) expect(detector.push(frame(0.2))).toBe('continue')
    for (let i = 0; i < 14; i++) expect(detector.push(frame(0))).toBe('continue')
    expect(detector.push(frame(0))).toBe('silence')
  })

  it('does not stop on silence before any speech, until the no-speech limit', () => {
    const detector = make()
    for (let i = 0; i < 59; i++) expect(detector.push(frame(0))).toBe('continue')
    expect(detector.push(frame(0))).toBe('no_speech')
  })

  it('stops at 30 seconds no matter what', () => {
    const detector = make()
    let result = 'continue'
    for (let i = 0; i < 300 && result === 'continue'; i++) result = detector.push(frame(0.2))
    expect(result).toBe('max')
    expect(detector.elapsedMs).toBe(30000)
  })
})
