// "Export data as JSON" and "Delete all data" (PRD 14). Both walk the real table list from
// sqlite_master, so a table added by a later migration is never silently left out.

import { ensureSettingsDefaults } from './settings'
import type { DB } from './types'

/** Bookkeeping, not user data. Kept on delete so the schema does not re-run. */
const KEEP = new Set(['schema_version'])

export function userTables(db: DB): string[] {
  return db
    .prepare<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name)
    .filter((name) => !KEEP.has(name))
}

/**
 * Every row of every table. Encrypted API keys are left out: they only decrypt on this Mac, so an
 * export would carry ciphertext that is useless elsewhere and sensitive here.
 */
export function exportAll(db: DB, exportedAt: string): { exportedAt: string; tables: Record<string, unknown[]> } {
  const tables: Record<string, unknown[]> = {}
  for (const name of userTables(db)) {
    const rows = db.prepare<Record<string, unknown>>(`SELECT * FROM "${name}"`).all()
    tables[name] = name === 'settings' ? rows.filter((row) => !String(row['key']).startsWith('secret_')) : rows
  }
  return { exportedAt, tables }
}

/** Wipes every user table in one transaction, then restores the default settings. */
export function deleteAll(db: DB): number {
  const tables = userTables(db)
  let removed = 0
  db.transaction(() => {
    db.pragma('defer_foreign_keys = ON')
    for (const name of tables) removed += db.prepare(`DELETE FROM "${name}"`).run().changes
  })()
  ensureSettingsDefaults(db)
  return removed
}
