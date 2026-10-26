import { describe, expect, it } from 'vitest'
import { hasEmDash, sanitizeReply } from '../../src/agent/sanitize'

describe('sanitizeReply', () => {
  it('replaces an em dash with a comma', () => {
    expect(sanitizeReply('Ship it \u2014 today')).toBe('Ship it, today')
  })

  it('replaces an en dash with a comma', () => {
    expect(sanitizeReply('two \u2013 three')).toBe('two, three')
  })

  it('drops the dash when a comma would be stranded before punctuation', () => {
    expect(sanitizeReply('Done\u2014. Next')).toBe('Done. Next')
  })

  it('does not leave a leading or trailing comma', () => {
    expect(sanitizeReply('\u2014lead')).toBe('lead')
    expect(sanitizeReply('trail\u2014')).toBe('trail')
  })

  it('collapses runs of spaces but keeps a paragraph break', () => {
    expect(sanitizeReply('  a   b  \n\n\n\n c ')).toBe('a b\n\nc')
  })

  it('never leaves a dash behind', () => {
    const samples = ['a\u2014b', 'x \u2013 y', '\u2014lead', 'trail\u2014', 'one\u2014two\u2014three']
    for (const sample of samples) {
      const cleaned = sanitizeReply(sample)
      expect(hasEmDash(cleaned)).toBe(false)
      expect(cleaned.includes('\u2014')).toBe(false)
      expect(cleaned.includes('\u2013')).toBe(false)
    }
  })
})
