# Spidey: architecture deep dive

How Spidey is built, why it is built that way, and what broke along the way. Read it top to bottom
once; after that, use the section headings as a map. Every claim here points at real code, so when
in doubt open the file named next to it.

**Contents**

1. [The problem](#1-the-problem)
2. [The one idea everything hangs on](#2-the-one-idea-everything-hangs-on)
3. [System context](#3-system-context)
4. [Processes and windows](#4-processes-and-windows)
5. [Code layers and the dependency rule](#5-code-layers-and-the-dependency-rule)
6. [Startup sequence](#6-startup-sequence)
7. [The brain: snapshot and decision chain](#7-the-brain-snapshot-and-decision-chain)
8. [The agent: chat turns, tools, phrasing](#8-the-agent-chat-turns-tools-phrasing)
9. [The scheduler and nudge policy](#9-the-scheduler-and-nudge-policy)
10. [Learning system](#10-learning-system)
11. [Voice pipeline](#11-voice-pipeline)
12. [Voice pack and streak](#12-voice-pack-and-streak)
13. [The pet: rendering and state](#13-the-pet-rendering-and-state)
14. [IPC contract between main and renderers](#14-ipc-contract-between-main-and-renderers)
15. [Data model](#15-data-model)
16. [Build-in-public drafts](#16-build-in-public-drafts)
17. [Onboarding](#17-onboarding)
18. [Packaging, install and launch at login](#18-packaging-install-and-launch-at-login)
19. [Privacy and security boundaries](#19-privacy-and-security-boundaries)
20. [Testing strategy](#20-testing-strategy)
21. [Key trade-offs](#21-key-trade-offs)
22. [Problems hit and how they were solved](#22-problems-hit-and-how-they-were-solved)
23. [User flows](#23-user-flows)
24. [Where the build differs from the PRD](#24-where-the-build-differs-from-the-prd)
25. [Known limits and next steps](#25-known-limits-and-next-steps)
26. [File map](#26-file-map)

---

## 1. The problem

From PRD section 1:

- Tasks live in your head or in WhatsApp messages. No task manager habit.
- You sit at the screen, forget what you were about to do, and the time is gone.
- Your day has no fixed timetable, so tools that need one break.

So the product has to answer one question, any time, with one concrete action: **"what should I do
right now?"** It must work without a timetable, keep learning moving without turning it into an
obligation, and be willing to say **"rest"** when the day is done.

The shape that fits: a small companion that lives on the Dock, knows your tasks, goals and learning
queue, nudges you when you drift, and talks.

---

## 2. The one idea everything hangs on

> **Code decides. The LLM phrases.**

The next action is chosen by a pure, deterministic function (`chooseNextAction` in
[src/core/decision.ts](../src/core/decision.ts)) from a snapshot of the database. The language
model never picks what you do next. It only:

1. rewrites a decision that code already made into friendly words (nudges), and
2. handles free-form requests by calling typed, validated tools (chat).

Why this matters:

| If the LLM decided | Because code decides |
|---|---|
| Different answer for the same state | Same state, same answer, every time |
| Can invent a task, a deadline, a video | Can only mention what is in the DB or tool results |
| Breaks when the API is down | Works with no LLM at all, using templates |
| Hard to test | 378 unit tests, most of them on pure functions |
| Expensive per nudge | Nudge phrasing has a 3 second budget and a template fallback |

Almost every other design choice in this document follows from that rule.

---

## 3. System context

What Spidey talks to, and what crosses the edge of your Mac.

```mermaid
flowchart LR
    user(("You"))

    subgraph mac["Your Mac"]
        spidey["Spidey.app<br/>Electron"]
        sqlite[("SQLite<br/>spidey.db")]
        keychain[["macOS Keychain<br/>Spidey Safe Storage"]]
        whisper["whisper-cli<br/>local speech to text"]
        kokoro["Kokoro model<br/>local text to speech"]
        say["macOS say"]
        clips[("voicepack/*.mp3")]
        pets[("~/.codex/pets<br/>~/.petdex/pets")]
    end

    subgraph cloud["Cloud, optional"]
        gemini["Gemini API<br/>chat + phrasing"]
        groq["Groq API<br/>alternative LLM"]
        sarvam["Sarvam<br/>STT and TTS"]
        fish["Fish Audio<br/>TTS"]
        yt["YouTube RSS<br/>and pages"]
    end

    user -- "hotkey, clicks, voice" --> spidey
    spidey -- "bubble, speech, pet" --> user
    spidey <--> sqlite
    spidey <--> keychain
    spidey --> whisper
    spidey --> kokoro
    spidey --> say
    spidey --> clips
    spidey --> pets
    spidey -- "snapshot JSON + last 12 messages" --> gemini
    spidey -.-> groq
    spidey -. "audio, only if chosen" .-> sarvam
    spidey -. "reply text, only if chosen" .-> fish
    spidey -- "feed polling every 6 h" --> yt
```

Solid lines are always on. Dotted lines are opt-in providers you pick in Settings.

---

## 4. Processes and windows

Electron splits an app into one **main process** (Node, full OS access) and **renderer processes**
(Chromium pages, sandboxed). Spidey adds one more process of its own for the voice model.

```mermaid
flowchart TB
    subgraph main["Main process (Node)"]
        boot["main.ts<br/>lifecycle"]
        api["api.ts<br/>request handlers"]
        bus["bus.ts<br/>events out"]
        companion["companion.ts<br/>bubbles + buttons"]
        sched["scheduler.ts<br/>30 s tick"]
        voice["voice.ts<br/>STT, TTS, clips"]
        state["state.ts<br/>mode owner"]
        petflags["pet.ts<br/>pet state"]
        roam["roam.ts<br/>Dock walks"]
        tray["tray.ts"]
        power["power.ts<br/>idle, lock, wake"]
    end

    subgraph petwin["Pet window (renderer)"]
        petapp["PetApp.tsx<br/>canvas, bubble, recorder"]
    end

    subgraph panelwin["Panel window (renderer)"]
        panelapp["PanelApp.tsx<br/>Now, Plan, Learn, Posts, Settings"]
    end

    worker["Kokoro worker<br/>child process<br/>ELECTRON_RUN_AS_NODE"]
    afplay["afplay / say<br/>child processes"]
    whisperproc["whisper-cli<br/>child process"]

    petapp -- "call(name, input)" --> api
    panelapp -- "call(name, input)" --> api
    bus -- "events" --> petapp
    bus -- "events" --> panelapp
    voice <-- "JSON lines over stdio" --> worker
    voice --> afplay
    voice --> whisperproc
```

**The two windows** ([electron/windows.ts](../electron/windows.ts)):

| Window | Size | Behaviour |
|---|---|---|
| Pet | 340 x 400 | Transparent, frameless, always on top, every Space. Click-through everywhere except the pet, the bubble and the badge (`setIgnoreMouseEvents(true, { forward: true })`, toggled by `pet.interactive`). Remembers its position in `pet-window.json`. |
| Panel | 408 x 640 | A popover beside the pet. Hidden, never closed, so it opens instantly. Pre-loaded by `warmPanel()`. |

Both windows get `keepAlive()`: if the renderer crashes it reloads, if loading fails it retries up
to 5 times, if it hangs for 5 seconds it is killed and reloaded, and a 15 second watchdog catches a
blank page. This exists because "Spidey disappeared" was the most common bug report.

**Why the Kokoro worker is a separate process:** synthesis is CPU heavy (about 3 seconds for a 6
second sentence). Running it in the main process would freeze every window. The worker is the app's
own binary started with `ELECTRON_RUN_AS_NODE=1`, so no extra Node install is needed.

---

## 5. Code layers and the dependency rule

```mermaid
flowchart TB
    ui["src/ui<br/>React renderers"]
    shared["src/shared/contract.ts<br/>typed API + events"]
    electron["electron/<br/>main process glue"]
    agent["src/agent<br/>orchestrator, tools, prompts, views"]
    content["src/content<br/>RSS, YouTube, track import"]
    drafts["src/drafts"]
    voicesrc["src/voice<br/>providers, recorder, voice pack"]
    db["src/db<br/>SQLite, repos, migrations"]
    core["src/core<br/>PURE: snapshot, decision,<br/>learning, nudges, dates, streak"]

    ui --> shared
    electron --> shared
    electron --> agent
    electron --> voicesrc
    electron --> db
    electron --> content
    agent --> core
    agent --> db
    agent --> content
    drafts --> db
    agent --> drafts
    db --> core
    voicesrc -.-> core

    classDef pure fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    class core pure
```

**The rule (CLAUDE.md):** `src/core` imports nothing from `electron`, `db`, `agent` or `voice`.
Time and data come in as arguments. So:

- `buildSnapshot(raw, now, settings)` reads no clock and no database.
- `chooseNextAction(snapshot)` has no randomness. Learning rotation uses a persisted counter
  (`learn_rotation`) instead of `Math.random`.
- `streakInfo(timestamps, now, timeZone)` gets its timestamps from the caller.

That is what makes the brain testable with plain fixtures and a fake clock.

Other layering choices:

- **`src/db` has no Electron imports either.** Where the file lives is decided in
  [electron/db.ts](../electron/db.ts), so the repos run against `:memory:` in tests.
- **`src/agent/scheduler.ts` is the policy and `electron/scheduler.ts` is the timer.** The policy
  takes a DB and a clock and returns one action, so restart safety is tested without Electron.
- **The renderers never touch Node.** The preload script exposes exactly two functions, `call` and
  `on`, typed by [src/shared/contract.ts](../src/shared/contract.ts).

---

## 6. Startup sequence

```mermaid
sequenceDiagram
    autonumber
    participant OS as macOS (LaunchAgent)
    participant M as main.ts
    participant DB as SQLite
    participant P as Pet window
    participant K as Keychain
    participant S as Scheduler
    participant V as Voice

    OS->>M: launch at login
    M->>M: single instance lock, hide Dock icon
    M->>DB: open + migrate
    M->>M: register pet scheme, API handlers, tray, hotkey
    M->>P: createPetWindow()
    P-->>M: did-finish-load
    Note over M,P: The pet is on screen BEFORE any secret is read
    M->>M: warmPanel(), guessModeOnWake()
    M->>V: first start today? play greeting clip after 4 s
    M->>M: wait 3 s
    M->>V: warmKokoro() (start worker)
    M->>K: importEnvironment() reads and saves keys
    K-->>M: may show a password prompt and block
    M->>S: startScheduler() (tick every 30 s)
```

Step order matters. Reading a key through Electron `safeStorage` can raise a macOS Keychain prompt,
and **the main process waits on it synchronously**. When keys were read before the window was
created, an unanswered prompt meant an invisible pet. So keys are touched only after the pet has
drawn (see [section 22](#22-problems-hit-and-how-they-were-solved)).

---

## 7. The brain: snapshot and decision chain

### 7.1 From rows to a snapshot

```mermaid
flowchart LR
    tables[("SQLite tables")] --> raw["loadRawState(db, now)<br/>src/db/rawState.ts"]
    settings[("settings")] --> read["readSettings(db)"]
    raw --> build["buildSnapshot(raw, now, settings)<br/>src/core/snapshot.ts"]
    read --> build
    clock(["now"]) --> raw
    clock --> build
    build --> snap["Snapshot<br/>mode, sleepWindow, tasks by urgency,<br/>doneToday, learning.next, quotas,<br/>nudge budget, availableMinutes"]
    snap --> decide["chooseNextAction()"]
    snap --> llm["LLM system prompt<br/>as JSON"]
    snap --> views["panel views"]
```

The snapshot is rebuilt fresh every time a decision is needed. It is never cached, so it can never
go stale. `loadRawState` also *computes* the effective mode (an expired deep work session reads as
Free) without writing anything, so reading state never mutates it.

### 7.2 The decision chain

First match wins. This order is the contract, and each step is a test case in
[tests/core/decision.test.ts](../tests/core/decision.test.ts).

```mermaid
flowchart TD
    start(["chooseNextAction(snapshot)"]) --> q1{"Mode is Class<br/>or Rest?"}
    q1 -- yes --> quiet["quiet"]
    q1 -- no --> q2{"Inside the<br/>sleep window?"}
    q2 -- yes --> rest1["rest<br/>hand the day to tomorrow"]
    q2 -- no --> q3{"Overdue or due<br/>within 24 h?<br/>(time-fit applied)"}
    q3 -- yes --> task["task<br/>overdue first, then due soon"]
    q3 -- no --> q4{"Day done?<br/>nothing urgent AND<br/>at least 1 thing done<br/>(or late night + done)"}
    q4 -- yes --> q4b{"Chill item<br/>exists?"}
    q4b -- yes --> chill["chill"]
    q4b -- no --> rest2["rest"]
    q4 -- no --> q5{"A quota behind pace<br/>and none suggested today?"}
    q5 -- yes --> quota["quota"]
    q5 -- no --> q6{"Open project task?<br/>(time-fit applied)"}
    q6 -- yes --> project["project<br/>most recently touched"]
    q6 -- no --> q7{"Learning target from<br/>weighted rotation?"}
    q7 -- topic --> topic["learn_topic<br/>chooseFormat picks format"]
    q7 -- track --> track["learn_track"]
    q7 -- grow --> grow["learn_grow"]
    q7 -- none --> rest3["rest<br/>nothing queued, add a task or goal"]
```

Three rules worth remembering:

- **Nothing done and nothing due is never "rest".** Rest needs at least one finished thing.
  Otherwise you get a project or a learning option.
- **Time-fit** ([src/core/timefit.ts](../src/core/timefit.ts)): with "I have 30 minutes", items that
  do not fit are skipped. If filtering would remove everything, the unfiltered list is used, so a
  whole step never vanishes silently.
- **Rest never comes with a task attached.**

### 7.3 Quotas and the "behind" rule

Weekly quotas (posts, outreach, learning sessions, shipping) are mentioned only when behind:
`behind = remaining >= daysLeftInWeek AND daysLeftInWeek <= 3`, and at most one quota suggestion per
day. That rule is the PRD's "quotas over daily guilt" principle in code.

---

## 8. The agent: chat turns, tools, phrasing

### 8.1 One chat turn

[src/agent/orchestrator.ts](../src/agent/orchestrator.ts), `runTurn()`:

```mermaid
sequenceDiagram
    autonumber
    participant U as You
    participant C as chat.ts
    participant O as runTurn()
    participant DB as SQLite
    participant L as LLM (Gemini / Groq)
    participant T as tools.ts

    U->>C: "add task fix the bug by tonight"
    C->>C: pet flag thinking = on
    C->>O: runTurn(db, provider, now, text)
    O->>DB: buildSnapshot, append user message
    alt no provider (no key)
        O-->>C: template reply (fallback)
    else provider ready
        loop up to 4 tool rounds
            O->>L: system prompt + snapshot JSON + last 12 messages + tool schemas
            L-->>O: text and/or tool calls
            O->>T: callTool(name, args) validated with zod
            T->>DB: repo writes (no raw SQL from the model)
            T-->>O: result or error
        end
        O->>L: final round WITHOUT tools (forces words)
        L-->>O: reply text
    end
    O->>O: sanitizeReply (no em dashes)
    O->>DB: append assistant message
    O-->>C: reply, toolRuns, fallback flag
    C->>C: finished tool? celebrate + streak clip
    C-->>U: bubble (+ speech for voice turns)
```

Guard rails in that loop:

| Guard | Value | Why |
|---|---|---|
| `HISTORY_LIMIT` | 12 messages | Enough context, bounded cost |
| `MAX_TOOL_ITERATIONS` | 4, then one tool-free round | A model that keeps calling tools still has to answer |
| `CHAT_TIMEOUT_MS` | 30 s | Gemini under load can take 10 s or more |
| Retry on 429 / 503 | in `postJson` | Overload is common and short |
| Clarify | stops the loop | "Two tasks match, which one?" is asked once, not guessed |
| `fallbackReply()` | template | Works with the model down, says "busy" when it was overload |

### 8.2 Tools

All 26 tools live in [src/agent/tools.ts](../src/agent/tools.ts), each a zod schema plus a function
that calls repos and core. Groups:

- **Tasks:** `add_task`, `update_task`, `complete_task`, `list_tasks`
- **State:** `get_today_snapshot`, `suggest_next`, `set_mode`, `set_available_minutes`, `snooze_nudges`
- **Learning:** `add_topic`, `set_topic`, `get_fast_learn_plan`, `complete_learning_session`,
  `add_learning_track`, `set_track`, `mark_item_done`, `skip_item`, `set_item_minutes`,
  `get_learning_queue`, `add_content_source`, `add_watchlist_item`
- **Goals and quotas:** `add_goal`, `log_quota`, `get_quota_status`
- **Other:** `draft_post`, `save_profile_fact`

One schema source, two providers: [src/agent/llm/schema.ts](../src/agent/llm/schema.ts) turns zod 4
JSON Schema into the OpenAPI subset Gemini accepts (it rejects the whole request on keywords like
`exclusiveMinimum`). Groq accepts the same subset.

Relative dates ("tonight", "tomorrow 6pm", "in 2 hours") are parsed **in code**
([src/core/dates.ts](../src/core/dates.ts) `parseRelativeDate`), never by the model.

### 8.3 Phrasing a nudge

```mermaid
flowchart LR
    s["Suggestion<br/>(from code)"] --> t["template text<br/>suggestionText()"]
    s --> p["LLM with nudge.md<br/>3 s budget, 160 tokens"]
    p --> f{"faithfulPhrasing()?<br/>keeps the title,<br/>no new time or number words,<br/>no 'you should / must'"}
    f -- yes --> out["phrased text"]
    f -- no --> t
    p -- "timeout / error" --> t
    t --> out2["template text"]
```

`faithfulPhrasing` is a cheap hallucination check: if the model drops the title or adds "tomorrow"
or "3" that is not in the suggestion JSON, its wording is thrown away.

---

## 9. The scheduler and nudge policy

### 9.1 One tick, every 30 seconds

[src/agent/scheduler.ts](../src/agent/scheduler.ts) `decideTick()` decides; [electron/scheduler.ts](../electron/scheduler.ts) acts.

```mermaid
flowchart TD
    tick(["tick (every 30 s, and on wake)"]) --> e{"Timed mode<br/>expired?"}
    e -- yes --> expire["back to Free<br/>deep work check-in"]
    e -- no --> w{"Past 01:00 with<br/>activity, no wrap-up today?"}
    w -- yes --> wrap["evening wrap-up"]
    w -- no --> r{"Sleep window and<br/>no rest line tonight?<br/>user present"}
    r -- yes --> rest["rest message"]
    r -- no --> b{"First Free moment<br/>of the day?<br/>user present"}
    b -- yes --> brief["morning briefing"]
    b -- no --> i{"Idle past threshold<br/>in Free AND canNudge()?"}
    i -- yes --> idle["idle nudge<br/>presentSuggestion()"]
    i -- no --> none["nothing"]
    tick --> feeds["poll Grow feeds<br/>every 6 h"]
```

**Restart safety:** every action writes a row to `nudges`, and every check reads those rows. Quit
and relaunch at 9 am and you do not get a second briefing.

### 9.2 canNudge gating

[src/core/nudges.ts](../src/core/nudges.ts). A nudge is allowed only if all of these hold:

| Rule | Default |
|---|---|
| Mode | Free only |
| Sleep window | outside it (02:30 to 08:00 by default) |
| Daily cap | 4 nudges |
| Minimum gap | 45 minutes |
| Snooze | not active ("Not now" snoozes 2 hours) |
| Wrong streak | fewer than 2 "Wrong" answers in a row |
| Idle threshold | 10 minutes of system idle (Deep work idle is never nudged) |

Each refusal carries a reason string, so dev logs say *why* Spidey stayed quiet.

### 9.3 Mode lifecycle

```mermaid
stateDiagram-v2
    state "Class" as InClass
    [*] --> Guess: login / wake
    Guess --> Free: confident guess (free)
    Guess --> InClass: confident guess (class)
    Guess --> Ask: not confident
    Ask --> InClass: "In class"
    Ask --> Free: "Free"
    Free --> Deep: "deep work for an hour"
    Deep --> Free: timer ends (check-in)
    Free --> Rest: Rest mode set (wrap-up)
    InClass --> Free: tray / voice / chat
    Rest --> Free: tray / voice / chat
    Free --> InClass: tray / voice / chat
```

`state.ts` is the single writer of the mode, so the tray, the pet, the panel and the scheduler always
agree. A choice you made today stands: the wake guess never overrides it.

---

## 10. Learning system

Four optional sources, nothing seeded by default:

```mermaid
flowchart LR
    topics["Topics<br/>MCP, evals, RAG<br/>(primary)"] --> rot
    tracks["Tracks<br/>courses, roadmaps,<br/>playlists"] --> rot
    grow["Grow feed<br/>channels, podcasts<br/>via RSS"] --> rot
    rot["Smooth weighted round robin<br/>learn_rotation counter<br/>comfortable topics last<br/>2 skips in 7 days = down-rank 3 days"] --> next["learning.next"]
    chill["Chill<br/>series, movies"] -. "only when day is done" .-> dc["decision step 4"]
    next --> dc2["decision step 7"]
```

**Fast-learn** ([src/core/fastlearn.ts](../src/core/fastlearn.ts)) picks the *shape* of a topic session:

```mermaid
flowchart TD
    t(["chooseFormat(topic, context)"]) --> m{"available minutes"}
    m -- "under 10" --> r5["5 min read or one concept question"]
    m -- "under 20" --> sv["short_video or claude_session"]
    m -- "20+ or unknown" --> lv{"topic level"}
    lv -- new --> cs["claude_session, 25 min"]
    lv -- basics --> b1["build (claude_session if no time)"]
    lv -- building --> b2["build or read"]
    lv -- comfortable --> last["bottom of the rotation"]
    cs --> after["after a non-build session,<br/>next time is a build"]
```

Anti tutorial hell, enforced in code: no long videos unless you pick one (cap 1 per week), every
session ends with a one-line output note, and a `short_video` link is either from your own feeds or
a YouTube **search URL built in code**. Spidey never outputs a specific video link a model made up.

**Feeds** ([src/content/sync.ts](../src/content/sync.ts)): YouTube channel and playlist RSS, no API
key, polled every 6 hours, deduplicated by `external_id`. Handles are resolved by reading the channel
id from the page HTML ([src/content/youtube-resolve.ts](../src/content/youtube-resolve.ts)).

**Progress** is only what you report (Done or Skip). There is no free API for watch history, so the
UI is built around one-tap Done and Skip.

---

## 11. Voice pipeline

### 11.1 Push to talk, end to end

```mermaid
sequenceDiagram
    autonumber
    participant U as You
    participant H as Hotkey (Option+Space)
    participant V as voice.ts (main)
    participant R as recorder.ts (pet window)
    participant S as STT
    participant C as chat (runTurn)
    participant T as TTS chain

    U->>H: press
    alt Spidey is talking
        H->>V: stopSpeaking() (barge-in)
    end
    H->>V: startRecording()
    V->>V: mic permission check
    V->>R: voice.command start (pet shows listening + red light)
    U->>R: speaks
    R->>R: auto-stop after 1.5 s silence or 30 s
    R->>V: voice.audio (16 kHz mono PCM)
    V->>V: encodeWav()
    V->>S: transcribe(wav)
    S-->>V: text
    V->>C: sendChat(text)
    Note over V: if the reply is slow (over 3 s),<br/>"hold on" clip, max once per 10 min
    C-->>V: reply + moment (win, error, thanks...)
    V->>T: speak(reply, opener clip)
    T-->>U: clip, then spoken reply
```

The microphone exists only between start and stop. Tracks are stopped the moment the clip ends, and
nothing is streamed (PRD 14).

### 11.2 Speech to text with fallback

```mermaid
flowchart LR
    wav["WAV clip"] --> sel{"stt_provider"}
    sel -- local_whisper --> w["whisper-cli<br/>ggml-small-q5_1, -l en<br/>about 1 s, offline"]
    sel -- sarvam --> sv["Sarvam saaras:v4<br/>good with Hinglish"]
    sv -- "fails: no key,<br/>Keychain, network" --> w
    w --> text["transcript"]
    sv --> text
```

`-l en` is forced because auto-detect heard short Hinglish clips as Hindi and wrote English words in
Devanagari, which broke commands.

### 11.3 Text to speech chain

Every provider fails *down*, never into silence or a hang (PRD 9.6):

```mermaid
flowchart TD
    sp(["speak(text, opener?)"]) --> clip{"opener clip<br/>in voice pack?"}
    clip -- yes --> play["afplay clip"]
    clip -- no --> prov
    play --> prov{"tts_provider"}
    prov -- fish --> fish["Fish Audio<br/>s2.1-pro-free, chosen voice id"]
    prov -- kokoro --> kok["Kokoro worker<br/>local, free"]
    prov -- sarvam --> sar["Sarvam Bulbul v3"]
    prov -- macos_say --> say["macOS say<br/>natural voice, never Albert"]
    prov -- off --> silent["text only"]
    fish -- fails --> kok
    kok -- "still loading or fails" --> say
    sar -- fails --> say
```

Fish and Kokoro share one class, `SentenceTTS` ([src/voice/tts/kokoro.ts](../src/voice/tts/kokoro.ts)):
it splits a reply into sentences and **synthesizes sentence n+1 while sentence n plays**, so the
first audio starts after one sentence instead of after the whole reply. `stop()` bumps a run counter,
so any in-flight synthesis result is ignored after a barge-in.

Fish Audio sentences go through a disk cache ([src/voice/tts/cache.ts](../src/voice/tts/cache.ts)):
keyed by a hash of the voice id and the sentence, at most 400 files, least recently used evicted.
Spidey repeats itself a lot, so repeated lines cost no credits and play instantly. Kokoro is started at
launch whenever it is the voice or Fish Audio's fallback, so a Fish failure lands on Kokoro, not
the Mac voice.

### 11.4 The Kokoro worker protocol

```mermaid
sequenceDiagram
    participant M as electron/kokoro.ts
    participant W as kokoro-worker.mjs
    M->>W: spawn(process.execPath, worker, cacheDir) with ELECTRON_RUN_AS_NODE=1
    W->>W: load Kokoro-82M q8 (first run downloads about 90 MB)
    W-->>M: {"ready": true}
    M->>W: {"id": 1, "text": "...", "voice": "af_heart"}
    W-->>M: {"id": 1, "wav": "<base64>"}
    Note over M: requests time out after 20 s,<br/>while not ready, synth() rejects at once<br/>so the Mac voice covers
```

---

## 12. Voice pack and streak

### 12.1 Voice pack

Prerecorded clips (your Fish Audio mp3s) live in `<data folder>/voicepack/` with a `manifest.json`
mapping moments to files. They are never in the app bundle or the repo (`spidey_vp/` is gitignored).

The rule that shapes it: **a clip may only claim what the data backs up.** "Seven days in a row"
plays only when the streak really is 7.

```mermaid
flowchart LR
    subgraph triggers["Detected moment"]
        a["first start of the day"]
        b["voice question is slow"]
        c["lesson suggested"]
        d["overdue task next"]
        e["something finished"]
        f["model unreachable"]
        g["you say thanks"]
        h["you sound stuck"]
        i["sleep window rest line"]
        j["evening wrap-up"]
    end
    a --> gm["greetingMoment()<br/>returned / missed /<br/>morning / firstlaunch"]
    c --> nm["nudgeMoment()<br/>streaklonely / quick / nudge"]
    d --> nm
    e --> fm["finishMoment()<br/>streak30 / streak7 /<br/>streakday / win"]
    b --> thinking["thinking"]
    f --> error["error"]
    g --> thanks["thanks"]
    h --> enc["encourage"]
    i --> late["late"]
    j --> gn["goodnight"]
```

`pickClip()` never repeats the clip that just played when the event has more than one.

### 12.2 Streak

[src/core/streak.ts](../src/core/streak.ts). Active day = at least one finished task, learning item,
topic session or quota log, counted in your time zone.

```mermaid
flowchart TD
    ts["completion timestamps<br/>tasks, learning_items,<br/>topic_sessions, quota_log"] --> days["set of local day numbers"]
    days --> away{"days since<br/>last active day"}
    away -- "0 (today)" --> count["count back from today"]
    away -- "1 (yesterday)" --> count2["count back from yesterday<br/>streak alive through today"]
    away -- "2+" --> zero["current = 0<br/>(missed / returned greeting)"]
```

The streak shows in the Now tab's Today card.

---

## 13. The pet: rendering and state

### 13.1 State machine

Several parts of the app can want a pet state at once. [electron/pet.ts](../electron/pet.ts) keeps a
set of flags, and **the highest priority flag wins**:

```mermaid
flowchart LR
    flags["active flags"] --> pr{"priority"}
    pr -- 1 --> listening
    pr -- 2 --> thinking
    pr -- 3 --> talking
    pr -- 4 --> celebrating
    pr -- 5 --> nudging
    pr -- "none set" --> m{"mode"}
    m -- rest --> sleeping
    m -- other --> idle
```

Flags can expire (a nudge flag lasts 6 seconds). The result is emitted as `pet.state` only when it
changes.

### 13.2 Sprite sheets

Pets use the Codex / Petdex sheet format: 8 columns of 192 x 208 cells, 9 standard rows (idle,
running right, running left, waving, jumping, failed, waiting, running, review), with an optional
`extras.png` for Spidey-only rows. [src/ui/pet/sheet.ts](../src/ui/pet/sheet.ts) measures each row's
real frame count by reading alpha from the sheet, and maps states onto rows with fallbacks for pets
that only have the 9 standard rows (sleeping falls back to idle, talking to waving, listening to
review).

```mermaid
flowchart LR
    dirs[("resources/pets<br/>~/.codex/pets<br/>~/.petdex/pets")] --> scan["pets.ts<br/>read pet.json,<br/>id = folder name"]
    scan --> scheme["spidey-pet:// scheme<br/>serves image files only"]
    scheme --> canvas["PetCanvas.tsx<br/>pixel crisp at any DPR"]
    overlays["overlays.ts<br/>Z's, !, dots, red mic light"] --> canvas
```

The pet id is the **folder name**, not the manifest id, because two different Doraemons both said
`"doraemon"`. Overlays are drawn on top of every skin, so the microphone light is always visible
whatever pet you pick (PRD 9.3: never record silently).

The red and blue Noir Webling is generated by a personal script
(`scripts/personal/noir-red-blue.py`) into `~/.codex/pets/noir-webling-red`. It is never bundled.

### 13.3 Roaming

[electron/roam.ts](../electron/roam.ts): every 3 to 7 minutes Spidey may stroll along the Dock at
46 px per second, but only in Free mode, never while a bubble, the panel, a drag, speech or
listening is active. It backs off at the first sign of anything else going on.

---

## 14. IPC contract between main and renderers

```mermaid
flowchart LR
    subgraph renderer["Renderer"]
        callfn["window.spidey.call(name, input)"]
        onfn["window.spidey.on(event, fn)"]
    end
    subgraph preload["preload.ts"]
        inv["ipcRenderer.invoke(API_CHANNEL)"]
        lis["ipcRenderer.on(EVENT_PREFIX + event)"]
    end
    subgraph mainp["Main"]
        handlers["api.ts<br/>one handler per Api key<br/>(mapped type = compile error if missing)"]
        emit["bus.ts emit()"]
    end
    callfn --> inv --> handlers
    emit --> lis --> onfn
```

The whole surface is typed in one file, [src/shared/contract.ts](../src/shared/contract.ts):

- **Requests (about 60):** `now.get`, `plan.get`, `learn.get`, `chat.send`, `task.*`, `topic.*`,
  `track.*`, `source.*`, `watch.*`, `posts.*`, `settings.*`, `keys.save`, `voice.*`,
  `onboarding.*`, `bubble.action`, `pet.*`, `data.export`, `data.delete` and more.
- **Events:** `pet.state`, `pet.accessory`, `pet.skin`, `pet.walk`, `bubble.show`, `bubble.hide`,
  `mode.changed`, `data.changed`, `chat.append`, `panel.tab`, `voice.command`, `voice.level`.

Because `api.ts` is declared as a mapped type over the contract, adding a request without a handler,
or misspelling one, fails `npm run typecheck`.

---

## 15. Data model

One SQLite file, 19 tables, one migration ([src/db/migrations/001_init.sql](../src/db/migrations/001_init.sql)).

```mermaid
erDiagram
    tasks {
        int id PK
        text title
        text kind "task project career learn other"
        text status "todo doing done dropped"
        int priority
        text due_at
        int est_minutes
        text completed_at
    }
    goals {
        int id PK
        text title
        text horizon
        text status
    }
    quotas {
        int id PK
        text name
        int target_per_week
        int active
    }
    quota_log {
        int id PK
        int quota_id FK
        text logged_at
    }
    learning_tracks {
        int id PK
        text name
        int weight
        int target_per_week
        int require_project
    }
    track_modules {
        int id PK
        int track_id FK
        int project_task_id FK
    }
    learning_items {
        int id PK
        text bucket "track grow"
        int track_id FK
        int source_id FK
        text external_id
        text status
        text done_at
    }
    content_sources {
        int id PK
        text type
        text feed_url
        text last_checked_at
    }
    topics {
        int id PK
        text name
        text level
        int weight
        int active
    }
    topic_sessions {
        int id PK
        int topic_id FK
        text format
        text status
        text output_note
        text done_at
    }
    watchlist {
        int id PK
        text title
        text kind
        text status
    }
    quotas ||--o{ quota_log : logs
    learning_tracks ||--o{ learning_items : contains
    learning_tracks ||--o{ track_modules : groups
    track_modules }o--|| tasks : "build gate"
    content_sources ||--o{ learning_items : feeds
    topics ||--o{ topic_sessions : has
```

System tables, not related by foreign keys:

| Table | Purpose |
|---|---|
| `mode_log` | Every mode change with source (user or default) |
| `usage_sessions` | Raw presence sessions for v1.5 pattern learning, never sent to the LLM |
| `activity_log` | What actually happened, the only input the post drafter trusts |
| `nudges` | Every briefing, nudge, wrap-up and rest line with its outcome; the scheduler's memory |
| `drafts` | Post drafts and their status |
| `profile_facts` | Facts you stated, nothing inferred |
| `messages` | Chat history (last 12 go to the LLM) |
| `settings` | Key value settings, runtime keys, and `secret_*` ciphertext |

API keys are stored as `secret_<name>` rows holding **base64 ciphertext** from `safeStorage`. The
encryption key itself lives in the Keychain item "Spidey Safe Storage".

---

## 16. Build-in-public drafts

```mermaid
flowchart TD
    trig(["project or career task done,<br/>learning done, or 'draft a tweet'"]) --> facts["facts = activity_log, last 24 h<br/>+ your optional note"]
    facts --> thin{"too thin?"}
    thin -- yes --> ask["ask: what was the one thing<br/>you figured out?"]
    thin -- no --> gen["LLM with draft.md<br/>X: 2 variants, LinkedIn: 1"]
    gen --> len{"X over 280 chars?"}
    len -- yes --> reask["re-ask once,<br/>then safe truncate"]
    len -- no --> check
    reask --> check{"names a number or proper noun<br/>missing from the facts?"}
    check -- yes --> drop["drop that variant"]
    check -- no --> save["save to drafts<br/>Copy / Mark as posted"]
    gen -- "no model / nothing survived" --> tmpl["template from the same facts"]
    tmpl --> save
    save --> posted["Mark as posted<br/>logs the post quota"]
```

Never auto-posts.

---

## 17. Onboarding

[src/agent/onboarding.ts](../src/agent/onboarding.ts). Six questions, one at a time, each answer
parsed **in code** and saved immediately: goals, target role, topics, channels (plus an optional
track), series, rough college and sleep times. The model's only job is optional: proposing 3 to 5
topics from your goals if you skip that question, saved only if you accept. College and sleep times
become soft defaults for the mode guess and sleep window, never a schedule. Re-runnable from
Settings.

---

## 18. Packaging, install and launch at login

```mermaid
flowchart TD
    a(["npm run app:install"]) --> b["electron-vite build<br/>main, preload, renderer<br/>+ migrations, prompts, kokoro-worker.mjs"]
    b --> c["electron-builder<br/>dir target, arm64<br/>asarUnpack native + Kokoro deps"]
    c --> d{"'Spidey Local Signing'<br/>cert exists?"}
    d -- yes --> e["codesign with stable cert"]
    d -- no --> f["ad-hoc sign<br/>(Keychain re-prompts after every install)"]
    e --> g["copy to ~/Applications/Spidey.app"]
    f --> g
    g --> h["open once with keys from .env<br/>(whitelisted names only)"]
    h --> i["first run: importEnvironment()<br/>keys into Keychain"]
    h --> j["first run: write<br/>~/Library/LaunchAgents/com.het.spidey.plist"]
    j --> k(["opens by itself at every login"])
```

The LaunchAgent runs the app binary directly with `KeepAlive { SuccessfulExit: false }` and a 30 s
`ThrottleInterval`: launchd relaunches Spidey after a crash or a kill, and leaves it off after Quit
(a clean exit). A duplicate start quits cleanly on the single instance lock, so it never loops.

The bundle is trimmed in `package.json` (`files` exclusions, `electronLanguages`): no cached model,
no x64 or other platform binaries, no browser builds or source maps, only the 10 Kokoro voices
Settings offers. That took the app from 584 MB to about 326 MB. Kokoro's whole dependency tree is
listed in `asarUnpack`, because the worker is a plain Node process and cannot read inside app.asar.

Why a LaunchAgent instead of `app.setLoginItemSettings`: on macOS 13+ that API goes through
SMAppService and wants a properly signed app. A locally built app can be refused silently. A per-user
LaunchAgent works for any build and is plain to inspect.

Why a self-signed certificate: macOS ties "Always Allow" for a Keychain item to the app's code
signature. An ad-hoc signature changes on every build, so every reinstall looked like a new app and
re-prompted. One stable certificate makes the approval stick.

---

## 19. Privacy and security boundaries

```mermaid
flowchart LR
    subgraph stays["Never leaves the Mac"]
        db[("All your data")]
        usage["usage / idle logs"]
        audio1["audio with local whisper"]
        text1["reply text with Kokoro / say"]
        clips["voice pack clips"]
    end
    subgraph leaves["Leaves only as listed"]
        llm["snapshot JSON + last 12 messages -> LLM"]
        stt["audio -> Sarvam (only if chosen)"]
        tts["reply text -> Sarvam / Fish (only if chosen)"]
        feeds["feed URLs -> YouTube"]
    end
```

- Keys: Keychain via `safeStorage`; `.env` is dev-only and gitignored. If encryption is unavailable,
  a key is kept in memory for the session rather than written in plain text.
- The renderer has no Node access, only `call` and `on`.
- The `spidey-pet://` scheme serves image files only, only from the three pet folders.
- Microphone permission is granted only to `media` requests from Spidey's own windows, and only while
  recording.
- Settings has Export data as JSON and Delete all data.

---

## 20. Testing strategy

```mermaid
flowchart TB
    subgraph pyramid[" "]
        direction TB
        manual["Manual: docs/dogfood.md, 3 real days"]
        agent["Agent: fake LLM with scripted tool calls,<br/>golden replies (no invented titles, no em dash)"]
        db["DB: repos on :memory: SQLite,<br/>scheduler policy with a fake clock"]
        core["Core: pure functions with fixtures<br/>decision chain, learning rotation, nudges,<br/>dates, quotas, fastlearn, streak"]
    end
    manual --- agent --- db --- core
```

- 378 tests across about 49 files in `tests/`, run with `npm test` (vitest).
- Core tests are written first (CLAUDE.md rule), each PRD 15.1 case is one test.
- Providers are tested without the network: fetch and the audio player are injected
  (`fetchImpl`, `Player`, `synth`), so a test can assert the exact request body and the barge-in
  behaviour.
- `npm run typecheck` is part of the loop because the IPC contract is enforced by types.

---

## 21. Key trade-offs

| Decision | Chosen | Alternative | Why | Cost |
|---|---|---|---|---|
| Who picks the next action | Deterministic code | LLM agent | Predictable, testable, works offline, cannot invent tasks | Less "smart" flexibility; new behaviour needs code |
| App shell | Electron | Swift / SwiftUI, Tauri | One language (TS) for UI, logic and tests; fast iteration | Heavier memory; Keychain and signing quirks |
| Storage | Local SQLite (better-sqlite3) | Cloud DB, JSON files | Local-first, transactional, synchronous and fast | Native module rebuilds; single device |
| Scheduler | 30 s in-process tick + DB rows | OS cron, background service | Restart safe by reading its own history; simple | Only runs while the app runs |
| Pet art | Codex / Petdex sprite sheets | PRD's inline SVG mascot | Rich animation, any community pet works | IP pets must stay personal and out of the bundle |
| Default STT | Local whisper.cpp | Cloud STT | Free, private, about 1 s, no key | Weaker on heavy Hinglish (Sarvam is the option) |
| Default TTS | Kokoro in a child process | macOS say, cloud | Free, natural, private | About 90 MB download, CPU use, about 3 s per sentence |
| Character voice | Fish Audio API + recorded clips | Local cloning | Exactly the voice you picked | Paid credits, cloud, rights of the voice owner |
| Long replies | Sentence pipelining | Whole reply at once | First audio after one sentence | More requests per reply |
| LLM provider | Gemini default, Groq second, behind an interface | One vendor | Swap on price or outage | Schema translation layer for Gemini's subset |
| Launch at login | LaunchAgent plist | setLoginItemSettings | Works for unsigned local builds | Manual plist management |
| Secrets | safeStorage + Keychain | .env, plain settings | Encrypted at rest | Keychain prompts can block the main thread |
| Nudge phrasing | LLM with a 3 s budget + faithfulness check | Templates only | Natural wording, same facts | Extra request per nudge |

---

## 22. Problems hit and how they were solved

| Problem | Root cause | Fix |
|---|---|---|
| Spidey invisible after install | A Keychain prompt blocks the main process while `safeStorage` reads a key; keys were read before the window drew | Read keys only 3 s after the pet's `did-finish-load`; `keepAlive()` reloads dead renderers; stable signing cert so "Always Allow" sticks |
| Keychain asks after every reinstall | Ad-hoc signature changes per build | `scripts/make-signing-cert.sh` + install script signs with "Spidey Local Signing" |
| "I cannot reach the model" | Gemini 503 / 429 overload and a 15 s timeout | Retry on 429 / 503, 30 s chat timeout, a "busy" fallback message |
| Gemini rejected every tool request | zod 4 JSON Schema keywords outside Gemini's OpenAPI subset | `schema.ts` translates to the subset both providers accept |
| Whisper wrote English in Devanagari | Auto language detection on short Hinglish clips | Force `-l en`; Sarvam is the Hinglish path |
| Voice "did not work" | STT set to Sarvam while its key was locked in the unapproved Keychain | Fall back from Sarvam to local whisper automatically |
| Robotic voice | Fallback used the novelty voice "Albert" | `defaultVoice()` prefers natural voices; Kokoro became the default |
| Kokoro would freeze the UI | CPU-heavy synthesis | Worker child process with a JSON lines protocol; fast-fail while loading |
| Electron would not start from the VS Code terminal | `ELECTRON_RUN_AS_NODE=1` set by the terminal | Run with `env -u ELECTRON_RUN_AS_NODE` |
| Two pets with the same id | Petdex manifests repeat ids | Pet id = folder name |
| Login item silently refused | SMAppService wants a signed app | Per-user LaunchAgent |
| Mismatched voices | Clips in the Fish voice, replies in Kokoro | Fish Audio as the reply provider, Kokoro as its fallback |
| Kokoro never worked in the installed app | The worker runs as plain Node and could not resolve `detect-libc` (a `sharp` dependency) inside app.asar; it had only been tested from the dev build | Unpack Kokoro's full dependency tree; test the worker from the installed bundle |
| Spidey stayed gone after a crash | The LaunchAgent ran `open`, which exits at once, so launchd never saw Spidey die | Run the binary directly with `KeepAlive { SuccessfulExit: false }` |
| "Hold on" clip on every question | Played unconditionally | Only when the answer takes over 3 s, at most once per 10 minutes |
| Recolor artifacts on the red and blue suit | Grayscale halftone suit next to a coat and hat with similar tones | Region labeling on ink outlines, eye and buckle anchors, head masks, hat guard, iterated frame by frame |

---

## 23. User flows

### 23.1 A normal day

```mermaid
journey
    title A day with Spidey
    section Morning
      Login, Spidey appears on the Dock: 4: You
      Greeting clip plays: 5: You
      Mode guessed, maybe "In class or free?": 3: You
    section College
      Class mode, Spidey stays quiet: 5: You
    section Evening
      Switch to Free: 4: You
      Morning briefing with one next action: 4: You
      Idle 10 min, nudge with Start / Not now / Wrong: 3: You
      Start, then Done, celebration and streak clip: 5: You
    section Late night
      Deep work for 90 minutes, no nudges: 5: You
      Check-in when the timer ends: 4: You
      Wrap-up, then rest: 5: You
```

### 23.2 Answering a nudge

```mermaid
flowchart TD
    n(["Nudge bubble"]) --> s["Start"]
    n --> nn["Not now"]
    n --> w["Wrong"]
    n --> d["Done"]
    n --> sk["Skip"]
    s --> started["started bubble<br/>Done / Skip"]
    nn --> snooze["snooze 2 hours"]
    w --> w2{"2 wrongs in a row?"}
    w2 -- yes --> off["idle nudges off today,<br/>ask once what is off"]
    w2 -- no --> next["try the next suggestion"]
    d --> fin["complete + celebrate<br/>+ streak clip<br/>(+ draft offer for projects)"]
    sk --> downrank["record skip,<br/>down-rank after 2"]
```

### 23.3 Voice commands

Everything spoken goes through the same chat turn and tools: "status today", "add task fix the bug
by tonight", "I'm in college", "deep work for an hour", "I have 30 minutes", "done with this",
"something to learn", "snooze for 2 hours", "draft a tweet about what I did".

---

## 24. Where the build differs from the PRD

| PRD says | Build does | Reason |
|---|---|---|
| Mascot in inline SVG + CSS, about 160 px | Codex / Petdex sprite sheets on a canvas, 340 x 400 window | Much richer animation; community pets |
| Original mascot, no Spider-Man IP | Bundled pet is original; the red and blue Noir Webling and the Peter Parker clips are personal, outside the bundle | Keeps the shippable app clean |
| `electron/ipc.ts` | `api.ts` + `bus.ts` + typed contract | Compile-time checked surface |
| TTS v1 is macOS say | Kokoro default, plus Sarvam and Fish | The free say voices sounded robotic |
| `setLoginItemSettings` | LaunchAgent | Works for unsigned local builds |
| No streak in the PRD | Daily streak + voice pack | Asked for during the build |
| Nudge LLM timeout 3 s | Same for nudges; chat raised to 30 s | Real Gemini latency under load |

---

## 25. Known limits and next steps

- **Runs only while the app runs.** No background service; a nudge cannot fire while Spidey is quit.
- **Single Mac.** No sync, by design (PRD non-goal).
- **Keychain approval** is still a one-time manual step per signing identity.
- **Fish Audio** uses paid or limited free credits; when they run out, replies drop to Kokoro and
  the voices mismatch again.
- **The "Okay, I'm listening" clip** is not wired, because it would be recorded by the mic.
- **Streak** counts finished things only, not time spent.
- **PRD v1.5 and v2** are not built: pattern learning from `usage_sessions`, wake word, calendar,
  job fetching, weekly review. Channel starring (PRD 10.2) is also open.

---

## 26. File map

| Path | What lives there |
|---|---|
| [electron/main.ts](../electron/main.ts) | Lifecycle, startup order, greeting |
| [electron/windows.ts](../electron/windows.ts) | Pet and panel windows, keepAlive, click-through |
| [electron/api.ts](../electron/api.ts) | Every renderer request handler, Settings view |
| [electron/companion.ts](../electron/companion.ts) | Bubbles, nudge presentation, button handlers, wrap-up |
| [electron/scheduler.ts](../electron/scheduler.ts) | The 30 s tick and feed polling |
| [electron/voice.ts](../electron/voice.ts) | Recording, STT and TTS chains, clips |
| [electron/kokoro.ts](../electron/kokoro.ts), [kokoro-worker.mjs](../electron/kokoro-worker.mjs) | Local voice process |
| [electron/voicepack.ts](../electron/voicepack.ts), [streak.ts](../electron/streak.ts) | Clip playback, streak from the DB |
| [electron/pet.ts](../electron/pet.ts), [pets.ts](../electron/pets.ts), [roam.ts](../electron/roam.ts) | Pet state, pet discovery, Dock walks |
| [electron/secrets.ts](../electron/secrets.ts), [llm.ts](../electron/llm.ts) | Keychain-encrypted keys, provider wiring |
| [src/core/](../src/core) | Pure brain: snapshot, decision, learning, fastlearn, nudges, schedule, dates, quotas, streak |
| [src/db/](../src/db) | SQLite, migration, repos, rawState, settings |
| [src/agent/](../src/agent) | Orchestrator, tools, prompts, templates, views, onboarding, scheduler policy |
| [src/voice/](../src/voice) | STT and TTS providers, recorder, voice pack logic |
| [src/content/](../src/content) | RSS, YouTube resolving, track import, sync |
| [src/drafts/drafter.ts](../src/drafts/drafter.ts) | Build-in-public drafts |
| [src/shared/contract.ts](../src/shared/contract.ts) | The typed IPC contract |
| [src/ui/pet/](../src/ui/pet), [src/ui/panel/](../src/ui/panel) | The two React apps |
| [scripts/install-mac.sh](../scripts/install-mac.sh), [make-signing-cert.sh](../scripts/make-signing-cert.sh) | Build, sign, install, first launch |
| [PRD.md](../PRD.md), [CLAUDE.md](../CLAUDE.md) | Source of truth and working rules |
