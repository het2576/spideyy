// M4 golden tests plus the loop, fallback and timeout behaviour, all against an in-memory database
// and a scripted FakeLLM. No network, no key.

import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_TOOL_ITERATIONS, phraseSuggestion, runTurn } from '../../src/agent/orchestrator'
import { loadPrompt, renderPrompt } from '../../src/agent/prompts'
import { hasEmDash } from '../../src/agent/sanitize'
import { buildSnapshot } from '../../src/core/snapshot'
import type { Snapshot, Suggestion } from '../../src/core/types'
import { migrate, openDatabase } from '../../src/db/index'
import { loadRawState } from '../../src/db/rawState'
import * as system from '../../src/db/repos/system'
import * as tasks from '../../src/db/repos/tasks'
import { ensureSettingsDefaults, readSettings, setSetting } from '../../src/db/settings'
import type { DB } from '../../src/db/types'
import { FakeLLM, FailingLLM, SlowLLM } from './fakeLlm'

const NOW = new Date('2026-10-19T20:00:00+05:30') // Monday evening, Asia/Kolkata
const AT = '2026-10-19T20:00:00+05:30'

let db: DB

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db, NOW)
  ensureSettingsDefaults(db)
})

function snapshotNow(): Snapshot {
  return buildSnapshot(loadRawState(db, NOW), NOW, readSettings(db))
}

describe('runTurn golden paths', () => {
  it('(a) "add task fix bug by tonight" creates the task and says so', async () => {
    const provider = new FakeLLM([
      { toolCalls: [{ id: 'c1', name: 'add_task', args: { title: 'fix bug', dueAt: 'tonight' } }] },
      { text: 'Added "fix bug" for tonight.' }
    ])

    const result = await runTurn({ db, provider, now: NOW, text: 'add task fix bug by tonight' })

    const created = tasks.listTasks(db)
    expect(created).toHaveLength(1)
    expect(created[0].title).toBe('fix bug')
    expect(created[0].dueAt).toBe('2026-10-19T21:00:00+05:30')
    expect(result.reply).toContain('fix bug')
    expect(result.toolRuns).toHaveLength(1)
    expect(result.fallback).toBe(false)
  })

  it('(b) a status reply names only work that exists in the snapshot', async () => {
    tasks.createTask(db, { title: 'Ship the import script', dueAt: '2026-10-20T09:00:00+05:30' }, AT)

    const result = await runTurn({ db, provider: null, now: NOW, text: 'status today' })

    expect(result.reply).toContain('Ship the import script')
    expect(result.reply).not.toContain('Invented deadline')
    expect(hasEmDash(result.reply)).toBe(false)
  })

  it('(b) the system prompt grounds the model in the snapshot', async () => {
    tasks.createTask(db, { title: 'Ship the import script' }, AT)
    const provider = new FakeLLM([{ text: 'One task is open: Ship the import script.' }])

    await runTurn({ db, provider, now: NOW, text: 'status today' })

    const systemPrompt = provider.calls[0].system
    expect(systemPrompt).toContain('Ship the import script')
    expect(systemPrompt).toContain('You are Spidey')
    expect(systemPrompt).not.toContain('Invented deadline')
  })

  it('(c) an ambiguous task name asks exactly one question and changes nothing', async () => {
    tasks.createTask(db, { title: 'fix bug' }, AT)
    tasks.createTask(db, { title: 'fix bug reports' }, AT)
    const provider = new FakeLLM([{ toolCalls: [{ id: 'c1', name: 'complete_task', args: { title: 'bug' } }] }])

    const result = await runTurn({ db, provider, now: NOW, text: 'mark the bug task as done' })

    expect(result.clarify).toBeDefined()
    expect((result.reply.match(/\?/g) ?? []).length).toBe(1)
    expect(result.reply).toContain('fix bug')
    expect(result.reply).toContain('fix bug reports')
    expect(result.toolRuns).toHaveLength(1)
    expect(result.toolRuns[0].result).toBeUndefined()
    expect(tasks.listTasks(db).every((task) => task.status === 'todo')).toBe(true)
  })

  it('(d) no em dash survives into a reply', async () => {
    const provider = new FakeLLM([{ text: 'Done \u2014 nice work \u2013 really.' }])
    const result = await runTurn({ db, provider, now: NOW, text: 'hello' })

    expect(hasEmDash(result.reply)).toBe(false)
    expect(result.reply).toBe('Done, nice work, really.')
  })
})

describe('runTurn loop and fallbacks', () => {
  it('stops after four tool rounds and asks for a final answer', async () => {
    const provider = new FakeLLM([
      { toolCalls: [{ id: 'c1', name: 'add_task', args: { title: 'one' } }] },
      { toolCalls: [{ id: 'c2', name: 'add_task', args: { title: 'two' } }] },
      { toolCalls: [{ id: 'c3', name: 'add_task', args: { title: 'three' } }] },
      { toolCalls: [{ id: 'c4', name: 'add_task', args: { title: 'four' } }] },
      { text: 'Added four things.' }
    ])

    const result = await runTurn({ db, provider, now: NOW, text: 'add four things' })

    expect(provider.calls).toHaveLength(MAX_TOOL_ITERATIONS + 1)
    expect(result.toolRuns).toHaveLength(MAX_TOOL_ITERATIONS)
    expect(result.reply).toBe('Added four things.')
    expect(provider.calls[MAX_TOOL_ITERATIONS].tools).toBeUndefined()
    expect(tasks.listTasks(db)).toHaveLength(4)
  })

  it('falls back to the template when the provider throws', async () => {
    tasks.createTask(db, { title: 'Ship the import script', dueAt: '2026-10-20T09:00:00+05:30' }, AT)

    const result = await runTurn({ db, provider: new FailingLLM(), now: NOW, text: 'status today' })

    expect(result.usedLLM).toBe(true)
    expect(result.fallback).toBe(true)
    expect(result.reply).toContain('Ship the import script')
    expect(hasEmDash(result.reply)).toBe(false)
  })

  it('falls back when the model is slower than the timeout', async () => {
    const result = await runTurn({ db, provider: new SlowLLM(60), now: NOW, text: 'status today', timeoutMs: 10 })

    expect(result.fallback).toBe(true)
    expect(result.reply).toContain('Nothing marked done today yet')
  })

  it('answers status and next with no provider at all', async () => {
    const status = await runTurn({ db, provider: null, now: NOW, text: 'status today' })
    expect(status.usedLLM).toBe(false)
    expect(status.fallback).toBe(true)
    expect(status.reply).toContain('Nothing marked done today yet')

    const next = await runTurn({ db, provider: null, now: NOW, text: 'what should I do next' })
    expect(next.reply).toBe('Nothing queued, add a task or goal.')

    const other = await runTurn({ db, provider: null, now: NOW, text: 'hello there' })
    expect(other.reply).toContain('cannot reach the model')
  })

  it('says the model is busy when it times out or is overloaded', async () => {
    const busy = {
      chat: async () => {
        throw new Error('Gemini responded 503: This model is currently experiencing high demand.')
      }
    }
    const result = await runTurn({ db, provider: busy as never, now: NOW, text: 'hello there' })
    expect(result.fallback).toBe(true)
    expect(result.reply).toContain('busy')
    expect(result.reply).not.toContain('cannot reach')
  })

  it('reports a tool failure in words instead of throwing', async () => {
    const provider = new FakeLLM([
      { toolCalls: [{ id: 'c1', name: 'complete_task', args: { id: 999 } }] },
      { text: 'I could not find that task.' }
    ])
    const result = await runTurn({ db, provider, now: NOW, text: 'complete task 999' })

    expect(result.toolRuns[0].error).toContain('no task with id 999')
    expect(result.reply).toBe('I could not find that task.')
  })

  it('persists the turn and sends at most the last 12 messages', async () => {
    for (let index = 0; index < 14; index++) {
      system.appendMessage(db, { ts: AT, role: 'user', content: `old ${index}` })
    }
    const provider = new FakeLLM([{ text: 'ok' }])

    await runTurn({ db, provider, now: NOW, text: 'hello' })

    const sent = provider.calls[0].messages
    expect(sent).toHaveLength(12)
    expect(sent[sent.length - 1]).toEqual({ role: 'user', content: 'hello' })

    const stored = system.listMessages(db, 50)
    expect(stored[stored.length - 1]).toMatchObject({ role: 'assistant', content: 'ok' })
    expect(stored[stored.length - 2]).toMatchObject({ role: 'user', content: 'hello' })
  })
})

describe('phraseSuggestion', () => {
  const suggestion: Suggestion = {
    kind: 'task',
    taskId: 1,
    title: 'Fix bug',
    reason: 'overdue, clear it first'
  }

  it('uses the template with no provider', async () => {
    const result = await phraseSuggestion({ provider: null, suggestion, snapshot: snapshotNow() })
    expect(result.fallback).toBe(true)
    expect(result.text).toContain('Fix bug')
    expect(hasEmDash(result.text)).toBe(false)
  })

  it('rewrites through the model when it answers in time', async () => {
    const provider = new FakeLLM([{ text: 'Fix bug is overdue. Clear it first.' }])
    const result = await phraseSuggestion({ provider, suggestion, snapshot: snapshotNow() })

    expect(result.fallback).toBe(false)
    expect(result.text).toBe('Fix bug is overdue. Clear it first.')
    expect(provider.calls[0].system).toContain('overdue, clear it first')
    expect(provider.calls[0].system).toContain('Kind: task')
  })

  it('falls back to the template when phrasing is too slow', async () => {
    const result = await phraseSuggestion({
      provider: new SlowLLM(60),
      suggestion,
      snapshot: snapshotNow(),
      timeoutMs: 10
    })
    expect(result.fallback).toBe(true)
    expect(result.text).toContain('Fix bug')
  })

  // Seen in a live gemini-3.5-flash-lite run: "due within a day" became "by tomorrow".
  it('rejects phrasing that adds a date the suggestion never had', async () => {
    const due: Suggestion = { kind: 'task', taskId: 2, title: 'Fix the Loopwire bug', reason: 'due within a day' }
    const provider = new FakeLLM([{ text: 'Hey Het, you need to fix the Loopwire bug by tomorrow.' }])
    const result = await phraseSuggestion({ provider, suggestion: due, snapshot: snapshotNow() })
    expect(result.fallback).toBe(true)
    expect(result.text).not.toContain('tomorrow')
    expect(result.text).toContain('Fix the Loopwire bug')
  })

  it('rejects phrasing that drops the title or says should', async () => {
    const dropped = await phraseSuggestion({ provider: new FakeLLM([{ text: 'Time to get that thing done.' }]), suggestion, snapshot: snapshotNow() })
    expect(dropped.fallback).toBe(true)
    const pushy = await phraseSuggestion({ provider: new FakeLLM([{ text: 'You should fix bug now, it is overdue.' }]), suggestion, snapshot: snapshotNow() })
    expect(pushy.fallback).toBe(true)
  })
})

describe('prompt files', () => {
  it('loads the 8.4 system prompt and the 8.5 nudge prompt at runtime', () => {
    expect(loadPrompt('system')).toContain('You are {{name}}')
    expect(loadPrompt('system')).toContain('Never use em dashes')
    expect(loadPrompt('nudge')).toContain('{{suggestion}}')
  })

  it('renders placeholders and leaves unknown ones alone', () => {
    expect(renderPrompt('a {{x}} b {{y}}', { x: 1 })).toBe('a 1 b {{y}}')
  })
})

describe('the character name follows the pet', () => {
  it('tells the model its name from settings, Spidey before any pet is chosen', async () => {
    const first = new FakeLLM([{ text: 'Hi!' }])
    await runTurn({ db, provider: first, now: NOW, text: 'hi' })
    expect(first.calls[0].system).toContain('You are Spidey')

    setSetting(db, 'pet_name', 'Nezuko')
    const second = new FakeLLM([{ text: 'Hi!' }])
    await runTurn({ db, provider: second, now: NOW, text: 'hi' })
    expect(second.calls[0].system).toContain('You are Nezuko')
    expect(second.calls[0].system).not.toContain('{{name}}')
  })
})
