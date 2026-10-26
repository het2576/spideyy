import { describe, expect, it } from 'vitest'
import { providerKindFrom, readLLMConfig } from '../../src/agent/llm'
import { parseEnvFile } from '../../electron/env'

describe('parseEnvFile', () => {
  it('reads pairs, skips comments and blanks, and strips quotes', () => {
    const parsed = parseEnvFile(
      [
        '# Spidey dev environment',
        '',
        'LLM_PROVIDER=groq',
        'LLM_MODEL="llama-3.1-8b-instant"',
        "GEMINI_API_KEY='abc'",
        'GROQ_API_KEY=',
        'this line has no equals',
        '  SPACED = around  '
      ].join('\n')
    )

    expect(parsed['LLM_PROVIDER']).toBe('groq')
    expect(parsed['LLM_MODEL']).toBe('llama-3.1-8b-instant')
    expect(parsed['GEMINI_API_KEY']).toBe('abc')
    expect(parsed['GROQ_API_KEY']).toBe('')
    expect(parsed['this line has no equals']).toBeUndefined()
    expect(parsed['SPACED']).toBe('around')
  })
})

describe('readLLMConfig', () => {
  it('never invents a model and picks the key that matches the provider', () => {
    expect(readLLMConfig({})).toEqual({ kind: 'gemini', model: '', apiKey: null })
    expect(readLLMConfig({ LLM_PROVIDER: 'groq', LLM_MODEL: 'm', GROQ_API_KEY: 'k' })).toEqual({
      kind: 'groq',
      model: 'm',
      apiKey: 'k'
    })
    expect(readLLMConfig({ LLM_PROVIDER: 'gemini', LLM_MODEL: 'g', GEMINI_API_KEY: 'g-key' })).toEqual({
      kind: 'gemini',
      model: 'g',
      apiKey: 'g-key'
    })
  })

  it('treats anything unrecognised as the gemini default', () => {
    expect(providerKindFrom('nope')).toBe('gemini')
    expect(providerKindFrom(undefined)).toBe('gemini')
    expect(providerKindFrom('GROQ')).toBe('groq')
  })
})
