import { beforeEach, describe, expect, it } from 'vitest'
import { migrate, openDatabase } from '../../src/db/index'
import { completionTimestamps } from '../../src/db/repos/system'
import type { DB } from '../../src/db/types'

let db: DB
beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, new Date('2026-10-19T20:00:00Z'))
})

describe('completionTimestamps', () => {
  it('is empty on a fresh database', () => {
    expect(completionTimestamps(db)).toEqual([])
  })

  it('collects finished tasks, learning items and topic sessions, and nothing unfinished', () => {
    const at = '2026-10-19T08:00:00Z'
    db.prepare("INSERT INTO tasks (title, status, created_at, updated_at, completed_at) VALUES ('a','done',?,?,?)").run(at, at, at)
    db.prepare("INSERT INTO tasks (title, status, created_at, updated_at) VALUES ('b','todo',?,?)").run(at, at)
    db.prepare("INSERT INTO learning_items (bucket, title, position, status, done_at) VALUES ('grow','x',1,'done',?)").run('2026-10-20T08:00:00Z')
    db.prepare("INSERT INTO learning_items (bucket, title, position, status) VALUES ('grow','y',2,'queued')").run()
    expect(completionTimestamps(db).sort()).toEqual(['2026-10-19T08:00:00Z', '2026-10-20T08:00:00Z'])
  })
})
