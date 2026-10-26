// Chat: talk to the pet, typed or by voice. Spidey's lines are comic balloons with an ink outline
// pointing at the pet's live avatar; yours are in the suit's blue. Replies are spoken too unless the
// speaker button is off (never in Class mode). Every word shown comes from the chat history or a
// reply; the starter chips are only prompts you can send.
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import type { ChatMessage, Mode, PetInfo, PetMoment, PetState } from '../../shared/contract'
import { api, errorText, useEvent } from '../lib/bridge'
import { PixelIcon } from '../lib/PixelIcon'
import { PetPreview } from '../pet/PetPreview'
import { animFor } from '../pet/sheet'
import { timeLabel } from './ui'

/** Things to say, not things Spidey claims. "Add a task" only fills the box, so you finish it. */
const STARTERS: { label: string; send?: string; fill?: string }[] = [
  { label: 'What should I do now?', send: 'What should I do now?' },
  { label: 'Status today', send: 'status today' },
  { label: 'I have 30 minutes', send: 'I have 30 minutes' },
  { label: 'Something to learn', send: 'something to learn' },
  { label: 'Add a task', fill: 'add task ' }
]

const STATUS: Partial<Record<PetState, string>> = {
  listening: 'Listening…',
  thinking: 'Thinking…',
  talking: 'Talking',
  celebrating: 'Nice one!',
  sleeping: 'Resting'
}

type Group = { role: ChatMessage['role']; items: ChatMessage[]; day: string | null }

function dayLabel(iso: string | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Consecutive lines from the same side become one group; a new day starts a new group. */
function group(messages: ChatMessage[]): Group[] {
  const groups: Group[] = []
  let lastDay: string | null = null
  for (const message of messages) {
    const day = dayLabel(message.ts)
    const newDay = day !== null && day !== lastDay
    if (day !== null) lastDay = day
    const last = groups[groups.length - 1]
    if (last && last.role === message.role && !newDay) last.items.push(message)
    else groups.push({ role: message.role, items: [message], day: newDay ? day : null })
  }
  return groups
}

export function ChatTab({ pet, mode }: { pet: PetInfo | null; mode: Mode }): JSX.Element {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loaded, setLoaded] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ text: string; error: string } | null>(null)
  const [petState, setPetState] = useState<PetState>('idle')
  const [holding, setHolding] = useState(false)
  const [voiceOn, setVoiceOn] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)

  useEffect(() => {
    void api.call('chat.history').then((history) => {
      setMessages(history)
      setLoaded(true)
    })
    void api.call('settings.get').then((view) => setVoiceOn((view.values['chat_voice'] ?? 'on') === 'on'))
    box.current?.focus()
  }, [])
  useEvent('chat.append', (message) => setMessages((current) => [...current, message].slice(-80)))
  useEvent('pet.state', setPetState)
  // The header face copies the pet's one-off moments (wave, failed, jump) for a couple of seconds.
  const [moment, setMoment] = useState<PetMoment | null>(null)
  useEvent('pet.moment', setMoment)
  useEffect(() => {
    if (!moment) return
    const id = window.setTimeout(() => setMoment(null), 2600)
    return () => window.clearTimeout(id)
  }, [moment])

  // Follow new lines only while you are reading the bottom; scrolling up to reread stays put.
  useLayoutEffect(() => {
    const el = list.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages, busy, failed])

  // The box grows with what you type, up to four lines.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 92)}px`
  }, [draft])

  async function send(text: string): Promise<void> {
    const clean = text.trim()
    if (clean === '' || busy) return
    setDraft('')
    setFailed(null)
    setBusy(true)
    stick.current = true
    try {
      await api.call('chat.send', { text: clean })
    } catch (reason) {
      setFailed({ text: clean, error: errorText(reason) })
    } finally {
      setBusy(false)
      box.current?.focus()
    }
  }

  const [confirmClear, setConfirmClear] = useState(false)
  async function clearChat(): Promise<void> {
    setConfirmClear(false)
    await api.call('chat.clear')
    setMessages([])
    setFailed(null)
    box.current?.focus()
  }

  function toggleVoice(): void {
    const next = !voiceOn
    setVoiceOn(next)
    void api.call('settings.set', { key: 'chat_voice', value: next ? 'on' : 'off' })
  }

  const hold = (down: boolean): void => {
    setHolding(down)
    void api.call('voice.hold', { down })
  }

  const name = pet?.name ?? 'Spidey'
  const quietMode = mode === 'class'
  const live = STATUS[petState] ?? (busy ? 'Thinking…' : null)
  const headline = live ?? 'Ready to chat'
  const voiceLine = !voiceOn ? 'Replies in text' : quietMode ? 'Replies in text in Class mode' : 'Replies out loud'
  const listening = holding || petState === 'listening'
  const groups = group(messages)

  return (
    <div className="cx">
      <header className="cx-head">
        <span className={`cx-face${live ? ' is-live' : ''}`}>{pet ? <PetPreview pet={pet} size={40} animate state={moment ?? animFor(petState, null)} /> : null}</span>
        <span className="cx-who">
          <span className="cx-name" aria-live="polite">
            <span className={`cx-light${live ? ' is-on' : ''}`} aria-hidden="true" />
            {headline}
          </span>
          <span className="cx-status">{voiceLine}</span>
        </span>
        {confirmClear ? (
          <span className="cx-confirm" role="group" aria-label="Clear the chat?">
            <span>Clear chat?</span>
            <button type="button" className="cx-confirm-yes" onClick={() => void clearChat()}>
              Clear
            </button>
            <button type="button" className="cx-confirm-no" onClick={() => setConfirmClear(false)}>
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="cx-clear"
            onClick={() => setConfirmClear(true)}
            disabled={messages.length === 0}
            title="Clear the chat. Your tasks and settings stay."
            aria-label="Clear chat"
          >
            <PixelIcon name="trash" scale={2} />
          </button>
        )}
        <button
          type="button"
          className={`cx-speaker${voiceOn ? ' is-on' : ''}`}
          onClick={toggleVoice}
          aria-pressed={voiceOn}
          title={voiceOn ? 'Replies are read out loud. Click for text only.' : 'Replies are text only. Click to hear them.'}
          aria-label="Read replies out loud"
        >
          <PixelIcon name={voiceOn ? 'speaker' : 'mute'} scale={2} />
        </button>
      </header>

      <div
        className="cx-list"
        ref={list}
        onScroll={(event) => {
          const el = event.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {loaded && messages.length === 0 ? (
          <div className="cx-empty">
            {pet ? <PetPreview pet={pet} size={96} animate state="waving" /> : null}
            <p className="cx-empty-title">Hey, I'm {name}.</p>
            <p className="cx-empty-text">Ask what's next, add a task, or hold the mic and just talk.</p>
          </div>
        ) : null}

        {groups.map((entry, index) => (
          <div key={index} className="cx-block">
            {entry.day ? (
              <p className="cx-day">
                <span>{entry.day}</span>
              </p>
            ) : null}
            <div className={`cx-group cx-${entry.role}`}>
              {entry.role === 'spidey' ? <span className="cx-avatar">{pet ? <PetPreview pet={pet} size={28} /> : null}</span> : null}
              <div className="cx-stack">
                {entry.items.map((message, position) => (
                  <div key={position} className={`cx-balloon${position === entry.items.length - 1 ? ' has-tail' : ''}`}>
                    <p>{message.text}</p>
                  </div>
                ))}
                {(() => {
                  const last = entry.items[entry.items.length - 1]
                  const time = timeLabel(last.ts ?? null)
                  if (!time && !last.voice) return null
                  return (
                    <span className="cx-meta">
                      {last.voice ? <PixelIcon name="mic" scale={1} label="Said out loud" /> : null}
                      {time}
                    </span>
                  )
                })()}
              </div>
            </div>
          </div>
        ))}

        {busy ? (
          <div className="cx-group cx-spidey">
            <span className="cx-avatar">{pet ? <PetPreview pet={pet} size={28} /> : null}</span>
            <div className="cx-balloon has-tail" aria-label={`${name} is thinking`}>
              <p className="cx-typing">
                <i />
                <i />
                <i />
              </p>
            </div>
          </div>
        ) : null}

        {failed ? (
          <div className="cx-failed" role="alert">
            <PixelIcon name="warn" scale={1} />
            <span>Not sent: {failed.error}</span>
            <button type="button" onClick={() => void send(failed.text)}>
              Retry
            </button>
          </div>
        ) : null}
      </div>

      {draft === '' && !busy ? (
        <div
          className="cx-starters"
          aria-label="Things to ask"
          onWheel={(event) => {
            // A mouse wheel only scrolls up and down; turn that into sideways scrolling here.
            if (event.deltaY !== 0) event.currentTarget.scrollLeft += event.deltaY
          }}
        >
          {STARTERS.map((starter) => (
            <button
              key={starter.label}
              type="button"
              className="cx-chip"
              onClick={() => {
                if (starter.send) void send(starter.send)
                else {
                  setDraft(starter.fill ?? '')
                  box.current?.focus()
                }
              }}
            >
              {starter.label}
            </button>
          ))}
        </div>
      ) : null}

      <form
        className="cx-composer"
        onSubmit={(event) => {
          event.preventDefault()
          void send(draft)
        }}
      >
        <button
          type="button"
          className={`cx-mic${listening ? ' is-on' : ''}`}
          aria-label="Hold to talk"
          title="Hold to talk, or press Option+Space"
          onPointerDown={() => hold(true)}
          onPointerUp={() => hold(false)}
          onPointerLeave={() => holding && hold(false)}
        >
          <PixelIcon name="mic" scale={2} />
        </button>
        <textarea
          ref={box}
          rows={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void send(draft)
            }
          }}
          placeholder={listening ? 'Listening…' : `Message ${name}`}
          aria-label={`Message ${name}`}
        />
        <button type="submit" className="cx-send" disabled={busy || draft.trim() === ''} aria-label="Send">
          <PixelIcon name="send" scale={2} />
        </button>
      </form>
    </div>
  )
}
