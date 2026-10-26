// Decision chain tests. Each case is numbered to match PRD section 15.1.
import { describe, expect, it } from 'vitest'
import { chooseNextAction, taskQueue } from '../../src/core/decision'
import { isDownRanked, sourceKey } from '../../src/core/learning'
import type { Suggestion } from '../../src/core/types'
import { MONDAY_EVENING, item, quota, raw, session, settings, snapshot, task, topic, track, watch } from './fixtures'
import { buildSnapshot } from '../../src/core/snapshot'

const TZ = 'Asia/Kolkata'
const FRIDAY_EVENING = new Date('2026-10-23T20:00:00+05:30')

function kinds(suggestion: Suggestion): string {
  return suggestion.kind
}

describe('chooseNextAction (PRD 6.3)', () => {
  it('1. mode class returns quiet', () => {
    const result = chooseNextAction(snapshot({ mode: 'class', tasks: [task({ id: 1, dueAt: '2026-10-18T18:00:00+05:30' })] }))
    expect(kinds(result)).toBe('quiet')
  })

  it('2. mode rest returns quiet', () => {
    const result = chooseNextAction(snapshot({ mode: 'rest' }))
    expect(kinds(result)).toBe('quiet')
  })

  it('3. sleep window returns rest, even with an overdue task', () => {
    const now = new Date('2026-10-20T03:00:00+05:30')
    const result = chooseNextAction(
      snapshot({ tasks: [task({ id: 1, dueAt: '2026-10-18T18:00:00+05:30' })] }, {}, now)
    )
    expect(kinds(result)).toBe('rest')
  })

  it('4. overdue task beats project and learning', () => {
    const result = chooseNextAction(
      snapshot({
        tasks: [task({ id: 7, dueAt: '2026-10-18T18:00:00+05:30' }), task({ id: 8, kind: 'project' })],
        tracks: [track({ id: 1 })],
        learningItems: [item({ id: 11, trackId: 1 })]
      })
    )
    expect(result).toMatchObject({ kind: 'task', taskId: 7 })
  })

  it('5. due-soon task beats project and learning', () => {
    const result = chooseNextAction(
      snapshot({
        tasks: [task({ id: 5, dueAt: '2026-10-19T23:00:00+05:30' }), task({ id: 6, kind: 'project' })],
        tracks: [track({ id: 1 })],
        learningItems: [item({ id: 11, trackId: 1 })]
      })
    )
    expect(result).toMatchObject({ kind: 'task', taskId: 5 })
  })

  it('6. no tasks and an open project returns the project', () => {
    const result = chooseNextAction(snapshot({ tasks: [task({ id: 3, kind: 'project', status: 'doing' })] }))
    expect(result).toMatchObject({ kind: 'project', taskId: 3 })
  })

  it('7. no tasks, no project, one active track returns an item from that track', () => {
    const result = chooseNextAction(
      snapshot({ tracks: [track({ id: 1 })], learningItems: [item({ id: 21, trackId: 1 })] })
    )
    expect(result).toMatchObject({ kind: 'learn_track', itemId: 21 })
  })

  it('8. two tracks plus a Grow source rotate without repeating a source, and stay deterministic', () => {
    const data = {
      tracks: [track({ id: 1 }), track({ id: 2 })],
      learningItems: [
        item({ id: 101, trackId: 1 }),
        item({ id: 102, trackId: 1 }),
        item({ id: 201, trackId: 2 }),
        item({ id: 202, trackId: 2 }),
        item({ id: 301, bucket: 'grow' as const, sourceId: 9 })
      ]
    }

    const sequence: string[] = []
    for (let rotation = 0; rotation < 8; rotation += 1) {
      const first = buildSnapshot(raw(data), MONDAY_EVENING, settings({ learnRotation: rotation }))
      const second = buildSnapshot(raw(data), MONDAY_EVENING, settings({ learnRotation: rotation }))
      expect(sourceKey(first.learning.next)).toBe(sourceKey(second.learning.next))
      sequence.push(sourceKey(first.learning.next))
    }

    for (let index = 1; index < sequence.length; index += 1) {
      expect(sequence[index]).not.toBe(sequence[index - 1])
    }
  })

  it('9. day done returns chill (or rest), never a new task', () => {
    const done = task({
      id: 9,
      status: 'done',
      completedAt: '2026-10-19T19:00:00+05:30',
      updatedAt: '2026-10-19T19:00:00+05:30'
    })
    const result = chooseNextAction(snapshot({ tasks: [done], watchlist: [watch({ id: 1 })] }))
    expect(['chill', 'rest']).toContain(kinds(result))
    expect(kinds(result)).not.toBe('task')
  })

  it('9b. something done but tasks still open: the day is not done, the next task comes before chill', () => {
    const done = task({ id: 9, status: 'done', completedAt: '2026-10-19T19:00:00+05:30', updatedAt: '2026-10-19T19:00:00+05:30' })
    const open = task({ id: 10, title: 'read one chapter' })
    const result = chooseNextAction(snapshot({ tasks: [done, open], watchlist: [watch({ id: 1 })] }))
    expect(result).toMatchObject({ kind: 'task', taskId: 10 })
  })

  it('9c. late at night with something done, rest still wins over open tasks', () => {
    const done = task({ id: 9, status: 'done', completedAt: '2026-10-20T00:30:00+05:30', updatedAt: '2026-10-20T00:30:00+05:30' })
    const lateNight = new Date('2026-10-20T01:45:00+05:30')
    const result = chooseNextAction(snapshot({ tasks: [done, task({ id: 10 })] }, {}, lateNight))
    expect(['rest', 'chill']).toContain(kinds(result))
  })

  it('10. nothing done today and nothing due does NOT return rest', () => {
    const result = chooseNextAction(snapshot({ tasks: [task({ id: 4, kind: 'project', status: 'doing' })] }))
    expect(kinds(result)).not.toBe('rest')
  })

  it('11. availableMinutes 15 skips a 45 minute unit and picks a shorter fit', () => {
    const result = chooseNextAction(
      snapshot({
        availableMinutes: 15,
        tracks: [track({ id: 1 })],
        learningItems: [
          item({ id: 1, trackId: 1, position: 1, estMinutes: 45 }),
          item({ id: 2, trackId: 1, position: 2, estMinutes: 10 })
        ]
      })
    )
    expect(result).toMatchObject({ kind: 'learn_track', itemId: 2 })
  })

  it('12. a behind quota inserts at most one quota suggestion per day', () => {
    const data = {
      quotas: [quota({ id: 1, targetPerWeek: 3 })],
      tasks: [task({ id: 4, kind: 'project', status: 'doing' })]
    }
    const first = chooseNextAction(snapshot(data, {}, FRIDAY_EVENING))
    expect(kinds(first)).toBe('quota')

    const second = chooseNextAction(snapshot({ ...data, quotaNudgesToday: 1 }, {}, FRIDAY_EVENING))
    expect(kinds(second)).toBe('project')
  })

  it('13. after the late hour with something done returns rest', () => {
    const now = new Date('2026-10-20T01:45:00+05:30')
    const done = task({
      id: 2,
      status: 'done',
      completedAt: '2026-10-20T01:00:00+05:30',
      updatedAt: '2026-10-20T01:00:00+05:30'
    })
    const result = chooseNextAction(snapshot({ tasks: [done] }, {}, now))
    expect(kinds(result)).toBe('rest')
  })

  it('14. empty database returns rest with the add a task or goal reason', () => {
    const result = chooseNextAction(snapshot({}))
    expect(kinds(result)).toBe('rest')
    expect((result as { reason: string }).reason).toMatch(/add a task or goal/i)
  })

  it('15. an item skipped twice in 7 days is down-ranked', () => {
    const skips = [
      { itemId: 1, trackId: 1, at: '2026-10-19T18:00:00+05:30' },
      { itemId: 1, trackId: 1, at: '2026-10-19T19:00:00+05:30' }
    ]
    expect(isDownRanked(1, skips, MONDAY_EVENING)).toBe(true)
    expect(isDownRanked(2, skips, MONDAY_EVENING)).toBe(false)

    const result = chooseNextAction(
      snapshot({
        recentSkips: skips,
        tracks: [track({ id: 1 })],
        learningItems: [
          item({ id: 1, trackId: 1, position: 1 }),
          item({ id: 2, trackId: 1, position: 2 })
        ]
      })
    )
    expect(result).toMatchObject({ kind: 'learn_track', itemId: 2 })
  })

  it('16. no topics, tracks or Grow sources means no learning suggestion is invented', () => {
    const result = chooseNextAction(snapshot({}))
    expect(['learn_topic', 'learn_track', 'learn_grow']).not.toContain(kinds(result))
  })

  it('17. a track with no target_per_week never produces pace output', () => {
    const result = chooseNextAction(
      snapshot({
        tracks: [track({ id: 1, targetPerWeek: null })],
        learningItems: [item({ id: 31, trackId: 1 })]
      })
    )
    const reason = (result as { reason: string }).reason
    expect(reason).not.toMatch(/this week/i)
    expect(reason).not.toMatch(/\d+\s*of\s*\d+/)
  })

  it('23. a comfortable topic ranks last in the rotation', () => {
    const result = chooseNextAction(
      snapshot({
        topics: [topic({ id: 1, level: 'comfortable' }), topic({ id: 2, level: 'new' })]
      })
    )
    expect(result).toMatchObject({ kind: 'learn_topic', topicId: 2 })
  })
})

describe('learning selection internals', () => {
  it('down-rank expires after 3 days', () => {
    const skips = [
      { itemId: 5, trackId: 1, at: '2026-10-15T10:00:00+05:30' },
      { itemId: 5, trackId: 1, at: '2026-10-15T11:00:00+05:30' }
    ]
    expect(isDownRanked(5, skips, new Date('2026-10-16T10:00:00+05:30'))).toBe(true)
    expect(isDownRanked(5, skips, new Date('2026-10-19T12:00:00+05:30'))).toBe(false)
  })

  it('shows pace only when a track has a weekly target (and never shames)', () => {
    const trackWithTarget = track({ id: 1, targetPerWeek: 4 })
    const doneItems = [
      item({ id: 1, trackId: 1, status: 'done', position: 1, doneAt: '2026-10-19T10:00:00+05:30' }),
      item({ id: 2, trackId: 1, status: 'done', position: 2, doneAt: '2026-10-19T11:00:00+05:30' }),
      item({ id: 3, trackId: 1, status: 'done', position: 3, doneAt: '2026-10-19T12:00:00+05:30' }),
      item({ id: 4, trackId: 1, status: 'queued', position: 4 })
    ]

    const paced = chooseNextAction(
      snapshot({ tracks: [trackWithTarget], learningItems: doneItems })
    )
    expect((paced as { reason: string }).reason).toContain('3 of 4 this week')
    expect((paced as { reason: string }).reason).not.toMatch(/must|should have/i)

    const unpaced = chooseNextAction(
      snapshot({ tracks: [track({ id: 1, targetPerWeek: null })], learningItems: doneItems })
    )
    expect((unpaced as { reason: string }).reason).not.toContain('this week')
  })

  it('a topic session that was not a build makes the next suggestion a build', () => {
    // Yesterday, so this does not count as something done today and the day done rule stays out.
    const last = session({
      id: 1,
      topicId: 1,
      format: 'claude_session',
      offeredAt: '2026-10-18T19:00:00+05:30',
      doneAt: '2026-10-18T19:30:00+05:30'
    })
    const result = chooseNextAction(
      snapshot({ topics: [topic({ id: 1, level: 'building' })], topicSessions: [last] })
    )
    expect(result).toMatchObject({ kind: 'learn_topic', format: 'build' })
  })
})

export { TZ }

describe('tasks with no deadline (after projects, before learning)', () => {
  const learning = { topics: [topic({ id: 1, name: 'MCP' })] }

  it('suggests an open task with no deadline before learning', () => {
    const result = chooseNextAction(snapshot({ ...learning, tasks: [task({ id: 4, title: 'read a chapter' })] }))
    expect(result).toMatchObject({ kind: 'task', taskId: 4 })
  })

  it('important first, then the oldest', () => {
    const tasks = [
      task({ id: 1, createdAt: '2026-10-10T10:00:00+05:30' }),
      task({ id: 2, createdAt: '2026-10-12T10:00:00+05:30', priority: 1 }),
      task({ id: 3, createdAt: '2026-10-09T10:00:00+05:30' })
    ]
    expect(chooseNextAction(snapshot({ tasks }))).toMatchObject({ taskId: 2 })
    expect(chooseNextAction(snapshot({ tasks: tasks.filter((t) => t.id !== 2) }))).toMatchObject({ taskId: 3 })
  })

  it('an open project still comes first', () => {
    const result = chooseNextAction(snapshot({ tasks: [task({ id: 4 }), task({ id: 5, kind: 'project' })] }))
    expect(result).toMatchObject({ kind: 'project', taskId: 5 })
  })

  it('respects the time I have', () => {
    const tasks = [task({ id: 1, estMinutes: 90, createdAt: '2026-10-01T10:00:00+05:30' }), task({ id: 2, estMinutes: 20 })]
    expect(chooseNextAction(snapshot({ tasks, availableMinutes: 30 }))).toMatchObject({ taskId: 2 })
  })
})

describe('quota reason wording', () => {
  it('says "1 day left", not "1 days left"', () => {
    const sunday = new Date('2026-10-25T20:00:00+05:30')
    const result = chooseNextAction(snapshot({ quotas: [quota({ id: 1, name: 'Posts', targetPerWeek: 3 })] }, {}, sunday))
    expect(result.kind).toBe('quota')
    expect(result.reason).toContain('with 1 day left')
  })
})

describe('taskQueue (the Up next list on Now)', () => {
  it('orders open tasks the way the decision chain picks them', () => {
    const tasks = [
      task({ id: 1, title: 'later old', createdAt: '2026-10-01T10:00:00+05:30' }),
      task({ id: 2, title: 'later important', priority: 1, createdAt: '2026-10-15T10:00:00+05:30' }),
      task({ id: 3, title: 'project', kind: 'project' }),
      task({ id: 4, title: 'due soon', dueAt: '2026-10-19T23:00:00+05:30' }),
      task({ id: 5, title: 'overdue', dueAt: '2026-10-18T10:00:00+05:30' }),
      task({ id: 6, title: 'done', status: 'done', completedAt: '2026-10-19T10:00:00+05:30' })
    ]
    expect(taskQueue(snapshot({ tasks }).tasks).map((t) => t.id)).toEqual([5, 4, 3, 2, 1])
  })
})
