import { describe, expect, it } from 'vitest'
import { dueLabel, splitTaskText } from '../../src/agent/format'

const NOW = new Date('2026-10-20T18:00:00+05:30') // Tuesday evening
const TZ = 'Asia/Kolkata'

describe('dueLabel', () => {
  it('speaks like a person about near deadlines', () => {
    expect(dueLabel('2026-10-20T21:00:00+05:30', NOW, TZ)).toBe('tonight 9 pm')
    expect(dueLabel('2026-10-20T19:30:00+05:30', NOW, TZ)).toBe('today 7:30 pm')
    expect(dueLabel('2026-10-21T09:00:00+05:30', NOW, TZ)).toBe('tomorrow 9 am')
    expect(dueLabel('2026-10-23T09:00:00+05:30', NOW, TZ)).toBe('Fri 9 am')
    expect(dueLabel('2026-11-12T09:00:00+05:30', NOW, TZ)).toBe('12 Nov')
  })

  it('says overdue plainly, without guilt', () => {
    expect(dueLabel('2026-10-20T15:00:00+05:30', NOW, TZ)).toBe('was due 3 pm')
    expect(dueLabel('2026-10-18T15:00:00+05:30', NOW, TZ)).toBe('was due Sun')
  })

  it('has nothing to say without a date', () => {
    expect(dueLabel(null, NOW, TZ)).toBeNull()
  })
})

describe('splitTaskText (quick add)', () => {
  it('peels a due phrase off the end, parsed in code', () => {
    expect(splitTaskText('fix the Loopwire bug by tonight', NOW, TZ)).toEqual({ title: 'fix the Loopwire bug', dueAt: '2026-10-20T21:00:00+05:30' })
    expect(splitTaskText('send invoice due tomorrow 6pm', NOW, TZ)).toEqual({ title: 'send invoice', dueAt: '2026-10-21T18:00:00+05:30' })
    expect(splitTaskText('call mom in 2 hours', NOW, TZ)).toEqual({ title: 'call mom', dueAt: '2026-10-20T20:00:00+05:30' })
  })

  it('leaves a title alone when the tail is not a date', () => {
    expect(splitTaskText('read about stand by mode', NOW, TZ)).toEqual({ title: 'read about stand by mode', dueAt: null })
    expect(splitTaskText('ship the deck', NOW, TZ)).toEqual({ title: 'ship the deck', dueAt: null })
  })
})
