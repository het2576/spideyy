// Finding the whisper model file: a typo or a "~" path must not break voice input.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { expandHome, findWhisperModel } from '../../src/voice/stt/whisper-cpp'

let home = ''
afterEach(() => rmSync(home, { recursive: true, force: true }))

function setup(files: string[]): string {
  home = mkdtempSync(join(tmpdir(), 'spidey-home-'))
  mkdirSync(join(home, 'models'))
  for (const file of files) writeFileSync(join(home, 'models', file), 'x')
  return home
}

describe('expandHome', () => {
  it('expands a leading ~ only', () => {
    expect(expandHome('~/models/a.bin', '/Users/me')).toBe('/Users/me/models/a.bin')
    expect(expandHome('/abs/~/a.bin', '/Users/me')).toBe('/abs/~/a.bin')
    expect(expandHome('  ~/a.bin ', '/Users/me')).toBe('/Users/me/a.bin')
  })
})

describe('findWhisperModel', () => {
  it('uses the configured file when it exists, ~ included', () => {
    const dir = setup(['ggml-base.bin', 'ggml-small-q5_1.bin'])
    expect(findWhisperModel('~/models/ggml-base.bin', dir)).toBe(join(dir, 'models', 'ggml-base.bin'))
  })

  it('falls back to a model it can find when the setting is wrong or empty, preferring small', () => {
    const dir = setup(['ggml-tiny.bin', 'ggml-small-q5_1.bin', 'notes.txt'])
    expect(findWhisperModel('what', dir)).toBe(join(dir, 'models', 'ggml-small-q5_1.bin'))
    expect(findWhisperModel(null, dir)).toBe(join(dir, 'models', 'ggml-small-q5_1.bin'))
  })

  it('returns null when there is no model anywhere', () => {
    const dir = setup([])
    expect(findWhisperModel('~/models/ggml-base.bin', dir)).toBeNull()
  })
})
