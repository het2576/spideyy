// A disk cache for cloud synthesis. Spidey repeats itself ("Done: X.", the same nudge wording), and
// every Fish Audio sentence costs credits, so a sentence already spoken in a voice is replayed
// from disk. Keyed by a hash of the voice and the text, so nothing readable is in the file names.
// The cache is best effort: if it fails, the provider is asked as if it were not there.

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SentenceSynth } from './kokoro'

export type AudioCache = {
  get(key: string): Promise<Uint8Array | null>
  put(key: string, data: Uint8Array): Promise<void>
}

export function cacheKey(voice: string, text: string): string {
  return createHash('sha256').update(`${voice}\n${text.trim()}`).digest('hex')
}

/** Wraps a synth so each voice and sentence is fetched once. `voice` is read per call, so a changed voice id misses. */
export function cachedSynth(synth: SentenceSynth, cache: AudioCache, voice: () => string): SentenceSynth {
  return async (text, requested) => {
    const key = cacheKey(voice(), text)
    const hit = await cache.get(key).catch(() => null)
    if (hit) return hit
    const wav = await synth(text, requested)
    await cache.put(key, wav).catch(() => undefined)
    return wav
  }
}

/** WAV files in `dir`, at most `maxFiles`; the least recently used go first. */
export function fileCache(dir: string, maxFiles = 400): AudioCache {
  const path = (key: string): string => join(dir, `${key}.wav`)
  return {
    async get(key) {
      try {
        const data = await readFile(path(key))
        // Touch it, so eviction drops the lines that are no longer said.
        const now = new Date()
        await utimes(path(key), now, now).catch(() => undefined)
        return new Uint8Array(data)
      } catch {
        return null
      }
    },
    async put(key, data) {
      await mkdir(dir, { recursive: true })
      await writeFile(path(key), data)
      const names = (await readdir(dir)).filter((name) => name.endsWith('.wav'))
      if (names.length <= maxFiles) return
      const aged = await Promise.all(names.map(async (name) => ({ name, at: (await stat(join(dir, name))).mtimeMs })))
      aged.sort((a, b) => a.at - b.at)
      for (const old of aged.slice(0, names.length - maxFiles)) await rm(join(dir, old.name), { force: true })
    }
  }
}
