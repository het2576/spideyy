// Wires the stored settings, the secrets and the environment into one LLMProvider for the main
// process. A provider is built fresh per turn: it is cheap, and it keeps the per turn tool call
// bookkeeping inside an adapter instance.
//
// Model and provider come from Settings first, then LLM_PROVIDER and LLM_MODEL, never a literal
// in logic (PRD 8.2).

import { createProvider, providerKindFrom, type ProviderKind } from '../src/agent/llm'
import type { LLMProvider } from '../src/agent/llm/types'
import { getSetting, setSetting } from '../src/db/settings'
import type { DB } from '../src/db/types'
import { loadSecret, saveSecret, type SecretName } from './secrets'

export type LLMStatus = { kind: ProviderKind; model: string; hasKey: boolean; ready: boolean }

function secretName(kind: ProviderKind): SecretName {
  return kind === 'groq' ? 'groq_api_key' : 'gemini_api_key'
}

function envKey(kind: ProviderKind): string | null {
  const name = kind === 'groq' ? 'GROQ_API_KEY' : 'GEMINI_API_KEY'
  const value = (process.env[name] ?? '').trim()
  return value === '' ? null : value
}

/** The UI choice wins, then LLM_PROVIDER, then the gemini default. */
export function providerKind(db: DB): ProviderKind {
  return providerKindFrom(getSetting(db, 'llm_provider') ?? process.env['LLM_PROVIDER'] ?? 'gemini')
}

export function modelName(db: DB): string {
  const stored = (getSetting(db, 'llm_model') ?? '').trim()
  return stored !== '' ? stored : (process.env['LLM_MODEL'] ?? '').trim()
}

export function keyFor(db: DB, kind: ProviderKind): string | null {
  return loadSecret(db, secretName(kind)) ?? envKey(kind)
}

export function status(db: DB): LLMStatus {
  const kind = providerKind(db)
  const model = modelName(db)
  const hasKey = keyFor(db, kind) !== null
  return { kind, model, hasKey, ready: hasKey && model !== '' }
}

export function getProvider(db: DB): LLMProvider | null {
  const kind = providerKind(db)
  const apiKey = keyFor(db, kind)
  const model = modelName(db)
  if (apiKey === null || model === '') return null
  return createProvider({ kind, apiKey, model })
}

export function setProviderKind(db: DB, kind: ProviderKind): void {
  setSetting(db, 'llm_provider', kind)
}

/** Saves the key for one provider. The returned status reflects the provider that is now selected. */
export function saveKey(db: DB, kind: ProviderKind, apiKey: string): { persisted: boolean; status: LLMStatus } {
  setProviderKind(db, kind)
  const result = saveSecret(db, secretName(kind), apiKey)
  return { persisted: result.persisted, status: status(db) }
}

/**
 * Moves keys and the model name from the environment (.env in dev, or the installer's first launch)
 * into the Keychain and Settings, once. After that the app needs no .env at all (PRD 13.1).
 */
export function importEnvironment(db: DB): string[] {
  const imported: string[] = []
  const pairs: [SecretName, string][] = [
    ['gemini_api_key', 'GEMINI_API_KEY'],
    ['groq_api_key', 'GROQ_API_KEY'],
    ['sarvam_api_key', 'SARVAM_API_KEY'],
    ['fish_api_key', 'FISH_API_KEY']
  ]
  for (const [name, env] of pairs) {
    const value = (process.env[env] ?? '').trim()
    if (value !== '' && loadSecret(db, name) === null && saveSecret(db, name, value).persisted) imported.push(name)
  }
  const model = (process.env['LLM_MODEL'] ?? '').trim()
  if (model !== '' && (getSetting(db, 'llm_model') ?? '') === '') {
    setSetting(db, 'llm_model', model)
    imported.push('llm_model')
  }
  const provider = (process.env['LLM_PROVIDER'] ?? '').trim()
  if (provider !== '' && getSetting(db, 'llm_provider_set') === null) {
    setProviderKind(db, providerKindFrom(provider))
    setSetting(db, 'llm_provider_set', '1')
  }
  return imported
}
