// Owns the Kokoro child process (electron/kokoro-worker.mjs). Started on demand and kept warm; if the
// model is still downloading or loading, synth() fails fast so the caller can use the Mac voice.
import { app } from 'electron'
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { VoiceError } from '../src/voice/types'

type Pending = { resolve: (wav: Uint8Array) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }

let child: ChildProcessByStdio<Writable, Readable, null> | null = null
let ready = false
let failure: string | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function workerPath(): string {
  // electron-builder unpacks the worker so a plain Node process can read it.
  return join(__dirname, 'kokoro-worker.mjs').replace('app.asar', 'app.asar.unpacked')
}

function settle(id: number, fn: (entry: Pending) => void): void {
  const entry = pending.get(id)
  if (!entry) return
  pending.delete(id)
  clearTimeout(entry.timer)
  fn(entry)
}

function failAll(message: string): void {
  for (const id of [...pending.keys()]) settle(id, (entry) => entry.reject(new VoiceError(message)))
}

/** Starts the worker if it is not running. Safe to call often. */
export function warmKokoro(): void {
  if (child || failure) return
  const path = workerPath()
  if (!existsSync(path)) {
    failure = 'Kokoro worker is missing'
    return
  }
  // The app binary doubles as Node when ELECTRON_RUN_AS_NODE is set.
  const proc = spawn(process.execPath, [path, join(app.getPath('userData'), 'kokoro')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'ignore']
  })
  child = proc
  createInterface({ input: proc.stdout }).on('line', (line) => {
    try {
      const message = JSON.parse(line) as { ready?: boolean; fatal?: string; id?: number; wav?: string; error?: string }
      if (message.ready) ready = true
      else if (message.fatal) failure = message.fatal
      else if (typeof message.id === 'number') {
        if (message.error) settle(message.id, (entry) => entry.reject(new VoiceError(message.error!)))
        else settle(message.id, (entry) => entry.resolve(Uint8Array.from(Buffer.from(message.wav ?? '', 'base64'))))
      }
    } catch {
      // Not a protocol line.
    }
  })
  proc.on('exit', () => {
    child = null
    ready = false
    failAll('Kokoro stopped')
  })
  proc.on('error', (error) => {
    failure = error.message
    child = null
    failAll('Kokoro could not start')
  })
}

export function kokoroReady(): boolean {
  return ready
}

/** One sentence to a WAV. Rejects at once while the model is loading, so the Mac voice can cover. */
export function kokoroSynth(text: string, voice: string): Promise<Uint8Array> {
  warmKokoro()
  if (failure) return Promise.reject(new VoiceError(failure))
  if (!ready || !child) return Promise.reject(new VoiceError('Kokoro is still loading'))
  const id = nextId++
  const proc = child
  return new Promise<Uint8Array>((resolve, reject) => {
    const timer = setTimeout(() => settle(id, (entry) => entry.reject(new VoiceError('Kokoro took too long'))), 20000)
    pending.set(id, { resolve, reject, timer })
    proc.stdin.write(JSON.stringify({ id, text, voice }) + '\n')
  })
}

export function stopKokoro(): void {
  child?.kill()
  child = null
}
