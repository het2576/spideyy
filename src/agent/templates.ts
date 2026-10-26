// Plain sentence templates, the fallback when there is no key or the model fails or times out
// (PRD P4). Pure: they read a Snapshot or Suggestion and write prose, no clock, no database.
//
// They only ever name work that is already in the snapshot, which is what makes "status today" safe
// without a model.

import { chooseNextAction } from '../core/decision'
import type { Snapshot, Suggestion } from '../core/types'
import { sanitizeReply } from './sanitize'

function capitalize(text: string): string {
  return text.length === 0 ? text : text.charAt(0).toUpperCase() + text.slice(1)
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function joinTitles(items: { title: string }[]): string {
  return items.map((item) => item.title).join(', ')
}

function estClause(minutes: number | undefined): string {
  return minutes !== undefined && minutes > 0 ? ` About ${minutes} minutes.` : ''
}

export function restText(reason: string): string {
  return `${capitalize(reason)}.`
}

export function suggestionText(suggestion: Suggestion): string {
  switch (suggestion.kind) {
    case 'quiet':
      return `Staying quiet here. ${capitalize(suggestion.reason)}.`
    case 'task':
    case 'project':
      return `${capitalize(suggestion.reason)}: ${suggestion.title}.${estClause(suggestion.estMinutes)}`
    case 'learn_track':
    case 'learn_grow':
      return `${capitalize(suggestion.reason)}: ${suggestion.title}.${estClause(suggestion.estMinutes)}`
    case 'learn_topic':
      return `${capitalize(suggestion.reason)}: ${suggestion.title}.${estClause(suggestion.estMinutes)}`
    case 'quota':
      return `${capitalize(suggestion.reason)}: ${suggestion.title}.`
    case 'chill':
      return `${suggestion.title} is queued if you want something easy. ${capitalize(suggestion.reason)}.`
    case 'rest':
      return restText(suggestion.reason)
  }
}

export function statusTodayText(snapshot: Snapshot): string {
  const lines: string[] = []

  const done: string[] = []
  if (snapshot.doneToday.tasks > 0) done.push(plural(snapshot.doneToday.tasks, 'task'))
  if (snapshot.doneToday.learningItems > 0) {
    done.push(plural(snapshot.doneToday.learningItems, 'learning item'))
  }
  if (snapshot.doneToday.minutesLogged > 0) done.push(`${snapshot.doneToday.minutesLogged} minutes logged`)
  lines.push(done.length > 0 ? `Done today: ${done.join(', ')}.` : 'Nothing marked done today yet.')

  if (snapshot.tasks.overdue.length > 0) lines.push(`Overdue: ${joinTitles(snapshot.tasks.overdue)}.`)
  if (snapshot.tasks.dueSoon.length > 0) lines.push(`Due soon: ${joinTitles(snapshot.tasks.dueSoon)}.`)

  const behind = snapshot.quotas.filter((quota) => quota.behind)
  if (behind.length > 0) {
    const parts = behind.map((quota) => `${quota.name} (${quota.done} of ${quota.target})`)
    lines.push(`Behind on ${parts.join(', ')}.`)
  }

  lines.push(suggestionText(chooseNextAction(snapshot)))
  return sanitizeReply(lines.join(' '))
}

function countWord(count: number): string {
  const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five']
  return count < words.length ? words[count] : String(count)
}

/** The soft learning offer after the main suggestion, only from what is actually queued (PRD 6.7). */
function learningOffer(snapshot: Snapshot): string | null {
  const next = snapshot.learning.next
  if (!next) return null
  if (next.kind === 'grow') return `there is a new video: ${next.item.title}.`
  if (next.kind === 'track') return `${next.item.title} is next in your track.`
  return `${next.topic.name} is on your list.`
}

/**
 * Morning briefing (PRD 5.4 and 6.6): the urgent count, the decided next action (already phrased),
 * then at most one soft learning offer and at most one behind quota.
 */
export function briefingText(snapshot: Snapshot, phrasedSuggestion: string): string {
  const parts: string[] = []
  const urgent = snapshot.tasks.overdue.length + snapshot.tasks.dueSoon.length
  if (urgent > 0) parts.push(`${countWord(urgent)} task${urgent === 1 ? '' : 's'} due today.`)
  parts.push(phrasedSuggestion.trim())

  const suggestion = chooseNextAction(snapshot)
  const isLearning = suggestion.kind === 'learn_topic' || suggestion.kind === 'learn_track' || suggestion.kind === 'learn_grow'
  const offer = isLearning ? null : learningOffer(snapshot)
  if (offer && urgent > 0) parts.push(`After that, if you want to learn something, ${offer}`)

  const behind = snapshot.quotas.find((quota) => quota.behind)
  if (behind && suggestion.kind !== 'quota') parts.push(`${behind.name}: ${behind.remaining} to go this week.`)
  return sanitizeReply(parts.join(' '))
}

/** Evening wrap-up (PRD 5.4): what got done, what moves to tomorrow. No new task attached. */
export function wrapUpText(snapshot: Snapshot, doneTitles: string[]): string {
  const carry = [...snapshot.tasks.overdue, ...snapshot.tasks.dueSoon].map((task) => task.title)
  const learned = snapshot.doneToday.learningItems
  const doneParts = [...doneTitles.slice(0, 3)]
  if (doneTitles.length > 3) doneParts.push(`${doneTitles.length - 3} more`)
  if (learned > 0) doneParts.push(plural(learned, 'learning session'))

  const done = doneParts.length > 0 ? `Done today: ${doneParts.join(', ')}.` : null
  const moving = carry.length > 0 ? `Moving to tomorrow: ${carry.slice(0, 3).join(', ')}.` : null
  if (!done && !moving) return 'Quiet day, and nothing is pending. Rest well.'
  if (!done) return sanitizeReply(`Quiet day. ${moving}`)
  return sanitizeReply([done, moving ?? 'Nothing pending. Rest well.'].join(' '))
}
