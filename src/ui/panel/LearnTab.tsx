// Learn (PRD 10): topics first, with fast-learn plans; optional tracks with an editable import
// preview; the Grow feed; the Chill list. One-tap Done and Skip everywhere (PRD 10.4).
import { useEffect, useState, type JSX } from 'react'
import type { FastPlan, LearnFormat, LearnView, PendingTrackView, TopicCard, TopicLevel, TrackCard, TrackKind } from '../../shared/contract'
import { api, errorText, useView } from '../lib/bridge'
import { Button, Empty, Field, Meter, minutesLabel, PetName, QuickAdd, Section, Segmented, Toggle } from './ui'

type Sub = 'topics' | 'tracks' | 'feed' | 'chill'

const LEVELS: { value: TopicLevel; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'basics', label: 'Basics' },
  { value: 'building', label: 'Building' },
  { value: 'comfortable', label: 'Comfortable' }
]
const FORMATS: { value: LearnFormat; label: string }[] = [
  { value: 'claude_session', label: 'Claude' },
  { value: 'build', label: 'Build' },
  { value: 'short_video', label: 'Short video' },
  { value: 'notebooklm', label: 'NotebookLM' },
  { value: 'read', label: 'Read' }
]

function PlanSheet({ topic, onClose }: { topic: TopicCard; onClose: () => void }): JSX.Element {
  const [plan, setPlan] = useState<FastPlan | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = (format?: LearnFormat): void => {
    setCopied(false)
    api
      .call('topic.plan', { id: topic.id, ...(format ? { format } : {}) })
      .then(setPlan)
      .catch((reason: unknown) => setError(errorText(reason)))
  }
  useEffect(() => load(), [topic.id])

  if (error) return <p className="form-error">{error}</p>
  if (!plan) return <div className="loading">Planning</div>
  return (
    <div className="plan-sheet">
      <div className="chips" role="radiogroup" aria-label="Format">
        {FORMATS.map((format) => (
          <button key={format.value} type="button" role="radio" aria-checked={plan.format === format.value} className={`chip${plan.format === format.value ? ' is-on' : ''}`} onClick={() => load(format.value)}>
            {format.label}
          </button>
        ))}
      </div>
      <p className="plan-line">
        {plan.reason} About {minutesLabel(plan.estMinutes)}.
      </p>
      {plan.prompt ? <pre className="prompt">{plan.prompt}</pre> : null}
      <div className="row">
        <Button kind="primary" icon="play" onClick={() => void api.call('topic.start', { id: topic.id, format: plan.format }).then(onClose)}>
          Start {minutesLabel(plan.estMinutes)}
        </Button>
        {plan.prompt ? (
          <Button
            icon="copy"
            onClick={() => {
              void api.call('clipboard.write', { text: plan.prompt ?? '' })
              setCopied(true)
            }}
          >
            {copied ? 'Copied' : 'Copy prompt'}
          </Button>
        ) : null}
        {plan.link ? (
          <Button icon="link" onClick={() => void api.call('shell.open', { url: plan.link ?? '' })}>
            {plan.format === 'short_video' ? 'Open search' : 'Open'}
          </Button>
        ) : null}
        <Button kind="quiet" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  )
}

function Topics({ view }: { view: LearnView }): JSX.Element {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <>
      <QuickAdd placeholder="A topic to learn, like MCP or evals" onSubmit={async (name) => void (await api.call('topic.add', { name }))} />
      {view.topics.length === 0 ? <Empty>No topics yet. Add one above, or say “I want to learn MCP”. <PetName /> never picks topics for you.</Empty> : null}
      <ul className="cards">
        {view.topics.map((topic) => (
          <li key={topic.id} className={`card${topic.active ? '' : ' is-paused'}`}>
            <div className="card-head">
              <h3>{topic.name}</h3>
              <span className="card-meta">{topic.sessionsDone === 0 ? 'not started' : `${topic.sessionsDone} session${topic.sessionsDone === 1 ? '' : 's'}`}</span>
            </div>
            <Segmented label={`${topic.name} level`} value={topic.level} options={LEVELS} onChange={(level) => void api.call('topic.update', { id: topic.id, level })} />
            {topic.lastOutput ? <p className="card-note">Last time: {topic.lastOutput}</p> : null}
            {open === topic.id ? (
              <PlanSheet topic={topic} onClose={() => setOpen(null)} />
            ) : (
              <div className="row">
                <Button kind="primary" icon="bolt" onClick={() => setOpen(topic.id)}>
                  Learn it fast
                </Button>
                <Button kind="quiet" onClick={() => void api.call('topic.update', { id: topic.id, active: !topic.active })}>
                  {topic.active ? 'Pause' : 'Resume'}
                </Button>
                <Button kind="quiet" icon="trash" title={`Delete ${topic.name}`} onClick={() => void api.call('topic.delete', { id: topic.id })} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

function PendingEditor({ pending }: { pending: PendingTrackView }): JSX.Element {
  const [name, setName] = useState(pending.name)
  const [text, setText] = useState(pending.text)
  const [target, setTarget] = useState('')
  const [gate, setGate] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const items = text.split('\n').filter((line) => line.trim() !== '' && !line.trim().startsWith('#')).length

  return (
    <div className="card pending">
      <div className="card-head">
        <h3>Check before saving</h3>
        <span className="card-meta">{items} items</span>
      </div>
      <p className="card-note">Edit freely: one item per line, “# Module” lines group them. Nothing is saved until you press Save.</p>
      <Field label="Name">
        <input value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <textarea className="preview-text" value={text} onChange={(event) => setText(event.target.value)} rows={10} spellCheck={false} aria-label="Track items" />
      <div className="row">
        <Field label="Per week" hint="Empty means no pace tracking">
          <input inputMode="numeric" value={target} onChange={(event) => setTarget(event.target.value.replace(/\D/g, ''))} placeholder="none" className="narrow" />
        </Field>
        <Toggle checked={gate} onChange={setGate} label="Build gate" hint="Modules finish only with their project" />
      </div>
      {error ? <p className="form-error">{error}</p> : null}
      <div className="row">
        <Button
          kind="primary"
          onClick={() =>
            void api
              .call('track.save', { name, kind: pending.kind, text, targetPerWeek: target ? Number(target) : null, requireProject: gate })
              .catch((reason: unknown) => setError(errorText(reason)))
          }
        >
          Save track
        </Button>
        <Button kind="quiet" onClick={() => void api.call('track.discard')}>
          Discard
        </Button>
      </div>
    </div>
  )
}

function AddTrack(): JSX.Element {
  const [input, setInput] = useState('')
  const [kind, setKind] = useState<TrackKind>('course')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function preview(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await api.call('track.preview', { input, kind: /^https?:/.test(input.trim()) && /youtube|youtu\.be/.test(input) ? 'playlist' : kind })
      setInput('')
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="card">
      <div className="card-head">
        <h3>Add a course, roadmap or playlist</h3>
      </div>
      <textarea value={input} onChange={(event) => setInput(event.target.value)} rows={3} placeholder="Paste a playlist link, a roadmap page, or one item per line" aria-label="Track source" />
      <div className="row">
        <select value={kind} onChange={(event) => setKind(event.target.value as TrackKind)} aria-label="Kind">
          <option value="course">Course</option>
          <option value="roadmap">Roadmap</option>
          <option value="playlist">Playlist</option>
          <option value="custom">Custom</option>
        </select>
        <Button kind="primary" disabled={busy || input.trim() === ''} onClick={() => void preview()}>
          {busy ? 'Reading' : 'Preview'}
        </Button>
      </div>
      {error ? <p className="form-error">{error}</p> : null}
    </div>
  )
}

function TrackItem({ track }: { track: TrackCard }): JSX.Element {
  const [minutes, setMinutes] = useState('')
  return (
    <li className={`card${track.active ? '' : ' is-paused'}`}>
      <div className="card-head">
        <h3>{track.name}</h3>
        <span className="card-meta">
          {track.done} of {track.total}
        </span>
      </div>
      <Meter value={track.done} max={track.total} />
      {track.targetPerWeek ? (
        <p className="card-note">
          {track.doneThisWeek} of {track.targetPerWeek} this week
        </p>
      ) : null}
      {track.next ? (
        <div className="next-item">
          <span className="next-title">
            {track.next.module ? <small>{track.next.module}</small> : null}
            {track.next.title}
          </span>
          <span className="row">
            {track.next.url ? <Button kind="quiet" icon="link" title="Open" onClick={() => void api.call('shell.open', { url: track.next?.url ?? '' })} /> : null}
            <Button onClick={() => void api.call('item.done', { id: track.next?.id ?? 0 })}>Done</Button>
            <Button kind="quiet" onClick={() => void api.call('item.skip', { id: track.next?.id ?? 0 })}>
              Skip
            </Button>
          </span>
        </div>
      ) : (
        <p className="card-note">All done here.</p>
      )}
      <div className="row">
        <Button kind="quiet" onClick={() => void api.call('track.update', { id: track.id, active: !track.active })}>
          {track.active ? 'Pause' : 'Resume'}
        </Button>
        <label className="inline-field">
          per week
          <input
            className="narrow"
            inputMode="numeric"
            placeholder={track.targetPerWeek ? String(track.targetPerWeek) : 'none'}
            value={minutes}
            onChange={(event) => setMinutes(event.target.value.replace(/\D/g, ''))}
            onBlur={() => {
              if (minutes === '') return
              void api.call('track.update', { id: track.id, targetPerWeek: Number(minutes) || null })
              setMinutes('')
            }}
          />
        </label>
        <Toggle checked={track.requireProject} onChange={(value) => void api.call('track.update', { id: track.id, requireProject: value })} label="Build gate" />
        <Button kind="quiet" icon="trash" title={`Delete ${track.name}`} onClick={() => void api.call('track.delete', { id: track.id })} />
      </div>
    </li>
  )
}

function Tracks({ view }: { view: LearnView }): JSX.Element {
  return (
    <>
      {view.pending ? <PendingEditor key={view.pending.text} pending={view.pending} /> : <AddTrack />}
      {view.tracks.length === 0 && !view.pending ? <Empty>Tracks are optional. Add one only if you are working through something.</Empty> : null}
      <ul className="cards">
        {view.tracks.map((track) => (
          <TrackItem key={track.id} track={track} />
        ))}
      </ul>
    </>
  )
}

function Feed({ view }: { view: LearnView }): JSX.Element {
  const [status, setStatus] = useState<string | null>(null)
  const [fixing, setFixing] = useState<number | null>(null)
  const [minutes, setMinutes] = useState('')
  return (
    <>
      <QuickAdd
        placeholder="@channel, a playlist link, or a podcast RSS link"
        button="Follow"
        onSubmit={async (input) => {
          const result = await api.call('source.add', { input, bucket: 'grow' })
          setStatus(result.error ? `Added ${result.name}, but the first fetch failed: ${result.error}` : `Following ${result.name}, ${result.added} new.`)
        }}
      />
      {status ? <p className="status-line">{status}</p> : null}
      <Section
        title="Following"
        aside={
          view.sources.length > 0 ? (
            <Button
              kind="quiet"
              icon="refresh"
              onClick={() =>
                void api.call('source.refresh').then((result) => setStatus(result.errors.length > 0 ? `${result.added} new. ${result.errors[0]}` : `${result.added} new.`))
              }
            >
              Check now
            </Button>
          ) : undefined
        }
      >
        {view.sources.length === 0 ? <Empty>Nothing followed yet.</Empty> : null}
        <ul className="sources">
          {view.sources.map((source) => (
            <li key={source.id}>
              <span>{source.name}</span>
              <small>{source.queued} queued</small>
              <Button kind="quiet" icon="trash" title={`Unfollow ${source.name}`} onClick={() => void api.call('source.delete', { id: source.id })} />
            </li>
          ))}
        </ul>
      </Section>
      <Section title="New in your feed" aside={<small className="count">{view.longVideosThisWeek} of {view.longVideoCap} long videos this week</small>}>
        {view.grow.length === 0 ? <Empty>No new items.</Empty> : null}
        <ul className="feed">
          {view.grow.map((item) => (
            <li key={item.id}>
              <button type="button" className="feed-title" onClick={() => item.url && void api.call('shell.open', { url: item.url })}>
                {item.title}
              </button>
              <span className="feed-meta">
                {item.source ? <span>{item.source}</span> : null}
                {fixing === item.id ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (minutes) void api.call('item.minutes', { id: item.id, minutes: Number(minutes) })
                      setFixing(null)
                      setMinutes('')
                    }}
                  >
                    <input className="narrow" autoFocus inputMode="numeric" value={minutes} onChange={(event) => setMinutes(event.target.value.replace(/\D/g, ''))} aria-label="Minutes" placeholder="min" />
                  </form>
                ) : (
                  <button type="button" className={`linkish${item.long ? ' is-hot' : ''}`} onClick={() => setFixing(item.id)} title="Correct the length">
                    {minutesLabel(item.estMinutes) ?? 'set length'}
                    {item.long ? ', long' : ''}
                  </button>
                )}
              </span>
              <span className="row">
                <Button onClick={() => void api.call('item.done', { id: item.id })}>Done</Button>
                <Button kind="quiet" onClick={() => void api.call('item.skip', { id: item.id })}>
                  Skip
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}

function Chill({ view }: { view: LearnView }): JSX.Element {
  const next = { queued: 'watching', watching: 'done', done: 'queued' } as const
  return (
    <>
      <QuickAdd placeholder="A series to watch, or add (movie)" onSubmit={async (text) => void (await api.call('watch.add', { title: text.replace(/\((movie|film)\)/i, '').trim(), kind: /\((movie|film)\)/i.test(text) ? 'movie' : 'series' }))} />
      <p className="card-note">
        <PetName /> only suggests these once the day is done.
      </p>
      {view.watchlist.length === 0 ? <Empty>Watchlist is empty.</Empty> : null}
      <ul className="sources">
        {view.watchlist.map((item) => (
          <li key={item.id} className={item.status === 'done' ? 'is-done' : ''}>
            <span>{item.title}</span>
            <button type="button" className="chip" onClick={() => void api.call('watch.update', { id: item.id, status: next[item.status] })} title="Change status">
              {item.status}
            </button>
            <Button kind="quiet" icon="trash" title={`Remove ${item.title}`} onClick={() => void api.call('watch.delete', { id: item.id })} />
          </li>
        ))}
      </ul>
    </>
  )
}

export function LearnTab(): JSX.Element {
  const { data } = useView('learn.get')
  const [sub, setSub] = useState<Sub>('topics')
  useEffect(() => {
    if (data?.pending) setSub('tracks')
  }, [data?.pending])
  if (!data) return <div className="loading">Loading</div>
  return (
    <div className="tab-scroll">
      <Segmented
        label="Learning sources"
        value={sub}
        onChange={setSub}
        options={[
          { value: 'topics', label: `Topics ${data.topics.length || ''}`.trim() },
          { value: 'tracks', label: `Tracks ${data.tracks.length || ''}`.trim() },
          { value: 'feed', label: `Feed ${data.grow.length || ''}`.trim() },
          { value: 'chill', label: 'Chill' }
        ]}
      />
      {sub === 'topics' ? <Topics view={data} /> : null}
      {sub === 'tracks' ? <Tracks view={data} /> : null}
      {sub === 'feed' ? <Feed view={data} /> : null}
      {sub === 'chill' ? <Chill view={data} /> : null}
    </div>
  )
}
