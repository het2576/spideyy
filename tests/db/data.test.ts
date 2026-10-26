// Export and delete (PRD 14 and P8: "Delete all data really wipes the DB").
import { beforeEach, describe, expect, it } from 'vitest'
import { deleteAll, exportAll, userTables } from '../../src/db/data'
import { migrate, openDatabase } from '../../src/db/index'
import * as learning from '../../src/db/repos/learning'
import * as system from '../../src/db/repos/system'
import * as tasks from '../../src/db/repos/tasks'
import { ensureSettingsDefaults, getSetting, setSetting } from '../../src/db/settings'
import type { DB } from '../../src/db/types'

const NOW = new Date('2026-10-22T10:00:00+05:30')
const AT = '2026-10-22T10:00:00+05:30'
let db: DB

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
  const task = tasks.createTask(db, { title: 'Ship it' }, AT)
  tasks.completeTask(db, task.id, AT)
  const topic = learning.createTopic(db, { name: 'MCP' }, AT)
  learning.createTopicSession(db, { topicId: topic.id, format: 'build', estMinutes: 45 }, AT)
  system.appendMessage(db, { ts: AT, role: 'user', content: 'status today' })
  setSetting(db, 'secret_gemini_api_key', 'ciphertext')
  setSetting(db, 'idle_threshold_min', '15')
})

describe('exportAll', () => {
  it('includes every table and the rows in it, minus encrypted keys', () => {
    const data = exportAll(db, AT)
    expect(Object.keys(data.tables).sort()).toEqual(userTables(db).sort())
    expect(data.tables['tasks']).toHaveLength(1)
    expect(data.tables['topic_sessions']).toHaveLength(1)
    const settings = data.tables['settings'] as { key: string }[]
    expect(settings.some((row) => row.key === 'idle_threshold_min')).toBe(true)
    expect(settings.some((row) => row.key.startsWith('secret_'))).toBe(false)
  })
})

describe('deleteAll', () => {
  it('empties every user table, keys included, and restores default settings', () => {
    deleteAll(db)
    for (const name of userTables(db)) {
      if (name === 'settings') continue
      const count = db.prepare<{ n: number }>(`SELECT COUNT(*) AS n FROM "${name}"`).get()?.n
      expect(count, name).toBe(0)
    }
    expect(getSetting(db, 'secret_gemini_api_key')).toBeNull()
    expect(getSetting(db, 'idle_threshold_min')).toBe('10')
    expect(db.prepare<{ n: number }>('SELECT COUNT(*) AS n FROM schema_version').get()?.n).toBe(1)
  })
})
