// API keys at rest (PRD 13.1): Electron safeStorage encrypts them, the ciphertext is stored base64
// in the settings table, and nothing sensitive ever reaches the repo or a log.
//
// macOS safeStorage is the Keychain, so `isEncryptionAvailable()` is true. If it ever is not, the
// key is kept in memory for the session only rather than written in plain text.

import { safeStorage } from 'electron'
import { deleteSetting, getSetting, setSetting } from '../src/db/settings'
import type { DB } from '../src/db/types'

export type SecretName = 'gemini_api_key' | 'groq_api_key' | 'sarvam_api_key' | 'fish_api_key'

const PREFIX = 'secret_'
const memory = new Map<string, string>()

export function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

export function saveSecret(db: DB, name: SecretName, value: string): { persisted: boolean } {
  const trimmed = value.trim()
  if (trimmed === '') {
    clearSecret(db, name)
    return { persisted: true }
  }

  memory.set(name, trimmed)
  if (!encryptionAvailable()) return { persisted: false }

  setSetting(db, PREFIX + name, safeStorage.encryptString(trimmed).toString('base64'))
  return { persisted: true }
}

export function loadSecret(db: DB, name: SecretName): string | null {
  const cached = memory.get(name)
  if (cached !== undefined && cached !== '') return cached

  const stored = getSetting(db, PREFIX + name)
  if (stored === null || !encryptionAvailable()) return null

  try {
    const value = safeStorage.decryptString(Buffer.from(stored, 'base64'))
    memory.set(name, value)
    return value
  } catch {
    // A corrupt or foreign blob is treated as no key rather than crashing a chat turn.
    return null
  }
}

export function hasSecret(db: DB, name: SecretName): boolean {
  const value = loadSecret(db, name)
  return value !== null && value !== ''
}

export function clearSecret(db: DB, name: SecretName): void {
  memory.delete(name)
  deleteSetting(db, PREFIX + name)
}
