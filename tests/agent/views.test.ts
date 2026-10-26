// Hiding finished tasks from the Plan list: the list gets cleaner, the progress stays.
import { beforeEach, describe, expect, it } from 'vitest'
import { hideDoneTasks, nowView, planView } from '../../src/agent/views'
import { migrate, openDatabase } from '../../src/db/index'
import { completeTask, createTask } from '../../src/db/repos/tasks'
import { ensureSettingsDefaults } from '../../src/db/settings'
import type { DB } from '../../src/db/types'

const NOW = new Date('2026-10-19T20:00:00+05:30')
const AT = '2026-10-19T19:00:00+05:30'
const llm = { ready: false, model: '', provider: 'gemini' }
let db: DB

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
})

describe('hideDoneTasks', () => {
  it('hides one finished task from Done today, and the counts stay', () => {
    const a = createTask(db, { title: 'a' }, AT)
    const b = createTask(db, { title: 'b' }, AT)
    completeTask(db, a.id, AT)
    completeTask(db, b.id, AT)
    hideDoneTasks(db, NOW, a.id)
    expect(planView(db, NOW).doneToday.map((task) => task.title)).toEqual(['b'])
    expect(nowView(db, NOW, llm).doneToday.tasks).toBe(2)
  })

  it('clears every finished task at once', () => {
    const a = createTask(db, { title: 'a' }, AT)
    completeTask(db, a.id, AT)
    hideDoneTasks(db, NOW)
    expect(planView(db, NOW).doneToday).toEqual([])
  })

  it('never hides an open task', () => {
    const open = createTask(db, { title: 'open' }, AT)
    hideDoneTasks(db, NOW, open.id)
    expect(planView(db, NOW).other.map((task) => task.title)).toEqual(['open'])
  })
})
