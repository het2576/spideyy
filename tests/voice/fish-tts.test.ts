// Fish Audio text to speech without the network.
import { describe, expect, it } from 'vitest'
import { FISH_TTS_URL, fishBody, makeFishSynth } from '../../src/voice/tts/fish'

describe('fishBody', () => {
  it('asks for a WAV in the chosen voice', () => {
    expect(fishBody('Hello', 'abc123')).toEqual({ text: 'Hello', reference_id: 'abc123', format: 'wav', latency: 'balanced' })
  })
})

describe('makeFishSynth', () => {
  it('posts with the bearer key and the free developer model, and returns the audio bytes', async () => {
    const seen: { url?: string; init?: RequestInit }[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 })
    }) as unknown as typeof fetch
    const synth = makeFishSynth({ apiKey: () => 'k', voiceId: () => 'abc123', fetchImpl })
    expect(Array.from(await synth('Hi', 'ignored'))).toEqual([1, 2, 3])
    expect(seen[0].url).toBe(FISH_TTS_URL)
    const headers = seen[0].init!.headers as Record<string, string>
    expect(headers['Authorization']).toBe('Bearer k')
    expect(headers['model']).toBe('s2.1-pro-free')
    expect(JSON.parse(String(seen[0].init!.body))['reference_id']).toBe('abc123')
  })

  it('fails clearly without a key or voice id, or on an error status', async () => {
    await expect(makeFishSynth({ apiKey: () => null, voiceId: () => 'v' })('Hi', '')).rejects.toThrow(/key/i)
    await expect(makeFishSynth({ apiKey: () => 'k', voiceId: () => '' })('Hi', '')).rejects.toThrow(/voice/i)
    const fetchImpl = (async () => new Response('{}', { status: 402 })) as unknown as typeof fetch
    await expect(makeFishSynth({ apiKey: () => 'k', voiceId: () => 'v', fetchImpl })('Hi', '')).rejects.toThrow(/402/)
  })
})
