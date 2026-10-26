// Some pets speak with a voice of their own: while one is the active pet, Spidey uses it instead
// of the voice picked in Settings. Every other pet keeps the Settings voice.

/** Pet folder id to macOS `say` voices, best first; the first one installed wins. */
export const PET_VOICES: Readonly<Record<string, readonly string[]>> = {
  // Nezuko: a bright, young female voice.
  nezuko: ['Flo (English (US))', 'Flo (English (UK))', 'Samantha', 'Shelley (English (US))', 'Tara']
}

/** The pet's own voice if one of its choices is installed, otherwise null (use Settings). */
export function petVoice(petId: string, installed: readonly string[]): string | null {
  const choices = PET_VOICES[petId]
  if (!choices) return null
  return choices.find((voice) => installed.includes(voice)) ?? null
}

/** Pet folder id to a Sarvam Bulbul speaker. Priya measured highest pitched of the v3 voices. */
export const PET_SARVAM_SPEAKERS: Readonly<Record<string, string>> = {
  nezuko: 'priya'
}

/** The pet's own Sarvam speaker, or null to use the Settings speaker. */
export function petSarvamSpeaker(petId: string): string | null {
  return PET_SARVAM_SPEAKERS[petId] ?? null
}

/** Natural `say` voices, best first. Novelty voices such as Albert are never picked by default. */
const NATURAL_VOICES = ['Samantha', 'Ava (Premium)', 'Zoe (Premium)', 'Daniel', 'Karen', 'Moira']

/** The best natural voice that is installed, or null to leave the system voice alone. */
export function defaultVoice(installed: readonly string[]): string | null {
  return NATURAL_VOICES.find((voice) => installed.includes(voice)) ?? null
}

/** Pet folder id to a Kokoro voice. */
export const PET_KOKORO_VOICES: Readonly<Record<string, string>> = {
  nezuko: 'af_bella'
}

/** The pet's own Kokoro voice, or null to use the Settings voice. */
export function petKokoroVoice(petId: string): string | null {
  return PET_KOKORO_VOICES[petId] ?? null
}

/** Settings `fish_voices`: pet folder id to a Fish Audio voice id, as JSON. Anything odd reads as empty. */
export function parseVoiceMap(json: string): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(json)
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch {
    return {}
  }
}

/** The pet's own Fish Audio voice when one is set, otherwise the default voice id. */
export function fishVoiceFor(petId: string, map: Record<string, string>, fallback: string): string {
  const own = (map[petId] ?? '').trim()
  return own !== '' ? own : fallback
}

/** Pets that sound the same: plain Noir Webling uses Spidey's (the red and blue one's) voice pack. */
const SHARED_PACKS: Readonly<Record<string, string>> = { 'noir-webling': 'noir-webling-red' }

/** Which pet's voice pack folder a pet plays from. */
export function voicePackFor(petId: string): string {
  return SHARED_PACKS[petId] ?? petId
}
