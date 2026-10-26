// Fast-learn sessions as the bubble and the Learn tab use them: a plan for the format Het picked,
// a session that is actually started (status doing), and its completion with the output note.

import { toZonedIso } from '../core/dates'
import { chooseFormat, planForFormat, type FormatContext } from '../core/fastlearn'
import { buildSnapshot } from '../core/snapshot'
import type { LearnFormat, LearnPlan, TopicSession } from '../core/types'
import { loadRawState } from '../db/rawState'
import * as learningRepo from '../db/repos/learning'
import { bumpLearnRotation, readSettings } from '../db/settings'
import type { DB } from '../db/types'

export function formatContext(db: DB, now: Date, topicId: number): FormatContext {
  const settings = readSettings(db)
  const snapshot = buildSnapshot(loadRawState(db, now), now, settings)
  return {
    settings,
    longVideosThisWeek: snapshot.learning.longVideosThisWeek,
    availableMinutes: snapshot.availableMinutes,
    localHour: snapshot.localHour,
    lastSession: learningRepo.lastSessionForTopic(db, topicId),
    growItems: snapshot.learning.growItems
  }
}

/** The engine's own choice when no format is given, else exactly the format asked for. */
export function topicPlan(db: DB, now: Date, topicId: number, format?: LearnFormat): LearnPlan {
  const topic = learningRepo.getTopic(db, topicId)
  if (!topic) throw new Error(`no topic with id ${topicId}`)
  const context = formatContext(db, now, topicId)
  const chosen = chooseFormat(topic, context)
  if (!format || format === chosen.format) {
    // chooseFormat leaves build plans without a prompt; fill it from the same template.
    return chosen.prompt || chosen.link ? chosen : { ...planForFormat(topic, chosen.format, context), reason: chosen.reason }
  }
  return planForFormat(topic, format, context)
}

/** Starting is what makes it a session: it is "doing" now and the rotation moves on. */
export function startSession(db: DB, now: Date, plan: LearnPlan): TopicSession {
  const at = toZonedIso(now, readSettings(db).timeZone)
  const session = learningRepo.createTopicSession(
    db,
    { topicId: plan.topicId, format: plan.format, link: plan.link, estMinutes: plan.estMinutes, status: 'doing' },
    at
  )
  learningRepo.touchTopic(db, plan.topicId, at)
  bumpLearnRotation(db)
  return session
}
