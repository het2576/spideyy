// Sarvam text to speech without the network or a real audio player (PRD 9.2 upgrade path).
import { describe, expect, it } from 'vitest'
import { SARVAM_TTS_URL, SarvamTTS, paceFromRate, sarvamTtsBody, type Player } from '../../src/voice/tts/sarvam'

const wavBase64 = Buffer.from('RIFF....WAVEfmt ').toString('base64')

function okFetch(seen: { url?: string; init?: RequestInit }[]): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    seen.push({ url, init })
    return new Response(JSON.stringify({ request_id: 'r', audios: [wavBase64] }), { status: 200 })
  }) as unknown as typeof fetch
}

/** A player that records what it was asked to play and finishes when told to. */
function fakePlayer(): Player & { played: Uint8Array[]; finish: () => void; killed: number } {
  let done: (() => void) | null = null
  const player = {
    played: [] as Uint8Array[],
    killed: 0,
    finish: () => done?.(),
    play(wav: Uint8Array) {
      player.played.push(wav)
      return {
        done: new Promise<void>((resolve) => (done = resolve)),
        stop: () => {
          player.killed++
          done?.()
        }
      }
    }
  }
  return player
}

describe('sarvamTtsBody', () => {
  it('asks bulbul for Indian English with the chosen speaker and pace', () => {
    expect(sarvamTtsBody('Hello there', { model: 'bulbul:v3', speaker: 'priya', pace: 1.2 })).toEqual({
      text: 'Hello there',
      language_code: 'en-IN',
      model: 'bulbul:v3',
      speaker: 'priya',
      pace: 1.2,
      speech_sample_rate: 24000
    })
  })

  it('keeps text under the model limit', () => {
    expect(sarvamTtsBody('a'.repeat(3000), { model: 'bulbul:v3', speaker: 'shubh', pace: 1 }).text).toHaveLength(2500)
    expect(sarvamTtsBody('a'.repeat(3000), { model: 'bulbul:v2', speaker: 'anushka', pace: 1 }).text).toHaveLength(1500)
  })
})

describe('paceFromRate', () => {
  it('maps the words per minute setting onto Sarvam pace, 190 being normal', () => {
    expect(paceFromRate(190)).toBe(1)
    expect(paceFromRate(285)).toBe(1.5)
    expect(paceFromRate(20)).toBe(0.5)
    expect(paceFromRate(900)).toBe(2)
    expect(paceFromRate(Number.NaN)).toBe(1)
  })
})

describe('SarvamTTS', () => {
  it('fetches the voice, plays the decoded WAV and resolves when playback ends', async () => {
    const seen: { url?: string; init?: RequestInit }[] = []
    const player = fakePlayer()
    const tts = new SarvamTTS({ apiKey: 'k', model: 'bulbul:v3', fetchImpl: okFetch(seen), player })
    const speaking = tts.speak('Open **this** https://x.test now', { voice: 'priya', rate: 190 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(player.played).toHaveLength(1)
    expect(Buffer.from(player.played[0]).toString()).toBe('RIFF....WAVEfmt ')
    player.finish()
    await speaking

    expect(seen[0].url).toBe(SARVAM_TTS_URL)
    expect((seen[0].init!.headers as Record<string, string>)['api-subscription-key']).toBe('k')
    const body = JSON.parse(String(seen[0].init!.body)) as Record<string, unknown>
    expect(body['speaker']).toBe('priya')
    expect(body['text']).toBe('Open this the link now')
  })

  it('stops playback for barge-in', async () => {
    const player = fakePlayer()
    const tts = new SarvamTTS({ apiKey: 'k', model: 'bulbul:v3', fetchImpl: okFetch([]), player })
    const speaking = tts.speak('Long reply')
    await new Promise((resolve) => setTimeout(resolve, 0))
    tts.stop()
    await speaking
    expect(player.killed).toBe(1)
  })

  it('fails clearly without a key or on an error status, so the caller can fall back', async () => {
    await expect(new SarvamTTS({ apiKey: null, model: 'bulbul:v3', player: fakePlayer() }).speak('hi')).rejects.toThrow(/key/i)
    const fetchImpl = (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch
    await expect(new SarvamTTS({ apiKey: 'k', model: 'bulbul:v3', fetchImpl, player: fakePlayer() }).speak('hi')).rejects.toThrow(/403/)
  })

  it('says nothing for empty text', async () => {
    const player = fakePlayer()
    await new SarvamTTS({ apiKey: 'k', model: 'bulbul:v3', fetchImpl: okFetch([]), player }).speak('  ')
    expect(player.played).toHaveLength(0)
  })
})
