// Pets: Spidey's own built-in pet plus every Codex-format pet on this Mac (~/.codex/pets and
// ~/.petdex/pets, e.g. after `npx petdex install boba`). The renderer loads sheets through the
// spidey-pet:// scheme, which serves only image files from those three folders.
import { app, net, protocol } from 'electron'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PetInfo } from '../src/shared/contract'
import { getSetting, setSetting } from '../src/db/settings'
import { emit } from './bus'
import { db } from './context'

const SCHEME = 'spidey-pet'
// The red and blue Noir Webling first (a personal pet in ~/.codex/pets), then plain Noir Webling.
const PREFERRED_PETS = ['noir-webling-red', 'noir-webling']
// The original built-in mascot is retired from the picker. It stays in the bundle only so a Mac with
// no pets installed still shows something instead of an empty window.
const LAST_RESORT = 'spidey'
type Source = PetInfo['source']

/** Must run before app ready: lets the renderer read pixels from the sheets (canvas, CORS). */
export function registerPetScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])
}

function roots(): Record<Source, string> {
  const builtin = app.isPackaged ? join(process.resourcesPath, 'pets') : join(app.getAppPath(), 'resources', 'pets')
  return { builtin, codex: join(homedir(), '.codex', 'pets'), petdex: join(homedir(), '.petdex', 'pets') }
}

type Manifest = { id?: unknown; displayName?: unknown; description?: unknown; spritesheetPath?: unknown }

function readPet(source: Source, root: string, folder: string): PetInfo | null {
  try {
    const dir = join(root, folder)
    if (!statSync(dir).isDirectory()) return null
    const manifest = JSON.parse(readFileSync(join(dir, 'pet.json'), 'utf8')) as Manifest
    const sheet = typeof manifest.spritesheetPath === 'string' ? manifest.spritesheetPath : 'spritesheet.webp'
    if (!/^[\w.-]+\.(png|webp)$/i.test(sheet) || !existsSync(join(dir, sheet))) return null
    // The folder is the pet's id: it is the Petdex slug and unique per folder, while manifest ids
    // repeat (two different Doraemons both say "doraemon").
    return {
      id: folder,
      name: typeof manifest.displayName === 'string' ? manifest.displayName : folder,
      description: typeof manifest.description === 'string' ? manifest.description : '',
      source,
      url: `${SCHEME}://${source}/${encodeURIComponent(folder)}/${encodeURIComponent(sheet)}`,
      extrasUrl: existsSync(join(dir, 'extras.png')) ? `${SCHEME}://${source}/${encodeURIComponent(folder)}/extras.png` : null
    }
  } catch {
    return null
  }
}

/** Every pet on this Mac: built in, then Codex, then Petdex; the same folder is shown once. */
function allPets(): PetInfo[] {
  const seen = new Set<string>()
  const pets: PetInfo[] = []
  for (const [source, root] of Object.entries(roots()) as [Source, string][]) {
    if (!existsSync(root)) continue
    for (const folder of readdirSync(root).sort()) {
      const pet = readPet(source, root, folder)
      if (pet && !seen.has(pet.id)) {
        seen.add(pet.id)
        pets.push(pet)
      }
    }
  }
  return pets
}

/** The pets offered in the picker: everything but the retired built-in, unless nothing else exists. */
export function listPets(): PetInfo[] {
  const pets = allPets()
  const offered = pets.filter((pet) => !(pet.source === 'builtin' && pet.id === LAST_RESORT))
  return offered.length > 0 ? offered : pets
}

export function currentPet(): PetInfo {
  const pets = listPets()
  const wanted = getSetting(db(), 'pet')
  const pick = (id: string | null): PetInfo | undefined => (id ? pets.find((pet) => pet.id === id) : undefined)
  return pick(wanted) ?? PREFERRED_PETS.map(pick).find((pet) => pet !== undefined) ?? pets[0]
}

/**
 * The agent layer cannot reach the pet folders, so the character's name is kept in settings
 * (`pet_name`) for the prompts: pick Nezuko and the model introduces itself as Nezuko.
 */
export function syncPetName(): void {
  const name = currentPet().name
  if (getSetting(db(), 'pet_name') !== name) setSetting(db(), 'pet_name', name)
}

export function announcePet(): void {
  syncPetName()
  emit('pet.skin', currentPet())
}

export function handlePetScheme(): void {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url)
    const root = roots()[url.hostname as Source]
    const [folder, file] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (!root || !folder || !file || !/\.(png|webp)$/i.test(extname(file))) return new Response('not found', { status: 404 })
    const target = resolve(root, folder, file)
    // Never outside the pet folders, whatever the URL says.
    if (!target.startsWith(resolve(root) + sep) || !existsSync(target)) return new Response('not found', { status: 404 })
    const response = await net.fetch(pathToFileURL(target).toString())
    const headers = new Headers(response.headers)
    headers.set('access-control-allow-origin', '*')
    headers.set('cache-control', 'no-cache')
    return new Response(response.body, { status: response.status, headers })
  })
}
