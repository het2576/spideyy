// Which Petdex row each pet state plays (the nine rows in a Codex or Petdex sheet).
import { describe, expect, it } from 'vitest'
import { animFor } from '../../src/ui/pet/sheet'

describe('animFor', () => {
  it('runs left or right while walking along the Dock', () => {
    expect(animFor('idle', 1)).toBe('running-right')
    expect(animFor('idle', -1)).toBe('running-left')
  })

  it('maps states onto the rows that mean them', () => {
    expect(animFor('idle', null)).toBe('idle')
    expect(animFor('thinking', null)).toBe('review')
    expect(animFor('nudging', null)).toBe('waiting')
    expect(animFor('celebrating', null)).toBe('jumping')
    expect(animFor('talking', null)).toBe('talking')
  })
})
