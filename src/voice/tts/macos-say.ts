// Speech out with the macOS `say` command (PRD 9.2, the free default). stop() kills the process,
// which is how the hotkey interrupts Spidey mid sentence (barge-in, PRD 9.5).

import { spawn, type ChildProcess } from 'node:child_process'
import type { TTSProvider } from '../types'

export function sayArgs(text: string, opts: { voice?: string; rate?: number } = {}): string[] {
  const args: string[] = []
  if (opts.voice) args.push('-v', opts.voice)
  if (opts.rate) args.push('-r', String(Math.round(opts.rate)))
  // "--" so a reply that starts with a dash is spoken, not read as a flag.
  args.push('--', text)
  return args
}

/** Markdown and symbols read badly out loud. Voice replies are plain sentences (PRD 8.4). */
export function speakable(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export class MacSayTTS implements TTSProvider {
  name = 'macos_say'
  private child: ChildProcess | null = null

  speak(text: string, opts: { voice?: string; rate?: number } = {}): Promise<void> {
    this.stop()
    const line = speakable(text)
    if (line === '') return Promise.resolve()
    return new Promise((resolve) => {
      const child = spawn('say', sayArgs(line, opts), { stdio: 'ignore' })
      this.child = child
      const done = (): void => {
        if (this.child === child) this.child = null
        resolve()
      }
      child.on('close', done)
      child.on('error', done)
    })
  }

  stop(): void {
    if (this.child && !this.child.killed) this.child.kill('SIGTERM')
    this.child = null
  }

  get speaking(): boolean {
    return this.child !== null
  }
}

/**
 * Installed voices, from `say -v ?`. Lines look like "Aman    en_IN    # Hello!" or, for newer
 * voices, "Rishi (English (India)) en_IN    # Hello!" with a single space. The same voice can be
 * listed twice; it is returned once.
 */
export function parseVoices(output: string): { name: string; locale: string }[] {
  const seen = new Set<string>()
  return output
    .split('\n')
    .map((line) => line.match(/^(.+?)\s+([a-z]{2,3}_[A-Z]{2,3})\s+#/))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map((match) => ({ name: match[1].trim(), locale: match[2] }))
    .filter((voice) => !seen.has(voice.name) && seen.add(voice.name) !== undefined)
}
