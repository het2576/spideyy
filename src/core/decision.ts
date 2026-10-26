// chooseNextAction: the single decision chain from PRD 6.3, run against a snapshot.
//
// The order is the contract. Each step returns as soon as it has an answer, so a step only sees
// the state that earlier steps left behind. Pure: no clock, no database, no model.

import { chooseFormat } from './fastlearn'
import { applyTimeFit } from './timefit'
import type { QuotaStatus, SnapshotTasks, Suggestion, Task } from './types'
import type { Snapshot } from './types'

function taskSuggestion(task: Task, reason: string): Suggestion {
  const suggestion: Suggestion = {
    kind: task.kind === 'project' ? 'project' : 'task',
    taskId: task.id,
    title: task.title,
    reason
  }
  if (task.estMinutes !== null) suggestion.estMinutes = task.estMinutes
  return suggestion
}

/** Tasks with no deadline: important first, then the oldest. */
function laterOrder(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt) || a.id - b.id)
}

/**
 * Every open task in the order the chain below would reach them: overdue, due soon, projects,
 * then the rest. The Up next list on Now reads this, so it never disagrees with the suggestion.
 */
export function taskQueue(tasks: SnapshotTasks): Task[] {
  return [...tasks.overdue, ...tasks.dueSoon, ...tasks.projects, ...laterOrder(tasks.other)]
}

export function chooseNextAction(snapshot: Snapshot): Suggestion {
  // 1. Quiet modes never get a suggestion.
  if (snapshot.mode === 'class' || snapshot.mode === 'rest') {
    return { kind: 'quiet', reason: `${snapshot.mode} mode, staying quiet` }
  }

  // 2. The sleep window wins over everything, including overdue work.
  if (snapshot.sleepWindow) {
    return { kind: 'rest', reason: 'sleep window, hand the day to tomorrow' }
  }

  // 3. Overdue first, then due within a day. Overdue outranks due soon by construction.
  const overdueCount = snapshot.tasks.overdue.length
  const urgent = [...snapshot.tasks.overdue, ...snapshot.tasks.dueSoon]
  const urgentFit = applyTimeFit(urgent, snapshot.availableMinutes)
  if (urgentFit.length > 0) {
    const task = urgentFit[0]
    const overdue = overdueCount > 0 && snapshot.tasks.overdue.includes(task)
    return taskSuggestion(task, overdue ? 'overdue, clear it first' : 'due within a day')
  }

  // 4. Day done, or late at night with something already done. Chill, not a new task.
  // The day is only done when nothing is left on the list: open tasks without a deadline (and open
  // projects) come before a series. Late at night, rest still wins.
  const doneCount = snapshot.doneToday.tasks + snapshot.doneToday.learningItems
  const openLeft = snapshot.tasks.projects.length + snapshot.tasks.other.length
  const dayDone = urgent.length === 0 && openLeft === 0 && doneCount >= 1
  if (dayDone || (snapshot.lateNight && doneCount >= 1)) {
    if (snapshot.learning.nextChill) {
      return { kind: 'chill', title: snapshot.learning.nextChill.title, reason: 'nothing is due, so this is allowed' }
    }
    return { kind: 'rest', reason: 'nothing is due and something got done today' }
  }

  // 5. At most one quota suggestion per day.
  if (snapshot.quotaNudgesToday === 0) {
    const behind = snapshot.quotas.find((quota: QuotaStatus) => quota.behind)
    if (behind) {
      return {
        kind: 'quota',
        quotaId: behind.id,
        title: behind.name,
        reason: `${behind.remaining} to go this week with ${behind.daysLeft === 1 ? '1 day' : `${behind.daysLeft} days`} left`
      }
    }
  }

  // 6. An open project, most recently touched first.
  const projects = applyTimeFit(snapshot.tasks.projects, snapshot.availableMinutes)
  if (projects.length > 0) {
    return taskSuggestion(projects[0], 'project move in progress')
  }

  // 6b. Any other open task with no deadline yet: important ones first, then the oldest. Without
  // this step a plain to-do would only ever sit in the Plan tab.
  const later = applyTimeFit(laterOrder(snapshot.tasks.other), snapshot.availableMinutes)
  if (later.length > 0) {
    return taskSuggestion(later[0], later[0].priority === 1 ? 'marked important' : 'on your list')
  }

  // 7. Learning: topic, track or Grow, as chosen by the weighted rotation.
  const target = snapshot.learning.next
  if (target) {
    if (target.kind === 'topic') {
      const lastSession = snapshot.learning.lastSessionByTopic[target.topic.id] ?? null
      const plan = chooseFormat(target.topic, {
        settings: snapshot.settings,
        longVideosThisWeek: snapshot.learning.longVideosThisWeek,
        availableMinutes: snapshot.availableMinutes,
        localHour: snapshot.localHour,
        lastSession,
        growItems: snapshot.learning.growItems
      })
      return {
        kind: 'learn_topic',
        topicId: target.topic.id,
        title: target.topic.name,
        format: plan.format,
        reason: plan.reason,
        estMinutes: plan.estMinutes,
        link: plan.link,
        prompt: plan.prompt
      }
    }

    if (target.kind === 'track') {
      const progress = snapshot.learning.tracks.find((track) => track.id === target.item.trackId)
      const pace =
        progress && progress.targetPerWeek !== null
          ? `, ${progress.doneThisWeek} of ${progress.targetPerWeek} this week`
          : ''
      const suggestion: Suggestion = {
        kind: 'learn_track',
        itemId: target.item.id,
        title: target.item.title,
        reason: `next item in ${progress?.name ?? 'your track'}${pace}`
      }
      if (target.item.estMinutes !== null) suggestion.estMinutes = target.item.estMinutes
      return suggestion
    }

    const suggestion: Suggestion = {
      kind: 'learn_grow',
      itemId: target.item.id,
      title: target.item.title,
      reason: 'something new you saved, short enough to finish'
    }
    if (target.item.estMinutes !== null) suggestion.estMinutes = target.item.estMinutes
    return suggestion
  }

  // 8 and 9. Nothing queued. This is not a rest verdict, it is a setup problem.
  return { kind: 'rest', reason: 'nothing queued, add a task or goal' }
}
