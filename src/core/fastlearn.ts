// Fast learn: pick the shape of a topic session and build its prompt or link (PRD 10.0).
//
// Everything here is pure and deterministic. The only network-shaped thing is a search URL that
// we build ourselves, so no link is ever invented by a model.

import type { LearningItem, LearnPlan, Settings, Topic, TopicSession } from './types'

export const BUILD_MINUTES = 45
export const READ_MINUTES = 10
export const TINY_SESSION_MIN = 10
export const SHORT_SESSION_MIN = 20

export type FormatContext = {
  settings: Settings
  longVideosThisWeek: number
  availableMinutes: number | null
  localHour: number
  lastSession: TopicSession | null
  growItems: LearningItem[]
}

/** True when we may still offer one long video this week. */
export function canOfferLongVideo(longVideosThisWeek: number, settings: Settings): boolean {
  return longVideosThisWeek < settings.longVideoCapPerWeek
}

/**
 * A short video link must come from a feed item that is genuinely short, otherwise we build a
 * YouTube search URL ourselves. A fifty minute video is never dressed up as a short video.
 */
export function buildShortVideoLink(
  topicName: string,
  growItems: LearningItem[],
  shortVideoMaxMin: number
): string {
  const needle = topicName.toLowerCase()
  const match = growItems.find((item) => {
    if (!item.url) return false
    if (item.estMinutes !== null && item.estMinutes > shortVideoMaxMin) return false
    return item.title.toLowerCase().includes(needle)
  })

  if (match?.url) return match.url

  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${topicName} explained short`)}`
}

/**
 * The ready-made prompt for a Claude session (PRD 10.0). Written in code, never invented by a
 * model, and kept to the exact template the PRD names.
 */
export function claudePrompt(topicName: string, minutes: number): string {
  return `Teach me ${topicName} in ${minutes} minutes. Start with what it is and why it exists, then one concrete example, then quiz me with 3 questions, then give me one tiny build task.`
}

/** PRD 10.0: the official docs plus sources Het already has. Spidey names no source itself. */
export function notebooklmInstruction(topicName: string): string {
  return `In NotebookLM, add the official ${topicName} docs and one or two sources you already trust. Then ask: "Give me a short brief on ${topicName} and quiz me with 3 questions."`
}

/** A tiny hands-on task (PRD 10.0 build format): one small demo, about 30 to 60 lines. */
export function buildPrompt(topicName: string, minutes: number): string {
  return `I want to build one tiny thing with ${topicName} in ${minutes} minutes. Suggest a single small demo of about 30 to 60 lines in one file, then guide me step by step and let me write the code.`
}

export function docsSearchLink(topicName: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`${topicName} official docs quickstart`)}`
}

export const NOTEBOOKLM_URL = 'https://notebooklm.google.com/'

/**
 * A plan for a format Het picked with the one tap format chips. Same templates and caps as
 * chooseFormat, so switching never produces an invented link or a session longer than the time
 * available.
 */
export function planForFormat(topic: Topic, format: LearnPlan['format'], context: FormatContext): LearnPlan {
  const { settings } = context
  const cap = (minutes: number): number =>
    context.availableMinutes === null ? minutes : Math.max(1, Math.min(minutes, context.availableMinutes))
  switch (format) {
    case 'claude_session': {
      const minutes = cap(settings.fastSessionMin)
      return plan(topic, format, minutes, 'A focused Claude session.', null, claudePrompt(topic.name, minutes))
    }
    case 'build': {
      const minutes = cap(BUILD_MINUTES)
      return plan(topic, format, minutes, 'Build something tiny with it.', null, buildPrompt(topic.name, minutes))
    }
    case 'short_video':
      return plan(
        topic,
        format,
        cap(settings.shortVideoMaxMin),
        'One short video.',
        buildShortVideoLink(topic.name, context.growItems, settings.shortVideoMaxMin)
      )
    case 'notebooklm':
      return plan(topic, format, cap(settings.fastSessionMin), 'A NotebookLM brief and quiz.', NOTEBOOKLM_URL, notebooklmInstruction(topic.name))
    case 'read':
      return plan(topic, format, cap(READ_MINUTES), 'The official quickstart.', docsSearchLink(topic.name))
  }
}

function plan(
  topic: Topic,
  format: LearnPlan['format'],
  estMinutes: number,
  reason: string,
  link: string | null = null,
  prompt: string | null = null
): LearnPlan {
  return {
    topicId: topic.id,
    topicName: topic.name,
    format,
    estMinutes,
    link,
    prompt,
    reason
  }
}

/**
 * Format rules from PRD 10.0, in the order they apply:
 *   1. Learn then use: if the last session on this topic was not a build, build next.
 *   2. Under twenty minutes: a short video or a Claude session, never a build.
 *   3. Late night (00:00 to 04:00): prefer a Claude session over a build that needs setup.
 *   4. Otherwise the level decides: new starts with Claude, basics builds, building builds or
 *      reads, comfortable reads.
 */
export function chooseFormat(topic: Topic, context: FormatContext): LearnPlan {
  const { settings } = context
  const lateNight = context.localHour >= 0 && context.localHour < 4
  const canBuild =
    (context.availableMinutes === null || context.availableMinutes >= SHORT_SESSION_MIN) && !lateNight

  // 1. Learn then use.
  if (
    context.lastSession &&
    context.lastSession.status === 'done' &&
    context.lastSession.format !== 'build' &&
    canBuild
  ) {
    return plan(topic, 'build', BUILD_MINUTES, 'Learn then use: you studied this last time, so build something with it now.')
  }

  // 2. Not enough time for a real build.
  if (context.availableMinutes !== null && context.availableMinutes < SHORT_SESSION_MIN) {
    if (context.availableMinutes < TINY_SESSION_MIN) {
      return plan(
        topic,
        'read',
        Math.min(READ_MINUTES, context.availableMinutes),
        'Only a few minutes, so keep it to a short read.'
      )
    }

    const shortLink = buildShortVideoLink(topic.name, context.growItems, settings.shortVideoMaxMin)
    return plan(
      topic,
      'short_video',
      Math.min(settings.shortVideoMaxMin, context.availableMinutes),
      'Short on time, so a short video on this topic.',
      shortLink
    )
  }

  // 3. Late night: no setup heavy work.
  if (lateNight) {
    return plan(
      topic,
      'claude_session',
      settings.fastSessionMin,
      'It is late, so a Claude session instead of a build.',
      null,
      claudePrompt(topic.name, settings.fastSessionMin)
    )
  }

  // 4. Level.
  switch (topic.level) {
    case 'new':
      return plan(
        topic,
        'claude_session',
        settings.fastSessionMin,
        'First look at this topic, so a Claude session to get the lay of the land.',
        null,
        claudePrompt(topic.name, settings.fastSessionMin)
      )
    case 'basics':
      return canBuild
        ? plan(topic, 'build', BUILD_MINUTES, 'You know the basics, so build something small.')
        : plan(
            topic,
            'claude_session',
            settings.fastSessionMin,
            'Not enough time to build, so a Claude session.',
            null,
            claudePrompt(topic.name, settings.fastSessionMin)
          )
    case 'building':
      if (context.lastSession?.format === 'build') {
        return plan(topic, 'read', READ_MINUTES, 'You built last time, so read around the edges today.')
      }
      return canBuild
        ? plan(topic, 'build', BUILD_MINUTES, 'You are building this topic, so extend what you have.')
        : plan(topic, 'read', READ_MINUTES, 'Not enough time to build, so a short read.')
    case 'comfortable':
      return plan(topic, 'read', READ_MINUTES, 'You are comfortable here, so a light read to stay warm.')
  }
}
