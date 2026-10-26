// Timezone helpers and relative date parsing. Pure: every function takes the instant and the
// timezone it should be interpreted in, so nothing here depends on the machine clock (PRD 13.3).
//
// We never use the ambient timezone. All local reasoning goes through Intl with an explicit
// timeZone, which also makes the tests stable on any machine.

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata'

export type LocalParts = {
  year: number
  month: number // 1 to 12
  day: number
  hour: number
  minute: number
  second: number
  weekday: number // ISO: 1 Monday to 7 Sunday
}

const WEEKDAY_BY_NAME: Record<string, number> = {
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
  sun: 7
}

const WEEKDAY_NAMES: Record<string, number> = {
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sunday: 7
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** Wall clock fields for an instant in a given timezone. */
export function localParts(date: Date, timeZone: string = DEFAULT_TIME_ZONE): LocalParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short'
  })

  const values: Record<string, string> = {}
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value
  }

  const year = Number(values.year)
  const month = Number(values.month)
  const day = Number(values.day)
  const dayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay() // 0 Sunday
  const weekday = WEEKDAY_BY_NAME[(values.weekday ?? 'mon').toLowerCase()] ?? (dayIndex === 0 ? 7 : dayIndex)

  return {
    year,
    month,
    day,
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
    weekday
  }
}

/** Offset of a timezone at an instant, in milliseconds (positive east of UTC). */
export function timeZoneOffsetMs(date: Date, timeZone: string = DEFAULT_TIME_ZONE): number {
  const parts = localParts(date, timeZone)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  const instant = Math.floor(date.getTime() / 1000) * 1000
  return asUtc - instant
}

/** The instant of a local wall clock time. */
export function zonedInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string = DEFAULT_TIME_ZONE
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0)
  let offset = timeZoneOffsetMs(new Date(guess), timeZone)
  let ms = guess - offset
  // Second pass picks up an offset change (DST) around the boundary.
  offset = timeZoneOffsetMs(new Date(ms), timeZone)
  ms = guess - offset
  return new Date(ms)
}

export function startOfDay(date: Date, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const parts = localParts(date, timeZone)
  return zonedInstant(parts.year, parts.month, parts.day, 0, 0, timeZone)
}

/** Monday 00:00 local time (PRD 6.5: weeks run Monday to Sunday). */
export function startOfWeek(date: Date, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const parts = localParts(date, timeZone)
  const daysSinceMonday = parts.weekday - 1
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - daysSinceMonday))
  return zonedInstant(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    0,
    0,
    timeZone
  )
}

/** ISO string in local time with the offset, for example 2026-10-19T21:00:00+05:30. */
export function toZonedIso(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const parts = localParts(date, timeZone)
  const offsetMinutes = Math.round(timeZoneOffsetMs(date, timeZone) / 60000)
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const absolute = Math.abs(offsetMinutes)
  const offset = `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}${offset}`
}

export function minutesBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / 60000
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60000)
}

export function minutesOfDay(date: Date, timeZone: string = DEFAULT_TIME_ZONE): number {
  const parts = localParts(date, timeZone)
  return parts.hour * 60 + parts.minute
}

/** "02:30" to minutes since local midnight. Returns null when the value is not a clock time. */
export function parseTimeOfDay(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return null
  return hours * 60 + minutes
}

/** True when the instant falls inside a sleep window that may cross midnight. */
export function isSleepWindow(
  now: Date,
  start: string,
  end: string,
  timeZone: string = DEFAULT_TIME_ZONE
): boolean {
  const startMinutes = parseTimeOfDay(start)
  const endMinutes = parseTimeOfDay(end)
  if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) return false

  const current = minutesOfDay(now, timeZone)
  return startMinutes < endMinutes
    ? current >= startMinutes && current < endMinutes
    : current >= startMinutes || current < endMinutes
}

function parseClockTime(text: string): number | null {
  const match = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/)
  if (match) {
    let hours = Number(match[1])
    const minutes = Number(match[2] ?? 0)
    const meridiem = match[3]
    if (meridiem === 'pm' && hours < 12) hours += 12
    if (meridiem === 'am' && hours === 12) hours = 0
    if (hours > 23 || minutes > 59) return null
    return hours * 60 + minutes
  }

  const plain = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)
  if (plain) return Number(plain[1]) * 60 + Number(plain[2])

  return null
}

function partOfDayMinutes(text: string): number | null {
  if (/\bmorning\b/.test(text)) return 9 * 60
  if (/\bafternoon\b/.test(text)) return 14 * 60
  if (/\bevening\b/.test(text)) return 18 * 60
  if (/\bnight\b/.test(text)) return 21 * 60
  return null
}

function shiftDays(parts: LocalParts, days: number): { year: number; month: number; day: number } {
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days))
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate()
  }
}

/**
 * Parses the relative phrases the PRD names: tonight, tomorrow, tomorrow morning,
 * in 2 hours, friday. Returns an ISO string with offset, or null when there is no date in
 * the text. Anything it cannot understand returns null rather than guessing.
 */
export function parseRelativeDate(
  input: string,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE
): string | null {
  const text = input.toLowerCase().trim()
  if (!text) return null

  const relative = text.match(/\bin\s+(\d+)\s*(min|mins|minute|minutes|hour|hours|hr|hrs)\b/)
  if (relative) {
    const amount = Number(relative[1])
    const unit = relative[2]
    const minutes = unit.startsWith('hour') || unit === 'hr' || unit === 'hrs' ? amount * 60 : amount
    return toZonedIso(addMinutes(now, minutes), timeZone)
  }

  const parts = localParts(now, timeZone)
  const clock = parseClockTime(text)
  const dayPart = partOfDayMinutes(text)

  const isTonight = /\btonight\b/.test(text)
  const isTomorrow = /\btomorrow\b/.test(text)
  const isToday = /\btoday\b/.test(text)

  if (isTonight || isTomorrow || isToday) {
    const day = shiftDays(parts, isTomorrow ? 1 : 0)
    const minutes = clock ?? dayPart ?? (isTonight ? 21 * 60 : 9 * 60)
    return toZonedIso(
      zonedInstant(day.year, day.month, day.day, Math.floor(minutes / 60), minutes % 60, timeZone),
      timeZone
    )
  }

  const weekdayMatch = text.match(
    /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/
  )
  if (weekdayMatch) {
    const target = WEEKDAY_NAMES[weekdayMatch[1]]
    let ahead = (target - parts.weekday + 7) % 7
    if (ahead === 0) ahead = 7 // the next occurrence, not today
    const day = shiftDays(parts, ahead)
    const minutes = clock ?? dayPart ?? 9 * 60
    return toZonedIso(
      zonedInstant(day.year, day.month, day.day, Math.floor(minutes / 60), minutes % 60, timeZone),
      timeZone
    )
  }

  if (clock !== null) {
    const candidate = zonedInstant(
      parts.year,
      parts.month,
      parts.day,
      Math.floor(clock / 60),
      clock % 60,
      timeZone
    )
    return toZonedIso(candidate.getTime() > now.getTime() ? candidate : addMinutes(candidate, 24 * 60), timeZone)
  }

  return null
}

/**
 * The deadline behind the Today, Tomorrow and Pick date buttons: the end of that local day
 * (23:59), so "today" picked at 11 pm is still due, not overdue. `choice` is 'today',
 * 'tomorrow' or a YYYY-MM-DD date; anything else is no deadline.
 */
export function dueForChoice(choice: string, now: Date, timeZone: string = DEFAULT_TIME_ZONE): string | null {
  let day: { year: number; month: number; day: number } | null = null
  if (choice === 'today' || choice === 'tomorrow') {
    day = shiftDays(localParts(now, timeZone), choice === 'tomorrow' ? 1 : 0)
  } else {
    const match = choice.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    if (match) {
      const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])]
      const check = new Date(Date.UTC(year, month - 1, date))
      if (check.getUTCMonth() === month - 1 && check.getUTCDate() === date) day = { year, month, day: date }
    }
  }
  if (!day) return null
  return toZonedIso(zonedInstant(day.year, day.month, day.day, 23, 59, timeZone), timeZone)
}
