// Local speech to text with whisper.cpp (PRD 9.2, the free default). Audio never leaves the Mac.
// The WAV goes to a temp file, `whisper-cli` reads it and prints the transcript on stdout.
// Install steps are in docs/voice-setup.md.

import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { VoiceError, type STTProvider } from '../types'

/** Where Homebrew and a source build (see docs/voice-setup.md) usually put the binary. */
export const WHISPER_BIN_CANDIDATES = ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli', join(homedir(), '.local', 'bin', 'whisper-cli')]

export function findWhisperBinary(configured: string | null): string | null {
  if (configured && existsSync(configured)) return configured
  return WHISPER_BIN_CANDIDATES.find((candidate) => existsSync(candidate)) ?? null
}

/** `~/x` to `<home>/x`. People type the path the way the shell would take it. */
export function expandHome(path: string, home: string = homedir()): string {
  const trimmed = path.trim()
  return trimmed === '~' || trimmed.startsWith('~/') ? join(home, trimmed.slice(1)) : trimmed
}

/** Where downloaded ggml models usually sit (docs/voice-setup.md puts them in ~/models). */
function modelDirs(home: string): string[] {
  return [join(home, 'models'), join(home, '.local', 'share', 'whisper'), '/opt/homebrew/share/whisper-cpp', '/usr/local/share/whisper-cpp']
}

// Accurate enough for commands and still about a second per clip, so these come first.
const PREFERRED = ['ggml-small-q5_1.bin', 'ggml-small.en.bin', 'ggml-small.bin', 'ggml-base.en.bin', 'ggml-base.bin']

/** The configured model if it exists, else the best ggml model found in the usual folders, else null. */
export function findWhisperModel(configured: string | null, home: string = homedir()): string | null {
  if (configured && configured.trim() !== '') {
    const path = expandHome(configured, home)
    if (existsSync(path)) return path
  }
  const found: string[] = []
  for (const dir of modelDirs(home)) {
    try {
      for (const name of readdirSync(dir)) if (/^ggml-.+\.bin$/.test(name)) found.push(join(dir, name))
    } catch {
      // Folder not there.
    }
  }
  const rank = (file: string): number => {
    const index = PREFERRED.indexOf(file.slice(file.lastIndexOf('/') + 1))
    return index === -1 ? PREFERRED.length : index
  }
  return found.sort((a, b) => rank(a) - rank(b))[0] ?? null
}

/**
 * -nt: no timestamps, -np: no progress or system prints, -l en: English. Auto-detect hears a short
 * mixed Hinglish clip as Hindi and writes the English words in Devanagari, which breaks commands;
 * English mode keeps them clean. Sarvam is the option for heavy Hinglish (docs/voice-setup.md).
 */
export function whisperArgs(model: string, wavPath: string, threads = 4): string[] {
  return ['-m', model, '-f', wavPath, '-nt', '-np', '-l', 'en', '-t', String(threads)]
}

/** whisper-cli prints one line per segment; blank lines and bracketed markers like [BLANK_AUDIO] go. */
export function cleanWhisperOutput(stdout: string): string {
  return stdout
    .split('\n')
    .map((line) => line.replace(/\[[^\]]*\]|\([^)]*music[^)]*\)/gi, '').trim())
    .filter((line) => line !== '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export class WhisperCppSTT implements STTProvider {
  name = 'local_whisper'

  constructor(private readonly options: { binary: string | null; model: string | null; timeoutMs?: number }) {}

  async transcribe(audio: { data: Uint8Array; mime: 'audio/wav'; sampleRate: 16000 }): Promise<{ text: string }> {
    const binary = findWhisperBinary(this.options.binary)
    if (!binary) throw new VoiceError('whisper-cli is not installed. See docs/voice-setup.md.')
    const model = findWhisperModel(this.options.model)
    if (!model) throw new VoiceError('No whisper model file found. Download one, see docs/voice-setup.md.')

    const dir = await mkdtemp(join(tmpdir(), 'spidey-stt-'))
    const wav = join(dir, 'clip.wav')
    try {
      await writeFile(wav, audio.data)
      const stdout = await run(binary, whisperArgs(model, wav), this.options.timeoutMs ?? 20000)
      return { text: cleanWhisperOutput(stdout) }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

function run(binary: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new VoiceError('whisper took too long'))
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new VoiceError(`could not start whisper: ${error.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new VoiceError(`whisper exited with ${code}: ${err.trim().split('\n').pop() ?? ''}`))
    })
  })
}
