// The app-side database handle: where the file lives and how it is opened.
// Kept out of src/db so the db layer stays free of electron imports.

import { app } from 'electron'
import { join } from 'node:path'
import { openAndMigrate, type DB } from '../src/db/index'

let handle: DB | null = null

/** SPIDEY_DB overrides the location, which the dev scripts and tests use. */
export function databasePath(): string {
  return process.env.SPIDEY_DB ?? join(app.getPath('userData'), 'spidey.db')
}

export function openAppDatabase(now: Date = new Date()): DB {
  return openAndMigrate(databasePath(), now)
}

/** One connection for the whole main process. */
export function getDatabase(now: Date = new Date()): DB {
  if (!handle) handle = openAppDatabase(now)
  return handle
}
