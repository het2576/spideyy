// The voice pack: which prerecorded clip plays for which moment.
import { describe, expect, it } from 'vitest'
import { chatEvent, finishMoment, greetingMoment, nudgeMoment, parseManifest, pickClip } from '../../src/voice/voicepack'

describe('parseManifest', () => {
  it('keeps known events with string file lists and drops everything else', () => {
    const manifest = parseManifest(JSON.stringify({ nudge: ['a.mp3', 'b.mp3'], thinking: 'x.mp3', bogus: ['c.mp3'], error: [] }))
    expect(manifest).toEqual({ nudge: ['a.mp3', 'b.mp3'] })
  })

  it('returns an empty pack for broken JSON', () => {
    expect(parseManifest('not json')).toEqual({})
  })
})

describe('pickClip', () => {
  it('returns null when the event has no clips', () => {
    expect(pickClip([], null, () => 0)).toBeNull()
  })

  it('never repeats the clip that just played when there is another', () => {
    for (let i = 0; i < 20; i++) expect(pickClip(['a', 'b'], 'a', () => i / 20)).toBe('b')
  })

  it('plays the only clip even if it just played', () => {
    expect(pickClip(['a'], 'a', () => 0.5)).toBe('a')
  })
})

describe('chatEvent', () => {
  it('hears a thank you', () => {
    expect(chatEvent('thanks a lot!')).toBe('thanks')
    expect(chatEvent('Thank you spidey')).toBe('thanks')
  })

  it('hears someone struggling', () => {
    expect(chatEvent("this is so hard, I'm stuck")).toBe('encourage')
  })

  it('stays quiet for ordinary messages', () => {
    expect(chatEvent('what is due today')).toBeNull()
  })
})

describe('greetingMoment', () => {
  it('welcomes back after days away, notes a missed day, else greets by time of day', () => {
    expect(greetingMoment({ daysAway: 4, hour: 9 })).toBe('returned')
    expect(greetingMoment({ daysAway: 2, hour: 9 })).toBe('missed')
    expect(greetingMoment({ daysAway: 1, hour: 9 })).toBe('morning')
    expect(greetingMoment({ daysAway: null, hour: 15 })).toBe('firstlaunch')
  })
})

describe('finishMoment', () => {
  it('celebrates milestones once, a growing streak, else a plain win', () => {
    expect(finishMoment({ current: 7, firstToday: true })).toBe('streak7')
    expect(finishMoment({ current: 30, firstToday: true })).toBe('streak30')
    expect(finishMoment({ current: 3, firstToday: true })).toBe('streakday')
    expect(finishMoment({ current: 3, firstToday: false })).toBe('win')
    expect(finishMoment({ current: 1, firstToday: true })).toBe('win')
  })
})

describe('nudgeMoment', () => {
  const alive = { current: 3, doneToday: false }
  const idle = { current: 0, doneToday: false }
  it('only claims what is true', () => {
    expect(nudgeMoment({ kind: 'task', overdue: true, estMinutes: null, streak: idle })).toBe('overdue')
    expect(nudgeMoment({ kind: 'task', overdue: false, estMinutes: null, streak: idle })).toBeNull()
    expect(nudgeMoment({ kind: 'learn_topic', overdue: false, estMinutes: 20, streak: alive })).toBe('streaklonely')
    expect(nudgeMoment({ kind: 'learn_topic', overdue: false, estMinutes: 8, streak: idle })).toBe('quick')
    expect(nudgeMoment({ kind: 'learn_track', overdue: false, estMinutes: 30, streak: idle })).toBe('nudge')
    expect(nudgeMoment({ kind: 'quota', overdue: false, estMinutes: null, streak: idle })).toBeNull()
  })
})
