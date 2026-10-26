// Reply sanitizer (PRD P4): any outgoing text gets its em and en dashes replaced.
// Kept pure and boring on purpose, because every reply passes through here before it is shown or
// spoken, and the golden test asserts no dash of that kind ever survives.

const DASH = /[\u2014\u2013]/g

export function hasEmDash(text: string): boolean {
  return DASH.test(text)
}

export function sanitizeReply(text: string): string {
  let out = text.replace(/\s*[\u2014\u2013]\s*/g, ', ')
  out = out.replace(/,\s*,+/g, ', ')
  out = out.replace(/,\s*([.!?;:)])/g, '$1')
  out = out.replace(/\(\s*,\s*/g, '(')
  out = out.replace(/,\s*$/gm, '')
  out = out.replace(/(^|\n)\s*,\s*/g, '$1')
  out = out.replace(/[ \t]+/g, ' ')
  out = out.replace(/ ?\n ?/g, '\n')
  out = out.replace(/\n{3,}/g, '\n\n')
  return out.trim()
}
