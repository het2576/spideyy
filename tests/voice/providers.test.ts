// Voice adapters without spawning anything or touching the network (PRD 9).
import { describe, expect, it } from 'vitest'
import { SarvamSTT, SARVAM_STT_URL } from '../../src/voice/stt/sarvam'
import { cleanWhisperOutput, whisperArgs } from '../../src/voice/stt/whisper-cpp'
import { parseVoices, sayArgs, speakable } from '../../src/voice/tts/macos-say'

const clip = { data: new Uint8Array([1, 2, 3]), mime: 'audio/wav' as const, sampleRate: 16000 as const }

describe('whisper.cpp', () => {
  it('asks for plain text with language detection', () => {
    expect(whisperArgs('/m/ggml-base.bin', '/tmp/a.wav')).toEqual(['-m', '/m/ggml-base.bin', '-f', '/tmp/a.wav', '-nt', '-np', '-l', 'en', '-t', '4'])
  })

  it('cleans segment lines and markers', () => {
    expect(cleanWhisperOutput('\n add task fix the bug\n [BLANK_AUDIO]\n by tonight \n')).toBe('add task fix the bug by tonight')
  })
})

describe('Sarvam', () => {
  it('posts the clip as multipart with auto language detection', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init }
      return new Response(JSON.stringify({ transcript: ' status today ', language_code: 'en-IN' }), { status: 200 })
    }) as unknown as typeof fetch

    const result = await new SarvamSTT({ apiKey: 'k', fetchImpl }).transcribe(clip)
    expect(result).toEqual({ text: 'status today', lang: 'en-IN' })
    expect(seen!.url).toBe(SARVAM_STT_URL)
    expect((seen!.init.headers as Record<string, string>)['api-subscription-key']).toBe('k')
    const form = seen!.init.body as FormData
    expect(form.get('model')).toBe('saaras:v4')
    expect(form.get('language_code')).toBe('unknown')
    expect(form.get('file')).toBeInstanceOf(Blob)
  })

  it('fails clearly without a key or on an error status', async () => {
    await expect(new SarvamSTT({ apiKey: null }).transcribe(clip)).rejects.toThrow(/key/i)
    const fetchImpl = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch
    await expect(new SarvamSTT({ apiKey: 'k', fetchImpl }).transcribe(clip)).rejects.toThrow(/401/)
  })
})

describe('macOS say', () => {
  it('passes voice and rate, and protects text that starts with a dash', () => {
    expect(sayArgs('-hi', { voice: 'Aman', rate: 190 })).toEqual(['-v', 'Aman', '-r', '190', '--', '-hi'])
  })

  it('does not read links or markdown aloud', () => {
    expect(speakable('Open **this** https://youtu.be/x now')).toBe('Open this the link now')
  })

  it('parses newer voice names with one space before the locale, once each', () => {
    const output = 'Rishi (English (India)) en_IN    # Hello!\nRishi (English (India)) en_IN    # Hello!\nLekha (Hindi (India)) hi_IN    # Namaste\n'
    expect(parseVoices(output)).toEqual([
      { name: 'Rishi (English (India))', locale: 'en_IN' },
      { name: 'Lekha (Hindi (India))', locale: 'hi_IN' }
    ])
  })

  it('parses the installed voice list', () => {
    expect(parseVoices('Aman                en_IN    # Hello! My name is Aman.\nAlice               it_IT    # Ciao!\n')).toEqual([
      { name: 'Aman', locale: 'en_IN' },
      { name: 'Alice', locale: 'it_IT' }
    ])
  })
})
