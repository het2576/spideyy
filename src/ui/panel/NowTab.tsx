// Now: the one next action (decided by code, PRD 6.3), today's numbers, what comes after it, and
// the ways into Plan (to add a task) and Chat. "I have 30 minutes" lives in chat and the tray menu.
import type { JSX } from 'react'
import type { NowView, Suggestion } from '../../shared/contract'
import { api, usePetName, useView } from '../lib/bridge'
import { PixelIcon } from '../lib/PixelIcon'
import { Button, minutesLabel, timeLabel } from './ui'

const KIND_LABEL: Record<Suggestion['kind'], string> = {
  task: 'Next up',
  project: 'Project',
  learn_topic: 'If you want to learn',
  learn_track: 'From your track',
  learn_grow: 'New in your feed',
  quota: 'Weekly goal',
  chill: 'Day done',
  rest: 'Rest',
  quiet: 'Quiet'
}

function titleOf(suggestion: Suggestion): string {
  if (suggestion.kind === 'rest' || suggestion.kind === 'quiet') return suggestion.kind === 'rest' ? 'Rest is a valid answer.' : 'Staying quiet.'
  return suggestion.title
}

function detailOf(suggestion: Suggestion): string {
  const reason = suggestion.reason.charAt(0).toUpperCase() + suggestion.reason.slice(1)
  const minutes = 'estMinutes' in suggestion ? minutesLabel(suggestion.estMinutes) : null
  return minutes ? `${reason}. About ${minutes}.` : `${reason}.`
}

function SuggestionCard({ view }: { view: NowView }): JSX.Element {
  const { suggestion } = view
  const act = (action: 'start' | 'not_now' | 'wrong' | 'done' | 'skip'): void => void api.call('suggestion.act', { action })
  const actionable = suggestion.kind !== 'rest' && suggestion.kind !== 'quiet'
  const learnable = suggestion.kind === 'learn_track' || suggestion.kind === 'learn_grow'

  return (
    <article className={`hero kind-${suggestion.kind}`} aria-live="polite">
      <p className="hero-kicker">{KIND_LABEL[suggestion.kind]}</p>
      <h1 className="hero-title">{titleOf(suggestion)}</h1>
      <p className="hero-detail">{detailOf(suggestion)}</p>
      {actionable ? (
        <div className="hero-actions">
          <Button kind="primary" icon="play" onClick={() => act('start')}>
            {suggestion.kind === 'chill' ? 'Watch it' : 'Start'}
          </Button>
          {learnable ? <Button onClick={() => act('done')}>Done</Button> : null}
          {learnable ? <Button onClick={() => act('skip')}>Skip</Button> : null}
          <span className="hero-quiet">
            <button type="button" className="qbtn" onClick={() => act('not_now')}>
              Not now
            </button>
            <button type="button" className="qbtn" onClick={() => act('wrong')}>
              Wrong
            </button>
          </span>
        </div>
      ) : null}
    </article>
  )
}

/** Only while nudges are snoozed: when they come back, and a way to resume now. */
function SnoozeLine({ view }: { view: NowView }): JSX.Element | null {
  if (!view.snoozeUntil) return null
  return (
    <p className="snooze-line">
      Nudges are quiet until {timeLabel(view.snoozeUntil)}.
      <button type="button" className="qbtn" onClick={() => void api.call('nudges.snooze', { minutes: null })}>
        Resume now
      </button>
    </p>
  )
}

/** What comes after the hero card, in the order Spidey will suggest it. Adding lives in Plan. */
function UpNext({ view, onAdd }: { view: NowView; onAdd: () => void }): JSX.Element {
  return (
    <section className="upnext" aria-label="Up next">
      <h2 className="upnext-title">Up next</h2>
      {view.upNext.length > 0 ? (
        <ul className="upnext-list">
          {view.upNext.map((task) => (
            <li key={task.id} className="upnext-item">
              <button type="button" className="check" role="checkbox" aria-checked={false} aria-label={`Mark ${task.title} done`} onClick={() => void api.call('task.complete', { id: task.id })} />
              <span className="upnext-name">{task.title}</span>
              {task.dueLabel ? <span className={`upnext-due${task.overdue ? ' is-hot' : ''}`}>{task.dueLabel}</span> : task.priority === 1 ? <span className="upnext-due is-hot">★</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="upnext-empty">Nothing else on your list.</p>
      )}
      <button type="button" className="upnext-add" onClick={onAdd}>
        + Add a task
      </button>
    </section>
  )
}

function Today({ view }: { view: NowView }): JSX.Element {
  const { doneToday, urgent } = view
  const learning = doneToday.learningItems
  return (
    <dl className="today">
      <div>
        <dt>Done today</dt>
        <dd>{doneToday.tasks + learning}</dd>
      </div>
      <div>
        <dt>Streak</dt>
        <dd>{view.streak === 1 ? '1 day' : `${view.streak} days`}</dd>
      </div>
      <div>
        <dt>Due soon</dt>
        <dd className={urgent.overdue > 0 ? 'is-hot' : ''}>{urgent.overdue + urgent.dueSoon}</dd>
      </div>
      <div>
        <dt>Logged</dt>
        <dd>{minutesLabel(doneToday.minutesLogged) ?? '0 min'}</dd>
      </div>
      {view.quotaBehind ? (
        <div className="today-quota">
          <dt>{view.quotaBehind.name}</dt>
          <dd>
            {view.quotaBehind.done} of {view.quotaBehind.target}
          </dd>
        </div>
      ) : null}
    </dl>
  )
}

/** The chat has its own tab now; this is the way in from Now. */
function AskRow({ onChat, llmReady }: { onChat: () => void; llmReady: boolean }): JSX.Element {
  const name = usePetName()
  return (
    <button type="button" className="ask-row" onClick={onChat}>
      <PixelIcon name="chat" scale={2} />
      <span className="ask-text">
        <span className="ask-title">Talk to {name}</span>
        <span className="ask-sub">{llmReady ? 'Type or hold the mic. Add tasks, ask what is next.' : 'No model key yet, so I answer from your own data.'}</span>
      </span>
    </button>
  )
}

export function NowTab({ onChat, onPlan }: { onChat: () => void; onPlan: () => void }): JSX.Element {
  const { data } = useView('now.get')
  if (!data) return <div className="loading">Loading</div>
  return (
    <div className="now">
      <SuggestionCard view={data} />
      <SnoozeLine view={data} />
      <Today view={data} />
      <UpNext view={data} onAdd={onPlan} />
      <AskRow onChat={onChat} llmReady={data.llm.ready} />
    </div>
  )
}
