// Dev convenience only: PRD 8.2 and 13.1 say API keys live in Electron safeStorage, and .env is the
// gitignored dev fallback. Electron does not load .env by itself, so this small parser fills
// process.env at startup in development. No dependency needed for a format this simple.

import { existsSync, readFileSync } from 'node:fs'

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue

    const separator = line.indexOf('=')
    if (separator <= 0) continue

    const key = line.slice(0, separator).trim()
    let value = line.slice(separator + 1).trim()
    const quoted =
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    if (quoted) value = value.slice(1, -1)

    if (key !== '') out[key] = value
  }

  return out
}

/** Fills process.env from a .env file without overwriting a value the shell already set. */
export function loadDotEnv(file: string): Record<string, string> {
  if (!existsSync(file)) return {}

  const parsed = parseEnvFile(readFileSync(file, 'utf8'))
  const applied: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (value === '' || process.env[key] !== undefined) continue
    process.env[key] = value
    applied[key] = value
  }
  return applied
}
