// Kokoro local text to speech without the model or a real audio player.
import { describe, expect, it } from 'vitest'
import { SentenceTTS, KOKORO_DEFAULT_VOICE, splitForSpeech } from '../../src/voice/tts/kokoro'
import type { Player } from '../../src/voice/tts/sarvam'

function fakePlayer(): Player & { played: string[]; killed: number } {
  const player = {
    played: [] as string[],
    killed: 0,
    play(wav: Uint8Array) {
      player.played.push(Buffer.from(wav).toString())
      return { done: Promise.resolve(), stop: () => void player.killed++ }
    }
  }
  return player
}

describe('splitForSpeech', () => {
  it('splits on sentence ends so the first sentence can start playing early', () => {
    expect(splitForSpeech('Hi there. You have two lessons! Ready?')).toEqual(['Hi there.', 'You have two lessons!', 'Ready?'])
  })

  it('breaks an over-long sentence on commas or spaces, never mid-word', () => {
    const long = 'word '.repeat(80).trim()
    const parts = splitForSpeech(long, 100)
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(100)
      expect(part.startsWith('word')).toBe(true)
    }
  })

  it('returns nothing for blank text', () => {
    expect(splitForSpeech('   ')).toEqual([])
  })
})

describe('SentenceTTS', () => {
  it('synthesizes each sentence with the voice and plays them in order', async () => {
    const calls: string[] = []
    const synth = async (text: string, voice: string): Promise<Uint8Array> => {
      calls.push(`${voice}:${text}`)
      return Buffer.from(text)
    }
    const player = fakePlayer()
    await new SentenceTTS({ synth, player }).speak('One. Two.', { voice: 'af_bella' })
    expect(calls).toEqual(['af_bella:One.', 'af_bella:Two.'])
    expect(player.played).toEqual(['One.', 'Two.'])
  })

  it('uses the default voice when none is given', async () => {
    const calls: string[] = []
    const synth = async (_t: string, voice: string): Promise<Uint8Array> => (calls.push(voice), new Uint8Array(1))
    await new SentenceTTS({ synth, player: fakePlayer() }).speak('Hello')
    expect(calls).toEqual([KOKORO_DEFAULT_VOICE])
  })

  it('rejects when the model fails so the caller can fall back to the Mac voice', async () => {
    const synth = async (): Promise<Uint8Array> => {
      throw new Error('model not ready')
    }
    await expect(new SentenceTTS({ synth, player: fakePlayer() }).speak('Hello')).rejects.toThrow(/model/)
  })

  it('stops after the current sentence on barge-in', async () => {
    const player = fakePlayer()
    const holder: { tts?: SentenceTTS } = {}
    const synth = async (text: string): Promise<Uint8Array> => {
      if (text === 'Two.') holder.tts?.stop()
      return Buffer.from(text)
    }
    holder.tts = new SentenceTTS({ synth, player })
    await holder.tts.speak('One. Two. Three.')
    expect(player.played).not.toContain('Three.')
  })

  it('says nothing for empty text', async () => {
    const player = fakePlayer()
    await new SentenceTTS({ synth: async () => new Uint8Array(1), player }).speak('  ')
    expect(player.played).toHaveLength(0)
  })
})
