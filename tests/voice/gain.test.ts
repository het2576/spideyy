// Making replies a little louder without crackle: a gain on the WAV samples with a soft limiter.
import { describe, expect, it } from 'vitest'
import { amplifyWav, gainFor } from '../../src/voice/gain'

/** A minimal WAV: RIFF header, fmt chunk, data chunk. */
function wav(format: 1 | 3, samples: number[]): Uint8Array {
  const bits = format === 1 ? 16 : 32
  const bytes = bits / 8
  const data = Buffer.alloc(samples.length * bytes)
  samples.forEach((value, i) => (format === 1 ? data.writeInt16LE(value, i * 2) : data.writeFloatLE(value, i * 4)))
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(format, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(24000, 24)
  header.writeUInt32LE(24000 * bytes, 28)
  header.writeUInt16LE(bytes, 32)
  header.writeUInt16LE(bits, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return new Uint8Array(Buffer.concat([header, data]))
}

function int16(out: Uint8Array): number[] {
  const buffer = Buffer.from(out)
  return [0, 1, 2].map((i) => buffer.readInt16LE(44 + i * 2))
}

describe('gainFor', () => {
  it('maps the setting to a gain, a bit louder by default', () => {
    expect(gainFor('normal')).toBe(1)
    expect(gainFor('louder')).toBeGreaterThan(1)
    expect(gainFor('loudest')).toBeGreaterThan(gainFor('louder'))
    expect(gainFor('nonsense')).toBe(gainFor('louder'))
  })
})

describe('amplifyWav', () => {
  it('scales quiet 16 bit samples by the gain', () => {
    const [a, b, c] = int16(amplifyWav(wav(1, [1000, -2000, 0]), 1.5))
    expect(a).toBe(1500)
    expect(b).toBe(-3000)
    expect(c).toBe(0)
  })

  it('never clips: loud peaks are softened, never past full scale', () => {
    const [a, b] = int16(amplifyWav(wav(1, [30000, -32000, 0]), 1.8))
    expect(a).toBeLessThanOrEqual(32767)
    expect(b).toBeGreaterThanOrEqual(-32768)
    expect(a).toBeGreaterThan(30000)
  })

  it('handles 32 bit float WAV (Kokoro)', () => {
    const out = Buffer.from(amplifyWav(wav(3, [0.2, -0.95, 0]), 1.5))
    expect(out.readFloatLE(44)).toBeCloseTo(0.3, 5)
    expect(Math.abs(out.readFloatLE(48))).toBeLessThanOrEqual(1)
  })

  it('leaves anything it does not understand, and gain 1, untouched', () => {
    const odd = new Uint8Array([1, 2, 3, 4])
    expect(amplifyWav(odd, 1.5)).toBe(odd)
    const plain = wav(1, [1000, 2000, 3000])
    expect(amplifyWav(plain, 1)).toBe(plain)
  })
})
