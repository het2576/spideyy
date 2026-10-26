// `npm run tool:dev -- <tool> '<json args>'` calls one tool against the dev database and prints the
// result, so the tool layer can be exercised from the terminal with no LLM involved.
//
//   npm run tool:dev -- --list
//   npm run tool:dev -- suggest_next
//   npm run tool:dev -- add_task '{"title":"Buy milk","dueAt":"tonight","estMinutes":10}'
//   SPIDEY_DB=/tmp/test.db npm run tool:dev -- get_quota_status
//   npm run tool:dev -- --chat "add task fix the bug by tonight"   (one real chat turn, with the model)

import { app } from 'electron'
import { callTool, createToolContext, TOOL_NAMES } from '../src/agent/tools'
import { createFetchText } from '../src/content/net'
import { databasePath, getDatabase } from '../electron/db'
import { loadDotEnv } from '../electron/env'
import { getProvider, importEnvironment } from '../electron/llm'
import { runTurn } from '../src/agent/orchestrator'
import { join } from 'node:path'

function usage(): string {
  return [
    'usage: npm run tool:dev -- <tool> [json args]',
    '',
    'tools:',
    ...TOOL_NAMES.map((name) => `  ${name}`),
    '',
    'env: SPIDEY_DB overrides the database file'
  ].join('\n')
}

app.whenReady().then(async () => {
  const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--db='))

  if (args.length === 0 || args[0] === '--list' || args[0] === '--help') {
    console.log(usage())
    app.exit(args.length === 0 ? 1 : 0)
    return
  }

  if (args[0] === '--chat') {
    loadDotEnv(join(process.cwd(), '.env'))
    const db = getDatabase()
    importEnvironment(db)
    const started = performance.now()
    const result = await runTurn({ db, provider: getProvider(db), now: new Date(), text: args.slice(1).join(' '), fetchText: createFetchText() })
    console.log(`spidey: ${result.reply}`)
    for (const run of result.toolRuns) console.log(`  tool ${run.name} ${JSON.stringify(run.args)}${run.error ? ` -> error: ${run.error}` : ''}`)
    if (result.error) console.log(`  model error: ${result.error}`)
    console.log(`  (${Math.round(performance.now() - started)} ms, model ${result.usedLLM ? 'used' : 'not used'}${result.fallback ? ', fell back to templates' : ''})`)
    app.exit(0)
    return
  }

  const name = args[0]
  const rawArgs = args[1] ?? '{}'

  try {
    const parsed: unknown = rawArgs.trim() === '' ? {} : JSON.parse(rawArgs)
    // Network tools (feeds, track links) get the real network here, so they can be tried by hand.
    const ctx = createToolContext(getDatabase(), new Date(), { fetchText: createFetchText() })
    const result = await callTool(name, parsed, ctx)
    console.log(JSON.stringify(result, null, 2))
    console.log(`\n# database: ${databasePath()}`)
    app.exit(0)
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
    app.exit(1)
  }
})
