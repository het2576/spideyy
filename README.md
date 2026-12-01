# Spidey

A pixel-art buddy that lives on your Mac's Dock and answers one question, out loud:

> **"What should I do right now?"**

You click it, or hold Option+Space and talk. It picks the one thing worth doing next, says it in character, and gets out of your way. When the list is clear, it tells you to rest.

I built it for myself because I kept losing whole afternoons deciding what to work on.

**[⬇ Download Spidey v1.0.0 for Mac](https://github.com/het2576/spideyy/releases/download/v1.0.0/Spidey-1.0.0-mac-arm64.dmg)** (Apple Silicon, 137 MB) · [All releases](https://github.com/het2576/spideyy/releases) · [Install steps](#download)

## What it does

- **Tells you what's next.** One task, not a dashboard. Deadlines first, then what you marked important, then the oldest thing you've been avoiding.
- **Talks and listens.** Hold the mic and say "add a task to read a chapter tonight". It's on the list. Ask "what should I do now?" and it answers in its own voice.
- **Keeps your streak** and shows what you got done today.
- **Plans the week.** Weekly targets (posts, outreach, learning sessions, shipping) with progress bars, plus goals for the quarter.
- **Teaches you fast.** Add a topic you want to learn and "Learn it fast" turns it into a 25 minute session with a ready-to-paste prompt for Claude, NotebookLM or a short video.
- **Drafts your posts.** Turns the things you actually finished into an X or LinkedIn draft. It only uses facts from your activity log, so no made-up numbers.
- **Swaps characters.** Any [Petdex](https://www.npmjs.com/package/petdex) pet works. Change the pet and its name and voice change with it.
- **Leaves you alone.** Class, Free, Deep and Rest modes. It nudges when you've drifted, briefs you in the morning, wraps up at night, and stays quiet while you focus.

## The one rule

**Code decides. The AI only talks.**

The next action comes from a plain TypeScript function (`chooseNextAction` in [`src/core/decision.ts`](src/core/decision.ts)) that reads a snapshot of your data. The language model never picks what you do. It only turns that decision into a friendly sentence, or handles chat by calling typed tools.

| If the AI decided | Because code decides |
|---|---|
| A different answer every time | Same state, same answer |
| It could invent a task or a deadline | It can only mention what's in your data |
| It breaks when the API is down | It still works, with template phrasing |
| Hard to test | 420 tests, most of them on pure functions |

```
your data ──> snapshot ──> chooseNextAction ──> "record the demo, due tonight"
                                                          │
                                            LLM phrases it in character
                                                          │
                                                speech bubble + voice
```

## How it's built

| Part | What it uses |
|---|---|
| App | Electron, React, TypeScript (strict) |
| Data | SQLite (better-sqlite3), one local file |
| Brain | Pure functions in `src/core`, no I/O, injected clock |
| Chat | Gemini or Groq, 26 zod-validated tools |
| Speech to text | whisper.cpp on your Mac (default), or Sarvam |
| Speech out | Kokoro on your Mac (default), Fish Audio, Sarvam or macOS `say` |
| Pets | Codex/Petdex sprite sheets (8 x 9 grid of 192 x 208 frames) |

```
src/core/     the decision chain, snapshot, learning, quotas, nudges, dates. Pure.
src/db/       schema, migrations, typed repos
src/agent/    orchestrator, tools, prompts, LLM adapters
src/voice/    whisper, Kokoro, Fish, Sarvam, voice packs
src/drafts/   build-in-public drafter
src/content/  YouTube and podcast feeds, roadmap import
src/ui/       the pet window and the panel (React)
electron/     windows, tray, hotkey, scheduler loop, IPC
```

The full deep dive, with diagrams, trade-offs and the problems hit along the way, is in [`docs/architecture.md`](docs/architecture.md). The original spec is [`prd.md`](prd.md).

## Download

For Macs with Apple Silicon (M1 or newer).

1. Download [`Spidey-1.0.0-mac-arm64.dmg`](https://github.com/het2576/spideyy/releases/download/v1.0.0/Spidey-1.0.0-mac-arm64.dmg) (or the `.zip`) from the [latest release](https://github.com/het2576/spideyy/releases/latest).
2. Open it and drag **Spidey** into **Applications**.
3. Spidey isn't signed with a paid Apple developer account, so macOS blocks it the first time. Run this once in Terminal:

   ```bash
   xattr -dr com.apple.quarantine /Applications/Spidey.app
   ```

   Or open it, then go to System Settings, Privacy & Security, and click **Open Anyway**.
4. Open Spidey. The pet appears above your Dock and an icon shows up in the menu bar.
5. Click the pet, go to **Settings**, **Brain**, and paste a free [Gemini API key](https://aistudio.google.com/apikey) (or a Groq key). It's stored in your macOS Keychain.

That's it. Spidey opens by itself after every login from then on.

Spidey speaks out of the box (free Kokoro voice, or your own Fish Audio voice). To talk to it with the mic, install whisper.cpp (free, runs locally) or add a Sarvam key in Settings, Voice. Typing in chat works with no setup. The first spoken reply takes a moment while the voice model downloads once.

## Run from source

Needs macOS on Apple Silicon and Node 22.

```bash
npm install
cp .env.example .env        # add GEMINI_API_KEY (or GROQ_API_KEY)
npm run dev
```

`npm run app:release` builds the `.dmg` and `.zip` into `dist/`.

### Install it so it opens at login

```bash
npm run app:cert            # once: a local signing certificate, so the Keychain remembers Spidey
npm run app:install
```

This builds `Spidey.app`, copies it to `~/Applications`, moves your keys from `.env` into the macOS Keychain on first launch, and adds a LaunchAgent so it shows up after every login. No Dock icon, no window: just the pet and a menu bar icon.

Uninstall: quit it from the menu bar, then

```bash
rm -rf ~/Applications/Spidey.app ~/Library/LaunchAgents/com.het.spidey.plist
```

### Voice

Voice is two separate jobs:

| Job | Default | Other options |
|---|---|---|
| **Speaking** (Spidey's voice) | Kokoro: free, runs on your Mac, no key | Fish Audio (custom voice per character), Sarvam, macOS `say` |
| **Listening** (your voice to text) | whisper.cpp: free, runs on your Mac | Sarvam (cloud, good with Hinglish) |

Spidey talks with no setup. To talk back with the mic, install `whisper-cli` and a model:

```bash
brew install whisper-cpp
mkdir -p ~/models
curl -L -o ~/models/ggml-small-q5_1.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin
```

Spidey finds the model in `~/models` by itself. Or skip whisper and add a Sarvam key in Settings, Voice. For a custom voice per character, add a Fish Audio key and voice id there too. Everything else is in [`docs/voice-setup.md`](docs/voice-setup.md).

### Pets

Spidey ships with its own pixel mascot. To use any other character:

```bash
npx petdex@latest install noir-webling
```

Then pick it in Settings, Pet. Each pet can have its own voice and its own voice pack: short recorded clips for moments like the morning greeting, a finished task or a streak, read from `voicepack/<pet id>/manifest.json` in the app's data folder. No clips ship with the repo.

## Development

| Command | What it does |
|---|---|
| `npm run dev` | Run with hot reload |
| `npm test` | The full test suite, no network or keys needed |
| `npm run typecheck` | Main and renderer projects |
| `npm run lint` | ESLint |
| `npm run tool:dev -- suggest_next` | Call one agent tool against the dev database |
| `npm run seed:dev` | Fill the dev database with a realistic day |

## Privacy

Everything lives in one SQLite file on your Mac. What can leave it: a snapshot of your tasks and the last few chat messages go to the LLM you picked, and text or audio goes to Fish or Sarvam only if you choose them. API keys are stored in the macOS Keychain. The mic is on only while you hold the hotkey or the mic button. Settings has Export data and Delete all data.

## Status

v1. Personal project, macOS only, built and used by me every day.
