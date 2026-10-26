import { describe, expect, it } from 'vitest'
import { hasEmDash } from '../../src/agent/sanitize'
import { briefingText, statusTodayText, suggestionText, wrapUpText } from '../../src/agent/templates'
import type { Suggestion } from '../../src/core/types'
import { item, quota, snapshot, task } from '../core/fixtures'

const OVERDUE_TITLE = 'Send the invoice'
const DUE_SOON_TITLE = 'Read the migration notes'

function sample() {
  return snapshot({
    tasks: [
      task({ id: 1, title: OVERDUE_TITLE, dueAt: '2026-10-19T18:00:00+05:30' }),
      task({ id: 2, title: DUE_SOON_TITLE, dueAt: '2026-10-20T09:00:00+05:30' }),
      task({
        id: 3,
        title: 'Finished thing',
        status: 'done',
        estMinutes: 30,
        completedAt: '2026-10-19T19:00:00+05:30'
      })
    ]
  })
}

describe('statusTodayText', () => {
  it('names only work that is in the snapshot', () => {
    const text = statusTodayText(sample())
    expect(text).toContain(OVERDUE_TITLE)
    expect(text).toContain(DUE_SOON_TITLE)
    expect(text).not.toContain('not a real task')
    // A task that is already done is counted, not listed by title.
    expect(text).not.toContain('Finished thing')
  })

  it('reports the done count and logged minutes', () => {
    expect(statusTodayText(sample())).toContain('Done today: 1 task, 30 minutes logged.')
  })

  it('mentions a quota only when that quota is behind', () => {
    const snap = snapshot({ quotas: [quota({ id: 1, name: 'Ship the post', targetPerWeek: 3 })] })
    const text = statusTodayText(snap)
    const behind = snap.quotas.some((entry) => entry.behind)
    if (behind) expect(text).toContain('Ship the post')
    else expect(text).not.toContain('Ship the post')
  })

  it('never uses an em dash', () => {
    expect(hasEmDash(statusTodayText(sample()))).toBe(false)
  })
})

describe('suggestionText', () => {
  it('covers every suggestion kind, plainly and without em dashes', () => {
    const suggestions: Suggestion[] = [
      { kind: 'quiet', reason: 'class mode, staying quiet' },
      { kind: 'task', taskId: 1, title: 'Fix bug', reason: 'overdue, clear it first' },
      { kind: 'project', taskId: 2, title: 'Spidey', reason: 'project move in progress' },
      { kind: 'learn_track', itemId: 1, title: 'Chapter 3', reason: 'next item in roadmap' },
      {
        kind: 'learn_grow',
        itemId: 2,
        title: 'A new video',
        reason: 'something new you saved, short enough to finish'
      },
      {
        kind: 'learn_topic',
        topicId: 1,
        title: 'evals',
        format: 'claude_session',
        reason: 'not touched in a while',
        estMinutes: 25
      },
      { kind: 'quota', quotaId: 1, title: 'Ship the post', reason: '2 to go this week with 3 days left' },
      { kind: 'chill', title: 'A series', reason: 'nothing is due, so this is allowed' },
      { kind: 'rest', reason: 'nothing is due and something got done today' }
    ]

    for (const suggestion of suggestions) {
      const text = suggestionText(suggestion)
      expect(text.length).toBeGreaterThan(0)
      expect(hasEmDash(text)).toBe(false)
    }
  })
})

describe('briefingText (PRD 5.4)', () => {
  it('counts the urgent work, leads with the decision, then offers learning softly', () => {
    const snap = snapshot({
      tasks: [task({ id: 1, title: 'Send the invoice', dueAt: '2026-10-20T09:00:00+05:30' })],
      learningItems: [item({ id: 5, bucket: 'grow', title: 'MCP in 8 minutes', estMinutes: 8, publishedAt: '2026-10-19T10:00:00+05:30' })]
    })
    const text = briefingText(snap, 'Next up is Send the invoice, due within a day.')
    expect(text).toBe(
      'One task due today. Next up is Send the invoice, due within a day. After that, if you want to learn something, there is a new video: MCP in 8 minutes.'
    )
  })

  it('adds at most one quota line, and only when it is behind', () => {
    const friday = new Date('2026-10-23T20:00:00+05:30')
    // The one quota suggestion of the day is spent, so the decision moves on and the line remains.
    const snap = snapshot(
      { quotas: [quota({ id: 1, name: 'Posts', targetPerWeek: 3 }), quota({ id: 2, name: 'Outreach', targetPerWeek: 5 })], quotaNudgesToday: 1 },
      {},
      friday
    )
    const text = briefingText(snap, 'Something.')
    expect(text.match(/to go this week/g)).toHaveLength(1)
  })

  it('never invents a learning line when nothing is queued', () => {
    expect(briefingText(snapshot({}), 'Nothing queued, add a task or goal.')).toBe('Nothing queued, add a task or goal.')
  })
})

describe('wrapUpText (PRD 5.4)', () => {
  it('says what got done and what moves to tomorrow', () => {
    const snap = snapshot({
      tasks: [
        task({ id: 1, title: 'Fix the bug', status: 'done', completedAt: '2026-10-19T19:00:00+05:30' }),
        task({ id: 2, title: 'Send the invoice', dueAt: '2026-10-20T09:00:00+05:30' })
      ]
    })
    expect(wrapUpText(snap, ['Fix the bug'])).toBe('Done today: Fix the bug. Moving to tomorrow: Send the invoice.')
  })

  it('is kind about a quiet day and never adds a task to a rest message', () => {
    expect(wrapUpText(snapshot({}), [])).toBe('Quiet day, and nothing is pending. Rest well.')
  })
})
