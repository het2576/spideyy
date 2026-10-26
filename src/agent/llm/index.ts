// The one place that turns configuration into an LLMProvider (PRD 8.2).
// Model names and API keys come from the environment, never from a literal in logic.

import { GeminiProvider } from './gemini'
import { GroqProvider } from './groq'
import type { LLMProvider, ProviderKind } from './types'

export type { LLMChatInput, LLMChatResult, LLMMessage, LLMProvider, LLMToolCall, ProviderKind, ToolSchema } from './types'
export { LLMError } from './util'
export { buildToolSchemas } from './schema'

export type ProviderConfig = {
  kind: ProviderKind
  apiKey: string
  model: string
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export function createProvider(config: ProviderConfig): LLMProvider {
  if (config.kind === 'groq') {
    return new GroqProvider({
      apiKey: config.apiKey,
      model: config.model,
      baseUrl: config.baseUrl,
      timeoutMs: config.timeoutMs,
      fetchImpl: config.fetchImpl
    })
  }
  return new GeminiProvider({
    apiKey: config.apiKey,
    model: config.model,
    baseUrl: config.baseUrl,
    timeoutMs: config.timeoutMs,
    fetchImpl: config.fetchImpl
  })
}

/** Anything that is not explicitly groq is gemini, the default from PRD 8.2. */
export function providerKindFrom(value: string | null | undefined): ProviderKind {
  return (value ?? '').trim().toLowerCase() === 'groq' ? 'groq' : 'gemini'
}

export const API_KEY_ENV: Record<ProviderKind, string> = {
  gemini: 'GEMINI_API_KEY',
  groq: 'GROQ_API_KEY'
}

export type LLMConfig = { kind: ProviderKind; model: string; apiKey: string | null }

/** Reads provider, model and key from a plain env object so the caller owns process.env. */
export function readLLMConfig(env: Record<string, string | undefined>): LLMConfig {
  const kind = providerKindFrom(env['LLM_PROVIDER'])
  const model = (env['LLM_MODEL'] ?? '').trim()
  const rawKey = (env[API_KEY_ENV[kind]] ?? '').trim()
  return { kind, model, apiKey: rawKey === '' ? null : rawKey }
}
