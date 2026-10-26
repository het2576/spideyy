# Spidey: Personal Task Manager Agent for Mac

Version 0.1 | 2026-10-18 | Owner: Het | Status: ready to build v1

---

## 0. How to use this file with Claude Code

1. Put this file at the repo root as `PRD.md`. Also create `CLAUDE.md` using the snippet in section 17.
2. Build in the order of section 16 (milestones M0 to M8). Each milestone has a paste-ready prompt in section 18.
3. One milestone per session. Commit after each one. Do not let the agent jump ahead.
4. Rule for the agent: read this whole file first, build only what the named milestone says, do not add features that are not in this PRD, run tests, summarize the diff, stop.

---

## 1. Summary

Spidey is a floating mascot on my Mac. It launches at login, knows my goals, my learning queue and my open tasks, and tells me the next best thing to do. I can talk to it. It nudges me when I go idle, drafts build-in-public posts from what I actually did, and tells me to rest when the day is truly done.

It is for me only (single user, local-first). Productizing for others is out of scope for now.

### The problem it solves

- My tasks live in my head or in WhatsApp texts. I have no task manager habit.
- Sometimes I sit and stare at the screen, forget what I was going to do, and the time is gone.
- My schedule is not fixed, so any tool that needs a fixed timetable breaks.

### Goals

1. Always answer "what should I do right now?" with one concrete next action.
2. Work with a flexible day. No timetable input.
3. Keep my learning moving, from whatever sources I am into right now (courses, playlists, random tech and self-improvement content). Suggestions, never obligations.
4. Keep my career goals moving: remote AI internship search, building in public on X and LinkedIn.
5. Say "rest" when the day is done. No guilt machine.

### Non-goals (v1)

- Multi-user, accounts, cloud sync, mobile app.
- Calendar sync, job fetching, resume review (these are v2 modules).
- Auto-posting to X or LinkedIn. Drafts only, I post manually.
- Always-on microphone.
- Wake word (push-to-talk first, wake word is a later upgrade).

---

## 2. User context (inputs the product must respect)

- I am an AI engineer in the making and a final-year computer engineering student.
- I want a remote AI internship or job.
- I build in public on X and LinkedIn: projects I made, what I am learning, explainers on new tech.
- My learning is NOT one fixed path. It is a mix: random tech and self-improvement YouTube videos and podcasts, sometimes a course or roadmap, and series in free time. The CampusX 100 Days roadmap (https://ai-engineer-roadmap-2026.vercel.app/100-days/) is only an example of a track I might import. Spidey must never assume it is my main path or push it by default.
- How I want to learn: fast and build-first, not tutorial hell. Suggest something around a topic (for example MCP): a short video, a Claude or NotebookLM session, or a tiny build. Avoid long videos and full courses unless I choose one myself.
- Rough day shape, NOT fixed: college until about 5 pm, then free. My deep work is usually late night, around 11 pm to 1 or 2 am. If a task is due I sit early. If no task, I do project building. If no project, I learn.
- My writing style for drafts: casual, short punchy lines, Hinglish is fine in chat, no em dashes, no corporate polish, no fabricated details.

---

## 3. Design principles

1. **Code decides, the LLM phrases.** The next action is chosen by deterministic code from a snapshot. The LLM turns it into natural speech and handles free-form requests through tools. It never invents tasks, dates, or progress.
2. **No timetable.** The agent knows a mode (Class, Free, Deep work, Rest), not hours of the day.
3. **Soft defaults, cheap corrections.** Every guess has a one-tap fix. Wrong is fine, annoying is not.
4. **Quotas over daily guilt.** Long-term goals (posting, outreach, project shipping) are weekly quotas, mentioned only when I fall behind pace.
5. **Rest is a valid answer.**
6. **Local-first.** SQLite on my machine. Only the minimum goes to LLM and speech providers.
7. **Swappable voice.** STT and TTS sit behind interfaces.
8. **Original mascot.** Do not copy any existing character (no Spider-Man IP). I may ship this later.

---

## 4. Scope by version

### v1 (this PRD, build now)

- Floating mascot, tray icon, launch at login, global hotkey
- Modes with one-click switching
- Tasks, goals, weekly quotas
- Learning: Topics with fast-learn suggestions (primary), optional Tracks (any course, roadmap or playlist I choose to add), Grow feed (channels and podcasts I follow), Chill list
- Decision engine (next best action, time-fit, rest rule)
- Agent chat with tools (text first)
- Voice: push-to-talk, STT, TTS (free path by default)
- Nudges: idle, morning briefing, evening wrap-up, quota behind-pace
- Build-in-public drafts (X and LinkedIn)
- First-launch onboarding interview

### v1.5

- Pattern learning from usage sessions (after about 2 weeks of data)
- Wake word "Hey Spidey"

### v2

- Google Calendar read
- Internship and job fetching (job APIs or boards with RSS, not LinkedIn scraping)
- Resume improvement suggestions from my shipped projects
- Weekly review report

---

## 5. UX specification

### 5.1 Mascot

- Original character, simple. Built in code (inline SVG plus CSS animation), no sprite sheet in v1.
- Window: transparent, frameless, always on top, all workspaces, about 160x160 px, draggable, remembers position.
- Four states, each with a distinct animation:
  - `idle`: slow breathing, occasional blink
  - `talking`: mouth or body pulse synced to speaking
  - `nudging`: small bounce plus attention ring
  - `celebrating`: quick jump plus sparkle
- Extra tiny states: `listening` (while recording), `thinking` (waiting on LLM), `sleeping` (Rest mode or sleep window).

### 5.2 Interaction

- Click mascot: opens a small chat panel (text input plus mic button, last few messages).
- Press the hotkey (default `Option+Space`) to start recording and press again to stop, or press and hold the on-screen mic button. Recording also auto-stops after 1.5 seconds of silence or 30 seconds.
- Right click or tray menu: switch mode, snooze nudges, open settings, quit.
- Speech bubble: shows the current suggestion or reply text for about 8 seconds, then fades. Click to expand.
- Every nudge bubble has three buttons: `Start`, `Not now`, `Wrong`.

### 5.3 Modes

| Mode | Meaning | Nudges | Voice replies |
|---|---|---|---|
| Class | In college | Off | Only if I ask |
| Free | Available | On | On |
| Deep work | Focused session | Off (idle is normal) | Only if I ask |
| Rest | Done for now | Off | Only if I ask |

- Default mode on login: guessed from weekday and time (a soft default), then confirmed with one question: "In class or free?" Confirm only if the guess is uncertain.
- Modes expire: Deep work auto-ends after a set time (default 90 min) with a short check-in.
- Mode changes by tray, voice, or chat.

### 5.4 Daily flow (example)

- Login: wave, short briefing: "Two tasks today. First is X. After that, if you want to learn something, there is a new video from a channel you follow."
- Idle 10 min in Free mode: nudge "Next up is X. Start?"
- "add task fix bug by tonight": saved, confirmed.
- "status today": pending tasks, or one suggestion, or rest.
- "done with that video": logged, offers a tweet draft.
- Evening: short wrap-up of what got done and what moves to tomorrow.

---

## 6. Core logic (the brain)

All of this lives in `src/core/` as pure TypeScript with no Electron imports, so it is fully unit-testable.

### 6.1 Today Snapshot

Built fresh whenever a decision is needed.

```ts
type Mode = 'class' | 'free' | 'deep' | 'rest';

type Snapshot = {
  now: string;                // ISO
  localHour: number;          // 0-23
  weekday: number;            // 1 = Monday
  mode: Mode;
  modeSince: string;
  availableMinutes: number | null; // from "I have 30 minutes", else null
  sleepWindow: boolean;       // inside configured sleep window
  tasks: {
    overdue: Task[];
    dueSoon: Task[];          // due within 24h
    projects: Task[];         // kind = 'project', status todo or doing
    other: Task[];
  };
  doneToday: { tasks: number; learningItems: number; minutesLogged: number };
  learning: {
    nextTopic: Topic | null;              // topic to learn next, chosen by rotation across active topics
    longVideosThisWeek: number;           // long videos I chose to watch this week
    nextTrackItem: LearningItem | null;   // from active tracks, chosen by weighted rotation across tracks
    nextGrow: LearningItem | null;
    nextChill: WatchItem | null;
    tracks: { id: number; name: string; done: number; total: number; targetPerWeek: number | null; doneThisWeek: number }[];
    learnRotation: number;                 // counter persisted in settings, used for deterministic rotation
    recentSkips: { itemId: number; trackId: number | null; at: string }[]; // last 7 days, used to down-rank
  };
  quotas: { id: number; name: string; target: number; done: number; remaining: number; daysLeft: number; behind: boolean }[];
  nudgeBudget: { usedToday: number; cap: number; lastAt: string | null };
};
```

### 6.2 Suggestion

```ts
type LearnFormat = 'build' | 'claude_session' | 'short_video' | 'notebooklm' | 'read';

type Suggestion =
  | { kind: 'quiet'; reason: string }
  | { kind: 'task' | 'project'; taskId: number; title: string; reason: string; estMinutes?: number }
  | { kind: 'learn_track' | 'learn_grow'; itemId: number; title: string; reason: string; estMinutes?: number }
  | { kind: 'learn_topic'; topicId: number; title: string; format: LearnFormat; reason: string; estMinutes: number }
  | { kind: 'quota'; quotaId: number; title: string; reason: string }
  | { kind: 'chill'; title: string; reason: string }
  | { kind: 'rest'; reason: string };
```

### 6.3 Decision chain: `chooseNextAction(snapshot): Suggestion`

Pure function. Evaluate in this order and return the first match.

1. Mode `class` or `rest`: return `quiet`.
2. Sleep window active: return `rest` ("late, sleep, I will plan tomorrow").
3. Overdue or due-soon tasks: return the top one (priority, then due date). Reason mentions the deadline. This encodes "if a task is due, sit early."
4. Day-done check (see 6.4). If done: return `chill` (if a Chill item exists and it is not the sleep window) or `rest`.
5. Quota behind pace (at most one quota suggestion per day): return the quota action.
6. Open project task: return the most recently touched project task.
7. Learning (see 6.7 and 10.0): pick one topic, track item or Grow item using the deterministic rotation. For a topic, build a fast-learn suggestion with `chooseFormat`. Offer it as an option ("if you want to learn something, ..."), never as a must.
8. Nothing queued in learning: fall through to step 9.
9. Nothing available: return `rest` with reason "nothing queued, add a task or goal."

Time-fit filter: if `availableMinutes` is known, skip candidates whose `estMinutes` is larger, and pick the best fit instead. If unknown, assume a normal session and do not filter.

Variety rule: the rotation in 6.7 prevents suggesting the same source over and over. If I skipped or dismissed an item or track twice in the last 7 days, down-rank it for the next 3 days.

### 6.4 Day-done rule

`dayDone = no overdue and no due-soon tasks AND (doneToday.tasks + doneToday.learningItems >= 1)`

Additional rules:
- If nothing was done today and nothing is due, the answer is NOT rest. Suggest project or learning (steps 6 to 8).
- After the configured late hour (default 01:30) with at least one thing done, answer rest.
- Rest suggestions never come with a new task attached.

### 6.5 Weekly quotas

- Week runs Monday to Sunday.
- A quota is `behind` when `remaining >= daysLeftInWeek` and `daysLeftInWeek <= 3`.
- Example defaults I can edit in settings: post on X or LinkedIn 3 per week, cold outreach messages 5 per week, learning sessions 4 per week (any source), ship or update one project 1 per week.
- Quotas get logged automatically when a related task completes (kind = career or a post draft is marked posted), or by voice ("log one post").
- Mention rule: only when behind. Never in the morning briefing more than one quota line.

### 6.6 Nudge policy

| Rule | Default |
|---|---|
| Idle threshold (Free mode only) | 10 min |
| Max nudges per day | 4 |
| Min gap between nudges | 45 min |
| After `Not now` | snooze 2 hours |
| After 2 `Wrong` in a row | stop idle nudges for the day, ask once what is off |
| Sleep window (configurable) | 02:30 to 08:00, no task nudges, one gentle rest message max |
| Morning briefing | once per day, first login in Free mode |
| Evening wrap-up | once per day, when the first of these happens: Rest mode set, or local time passes 01:00 with activity |

Idle detection uses system idle time. Lock and unlock events reset it. Idle while in Deep work is never nudged.

### 6.7 Learning selection (flexible, not rigid)

Learning has four kinds of sources, all optional:
- **Topics (primary):** loose subjects I want to learn, like MCP, evals or RAG. No fixed order, no course, no deadline. Spidey suggests a fast way in (see 10.0).
- **Tracks:** any course, roadmap or playlist I add (the CampusX 100 Days roadmap is one possible example, not a default). Each track has a name, an active flag, a weight, and an optional weekly target.
- **Grow feed:** channels, playlists and podcasts I follow for tech and self-improvement.
- **Chill:** series and movies, only after the day is done.

Rules:
- No fixed order across sources. Pick with a **smooth weighted round-robin** over active topics, active tracks and the Grow feed (all weights default 1, editable). `learnRotation` is a persisted counter so the function stays deterministic and testable.
- Inside a track, items are suggested in order by default, but I can always say "skip", "pick any", or "something else" and the next best fit is offered. Skipping never counts against me.
- Time-fit applies (see 6.3). A 15 minute window prefers a short item.
- Recent skips down-rank an item or track (see 6.3 variety rule).
- Pace tracking is OFF unless I set a weekly target on a track. If set, show "3 of 4 this week" only when I ask or in the weekly view. Never shame, never compare to a calendar.
- Spidey never says "you must" or "you should have". Wording: "if you want to learn something, ..." or "there is a new video from X."
- If I have no topics, tracks or Grow sources, Spidey asks once what I want to learn (or offers to suggest a few topics from my goals), then stops asking.
- Topic rules: a topic never has a deadline or pace unless I set one. The anti tutorial hell rules in 10.0 apply to every learning suggestion, including Grow items.

### 6.8 Optional build gate per track

Some tracks (like a roadmap that ends levels with a project) benefit from "build it, do not only watch it". So each track has an optional flag `require_project` (default off). When on, a module of that track is complete only when its items and its linked project task are done, and Spidey gently mentions an open project. When off, nothing is gated.

---

## 7. Data model (SQLite, better-sqlite3)

Timestamps are ISO strings in local time with offset. Migrations live in `src/db/migrations/` as numbered `.sql` files.

```sql
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task','project','career','learn','other')),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','dropped')),
  priority INTEGER NOT NULL DEFAULT 2,         -- 1 high, 2 normal, 3 low
  due_at TEXT,
  est_minutes INTEGER,
  project TEXT,                                -- project name if kind = project
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE goals (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  horizon TEXT NOT NULL CHECK (horizon IN ('week','month','quarter','long')),
  why TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE quotas (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('post','outreach','learn_items','project_ship','custom')),
  target_per_week INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE quota_log (
  id INTEGER PRIMARY KEY,
  quota_id INTEGER NOT NULL REFERENCES quotas(id),
  logged_at TEXT NOT NULL,
  note TEXT
);

CREATE TABLE learning_tracks (                   -- optional: any course, roadmap or playlist I add
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('roadmap','playlist','course','custom')),
  source_url TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  weight INTEGER NOT NULL DEFAULT 1,
  target_per_week INTEGER,                     -- NULL means no pace tracking
  require_project INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE learning_items (
  id INTEGER PRIMARY KEY,
  bucket TEXT NOT NULL CHECK (bucket IN ('track','grow')),
  track_id INTEGER REFERENCES learning_tracks(id),
  module TEXT,                                 -- optional grouping inside a track
  title TEXT NOT NULL,
  url TEXT,
  est_minutes INTEGER,
  position INTEGER NOT NULL,                   -- order inside bucket
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','doing','done','skipped')),
  skipped_at TEXT,
  source_id INTEGER REFERENCES content_sources(id),
  external_id TEXT,                            -- youtube video id, dedupe key
  published_at TEXT,
  done_at TEXT
);

CREATE TABLE track_modules (                    -- optional grouping inside a track, used by the build gate
  id INTEGER PRIMARY KEY,
  track_id INTEGER NOT NULL REFERENCES learning_tracks(id),
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  project_task_id INTEGER REFERENCES tasks(id)
);

CREATE TABLE topics (                            -- loose subjects I want to learn, e.g. MCP
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  why TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  weight INTEGER NOT NULL DEFAULT 1,
  level TEXT NOT NULL DEFAULT 'new' CHECK (level IN ('new','basics','building','comfortable')),
  last_touched_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE topic_sessions (
  id INTEGER PRIMARY KEY,
  topic_id INTEGER NOT NULL REFERENCES topics(id),
  format TEXT NOT NULL CHECK (format IN ('build','claude_session','short_video','notebooklm','read')),
  link TEXT,                                   -- only a link from my own feeds, or a search URL built in code
  est_minutes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','doing','done','skipped')),
  output_note TEXT,                            -- what I built or noted, feeds build-in-public drafts
  offered_at TEXT NOT NULL,
  done_at TEXT
);

CREATE TABLE content_sources (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('youtube_channel','youtube_playlist','podcast_rss','manual')),
  name TEXT NOT NULL,
  feed_url TEXT,
  bucket TEXT NOT NULL CHECK (bucket IN ('grow','chill')),
  last_checked_at TEXT
);

CREATE TABLE watchlist (                         -- Chill bucket (series, movies)
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('series','movie')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('watching','queued','done')),
  last_episode TEXT,
  notes TEXT
);

CREATE TABLE mode_log (
  id INTEGER PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('class','free','deep','rest')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  source TEXT NOT NULL CHECK (source IN ('user','default','inferred','expired'))
);

CREATE TABLE usage_sessions (                    -- for v1.5 pattern learning
  id INTEGER PRIMARY KEY,
  start_ts TEXT NOT NULL,
  end_ts TEXT
);

CREATE TABLE activity_log (                      -- facts about what I actually did
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,                            -- task_done, learning_done, quota_logged, post_drafted, post_marked_posted, project_update
  ref TEXT,
  detail TEXT
);

CREATE TABLE nudges (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  kind TEXT NOT NULL,                            -- idle, briefing, wrapup, quota, rest
  payload TEXT,                                  -- JSON of the Suggestion
  outcome TEXT CHECK (outcome IN ('shown','accepted','snoozed','dismissed','wrong'))
);

CREATE TABLE drafts (
  id INTEGER PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('x','linkedin')),
  body TEXT NOT NULL,
  based_on TEXT,                                 -- JSON array of activity_log ids
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','discarded')),
  created_at TEXT NOT NULL
);

CREATE TABLE profile_facts (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY, ts TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL);
```

Default settings keys: `idle_threshold_min=10`, `nudge_cap_per_day=4`, `nudge_min_gap_min=45`, `sleep_start=02:30`, `sleep_end=08:00`, `late_hour=01:30`, `deep_default_min=90`, `grow_weight=1`, `fast_session_min=25`, `short_video_max_min=15`, `long_video_cap_per_week=1`, `learn_rotation=0`, `hotkey=Alt+Space`, `llm_provider=gemini`, `stt_provider=local_whisper`, `tts_provider=macos_say`.

---

## 8. Agent brain

### 8.1 Architecture

```
user text or speech
   -> orchestrator
        -> builds Snapshot (core)
        -> calls LLM with: system prompt + snapshot JSON + last 12 messages + tool schemas
        -> LLM may call tools (all tools go through core/db, never raw SQL from the model)
        -> returns final reply (short)
   -> reply shown in bubble and spoken (if voice enabled for this mode)
```

Nudges and briefings do not ask the LLM to decide anything. Flow: `chooseNextAction(snapshot)` returns a Suggestion, then the LLM only rewrites it into one or two natural sentences. If the LLM fails or times out (3 s), use a template string. The product must still work with no LLM.

### 8.2 LLM provider interface

```ts
interface LLMProvider {
  chat(input: {
    system: string;
    messages: { role: 'user' | 'assistant' | 'tool'; content: string; toolCallId?: string }[];
    tools?: ToolSchema[];
    maxTokens?: number;
  }): Promise<{ text?: string; toolCalls?: { id: string; name: string; args: unknown }[] }>;
}
```

Default adapter: Gemini (function calling). Second adapter: Groq. Model name from env `LLM_MODEL`. Never hardcode a model string in logic.

### 8.3 Tools (all validated with zod)

| Tool | Args | Notes |
|---|---|---|
| `get_today_snapshot` | none | returns the Snapshot |
| `suggest_next` | `{ availableMinutes?: number }` | runs `chooseNextAction`, returns Suggestion |
| `add_task` | `{ title, kind?, priority?, dueAt?, estMinutes?, project?, notes? }` | parse relative dates like "tonight" in code, not in the model |
| `update_task` | `{ id, ...fields }` | |
| `complete_task` | `{ id }` | also writes `activity_log`, may auto-log a quota |
| `list_tasks` | `{ status?, kind?, limit? }` | |
| `set_mode` | `{ mode, minutes? }` | |
| `set_available_minutes` | `{ minutes }` | resets after that time passes |
| `mark_item_done` | `{ itemId? }` | default: the item I was last offered |
| `skip_item` | `{ itemId?, reason? }` | records a skip, used to down-rank |
| `add_learning_track` | `{ name, kind, sourceUrlOrList, weight?, targetPerWeek?, requireProject? }` | import from a playlist link, a pasted list, or a page; optional |
| `set_track` | `{ trackId, active?, weight?, targetPerWeek?, requireProject? }` | |
| `add_topic` | `{ name, why? }` | also used when I say "I want to learn MCP" |
| `set_topic` | `{ topicId, active?, weight?, level? }` | |
| `get_fast_learn_plan` | `{ topic }` | runs `chooseFormat` and returns a plan (see 10.0). Never returns an invented link |
| `complete_learning_session` | `{ sessionId?, outputNote? }` | writes `activity_log`, counts toward `doneToday.learningItems`, may auto-log a learning quota |
| `get_learning_queue` | `{ bucket: 'track' | 'grow' | 'chill', limit }` | |
| `add_content_source` | `{ type, urlOrHandle, name?, bucket }` | resolves feed |
| `add_watchlist_item` | `{ title, kind }` | |
| `log_quota` | `{ quotaId or name, note? }` | |
| `get_quota_status` | none | |
| `snooze_nudges` | `{ minutes }` | |
| `draft_post` | `{ platform, activityIds?, userNotes? }` | see section 11 |
| `save_profile_fact` | `{ key, value }` | only for facts I state |
| `add_goal` | `{ title, horizon, why? }` | |

Tool rules: unknown task titles must be resolved by `list_tasks` first. If two tasks match, ask which one. Destructive actions (`dropped`) confirm first.

### 8.4 Runtime system prompt (store in `src/agent/prompts/system.md`)

```
You are Spidey, a small desktop companion that helps Het get through his day.

Voice and style:
- Short and direct. Casual tone. Light Hinglish is fine if Het writes in Hinglish.
- No flattery, no cheerleading, no guilt. State facts plainly.
- Replies are 1 to 2 sentences by default. For voice, stay under 40 words, no markdown, no lists.
- Never use em dashes.

Hard rules:
- Use only data from the snapshot and tool results. Never invent tasks, deadlines, progress numbers, or videos.
- The next action comes from suggest_next. Do not choose a different one. You may phrase it naturally and mention why in one short clause.
- If the day is done, say rest. Do not attach a new task to a rest message.
- Do not mention quotas unless one is marked behind.
- If a request is ambiguous (two matching tasks, unclear date), ask exactly one short question.
- When Het finishes something, log it with the right tool first, then respond.
- If a tool fails, say so in one sentence and what you did instead.

Current snapshot and recent messages follow.
```

### 8.5 Phrasing prompt for nudges (store in `src/agent/prompts/nudge.md`)

```
Rewrite this suggestion as one or two short sentences Het would hear from a friendly desktop companion.
Keep the facts exactly: the title, the deadline if any, the reason. Do not add new facts.
Do not use em dashes. Do not use exclamation marks more than once.
Kind: {{kind}}
Suggestion JSON: {{suggestion}}
Context: mode={{mode}}, hour={{localHour}}
```

---

## 9. Voice layer

### 9.1 Interfaces

```ts
interface STTProvider {
  name: string;
  transcribe(audio: { data: Buffer; mime: 'audio/wav'; sampleRate: 16000 }): Promise<{ text: string; lang?: string }>;
}
interface TTSProvider {
  name: string;
  speak(text: string, opts?: { voice?: string; rate?: number }): Promise<void>; // resolves when finished or stopped
  stop(): void;                                                                  // used for barge-in
}
```

### 9.2 v1 providers (free path)

| Piece | v1 default | Upgrade path |
|---|---|---|
| Speech in | local `whisper.cpp` (or Sarvam STT using free signup credits) | Sarvam Saaras for Hinglish and Indian accents |
| Speech out | macOS `say` (system voices) | local Kokoro or Piper, then Sarvam Bulbul or ElevenLabs |
| Wake word | none (push-to-talk) | Porcupine or openWakeWord in v1.5 |

Cost notes (checked October 2026, recheck before relying on them): ElevenLabs free is about 10 minutes of speech a month, so it is not enough for daily use. Sarvam gives about 100 rupees of free signup credit (docs conflict with the pricing page, check the dashboard), then roughly 135 to 270 rupees a month for TTS at 20 short replies a day. So v1 uses free local voices.

### 9.3 Capture

- Record in the renderer with `getUserMedia`, convert to 16 kHz mono PCM, encode as WAV in the main process before sending to STT. Check the provider docs for accepted formats.
- Push-to-talk only, no background listening. The global hotkey toggles recording (Electron's globalShortcut fires on key press only, not release), the on-screen mic button supports press and hold. Auto-stop after 1.5 seconds of silence, max 30 seconds.
- Show `listening` state while recording. Never record silently.

### 9.4 Voice commands to support (all go through the same agent and tools)

- "status today" / "what's my plan"
- "add task fix the Loopwire bug by tonight"
- "I'm in college" / "I'm free" / "deep work for an hour"
- "I have 30 minutes"
- "done with this" / "finished the task"
- "what should I watch" / "something to learn"
- "snooze for 2 hours"
- "draft a tweet about what I did"

### 9.5 Latency targets

- Speech end to transcript: under 2 s for a 5 s clip
- Transcript to reply text: under 3 s
- Reply text to first audio: under 1 s
- Pressing the hotkey while Spidey is speaking stops speech immediately (barge-in).

### 9.6 Fallbacks

If STT or TTS fails: show text in the bubble, play nothing, show a small warning icon. Never block the app on voice.

---

## 10. Learning content system

Principle: my learning is not one fixed path. Everything here is optional and user-defined. Nothing is seeded by default.

### 10.0 Topics and fast-learn (primary)

A topic is a loose subject I want to learn, like MCP, evals, RAG or system design. No course, no order, no deadline. I add topics by chat or voice ("I want to learn MCP"). If I have none, Spidey can propose 3 to 5 from my goals and I accept or delete them.

Goal: get me to "I can use it and explain it" fast, not to watch hours of tutorials. Spidey routes me to a fast way in. It does not teach the topic itself.

Fast-learn formats, in default preference order:
1. `build`: a tiny hands-on task (one small demo, about 30 to 60 lines) that uses the topic. Example for MCP: build a tiny MCP server with one tool and call it from Claude.
2. `claude_session`: a time-boxed chat with Claude. Spidey gives a ready prompt from a template in code (not LLM-invented), for example: "Teach me {topic} in {n} minutes. Start with what it is and why it exists, then one concrete example, then quiz me with 3 questions, then give me one tiny build task."
3. `short_video`: one video of 15 minutes or less. The link must be either an item from my own Grow feeds that matches the topic, or a YouTube search URL built in code from the topic (for example `https://www.youtube.com/results?search_query=<topic>+explained+short`). Spidey must never invent a specific video link.
4. `notebooklm`: gather the official docs link plus one or two good sources I already have, add them to a notebook, and ask for a short brief and a quiz. Spidey only gives the instruction, never a made-up source.
5. `read`: the official docs quickstart, about 10 minutes.

`chooseFormat(topic, context)` is a pure function in `src/core/fastlearn.ts`:
- `level = new`: `claude_session` (25 min), then `build` next time.
- `level = basics`: `build` first, `claude_session` if I have no time for a build.
- `level = building`: `build` or `read`.
- `level = comfortable`: topic goes to the bottom of the rotation.
- If `availableMinutes` is under 20: `short_video` or `claude_session` only.
- If `availableMinutes` is under 10: a 5 minute `read` or one concept question for Claude.
- Late night (local hour 00 to 04): prefer `short_video` or `claude_session` over a `build` that needs setup (soft rule).

Anti tutorial hell rules (apply to every learning suggestion):
- Default session is 25 minutes (`fast_session_min`). Short videos are 15 minutes or less (`short_video_max_min`).
- Spidey never suggests long videos or full courses. If I pick a long one from my feeds myself, it asks once "skim, skip, or watch fully?" and counts it against `long_video_cap_per_week` (default 1).
- Every learning session ends with a tiny output: a 3 line note, a small demo, or a one-line takeaway. When I say done, Spidey asks "what did you build or note?" and saves it to `topic_sessions.output_note` and `activity_log`. This feeds the build-in-public drafts (section 11).
- Learn then use: after a topic session that was not a `build`, the next suggestion for that topic is a `build` unless I decline.
- Wording: "if you want to learn MCP in 25 minutes, ..." never "you should".

What I should hear (example): "If you have 25 minutes, learn MCP fast. Quick Claude session, I can copy the prompt for you, then build a tiny MCP server. Or I can open a short video search if you prefer video."

UI: learning bubbles show format chips (Claude, Short video, NotebookLM, Build) so I can switch format with one tap, plus Copy prompt and Open search buttons.

### 10.1 Tracks (optional)

A track is any structured thing I am working through: a course, a roadmap, a playlist. I add or remove tracks any time, and can pause one without losing progress.

How to add a track (all through the `add_learning_track` tool, by chat or voice):
- A YouTube playlist link: use the playlist RSS feed (see 10.2) to create items in order.
- A pasted list of titles: one item per line.
- A roadmap page URL: best-effort parse of headings and list items into items grouped by module. If parsing looks wrong, show me a preview and let me edit before saving.

Optional example import (not default, not required): the CampusX 100 Days of AI Engineering roadmap, https://ai-engineer-roadmap-2026.vercel.app/100-days/. Verified from its index page: 6 modules (LLM Fundamentals days 1 to 6, Building with LLM APIs days 7 to 17, Prompt Engineering days 18 to 24, RAG days 25 to 56, Agents days 57 to 83, Shipping to Production days 84 to 100), 86 units total, 12 portfolio projects and 100 interview questions after. Unit-level titles were not verified. Use it as a test case for the importer, and keep a hand-editable `seed/example-roadmap.json` as a fallback if parsing is unreliable.

Track settings: `active`, `weight`, optional `target_per_week`, optional `require_project` (see 6.8).

### 10.2 Grow feed (tech and self-improvement)

- I add channels, playlists or podcasts by link or handle. Spidey stores a `content_sources` row.
- Feeds: YouTube provides free RSS feeds, no API key.
  - Channel: `https://www.youtube.com/feeds/videos.xml?channel_id=<ID>`
  - Playlist: `https://www.youtube.com/feeds/videos.xml?playlist_id=<ID>`
- Resolving a channel handle to a channel ID: fetch the channel page and read the channel ID from the HTML. If that fails, ask me to paste the channel ID or a video link.
- A feed returns only the latest items (about 15), so poll every 6 hours and store new items by `external_id` for dedupe.
- Podcasts: standard RSS, same pipeline.
- Duration is not in the feed. Default est_minutes: 20. I can correct it once by voice ("that one was 50 minutes") and it is stored per item.
- I can star a source to rank it higher. Max 1 Grow suggestion at a time.

### 10.3 Chill (series and movies)

- Stored in `watchlist`. Suggested only after the day is done (rule 4 in 6.3) or if I ask "what should I watch".
- I maintain it by voice or chat: "add Severance to my series".

### 10.4 Progress tracking

- YouTube watch history is not available through a free API, so Spidey cannot know what I watched. Progress is only by me saying "done" or tapping Done on a bubble. Design the UI around that: one-tap Done and one-tap Skip everywhere.

---

## 11. Build-in-public module

Purpose: turn real work into posts so posting is a 20-second approval, not a blank-page problem.

### 11.1 Triggers

- After `complete_task` (kind project or career), `mark_item_done`, `complete_learning_session`, or when I say "draft a tweet".
- Quota nudge: "1 post left this week. You finished that video, want a draft?"

### 11.2 Inputs

- Recent `activity_log` rows (last 24 hours by default) and my optional note.
- Nothing else. The drafter must not invent project details, numbers, or outcomes.
- If the log has too little detail, ask one question: "what was the one thing you figured out?"

### 11.3 Output

- X: up to 280 characters, 2 variants.
- LinkedIn: 4 to 7 short lines, 1 variant.
- Saved in `drafts`. Shown in a panel with Copy and Mark as posted. Never auto-post.
- Marking posted logs the `post` quota.

### 11.4 Draft prompt (store in `src/agent/prompts/draft.md`)

```
You write social posts for Het, an AI engineer in the making who builds in public.

Style:
- Casual, short punchy lines, lowercase is fine, mobile readable.
- No em dashes. No corporate tone. No hashtags unless Het asks.
- Specific over generic. Say what he built or learned and one real detail.
- Never invent details. Use only the facts below.

Platform: {{platform}}
Facts (from my activity log and notes):
{{facts}}

Output JSON only:
{"variants": [{"text": "..."}]}
X posts must be 280 characters or fewer. Count characters before answering.
```

Validate length in code. If over 280, re-ask once, then truncate-safe fallback.

---

## 12. Onboarding interview (first launch only)

Spidey asks about 6 questions, one at a time, text or voice. Each answer is saved immediately.

1. "What are your top goals for the next 3 months?" -> `goals`, `profile_facts`
2. "What kind of role are you hunting for, and where?" -> `profile_facts` (target role, remote preference)
3. "Which topics do you want to learn right now? Say a few, like MCP or evals, or skip and I will suggest some from your goals." -> `topics`
4. "Which YouTube channels, playlists or podcasts do you follow for tech and self-improvement? Paste links. Skip if you do not want any yet." -> `content_sources`
   Then optionally: "Are you working through any specific course or roadmap right now? Paste a link or list, or skip." -> `learning_tracks`
5. "Which series are you watching or want to watch?" -> `watchlist`
6. "Roughly when are you in college, and when do you usually sleep?" -> only used as soft defaults for the mode guess and the sleep window, never as a schedule.

Then: create default quotas (editable), show a one-screen summary, start. Nothing learning-related is assumed or seeded.

Re-runnable from settings.

---

## 13. Tech stack and architecture

### 13.1 Stack

- Electron + Vite + React + TypeScript (use `electron-vite`)
- SQLite via `better-sqlite3` (rebuild native module with `@electron/rebuild`)
- `zod` for tool args, `vitest` for tests
- Scheduler: simple in-process timers plus persisted "last fired" rows in `nudges` and `settings` (so restarts do not double-fire)
- Secrets: Electron `safeStorage` for API keys, never plain-text in the repo
- Package: `electron-builder` later, dev mode first

### 13.2 macOS specifics

- Launch at login: `app.setLoginItemSettings({ openAtLogin: true })`
- Overlay window: `transparent: true`, `frame: false`, `alwaysOnTop: true`, `hasShadow: false`, `skipTaskbar: true`, `visibleOnAllWorkspaces: true` (also over fullscreen apps if enabled in settings). Click-through on transparent areas, interactive on the mascot and bubble.
- Tray icon with the menu from section 5.2
- Global hotkey via `globalShortcut`
- Idle: `powerMonitor.getSystemIdleTime()`; listen to lock and unlock events
- Mic permission: request via `systemPreferences.askForMediaAccess('microphone')`; add the mic usage string to the packaged app's Info.plist

### 13.3 Folder structure

```
spidey/
  PRD.md
  CLAUDE.md
  package.json
  electron/
    main.ts            # app lifecycle, login item
    windows.ts         # mascot window, chat panel
    tray.ts
    shortcuts.ts
    power.ts           # idle, lock/unlock
    scheduler.ts       # briefing, idle nudge, wrap-up timers
    ipc.ts             # typed IPC between main and renderer
  src/
    core/              # PURE TS, no electron imports
      types.ts
      snapshot.ts
      decision.ts      # chooseNextAction
      quotas.ts
      nudges.ts        # nudge policy
      timefit.ts
      fastlearn.ts     # chooseFormat, fast-learn prompt templates
      dates.ts         # relative date parsing ("tonight", "tomorrow 6pm")
    db/
      index.ts
      migrations/
      repos/           # tasks.ts, learning.ts, quotas.ts, ...
    agent/
      orchestrator.ts
      tools.ts
      llm/             # gemini.ts, groq.ts, index.ts
      prompts/         # system.md, nudge.md, draft.md
    voice/
      recorder.ts      # renderer side capture
      stt/             # whisper-cpp.ts, sarvam.ts
      tts/             # macos-say.ts, (later) kokoro.ts
    content/
      rss.ts
      youtube-resolve.ts
      track-import.ts
    drafts/
    ui/                # React: Mascot.tsx, Bubble.tsx, ChatPanel.tsx, Settings.tsx, Onboarding.tsx
  scripts/
    import-track.ts
  seed/
    example-roadmap.json   # optional example track, also fallback for importer tests
  tests/
    core/
    agent/
```

Rule: anything in `src/core` must never import from `electron/`, `db/`, or `agent/`. Data comes in as plain objects.

---

## 14. Privacy and security

- All data is local in SQLite in the app data folder.
- What leaves the machine: (a) snapshot JSON plus recent messages to the LLM provider, (b) audio clips to a cloud STT provider only if I choose one. Local whisper keeps audio on the machine.
- Raw usage and idle logs are never sent to the LLM. Only derived facts (for example "usually starts around 11 pm") in v1.5.
- Mic is active only while push-to-talk is held. No background listening in v1.
- API keys via `safeStorage`. `.env` only for dev and gitignored.
- Settings has "Delete all data" and "Export data as JSON".
- Mascot window must not capture keystrokes or screen contents. No screen reading in v1.

---

## 15. Testing and evals

### 15.1 Unit tests (vitest) for `src/core`

`chooseNextAction` must be tested with fixtures. Minimum cases:
1. Mode class returns quiet.
2. Mode rest returns quiet.
3. Sleep window returns rest.
4. Overdue task beats everything.
5. Due-soon task beats project and learning.
6. No tasks, open project returns project.
7. No tasks, no project, one active track returns an item from that track.
8. With two active tracks and a Grow source, the weighted rotation does not suggest the same source twice in a row, and is deterministic for the same `learnRotation`.
9. Day done (task done, nothing due) returns chill or rest, never a new task.
10. Nothing done today and nothing due does NOT return rest.
11. `availableMinutes = 15` skips a 45 minute unit and picks a shorter fit.
12. Quota behind inserts at most one quota suggestion per day.
13. After 01:30 with something done returns rest.
14. Empty database returns rest with the "add a task or goal" reason.
15. An item skipped twice in 7 days is down-ranked for 3 days.
16. No tracks and no Grow sources: learning step is skipped, no learning suggestion is invented.
17. Track with no `target_per_week` never produces pace output.
18. A topic at level `new` returns format `claude_session` at 25 minutes.
19. With `availableMinutes = 15`, a topic suggestion is `short_video` or `claude_session`, never `build`.
20. After a topic session that was not a `build`, the next suggestion for that topic is a `build`.
21. A short_video link is either from my feeds or a code-built search URL, never anything else.
22. A feed item longer than `short_video_max_min` is never suggested as a short video, and the long video cap is respected.
23. A topic at level `comfortable` ranks last in the rotation.

Also test: quota behind formula, nudge budget (cap, min gap, snooze, 2 wrongs), weekly track targets, relative date parsing ("tonight", "tomorrow morning", "in 2 hours").

### 15.2 Agent checks

- Golden tests: given a snapshot fixture, assert the reply mentions only titles that exist in the snapshot (simple string check) and contains no em dash.
- Tool-call tests with a fake LLM that returns scripted tool calls, assert DB state.
- Draft tests: X draft length at most 280, contains no details outside the supplied facts (check numbers and proper nouns against the facts text).

### 15.3 Manual acceptance script (run before calling v1 done)

Use it for 3 real days. Track in a file `docs/dogfood.md`: nudges that were useful, nudges that were wrong, anything that annoyed me. Fix the top 3 before adding features.

---

## 16. Milestones

Effort numbers are rough guesses for evening sessions, not promises. Total about 2 to 3 weeks if I stay consistent.

| # | Milestone | Done when | Rough effort |
|---|---|---|---|
| M0 | Scaffold | `npm run dev`, `npm test`, `npm run typecheck` all work, folders from 13.3 exist | 1 evening |
| M1 | Mascot shell | Floating mascot with 4+ states, tray modes, hotkey, login item, bubble with 3 buttons | 2 evenings |
| M2 | Core engine (TDD) | All tests in 15.1 pass, `src/core` has zero outside imports | 2 evenings |
| M3 | DB, repos, tools | Schema from section 7, repos tested on in-memory DB, tool functions work without any LLM | 2 evenings |
| M4 | Agent brain | Text chat works: add task, status today, mode switch, all grounded in the snapshot | 2 evenings |
| M5 | Scheduler and nudges | Briefing, idle nudge, wrap-up, snooze and wrong handling, persisted so restarts do not double-fire | 2 evenings |
| M6 | Learning content | Topics with fast-learn suggestions, optional tracks import, Grow feeds polling, Chill list, done and skip, weighted rotation | 2 to 3 evenings |
| M7 | Voice | Push-to-talk to transcript to reply to speech, with fallbacks | 2 to 3 evenings |
| M8 | Drafts, onboarding, polish | Draft panel, onboarding interview, settings, export and delete, 3 day dogfood | 2 evenings plus dogfood |

Use v1 for real after M5 even without voice. Daily use will show what to fix before M7.

---

## 17. CLAUDE.md (put this at the repo root)

```md
# Spidey: project rules for Claude Code

Read PRD.md before doing anything. It is the source of truth.

## Working rules
- Build only the milestone I name. Do not start the next one.
- Do not add features, settings, or dependencies that are not in PRD.md. If something seems missing, ask me.
- src/core must stay pure: no imports from electron, db, agent, or voice. Inject time and data as arguments.
- The LLM never chooses the next action. core/decision.ts does. The LLM only phrases it or handles tool-based requests.
- Never invent data in prompts or UI. Show only what is in the DB or tool results.
- Never use em dashes in any user-facing text, prompts, or comments.
- TypeScript strict. zod for tool args. No `any` without a comment explaining why.
- Every new core function gets tests first.
- After each milestone: run typecheck and tests, list what changed, list anything skipped, stop.

## Commands
- npm run dev
- npm test
- npm run typecheck
```

---

## 18. Build prompts for Claude Code

Paste one at a time, in order. Each assumes PRD.md and CLAUDE.md are in the repo. Commit after each.

### P0: Scaffold (M0)

```
Read PRD.md fully, then CLAUDE.md.

Task: scaffold the project for milestone M0 only.

- Create the app with electron-vite using the React + TypeScript template.
- Add: better-sqlite3 and @electron/rebuild (make sure the native module builds for Electron), zod, vitest.
- Create the exact folder structure from PRD section 13.3. Each placeholder file gets a one-line comment saying what it will hold. Do not implement logic yet.
- TypeScript strict mode on. Add scripts: dev, test, typecheck.
- Add a minimal ESLint and Prettier config.
- Add .gitignore (node_modules, dist, .env, app data), and .env.example with LLM_MODEL, GEMINI_API_KEY, GROQ_API_KEY placeholders.
- Write a README with how to run dev and tests.

Acceptance: npm run dev opens a window, npm test runs (one trivial passing test), npm run typecheck passes.
Do not build any features. When done, summarize changes and stop.
```

### P1: Mascot shell (M1)

```
Read PRD.md sections 3, 5 and 13.2. Milestone M1 only.

Build the floating mascot shell, UI only, no database and no LLM yet.

Window:
- Transparent, frameless, always on top, no shadow, not in the dock switcher if possible, visible on all workspaces. Setting to also show over fullscreen apps (default off).
- About 160x160 px, draggable, remembers its position (store in a small JSON file in app data for now).
- Click-through on transparent areas, interactive on the mascot and the bubble. Use setIgnoreMouseEvents with forward and toggle it from the renderer on mouseenter and mouseleave of interactive elements, via typed IPC.

Mascot:
- An ORIGINAL character drawn in inline SVG plus CSS animation. Brief: a round, soft little creature, two big eyes, a simple mouth, one small antenna or leaf on top, one accent color. Do not resemble any existing character.
- States: idle, talking, nudging, celebrating, listening, thinking, sleeping. A dev-only panel (toggle with a flag) lets me click through each state.

Bubble and chat panel:
- Speech bubble component with text and three buttons: Start, Not now, Wrong. Auto-fades after about 8 seconds unless hovered.
- Clicking the mascot opens a chat panel stub (message list, text input, mic button that does nothing yet).

System:
- Tray icon with menu: mode submenu (Class, Free, Deep work, Rest), Snooze nudges (stub), Settings (stub), Launch at login toggle, Quit.
- Mode is held in memory for now and shown in the tray and as a tiny badge near the mascot. Sleeping state when mode is Rest.
- Global hotkey Alt+Space registered; for now it just toggles the chat panel.
- Launch at login via app.setLoginItemSettings.

Acceptance: I can drag the mascot, click it to open the panel, switch modes from the tray, see all states in the dev panel, and the app relaunches at login when enabled.
Do not add any scheduling, DB, or LLM. Summarize and stop.
```

### P2: Core engine, test first (M2)

```
Read PRD.md sections 6, 7 (types only) and 15.1. Milestone M2 only.

Work in src/core only. No Electron, DB, or agent imports.

Step 1: write the types from section 6.1 and 6.2, plus Task, LearningItem, WatchItem, Quota, Settings types matching the schema.
Step 2: write the vitest tests FIRST for every case listed in section 15.1 (23 decision cases, quota behind formula, nudge budget rules, learning rotation and skip down-rank, relative date parsing). Show me the failing run.
Step 3: implement until all pass:
- buildSnapshot(raw, now, settings): pure, takes plain objects, now is injected.
- chooseNextAction(snapshot): exactly the order in 6.3, including time-fit and the variety rule.
- computeQuotaStatus and behind formula from 6.5.
- canNudge(state, policy, now): cap, min gap, snooze, two-wrongs rule, sleep window, mode gating from 5.3 and 6.6.
- Learning selection from 6.7: smooth weighted round-robin over active topics, active tracks and Grow, deterministic from `learnRotation`, with the skip down-rank.
- src/core/fastlearn.ts: chooseFormat and the prompt templates from 10.0, pure and deterministic.
- parseRelativeDate: "tonight", "tomorrow", "tomorrow morning", "in 2 hours", "friday". Locale Asia/Kolkata by default, injectable.

Constraints: deterministic, no Date.now() inside core, no randomness. If a rule in the PRD is ambiguous, pick the simplest reading, write it in a comment, and list it in your summary.

Acceptance: all tests green, a grep shows no imports outside src/core from within src/core. Summarize and stop.
```

### P3: DB, repos, tools (M3)

```
Read PRD.md sections 7 and 8.3. Milestone M3 only.

- Add src/db with better-sqlite3, a simple migration runner (numbered .sql files, a schema_version table), and migration 001 containing the schema from section 7 exactly.
- Settings defaults from the end of section 7, inserted on first run.
- Repos for tasks, goals, quotas, quota_log, topics, topic_sessions, learning_tracks, track_modules, learning_items, content_sources, watchlist, mode_log, activity_log, nudges, drafts, profile_facts, messages. Plain functions, typed, no ORM.
- completeTask must, in one transaction: set status and completed_at, write an activity_log row, and auto-log a quota if kind = career or project_ship applies.
- loadRawState(now) that returns the plain object src/core/buildSnapshot expects.
- Implement every tool from section 8.3 in src/agent/tools.ts as a function with a zod schema, calling repos and core. No LLM yet. Include relative date parsing through core/dates.
- Tests on an in-memory SQLite DB: each repo, completeTask transaction, and each tool happy path plus one failure path.
- A dev seed script with realistic fake data so I can see the app work.

Acceptance: tests pass, `npm run seed:dev` fills the DB, and a small dev script can call tools directly from the terminal. Do not wire the UI to the DB yet beyond reading the current mode. Summarize and stop.
```

### P4: Agent brain (M4)

```
Read PRD.md section 8 fully. Milestone M4 only.

- LLMProvider interface exactly as in 8.2. Adapters: Gemini (function calling) and Groq. A FakeLLM for tests that returns scripted replies and tool calls. Model names come from env LLM_MODEL, never hardcoded.
- API keys stored with Electron safeStorage; a small settings field to paste them. Dev fallback to .env.
- Orchestrator per 8.1: build snapshot, call LLM with the system prompt (8.4), snapshot JSON, last 12 messages, and tool schemas. Execute tool calls through src/agent/tools.ts. Max 4 tool iterations per turn. Timeout 3 seconds on nudge phrasing, 15 seconds on chat.
- Store prompts as markdown files in src/agent/prompts and load them at runtime.
- Reply sanitizer: strip or replace em dashes in any outgoing text.
- Template fallbacks: if the LLM fails or there is no key, "status today" and nudges still work from core output with plain template sentences.
- Wire the chat panel to the orchestrator through typed IPC. Show a thinking state on the mascot while waiting.
- Golden tests with FakeLLM: (a) "add task fix bug by tonight" creates the right task, (b) "status today" reply only contains titles that exist in the snapshot, (c) ambiguous task name triggers one clarifying question, (d) no em dash ever appears.

Acceptance: I can chat with Spidey, add and complete tasks, switch mode, ask for status, and get grounded answers. Summarize and stop.
```

### P5: Scheduler and nudges (M5)

```
Read PRD.md sections 5.3, 6.3, 6.6 and 8.5. Milestone M5 only.

- electron/scheduler.ts: morning briefing (first login in Free mode each day), idle nudge (poll idle time every 30 seconds with powerMonitor, threshold from settings, only in Free mode, never in Deep work), evening wrap-up rule from 6.6, quota behind-pace nudge via chooseNextAction.
- All firing decisions go through core canNudge. All content goes through chooseNextAction then the nudge phrasing prompt (8.5), with the template fallback.
- Persist last-fired times and nudge outcomes so restarts never double-fire. Log each nudge in the nudges table.
- Bubble buttons: Start (marks task doing or opens the item and sets Deep work), Not now (snooze 2 hours), Wrong (record outcome; after 2 in a row stop idle nudges for the day and ask one question what felt wrong).
- Default mode guess on login from weekday and local hour (soft default only), with a one-question confirmation when uncertain.
- Deep work auto-expires after the configured minutes with a short check-in.
- Lock and unlock events reset idle and open or close a usage_sessions row.
- Tests for the policy with a fake clock: cap, gap, snooze, wrongs, sleep window, mode gating, restart safety.

Acceptance: I can use Spidey for a whole day without it spamming me, and restarting the app does not repeat the briefing. Summarize and stop.
```

### P6: Learning content (M6)

```
Read PRD.md section 10 (start with 10.0) and 6.7. Milestone M6 only.

Important: learning is NOT one fixed path. Nothing is seeded by default and no source (including CampusX) is treated as the main one. Topics with fast-learn suggestions are the primary mechanism, everything else is optional.

- Topics: implement add_topic, set_topic, get_fast_learn_plan and complete_learning_session using src/core/fastlearn.ts for chooseFormat and the prompt templates. Short video links may only come from my Grow feed items or a YouTube search URL built in code, never from the LLM. Add format chips, Copy prompt and Open search on learning bubbles. On done, ask what I built or noted and save it. Enforce the anti tutorial hell rules in 10.0.
- Tracks: implement add_learning_track and set_track. Support three inputs: a YouTube playlist link (via its RSS feed), a pasted list of titles (one per line), and a roadmap page URL with best-effort parsing of headings and list items into items grouped by module. For the URL case, show me a preview and let me edit before saving.
- Use the CampusX 100 Days page (https://ai-engineer-roadmap-2026.vercel.app/100-days/) only as a test case for the importer. I verified only its index page, so inspect the real markup first. If parsing is unreliable, create seed/example-roadmap.json from what you found for me to hand-fix. Do not import it automatically.
- Optional per-track build gate (require_project) from 6.8, off by default.
- src/content/rss.ts and youtube-resolve.ts: resolve a channel handle or playlist link to a feed URL (read the channel ID from the channel page, fall back to asking me for the ID), fetch the feed, dedupe by external_id, insert into learning_items (bucket grow, default est_minutes 20). Poll every 6 hours and on demand. Add generic podcast RSS support.
- Chill list through the watchlist tools.
- mark_item_done and skip_item (skips are recorded and feed the down-rank rule). A way to correct a duration by saying "that one was 50 minutes".
- Persist learn_rotation in settings after each learning suggestion so selection stays deterministic across restarts.
- Wording rule: Spidey never says you must or should have. Use "if you want to learn something" and "there is a new video from X".
- Tests using saved RSS and HTML fixtures, not live network.

Acceptance: I can say "I want to learn MCP" and get a 25 minute fast-learn suggestion with a copyable Claude prompt, no invented video links, and a build suggestion next time. With zero topics, tracks and sources Spidey does not invent learning suggestions. After I add a channel and a playlist, "what should I learn" rotates between them sensibly, and skipping an item twice stops it from coming back for a few days. Summarize and stop.
```

### P7: Voice (M7)

```
Read PRD.md section 9. Milestone M7 only.

Important gotcha: Electron's globalShortcut only fires on key press, not release, so true hold-to-talk on a global hotkey is not possible without extra native listeners. So: the global hotkey TOGGLES recording (press to start, press again to stop), and the on-screen mic button supports press and hold. Also stop automatically after 1.5 seconds of silence (simple energy threshold) or 30 seconds max.

- Renderer recorder with getUserMedia. Convert to 16 kHz mono PCM and encode WAV. Request microphone permission through systemPreferences.askForMediaAccess. Note in docs/voice-setup.md that during dev, the permission may attach to the parent app (Terminal or VS Code).
- STTProvider and TTSProvider interfaces exactly as in 9.1.
- STT adapters: local whisper.cpp (spawn the binary, model path in settings, write install steps you can verify from the whisper.cpp README into docs/voice-setup.md) and Sarvam STT (read their current docs for accepted formats and endpoint). Provider chosen in settings.
- TTS adapter: macOS `say` through child_process, with stop() that kills the process (barge-in). Voice and rate in settings.
- Flow: recording -> listening state -> STT -> same orchestrator as chat -> reply bubble -> TTS if voice is enabled for the current mode (5.3). Pressing the hotkey while speaking stops speech immediately.
- Fallbacks from 9.6: never block the app on voice failure.
- Latency log in dev (record each stage's time) so I can see if it hits the 9.5 targets.

Acceptance: I can say "status today" and hear the answer, say "add task buy a domain by tomorrow" and see it saved, and interrupt speech with the hotkey. Summarize and stop.
```

### P8: Drafts, onboarding, polish (M8)

```
Read PRD.md sections 11, 12 and 14. Milestone M8 only.

- Drafts module per section 11: triggers, inputs from activity_log and my optional note, the draft prompt from 11.4, JSON output parsing, length validation (X at most 280 characters, re-ask once, then a safe fallback), a drafts panel with Copy and Mark as posted (logs the post quota). Never auto-post. If facts are too thin, ask one question instead of guessing.
- Onboarding interview from section 12: six questions one at a time (text or voice), each answer saved immediately to the right tables, then create default quotas, show a one-screen summary. Re-runnable from settings.
- Settings screen: modes defaults, idle threshold, nudge cap, sleep window, hotkey, providers, API keys, quotas editor, content sources, Delete all data, Export data as JSON.
- Privacy checks from section 14: confirm raw usage logs never reach the LLM, mic only active while recording.
- docs/dogfood.md template for the 3 day trial (useful nudges, wrong nudges, annoyances).
- Update README with setup, voice setup, and how to run tests.

Acceptance: fresh install goes through onboarding, finishing a learning item offers a draft, drafts never contain facts I did not log, and Delete all data really wipes the DB. Summarize and stop.
```

---

## 19. Risks and open questions

### Risks

| Risk | Mitigation |
|---|---|
| Overlay annoys me or blocks clicks | Click-through on transparent areas, easy hide hotkey, hide over fullscreen by default |
| Nudge fatigue | Daily cap, min gap, Wrong button, 2 wrongs stops the day, dogfood log |
| Wrong mode guess | One question, one tap to fix, modes expire |
| Imported roadmap or playlist is hard to parse | Preview and edit before saving, fallback to pasted list |
| Learning suggestions feel pushy or rigid | Tracks optional, weighted rotation, skip is free, wording is "if you want", skips down-rank |
| Invented or stale video links | Spidey only links videos from my own feeds or builds a YouTube search URL in code. Claude and NotebookLM suggestions are prompts and instructions, never made-up sources |
| I drift back into tutorial hell | 25 minute session default, long video cap, every session ends with an output, learn then build rule |
| YouTube feeds return only the latest items | Poll every 6 hours and store by id |
| Cannot know what I watched | Progress only by my "done", one-tap Done everywhere |
| Dev mic permission confusion on macOS | Documented in docs/voice-setup.md |
| Native module (better-sqlite3) build failures with Electron | @electron/rebuild in postinstall, tested in M0 |
| Free LLM tier rate limits | Template fallbacks, low token use, only snapshot goes to the LLM |
| Scope creep (jobs, resume, calendar) | They are v2, behind the milestone gates |
| Hallucinated tasks or progress | Code decides, golden tests check titles against the snapshot |

### Open questions (decide during build, none block M0 to M2)

1. Mascot look and name final (Spidey is fine for personal use, art must stay original).
2. Local whisper vs Sarvam STT as the default after trying both on my Hinglish.
3. Whether the Grow bucket should have a daily limit so it does not eat project time.
4. Where to keep the dogfood log and weekly review (inside the app or a markdown file).
5. Default weights between tracks and the Grow feed (start equal, tune after dogfooding).

---

## 20. v2 notes (do not build now)

- **Calendar:** Google Calendar read-only via OAuth. Adds fixed commitments to the snapshot (still no timetable input from me).
- **Internship and job fetching:** use job APIs or boards that offer RSS or an API. Do not scrape LinkedIn. The LLM filters results against my profile facts (remote, AI, internship) and returns at most 3 per day, with a Save and a Dismiss button. Applying stays manual.
- **Resume suggestions:** read my resume file and my shipped project list, suggest at most 3 concrete improvements per week, grounded only in real projects.
- **Weekly review:** quotas hit, learning items done, posts shipped, what to carry over.
- **Pattern learning (v1.5):** from `usage_sessions`, compute typical start windows as probabilities and use them only to word suggestions, never to block or force anything.
- **Wake word (v1.5):** Porcupine or openWakeWord, with the audio staying local.