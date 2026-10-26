// Cached synthesis: a sentence already spoken in a voice is replayed from disk, not paid for again.
import { mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cacheKey, cachedSynth, fileCache, type AudioCache } from '../../src/voice/tts/cache'

function memoryCache(): AudioCache & { map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>()
  return { map, get: async (key) => map.get(key) ?? null, put: async (key, data) => void map.set(key, data) }
}

describe('cacheKey', () => {
  it('depends on the voice and the exact text, ignoring outer whitespace', () => {
    expect(cacheKey('v1', 'Hello there.')).toBe(cacheKey('v1', '  Hello there. '))
    expect(cacheKey('v1', 'Hello there.')).not.toBe(cacheKey('v2', 'Hello there.'))
    expect(cacheKey('v1', 'Hello there.')).not.toBe(cacheKey('v1', 'Hello there!'))
    expect(cacheKey('v1', 'x')).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('cachedSynth', () => {
  it('calls the provider once per voice and sentence, then serves the cache', async () => {
    let calls = 0
    const synth = async (text: string): Promise<Uint8Array> => (calls++, Buffer.from(text))
    const cache = memoryCache()
    const cached = cachedSynth(synth, cache, () => 'voice-a')
    expect(Buffer.from(await cached('Done.', '')).toString()).toBe('Done.')
    expect(Buffer.from(await cached('Done.', '')).toString()).toBe('Done.')
    expect(calls).toBe(1)
  })

  it('does not cache failures', async () => {
    let calls = 0
    const synth = async (): Promise<Uint8Array> => {
      calls++
      throw new Error('402')
    }
    const cache = memoryCache()
    const cached = cachedSynth(synth, cache, () => 'v')
    await expect(cached('Hi.', '')).rejects.toThrow('402')
    await expect(cached('Hi.', '')).rejects.toThrow('402')
    expect(calls).toBe(2)
    expect(cache.map.size).toBe(0)
  })

  it('still speaks when the cache itself breaks', async () => {
    const broken: AudioCache = {
      get: async () => {
        throw new Error('disk')
      },
      put: async () => {
        throw new Error('disk')
      }
    }
    const cached = cachedSynth(async () => Buffer.from('ok'), broken, () => 'v')
    expect(Buffer.from(await cached('Hi.', '')).toString()).toBe('ok')
  })
})

describe('fileCache', () => {
  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('round trips and keeps only the newest files over the limit', async () => {
    dir = mkdtempSync(join(tmpdir(), 'spidey-cache-'))
    const cache = fileCache(dir, 2)
    await cache.put('a', Buffer.from('A'))
    utimesSync(join(dir, 'a.wav'), new Date(1000), new Date(1000))
    await cache.put('b', Buffer.from('B'))
    utimesSync(join(dir, 'b.wav'), new Date(2000), new Date(2000))
    await cache.put('c', Buffer.from('C'))
    expect(readdirSync(dir).sort()).toEqual(['b.wav', 'c.wav'])
    expect(Buffer.from((await cache.get('c'))!).toString()).toBe('C')
    expect(await cache.get('a')).toBeNull()
  })
})
