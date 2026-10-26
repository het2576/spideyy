// Build-in-public guards (PRD 11 and 15.2). The model writes the words; this code decides what it
// may write about and checks what comes back.
//
//   buildFacts            activity rows plus my note, as plain lines. The only input the drafter gets.
//   isThin                too little to write about, so ask one question instead of guessing.
//   parseDraftVariants    reads {"variants":[{"text":...}]} even when wrapped in a code fence.
//   unsupportedDetails    numbers and proper nouns in a draft that the facts do not contain.
//   safeTruncate          the last resort for an X post that is still too long after one re-ask.

export const X_LIMIT = 280

export type FactRow = { id: number; ts: string; type: string; detail: string | null }

/** Words a post may always use, even when the facts do not contain them. */
const ALWAYS_OK = new Set(['I', "I'm", "I've", "I'd", "I'll", 'X', 'LinkedIn'])

export function charCount(text: string): number {
  return [...text].length
}

export function safeTruncate(text: string, limit: number): string {
  if (charCount(text) <= limit) return text
  const room = [...text].slice(0, Math.max(0, limit - 3)).join('')
  const lastSpace = room.search(/\s\S*$/)
  const cut = (lastSpace > 0 ? room.slice(0, lastSpace) : room).replace(/[\s,;:.!?-]+$/, '')
  return `${cut}...`
}

function field(detail: Record<string, unknown>, key: string): string | null {
  const value = detail[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function parseDetail(detail: string | null): Record<string, unknown> {
  if (!detail) return {}
  try {
    const parsed = JSON.parse(detail) as unknown
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const LABEL: Record<string, string> = {
  task_done: 'Finished',
  learning_done: 'Learned',
  learning_note: 'Learned',
  project_update: 'Project update'
}

/** Activity rows to fact lines. Rows with nothing a post could use are dropped. */
export function buildFacts(rows: FactRow[], note: string | null): string {
  const lines: string[] = []
  for (const row of rows) {
    const label = LABEL[row.type]
    if (!label) continue
    const detail = parseDetail(row.detail)
    const title = field(detail, 'title') ?? field(detail, 'topic')
    if (title) lines.push(`${label}: ${title}`)
    const output = field(detail, 'outputNote') ?? field(detail, 'note')
    if (output) lines.push(`What I built or noted: ${output}`)
  }
  if (note && note.trim() !== '') lines.push(`My note: ${note.trim()}`)
  // A finished item and the note written about it both name the item; say it once.
  return [...new Set(lines)].join('\n')
}

/** Fewer than four words of real content means one question, not a post (PRD 11.2). */
export function isThin(facts: string): boolean {
  const words = facts
    .split('\n')
    .map((line) => line.replace(/^[^:]{1,40}:\s*/, ''))
    .join(' ')
    .split(/\s+/)
    .filter((word) => /[a-z0-9]/i.test(word))
  return words.length < 4
}

export function parseDraftVariants(raw: string): string[] {
  const unfenced = raw.replace(/```(?:json)?/gi, '')
  const start = unfenced.indexOf('{')
  const end = unfenced.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  try {
    const parsed = JSON.parse(unfenced.slice(start, end + 1)) as { variants?: unknown }
    if (!Array.isArray(parsed.variants)) return []
    return parsed.variants
      .map((variant) => (variant && typeof variant === 'object' ? (variant as { text?: unknown }).text : null))
      .filter((text): text is string => typeof text === 'string' && text.trim() !== '')
      .map((text) => text.trim())
  } catch {
    return []
  }
}

function sentenceStart(text: string, index: number): boolean {
  const before = text.slice(0, index).trimEnd()
  return before === '' || /[.!?\n]$/.test(before)
}

/**
 * Numbers and proper nouns in the draft that never appear in the facts. A capital at the start of
 * a sentence is not a proper noun. Matching is case-insensitive on whole words.
 */
export function unsupportedDetails(draft: string, facts: string): string[] {
  const known = new Set(facts.toLowerCase().match(/[a-z0-9][a-z0-9'.+#-]*/g) ?? [])
  const knownNumbers = new Set(facts.match(/\d+(?:\.\d+)?/g) ?? [])
  const flagged: string[] = []

  for (const number of draft.match(/\d+(?:\.\d+)?/g) ?? []) {
    if (!knownNumbers.has(number) && !flagged.includes(number)) flagged.push(number)
  }

  for (const match of draft.matchAll(/\b[A-Z][A-Za-z0-9'+#-]*/g)) {
    const word = match[0].replace(/'s$/, '')
    if (ALWAYS_OK.has(word) || sentenceStart(draft, match.index ?? 0)) continue
    if (!known.has(word.toLowerCase()) && !flagged.includes(word)) flagged.push(word)
  }

  return flagged
}
