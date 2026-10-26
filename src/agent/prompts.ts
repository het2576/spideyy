// Prompt files live as markdown under src/agent/prompts (PRD 8.4 and 8.5) and are read at runtime,
// so wording can change without touching code. Rollup does not copy .md files, so
// electron.vite.config.ts emits them next to the main bundle and we try a few sensible places,
// the same trick src/db/index.ts uses for migrations.
//
// draft.md is the M8 drafter prompt (PRD 11.4).

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export type PromptName = 'system' | 'nudge' | 'draft'

const cache = new Map<string, string>()

export function resolvePromptsDir(): string {
  const candidates = [
    process.env.SPIDEY_PROMPTS_DIR ?? null,
    typeof __dirname === 'string' ? join(__dirname, 'prompts') : null,
    typeof __dirname === 'string' ? join(__dirname, '..', 'prompts') : null,
    join(process.cwd(), 'src', 'agent', 'prompts'),
    join(process.cwd(), 'out', 'main', 'prompts')
  ].filter((candidate): candidate is string => candidate !== null)

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    if (readdirSync(candidate).some((file) => file.endsWith('.md'))) return candidate
  }

  throw new Error(`no prompts directory found, tried: ${candidates.join(', ')}`)
}

export function loadPrompt(name: PromptName): string {
  const cached = cache.get(name)
  if (cached !== undefined) return cached

  const file = join(resolvePromptsDir(), `${name}.md`)
  if (!existsSync(file)) throw new Error(`prompt file not found: ${file}`)
  const text = readFileSync(file, 'utf8').trim()
  cache.set(name, text)
  return text
}

/** Fills {{key}} placeholders. Unknown placeholders are left alone rather than silently dropped. */
export function renderPrompt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : whole
  )
}
