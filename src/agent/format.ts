// Small human labels for the panel. Pure, time zone explicit, no ambient clock.
import { localParts, parseRelativeDate } from '../core/dates'

const WEEKDAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTH = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function clock(hour: number, minute: number): string {
  const suffix = hour < 12 ? 'am' : 'pm'
  const twelve = hour % 12 === 0 ? 12 : hour % 12
  return minute === 0 ? `${twelve} ${suffix}` : `${twelve}:${String(minute).padStart(2, '0')} ${suffix}`
}

function dayNumber(parts: { year: number; month: number; day: number }): number {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000)
}

export function dueLabel(dueAt: string | null, now: Date, timeZone: string): string | null {
  if (!dueAt) return null
  const due = new Date(dueAt)
  const d = localParts(due, timeZone)
  const n = localParts(now, timeZone)
  const days = dayNumber(d) - dayNumber(n)
  const time = clock(d.hour, d.minute)

  if (due.getTime() < now.getTime()) return days === 0 ? `was due ${time}` : `was due ${WEEKDAY[d.weekday]}`
  if (days === 0) return d.hour >= 20 ? `tonight ${time}` : `today ${time}`
  if (days === 1) return `tomorrow ${time}`
  if (days < 7) return `${WEEKDAY[d.weekday]} ${time}`
  return `${d.day} ${MONTH[d.month]}`
}

/**
 * Quick add: "fix the bug by tonight" is a title plus a due date. The date is parsed in code
 * (PRD 8.3); when the tail is not a date the whole line stays the title.
 */
export function splitTaskText(text: string, now: Date, timeZone: string): { title: string; dueAt: string | null } {
  const trimmed = text.trim()
  const match = trimmed.match(/^(.*?)\s+(?:by|due|before|on)\s+(.+)$/i) ?? trimmed.match(/^(.*?)\s+((?:in\s+\d+\s*\w+)|tonight|tomorrow.*|today.*)$/i)
  if (match) {
    const dueAt = parseRelativeDate(match[2], now, timeZone)
    if (dueAt && match[1].trim() !== '') return { title: match[1].trim(), dueAt }
  }
  return { title: trimmed, dueAt: null }
}
