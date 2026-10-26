// `npm run seed:dev` fills the dev database with a realistic day so the app has something to show.
//
// It clears the user tables first, so it is safe to run twice. Settings and profile facts are kept
// so your real defaults survive. The clock is read once here, at the edge; everything below takes
// explicit timestamps.

import { app } from 'electron'
import { toZonedIso } from '../src/core/dates'
import { databasePath, openAppDatabase } from '../electron/db'
import { listItems, createTopic, createTopicSession, createTrack, insertItems, markLearningItemDone, updateTopic } from '../src/db/repos/learning'
import { createSource, createWatchItem } from '../src/db/repos/content'
import { createQuota, logQuota } from '../src/db/repos/quotas'
import { createGoal, createTask } from '../src/db/repos/tasks'
import { logActivity, logModeChange, recordNudge } from '../src/db/repos/system'
import type { DB } from '../src/db/types'

const TZ = 'Asia/Kolkata'

function iso(base: Date, minutes: number): string {
  return toZonedIso(new Date(base.getTime() + minutes * 60000), TZ)
}

const TABLES = [
  'tasks',
  'goals',
  'quotas',
  'quota_log',
  'learning_tracks',
  'learning_items',
  'track_modules',
  'topics',
  'topic_sessions',
  'content_sources',
  'watchlist',
  'mode_log',
  'usage_sessions',
  'activity_log',
  'nudges',
  'drafts',
  'messages'
]

function wipe(db: DB): void {
  const run = db.transaction(() => {
    for (const table of TABLES) db.prepare(`DELETE FROM ${table}`).run()
  })
  run()
}

function seed(db: DB, now: Date): string[] {
  const lines: string[] = []

  // Tasks: overdue, due soon, an open project, one done today, one plain todo.
  createTask(
    db,
    {
      title: 'Send the internship follow up email',
      kind: 'career',
      priority: 1,
      dueAt: iso(now, -180),
      estMinutes: 20,
      notes: 'Second follow up, keep it to three lines.'
    },
    iso(now, -2880)
  )
  createTask(
    db,
    {
      title: 'Fix the broken deploy script',
      kind: 'task',
      priority: 2,
      dueAt: iso(now, 240),
      estMinutes: 30
    },
    iso(now, -1440)
  )
  createTask(
    db,
    {
      title: 'Spidey M3: database layer',
      kind: 'project',
      priority: 2,
      project: 'Spidey',
      estMinutes: 90,
      notes: 'Migrations, repos, tools.'
    },
    iso(now, -600)
  )
  createTask(
    db,
    { title: 'Morning pages', kind: 'other', priority: 3, estMinutes: 15, status: 'done' },
    iso(now, -600)
  )
  db.prepare('UPDATE tasks SET completed_at = ? WHERE title = ?').run(iso(now, -540), 'Morning pages')
  createTask(db, { title: 'Buy a domain for the portfolio', kind: 'task', priority: 3, estMinutes: 10 }, iso(now, -120))
  lines.push('tasks: 5')

  createGoal(db, { title: 'Ship one project people can use', horizon: 'quarter', why: 'Portfolio that talks.' }, iso(now, -20000))
  lines.push('goals: 1')

  // Quotas, with a little progress so one is genuinely behind late in the week.
  const outreach = createQuota(db, { name: 'Outreach (DMs, emails)', kind: 'outreach', targetPerWeek: 5 })
  const shipping = createQuota(db, { name: 'Project ships', kind: 'project_ship', targetPerWeek: 2 })
  const learnQuota = createQuota(db, { name: 'Learning items', kind: 'learn_items', targetPerWeek: 3 })
  logQuota(db, outreach.id, iso(now, -1500), 'Replied to two people in the AI group.')
  logQuota(db, shipping.id, iso(now, -3000), 'Pushed the first working build.')
  db.prepare("UPDATE goals SET status = 'active' WHERE title = 'Ship one project people can use'").run()
  lines.push(`quotas: 3 (outreach ${outreach.id}, ships ${shipping.id}, learn ${learnQuota.id})`)

  // Topics across levels, plus one finished session yesterday.
  const mcp = createTopic(db, { name: 'MCP', why: 'Every tool is going to speak it.' }, iso(now, -20000))
  const evals = createTopic(db, { name: 'Evals', why: 'I keep guessing whether a change helped.' }, iso(now, -20000))
  const design = createTopic(db, { name: 'System design', why: 'Interviews and real systems.' }, iso(now, -20000))
  createTopic(db, { name: 'RAG', why: 'Mostly comfortable, want to stay sharp.' }, iso(now, -20000))
  updateTopic(db, evals.id, { level: 'basics' })
  updateTopic(db, design.id, { level: 'building' })
  updateTopic(db, 4, { level: 'comfortable' })
  createTopicSession(db, { topicId: evals.id, format: 'read', estMinutes: 10, status: 'done' }, iso(now, -1560))
  db.prepare("UPDATE topic_sessions SET done_at = ?, output_note = ? WHERE topic_id = ?").run(
    iso(now, -1540),
    'Read two writeups on eval sets. Still fuzzy on picking a sample size.',
    evals.id
  )
  updateTopic(db, evals.id, { level: 'basics', lastTouchedAt: iso(now, -1540) })
  lines.push(`topics: 4 (mcp ${mcp.id}, evals ${evals.id}, design ${design.id})`)

  // A track with mixed progress, plus a Grow source and Grow items.
  const track = createTrack(
    db,
    { name: 'CampusX 100 Days of AI Engineering', kind: 'roadmap', sourceUrl: 'https://ai-engineer-roadmap-2026.vercel.app/100-days/', targetPerWeek: 3 },
    iso(now, -30000)
  )
  insertItems(db, [
    { bucket: 'track', trackId: track.id, title: 'Day 1: Python setup and tooling', estMinutes: 45, position: 1 },
    { bucket: 'track', trackId: track.id, title: 'Day 2: Vectors and embeddings', estMinutes: 60, position: 2 },
    { bucket: 'track', trackId: track.id, title: 'Day 3: Working with APIs', estMinutes: 50, position: 3 },
    { bucket: 'track', trackId: track.id, title: 'Day 4: First retrieval pipeline', estMinutes: 75, position: 4 },
    { bucket: 'track', trackId: track.id, title: 'Day 5: Evaluation basics', estMinutes: 40, position: 5 }
  ])
  const trackItems = listItems(db, { trackId: track.id })
  markLearningItemDone(db, trackItems[0].id, iso(now, -2600))
  markLearningItemDone(db, trackItems[1].id, iso(now, -900))
  lines.push(`track: 1 with ${trackItems.length} items (2 done)`)

  const source = createSource(db, { type: 'youtube_channel', name: 'AI Jason', feedUrl: 'https://www.youtube.com/@AIJasonZ', bucket: 'grow' })
  insertItems(db, [
    { bucket: 'grow', title: 'MCP explained in 9 minutes', url: 'https://www.youtube.com/watch?v=abc123', estMinutes: 9, position: 1, sourceId: source.id, externalId: 'abc123', publishedAt: iso(now, -720) },
    { bucket: 'grow', title: 'What are evals, really', url: 'https://www.youtube.com/watch?v=def456', estMinutes: 12, position: 2, sourceId: source.id, externalId: 'def456', publishedAt: iso(now, -2880) },
    { bucket: 'grow', title: 'Build a tiny MCP server', url: 'https://www.youtube.com/watch?v=ghi789', estMinutes: 14, position: 3, sourceId: source.id, externalId: 'ghi789', publishedAt: iso(now, -1440) },
    { bucket: 'grow', title: 'The full history of transformers', url: 'https://www.youtube.com/watch?v=jkl012', estMinutes: 52, position: 4, sourceId: source.id, externalId: 'jkl012', publishedAt: iso(now, -4320) }
  ])
  lines.push('grow items: 4 (one long, over the short cap)')

  createWatchItem(db, { title: 'Severance', kind: 'series', status: 'watching', lastEpisode: 'S1E4' })
  createWatchItem(db, { title: 'Dune: Part Two', kind: 'movie', status: 'queued' })
  lines.push('watchlist: 2')

  logModeChange(db, { mode: 'free', at: iso(now, -300), source: 'user' })
  logActivity(db, { ts: iso(now, -540), type: 'task_done', ref: 'morning pages', detail: JSON.stringify({ title: 'Morning pages', kind: 'other' }) })
  logActivity(db, { ts: iso(now, -900), type: 'learning_done', ref: `item:${trackItems[1].id}`, detail: JSON.stringify({ title: trackItems[1].title }) })
  recordNudge(db, { ts: iso(now, -120), kind: 'idle', payload: JSON.stringify({ kind: 'task', title: 'Fix the broken deploy script' }), outcome: 'shown' })
  lines.push('activity: 2, nudges: 1, mode_log: 1')

  return lines
}

app.whenReady().then(() => {
  const now = new Date()
  const db = openAppDatabase(now)
  const lines = db.transaction(() => {
    wipe(db)
    return seed(db, now)
  })()
  console.log(`seeded ${databasePath()}`)
  for (const line of lines) console.log(`  ${line}`)
  db.close()
  app.exit(0)
})
