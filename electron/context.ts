// Shared handles for the main process: the database, the network seam, the LLM provider and the
// clock. One place, so every module builds tool contexts the same way.
import { toZonedIso } from '../src/core/dates'
import { createFetchText } from '../src/content/net'
import { createToolContext, type ToolContext } from '../src/agent/tools'
import { readSettings } from '../src/db/settings'
import type { DB } from '../src/db/types'
import { getDatabase } from './db'
import { getProvider } from './llm'

export const fetchText = createFetchText()

export function db(): DB {
  return getDatabase()
}

export function timeZone(): string {
  return readSettings(db()).timeZone
}

export function stamp(now: Date = new Date()): string {
  return toZonedIso(now, timeZone())
}

export function provider(): ReturnType<typeof getProvider> {
  return getProvider(db())
}

export function toolContext(now: Date = new Date()): ToolContext {
  return createToolContext(db(), now, { fetchText, provider: provider() })
}
