// SQLite connection and the migration runner: numbered .sql files plus a schema_version table.
//
// The runner takes an explicit `now` so it stays testable. Migration files are emitted next to the
// bundle by electron.vite.config.ts (rollup cannot know about .sql files on its own), and we look
// in a few sensible places so the same code works under vitest, in dev and in a build.

import Database from 'better-sqlite3'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DEFAULT_TIME_ZONE, toZonedIso } from '../core/dates'
import { ensureSettingsDefaults } from './settings'
import type { DB } from './types'

export type { DB }

const MIGRATION_FILE = /^(\d+)_.+\.sql$/

export function openDatabase(file: string): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  return db
}

function versionOf(file: string): number {
  return Number(MIGRATION_FILE.exec(file)?.[1] ?? 0)
}

/** First directory that exists and actually holds numbered migrations. */
export function resolveMigrationsDir(): string {
  const candidates = [
    process.env.SPIDEY_MIGRATIONS_DIR ?? null,
    typeof __dirname === 'string' ? join(__dirname, 'migrations') : null,
    typeof __dirname === 'string' ? join(__dirname, '..', 'migrations') : null,
    join(process.cwd(), 'src', 'db', 'migrations'),
    join(process.cwd(), 'out', 'main', 'migrations')
  ].filter((candidate): candidate is string => candidate !== null)

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    if (readdirSync(candidate).some((file) => MIGRATION_FILE.test(file))) return candidate
  }

  throw new Error(`no migrations directory found, tried: ${candidates.join(', ')}`)
}

export function appliedVersions(db: DB): number[] {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
  return db
    .prepare<{ version: number }>('SELECT version FROM schema_version ORDER BY version')
    .all()
    .map((row) => row.version)
}

/** Applies every migration that has not run yet. Each file runs inside its own transaction. */
export function migrate(db: DB, now: Date, timeZone: string = DEFAULT_TIME_ZONE): number[] {
  const already = new Set(appliedVersions(db))
  const directory = resolveMigrationsDir()
  const files = readdirSync(directory)
    .filter((file) => MIGRATION_FILE.test(file))
    .sort((a, b) => versionOf(a) - versionOf(b))

  const record = db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)')
  const appliedAt = toZonedIso(now, timeZone)
  const ran: number[] = []

  for (const file of files) {
    const version = versionOf(file)
    if (version === 0 || already.has(version)) continue
    const sql = readFileSync(join(directory, file), 'utf8')
    db.transaction(() => {
      db.exec(sql)
      record.run(version, appliedAt)
    })()
    ran.push(version)
  }

  return ran
}

/** Open, migrate and seed settings defaults. The one entry point the app and scripts use. */
export function openAndMigrate(file: string, now: Date, timeZone?: string): DB {
  const db = openDatabase(file)
  migrate(db, now, timeZone)
  ensureSettingsDefaults(db)
  return db
}
