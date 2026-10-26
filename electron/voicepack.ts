// Plays voice pack clips (src/voice/voicepack.ts) with `afplay`. A pack belongs to one character:
// <data folder>/voicepack/<pet id>/ holds its manifest and clips, so Spidey's recorded lines never
// come out of Pikachu. Noir Webling shares Spidey's pack (src/voice/pet-voice.ts). A pet without a pack plays no clips; its replies are spoken by TTS instead.
import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseManifest, pickClip, type VoiceEvent, type VoiceManifest } from '../src/voice/voicepack'
import { voicePackFor } from '../src/voice/pet-voice'
import { currentPet } from './pets'

const manifests = new Map<string, VoiceManifest>()
let current: ChildProcess | null = null
const lastPlayed = new Map<VoiceEvent, string>()

function folder(): string {
  return join(app.getPath('userData'), 'voicepack', voicePackFor(currentPet().id))
}

function loadManifest(): VoiceManifest {
  const dir = folder()
  const cached = manifests.get(dir)
  if (cached) return cached
  const path = join(dir, 'manifest.json')
  const manifest = existsSync(path) ? parseManifest(readFileSync(path, 'utf8')) : {}
  manifests.set(dir, manifest)
  return manifest
}

export function hasClip(event: VoiceEvent): boolean {
  return (loadManifest()[event] ?? []).some((file) => existsSync(join(folder(), file)))
}

/**
 * Plays one clip for the moment at `volume` (1 is as recorded; afplay boosts above 1). Resolves
 * true when a clip played or was stopped, false when there was nothing to play.
 */
export function playClip(event: VoiceEvent, volume = 1): Promise<boolean> {
  stopClip()
  const clips = (loadManifest()[event] ?? []).filter((file) => existsSync(join(folder(), file)))
  const file = pickClip(clips, lastPlayed.get(event) ?? null, Math.random)
  if (!file) return Promise.resolve(false)
  lastPlayed.set(event, file)
  return new Promise((resolve) => {
    const child = spawn('afplay', ['-v', String(volume), join(folder(), file)], { stdio: 'ignore' })
    current = child
    child.on('close', () => {
      if (current === child) current = null
      resolve(true)
    })
    child.on('error', () => resolve(false))
  })
}

export function stopClip(): void {
  current?.kill('SIGTERM')
  current = null
}
