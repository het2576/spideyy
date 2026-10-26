// A little extra loudness for spoken replies. Cloud and local voices come back at a modest level,
// so the samples are scaled up in the WAV itself, with a soft limiter above 80% of full scale so
// loud syllables round off instead of crackling. Only 16 bit PCM and 32 bit float WAV are touched;
// anything else plays as it came.

const LOUDNESS: Record<string, number> = { normal: 1, louder: 1.4, loudest: 1.8 }
export const DEFAULT_LOUDNESS = 'louder'

/** The Settings choice as a gain; unknown values get the default. */
export function gainFor(setting: string): number {
  return LOUDNESS[setting] ?? LOUDNESS[DEFAULT_LOUDNESS]
}

/** Gain plus a soft knee: linear up to 0.8, then eased toward 1.0, never past it. */
function shape(x: number, gain: number): number {
  const y = x * gain
  const magnitude = Math.abs(y)
  if (magnitude <= 0.8) return y
  return Math.sign(y) * (0.8 + 0.2 * Math.tanh((magnitude - 0.8) / 0.2))
}

/** Finds a chunk by id in a RIFF file; returns its data offset and size, or null. */
function chunk(view: DataView, id: string): { offset: number; size: number } | null {
  let offset = 12
  while (offset + 8 <= view.byteLength) {
    const name = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3))
    const size = view.getUint32(offset + 4, true)
    if (name === id) return { offset: offset + 8, size: Math.min(size, view.byteLength - offset - 8) }
    offset += 8 + size + (size % 2)
  }
  return null
}

export function amplifyWav(wav: Uint8Array, gain: number): Uint8Array {
  if (gain === 1 || wav.byteLength < 44) return wav
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const tag = (at: number): string => String.fromCharCode(...wav.subarray(at, at + 4))
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return wav
  const fmt = chunk(view, 'fmt ')
  const data = chunk(view, 'data')
  if (!fmt || !data) return wav
  const format = view.getUint16(fmt.offset, true)
  const bits = view.getUint16(fmt.offset + 14, true)
  const pcm16 = format === 1 && bits === 16
  const float32 = format === 3 && bits === 32
  if (!pcm16 && !float32) return wav

  const out = new Uint8Array(wav)
  const target = new DataView(out.buffer)
  const step = bits / 8
  for (let at = data.offset; at + step <= data.offset + data.size; at += step) {
    if (pcm16) {
      const value = shape(view.getInt16(at, true) / 32768, gain)
      target.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(value * 32768))), true)
    } else {
      target.setFloat32(at, shape(view.getFloat32(at, true), gain), true)
    }
  }
  return out
}
