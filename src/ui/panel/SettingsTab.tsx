// Settings (PRD 12, P8): pet, general, nudges, learning, brain, voice, weekly goals, data.
import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import type { SettingsView } from '../../shared/contract'
import { voicePackFor } from '../../voice/pet-voice'
import { api, errorText, usePetName, useView } from '../lib/bridge'
import { PetPreview } from '../pet/PetPreview'
import { Button, Field, Section, Toggle } from './ui'

function useSaver(): {
  save: (key: string, value: string) => void
  error: string | null
  saved: string | null
} {
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const save = (key: string, value: string): void => {
    setError(null)
    api
      .call('settings.set', { key, value })
      .then(() => {
        setSaved(key)
        window.setTimeout(() => setSaved((current) => (current === key ? null : current)), 1400)
      })
      .catch((reason: unknown) => setError(errorText(reason)))
  }
  return { save, error, saved }
}

/** A text or number setting that saves on blur or Enter. */
function SettingInput({
  view,
  name,
  label,
  hint,
  saver,
  kind = 'text',
  placeholder
}: {
  view: SettingsView
  name: string
  label: string
  hint?: string
  saver: ReturnType<typeof useSaver>
  kind?: 'text' | 'number' | 'time'
  placeholder?: string
}): JSX.Element {
  const [value, setValue] = useState(view.values[name] ?? '')
  const commit = (): void => {
    if (value !== (view.values[name] ?? '')) saver.save(name, value)
  }
  return (
    <Field label={label} hint={saver.saved === name ? 'Saved' : hint}>
      <input
        value={value}
        type={kind === 'time' ? 'time' : 'text'}
        inputMode={kind === 'number' ? 'numeric' : undefined}
        className={kind === 'text' ? '' : 'narrow'}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
      />
    </Field>
  )
}

function KeyInput({
  name,
  label,
  has
}: {
  name: 'gemini' | 'groq' | 'sarvam' | 'fish'
  label: string
  has: boolean
}): JSX.Element {
  const [value, setValue] = useState('')
  const [note, setNote] = useState<string | null>(null)
  return (
    <Field label={label} hint={note ?? (has ? 'Saved in your Keychain' : 'Not set')}>
      <span className="row">
        <input
          type="password"
          value={value}
          placeholder={has ? '••••••••' : 'Paste key'}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
        />
        <Button
          kind="primary"
          disabled={value.trim() === ''}
          onClick={() =>
            void api.call('keys.save', { name, value }).then((result) => {
              setValue('')
              setNote(result.persisted ? 'Saved in your Keychain' : 'Kept for this session only')
            })
          }
        >
          Save
        </Button>
      </span>
    </Field>
  )
}

function Group({ children }: { children: ReactNode }): JSX.Element {
  return <div className="settings-group">{children}</div>
}

function Quotas({ view }: { view: SettingsView }): JSX.Element {
  const [name, setName] = useState('')
  const [target, setTarget] = useState('3')
  return (
    <>
      <ul className="quota-editor">
        {view.quotas.map((quota) => (
          <li key={quota.id}>
            <span>{quota.name}</span>
            <input
              className="narrow"
              inputMode="numeric"
              defaultValue={quota.targetPerWeek}
              aria-label={`${quota.name} per week`}
              onBlur={(event) => {
                const next = Number(event.target.value)
                if (Number.isInteger(next) && next > 0 && next !== quota.targetPerWeek)
                  void api.call('quota.save', { ...quota, targetPerWeek: next })
              }}
            />
            <small>per week</small>
            <Toggle
              checked={quota.active}
              onChange={(active) => void api.call('quota.save', { ...quota, active })}
              label="On"
            />
          </li>
        ))}
      </ul>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault()
          if (!name.trim() || !Number(target)) return
          void api
            .call('quota.save', {
              name: name.trim(),
              kind: 'custom',
              targetPerWeek: Number(target),
              active: true
            })
            .then(() => setName(''))
        }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="New weekly goal"
          aria-label="New weekly goal"
        />
        <input
          className="narrow"
          inputMode="numeric"
          value={target}
          onChange={(event) => setTarget(event.target.value.replace(/\D/g, ''))}
          aria-label="Per week"
        />
        <Button type="submit" icon="plus" title="Add" />
      </form>
    </>
  )
}

function DangerZone(): JSX.Element {
  const [typed, setTyped] = useState('')
  const [exported, setExported] = useState<string | null>(null)
  return (
    <Group>
      <div className="row">
        <Button
          icon="copy"
          onClick={() => void api.call('data.export').then((result) => setExported(result.path))}
        >
          Export data as JSON
        </Button>
        {exported ? <small className="status-line">Saved to {exported}</small> : null}
      </div>
      <Field
        label="Delete all data"
        hint="Every task, goal, topic, draft and key. Type DELETE to enable."
      >
        <span className="row">
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder="DELETE"
            aria-label="Type DELETE to confirm"
            className="narrow"
          />
          <Button
            kind="danger"
            disabled={typed !== 'DELETE'}
            onClick={() => void api.call('data.delete', { confirm: 'DELETE' })}
          >
            Delete everything
          </Button>
        </span>
      </Field>
    </Group>
  )
}

/**
 * A voice id box that saves by itself: shortly after you stop typing or paste, on Enter, when you
 * leave it, and when it goes away (switching pets, closing the panel), so nothing is ever lost.
 */
function VoiceIdInput({ value, placeholder, onSave }: { value: string; placeholder: string; onSave: (id: string) => void }): JSX.Element {
  const [text, setText] = useState(value)
  const [saved, setSaved] = useState(false)
  const last = useRef(value)
  const pending = useRef(text)
  pending.current = text
  const save = useRef(onSave)
  save.current = onSave

  const commit = useCallback((): void => {
    const id = pending.current.trim()
    if (id === last.current) return
    last.current = id
    save.current(id)
    setSaved(true)
  }, [])

  // Save 700 ms after the last keystroke or paste.
  useEffect(() => {
    if (text.trim() === last.current) return
    const timer = window.setTimeout(commit, 700)
    return () => window.clearTimeout(timer)
  }, [text, commit])
  // And whatever is still typed when the box goes away.
  useEffect(() => commit, [commit])
  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => setSaved(false), 1500)
    return () => window.clearTimeout(timer)
  }, [saved])

  return (
    <span className="voice-id">
      <input
        type="text"
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => event.key === 'Enter' && commit()}
      />
      {saved ? <span className="voice-id-saved">Saved</span> : null}
    </span>
  )
}

/** The per-pet Fish Audio voices setting (JSON); anything odd reads as no voices set. */
function readVoiceMap(json: string | undefined): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(json ?? '{}')
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function SettingsTab(): JSX.Element {
  const petName = usePetName()
  const { data: view } = useView('settings.get')
  const saver = useSaver()
  const [voiceNote, setVoiceNote] = useState<string | null>(null)
  if (!view) return <div className="loading">Loading</div>
  const v = view.values
  const fishVoices = readVoiceMap(v['fish_voices'])
  // Noir Webling shares Spidey's voice, so both edit the same entry.
  const voiceSlot = voicePackFor(v['pet'] ?? '')

  return (
    <div className="tab-scroll settings">
      {saver.error ? <p className="form-error sticky-error">{saver.error}</p> : null}

      <Section title="Pet">
        <ul className="pet-picker">
          {view.pets.map((pet) => (
            <li key={pet.id}>
              <button
                type="button"
                className={`pet-option${v['pet'] === pet.id || (!v['pet'] && pet.id === 'spidey') ? ' is-on' : ''}`}
                onClick={() => saver.save('pet', pet.id)}
                aria-pressed={v['pet'] === pet.id}
              >
                <PetPreview pet={pet} />
                <span className="pet-name">{pet.name}</span>
                <small>
                  {pet.source === 'builtin'
                    ? 'Built in'
                    : pet.source === 'codex'
                      ? 'Codex pet'
                      : 'Petdex pet'}
                </small>
              </button>
            </li>
          ))}
        </ul>
        <p className="card-note">
          Any pet in ~/.codex/pets or ~/.petdex/pets shows up here, for example after npx petdex
          install boba.
        </p>
        <Group>
          <Toggle
            checked={v['pet_roam'] !== 'off'}
            onChange={(on) => saver.save('pet_roam', on ? 'on' : 'off')}
            label="Wander along the Dock"
            hint="Now and then, only in Free mode, never while talking"
          />
          <Toggle
            checked={view.showOverFullscreen}
            onChange={(enabled) => void api.call('settings.fullscreen', { enabled })}
            label="Show over full screen apps"
          />
        </Group>
      </Section>

      <Section title="General">
        <Group>
          <Toggle
            checked={view.launchAtLogin}
            disabled={!view.launchAtLoginAvailable}
            onChange={(enabled) => void api.call('settings.loginItem', { enabled })}
            label="Open at login"
            hint={
              view.launchAtLoginAvailable
                ? 'Spidey appears on its own after you log in'
                : 'Works in the installed app (npm run app:install)'
            }
          />
          <Toggle
            checked={v['default_mode'] === 'auto'}
            onChange={(on) => saver.save('default_mode', on ? 'auto' : 'free')}
            label="Guess my mode from the time of day"
            hint="Off: you start in Free mode after every login and wake. On: Class during college hours, with a quick question when unsure."
          />
          <SettingInput
            view={view}
            saver={saver}
            name="hotkey"
            label="Talk hotkey"
            hint={`Press to talk, press again to stop. Also stops ${petName} mid sentence.`}
            placeholder="Alt+Space"
          />
          <SettingInput
            view={view}
            saver={saver}
            name="time_zone"
            label="Time zone"
            placeholder="Asia/Kolkata"
          />
        </Group>
      </Section>

      <Section title="Nudges">
        <Group>
          <div className="grid2">
            <SettingInput
              view={view}
              saver={saver}
              kind="number"
              name="idle_threshold_min"
              label="Idle before a nudge (min)"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="number"
              name="nudge_cap_per_day"
              label="Nudges per day, max"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="number"
              name="nudge_min_gap_min"
              label="Gap between nudges (min)"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="number"
              name="deep_default_min"
              label="Deep work length (min)"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="time"
              name="sleep_start"
              label="Sleep window starts"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="time"
              name="sleep_end"
              label="Sleep window ends"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="time"
              name="late_hour"
              label="After this, done means rest"
            />
          </div>
        </Group>
      </Section>

      <Section title="Learning">
        <Group>
          <div className="grid2">
            <SettingInput
              view={view}
              saver={saver}
              kind="number"
              name="fast_session_min"
              label="Session length (min)"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="number"
              name="short_video_max_min"
              label="Short video, max (min)"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="number"
              name="long_video_cap_per_week"
              label="Long videos per week"
            />
            <SettingInput
              view={view}
              saver={saver}
              kind="number"
              name="grow_weight"
              label="Feed weight"
            />
          </div>
        </Group>
      </Section>

      <Section title="Brain">
        <Group>
          <p className={`status-line${view.llm.ready ? '' : ' is-hot'}`}>
            {view.llm.ready
              ? `Using ${view.llm.provider === 'groq' ? 'Groq' : 'Gemini'}, ${view.llm.model}.`
              : 'No model yet. Spidey still works from templates, it just phrases things plainly.'}
          </p>
          <Field label="Provider">
            <select
              value={v['llm_provider'] ?? 'gemini'}
              onChange={(event) => saver.save('llm_provider', event.target.value)}
            >
              <option value="gemini">Gemini</option>
              <option value="groq">Groq</option>
            </select>
          </Field>
          <SettingInput
            view={view}
            saver={saver}
            name="llm_model"
            label="Model"
            hint="gemini-3.5-flash-lite is the fast default"
            placeholder={view.llm.model || 'gemini-3.5-flash-lite'}
          />
          <KeyInput name="gemini" label="Gemini key" has={view.keys.gemini} />
          <KeyInput name="groq" label="Groq key" has={view.keys.groq} />
        </Group>
      </Section>

      <Section title="Voice">
        <Group>
          <Field label="Speech to text">
            <select
              value={v['stt_provider'] ?? 'local_whisper'}
              onChange={(event) => saver.save('stt_provider', event.target.value)}
            >
              <option value="local_whisper">whisper.cpp on this Mac</option>
              <option value="sarvam">Sarvam (cloud, good with Hinglish)</option>
            </select>
          </Field>
          {(v['stt_provider'] ?? 'local_whisper') === 'local_whisper' ? (
            <>
              <p className="status-line">
                {view.whisperBinary
                  ? `Found ${view.whisperBinary}`
                  : 'whisper-cli not found. See docs/voice-setup.md.'}
              </p>
              <SettingInput
                view={view}
                saver={saver}
                name="whisper_model"
                label="Whisper model file"
                placeholder="Empty finds one in ~/models"
                hint={
                  view.whisperModel
                    ? `Using ${view.whisperModel}`
                    : 'No ggml-*.bin model found. See docs/voice-setup.md.'
                }
              />
            </>
          ) : null}
          <Field label="Speech out">
            <select
              value={v['tts_provider'] ?? 'kokoro'}
              onChange={(event) => saver.save('tts_provider', event.target.value)}
            >
              <option value="kokoro">Kokoro (free, natural, on this Mac)</option>
              <option value="macos_say">macOS voices (free, on this Mac)</option>
              <option value="sarvam">Sarvam Bulbul (cloud, natural Indian voices)</option>
              <option value="fish">Fish Audio (cloud, any voice id, free developer tier)</option>
              <option value="off">Off</option>
            </select>
          </Field>
          {(v['tts_provider'] ?? 'kokoro') !== 'off' ? (
            <Field label="Voice loudness">
              <select value={v['voice_loudness'] ?? 'louder'} onChange={(event) => saver.save('voice_loudness', event.target.value)}>
                <option value="normal">Normal</option>
                <option value="louder">A bit louder</option>
                <option value="loudest">Louder</option>
              </select>
            </Field>
          ) : null}
          {(v['tts_provider'] ?? 'kokoro') === 'kokoro' ? (
            <Field
              label={`${petName}'s voice`}
              hint={
                view.petKokoroVoice
                  ? `${view.pets.find((pet) => pet.id === v['pet'])?.name ?? 'This pet'} speaks with her own voice. Other pets use the voice picked here. The first reply downloads about 90 MB once, and the Mac voice covers until it is ready.`
                  : 'Runs on this Mac, no key. The first reply downloads about 90 MB once, and the Mac voice covers until it is ready.'
              }
            >
              <select
                value={v['kokoro_voice'] ?? 'af_heart'}
                onChange={(event) => saver.save('kokoro_voice', event.target.value)}
              >
                {view.kokoroVoices.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          {v['tts_provider'] === 'fish' ? (
            <>
              <KeyInput name="fish" label="Fish Audio key" has={view.keys.fish} />
              <Field
                label={`${petName}'s voice id`}
                hint={`Only for ${petName}. Switch pets in Pet above to set another one. Empty uses the default voice below.`}
              >
                <VoiceIdInput
                  key={voiceSlot}
                  value={fishVoices[voiceSlot] ?? ''}
                  placeholder="Uses the default voice"
                  onSave={(id) => saver.save('fish_voices', JSON.stringify({ ...fishVoices, [voiceSlot]: id }))}
                />
              </Field>
              <Field
                label="Default voice id"
                hint="For every pet without its own voice. The long id at the end of a voice page on fish.audio; check that voice's terms. Kokoro covers if Fish Audio fails."
              >
                <VoiceIdInput value={v['fish_voice_id'] ?? ''} placeholder="e.g. 32 character voice id" onSave={(id) => saver.save('fish_voice_id', id)} />
              </Field>
            </>
          ) : null}
          {v['stt_provider'] === 'sarvam' || v['tts_provider'] === 'sarvam' ? (
            <KeyInput name="sarvam" label="Sarvam key" has={view.keys.sarvam} />
          ) : null}
          {v['tts_provider'] === 'sarvam' ? (
            <>
              <Field label="Sarvam voice model">
                <select
                  value={v['sarvam_tts_model'] ?? 'bulbul:v3'}
                  onChange={(event) => saver.save('sarvam_tts_model', event.target.value)}
                >
                  {Object.keys(view.sarvamVoices).map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label={`${petName}'s voice`}
                hint={
                  view.petSarvamSpeaker
                    ? `${view.pets.find((pet) => pet.id === v['pet'])?.name ?? 'This pet'} speaks with her own voice, ${view.petSarvamSpeaker}. Other pets use the voice picked here.`
                    : undefined
                }
              >
                <select
                  value={v['sarvam_speaker'] ?? 'shubh'}
                  onChange={(event) => saver.save('sarvam_speaker', event.target.value)}
                >
                  {(view.sarvamVoices[v['sarvam_tts_model'] ?? 'bulbul:v3'] ?? []).map(
                    (speaker) => (
                      <option key={speaker} value={speaker}>
                        {speaker.charAt(0).toUpperCase() + speaker.slice(1)}
                      </option>
                    )
                  )}
                </select>
              </Field>
            </>
          ) : null}
          {v['tts_provider'] === 'macos_say' ? (
            <Field
              label={`${petName}'s voice`}
              hint={
                view.petVoice
                  ? `${view.pets.find((pet) => pet.id === v['pet'])?.name ?? 'This pet'} speaks with her own voice, ${view.petVoice}. Other pets use the voice picked here.`
                  : undefined
              }
            >
              <select
                value={v['tts_voice'] ?? ''}
                onChange={(event) => saver.save('tts_voice', event.target.value)}
              >
                <option value="">System default</option>
                {view.voices.map((voice) => (
                  <option key={voice.name} value={voice.name}>
                    {voice.name} ({voice.locale.replace('_', '-')})
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <SettingInput
            view={view}
            saver={saver}
            kind="number"
            name="tts_rate"
            label="Speaking rate (words per minute)"
          />
          <Toggle
            checked={v['voice_replies'] !== 'off'}
            onChange={(on) => saver.save('voice_replies', on ? 'on' : 'off')}
            label="Speak replies"
            hint="Free mode nudges, and anything you asked by voice"
          />
          <div className="row">
            <Button
              onClick={() =>
                void api.call('voice.test').then((result) => setVoiceNote(result.message))
              }
            >
              Test voice setup
            </Button>
            {voiceNote ? <small className="status-line">{voiceNote}</small> : null}
          </div>
        </Group>
      </Section>

      <Section title="Weekly goals">
        <Quotas view={view} />
      </Section>

      <Section title="Your data">
        <p className="card-note">
          Everything lives in {view.dataPath}. Only the snapshot and recent messages go to the
          model.
        </p>
        <DangerZone />
        <div className="row">
          <Button onClick={() => void api.call('onboarding.restart')}>
            Run the setup questions again
          </Button>
        </div>
      </Section>
    </div>
  )
}
