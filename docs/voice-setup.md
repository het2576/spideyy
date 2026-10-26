# Voice setup

Spidey listens only while you ask it to: press the talk hotkey (Option+Space by default) or hold the mic button in the panel. It stops by itself after 1.5 seconds of silence or 30 seconds. The antenna or the pet's badge turns red while the mic is on.

Speech in and speech out are separate, and both can be swapped in Settings, Voice.

## Speech to text, option 1: whisper.cpp on this Mac (default, free, audio stays local)

Install the binary, `whisper-cli`. If your Homebrew lives in `/opt/homebrew` (native Apple Silicon), `brew install whisper-cpp` is enough. If it lives in `/usr/local` (Intel, or running under Rosetta), build it natively instead, so it runs on the GPU with Metal; a Rosetta build is many times slower:

```bash
git clone --depth 1 https://github.com/ggml-org/whisper.cpp && cd whisper.cpp
python3 -m venv .venv && .venv/bin/pip install cmake        # if cmake is missing
.venv/bin/cmake -B build -DBUILD_SHARED_LIBS=OFF -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES=arm64
.venv/bin/cmake --build build -j 8 --target whisper-cli
mkdir -p ~/.local/bin && cp build/bin/whisper-cli ~/.local/bin/
```

Spidey looks in `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`, or wherever Settings, Voice points.

No model ships with it. The quantized small model is a good balance (190 MB, about 1.3 s for a short clip on Apple Silicon, the first run is slower while Metal warms up):

```bash
mkdir -p ~/models
curl -L -o ~/models/ggml-small-q5_1.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin
```

Then in Spidey: Settings, Voice, Whisper model file: `/Users/<you>/models/ggml-small-q5_1.bin`, and press Test voice setup.

Spidey runs `whisper-cli -m <model> -f <clip.wav> -nt -np -l en`, reads the transcript from stdout, and deletes the clip. English mode on purpose: auto-detect hears a short mixed Hinglish clip as Hindi and writes even the English words in Devanagari. For a lot of Hinglish, use Sarvam below.

## Speech to text, option 2: Sarvam (cloud, strong with Hinglish and Indian accents)

Audio leaves the Mac only with this option. In Settings, Voice, pick Sarvam and paste your key (stored in the macOS Keychain). Spidey calls `POST https://api.sarvam.ai/speech-to-text` with model `saaras:v4` and `language_code=unknown` (auto-detect), checked against docs.sarvam.ai on 2026-10-22.

## Speech out, option 1: macOS `say`

Free and local. Pick a voice and rate in Settings, Voice. Aman, Rishi and Tara (en-IN) sound natural for Indian English, and Lekha speaks Hindi; install more under System Settings, Accessibility, Spoken Content, System Voice, Manage Voices. Turn "Speak replies" off to keep Spidey silent.

## Speech out, option 2: Sarvam Bulbul (cloud, natural Indian voices)

Reply text leaves the Mac only with this option. In Settings, Voice, set Speech out to Sarvam Bulbul, add the Sarvam key (the same key as speech to text), then pick a model and a voice. Spidey calls `POST https://api.sarvam.ai/text-to-speech` with `bulbul:v3` (default) or `bulbul:v2`, `language_code=en-IN`, and the chosen speaker, then plays the WAV with `afplay`. Checked against docs.sarvam.ai on 2026-10-22. A reply takes about 1 second to fetch. If Sarvam fails, the macOS voice says it instead.

The Speaking rate setting also sets Sarvam's pace: 190 words per minute is normal speed (pace 1.0).

The docs do not say which bulbul:v3 voices are female or male. A pitch measurement on 2026-10-22 put shubh (the default) and 15 others clearly low, and priya, kavya, shreya, ritu, roopa, kavitha and 9 others clearly high; mohit, ashutosh, rohan, manan and dev sit in between. Nezuko always speaks with priya.

Pressing the hotkey while Spidey talks stops it immediately (barge-in) and starts listening.

## Microphone permission

The first recording asks for microphone access. If you said no, re-enable it in System Settings, Privacy and Security, Microphone, Spidey.

In development (`npm run dev`) macOS attributes the microphone to the app that launched Electron, so the permission prompt and the entry in System Settings may say Terminal, iTerm or Visual Studio Code instead of Spidey. The installed app (`npm run app:install`) asks as Spidey.

## Latency (PRD 9.5)

In development every voice turn logs its stages, for example `[spidey voice] stt 840ms, reply 1720ms`. Targets: transcript under 2 s for a 5 s clip, reply text under 3 s, first audio under 1 s.

## Kokoro voice (free, natural, default)

Speech out defaults to Kokoro, an open 82M model that runs on this Mac. No key, no cost, and reply
text never leaves the machine. Spidey starts it in a background process after launch. The first run
downloads about 90 MB into the Spidey data folder (`kokoro/`), and until it is ready the Mac voice
covers the reply, so voice never blocks. A reply takes roughly half a second per second of speech on
Apple Silicon, and long replies start playing after the first sentence. Pick the voice in Settings.
