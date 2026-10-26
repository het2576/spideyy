// Plan: tasks by urgency, weekly quotas, goals. Adding stays one text box; the When buttons and
// the Important toggle show up only once you type, and the same small row edits a task when you
// click it. Typed words like "by tonight" still work (parsed in code).
import { useRef, useState, type FormEvent, type JSX, type ReactNode } from 'react'
import type { PlanView, TaskRow } from '../../shared/contract'
import { api, errorText, usePetName, useView } from '../lib/bridge'
import { PixelIcon } from '../lib/PixelIcon'
import { Button, Empty, Meter, QuickAdd, Section, minutesLabel } from './ui'

const KIND_LABEL: Record<string, string> = { task: '', project: 'Project', career: 'Career', learn: 'Learn', other: 'Other' }

/** YYYY-MM-DD for today in this Mac's clock, the earliest day the date picker offers. */
function todayIso(): string {
  return new Date().toLocaleDateString('en-CA')
}

/** A deadline as the button it matches: 'today', 'tomorrow', its YYYY-MM-DD date, or null. */
function choiceFor(dueAt: string | null): string | null {
  if (!dueAt) return null
  const day = new Date(dueAt).toLocaleDateString('en-CA')
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (day === todayIso()) return 'today'
  if (day === tomorrow.toLocaleDateString('en-CA')) return 'tomorrow'
  return day
}

function shortDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
}

/**
 * The one small row of choices: when it is due, and whether it is important. `when` is 'today',
 * 'tomorrow', a YYYY-MM-DD date, or null for no deadline. Tapping the chosen button again clears it.
 */
function WhenRow({
  when,
  important,
  onWhen,
  onImportant
}: {
  when: string | null
  important: boolean
  onWhen: (next: string | null) => void
  onImportant: (next: boolean) => void
}): JSX.Element {
  const picker = useRef<HTMLInputElement>(null)
  const picked = when !== null && when !== 'today' && when !== 'tomorrow' ? when : null
  const choose = (value: string): void => onWhen(when === value ? null : value)
  return (
    <div className="when-row" role="group" aria-label="When and how important">
      <button type="button" className={`chip${when === 'today' ? ' is-on' : ''}`} aria-pressed={when === 'today'} onClick={() => choose('today')}>
        Today
      </button>
      <button type="button" className={`chip${when === 'tomorrow' ? ' is-on' : ''}`} aria-pressed={when === 'tomorrow'} onClick={() => choose('tomorrow')}>
        Tomorrow
      </button>
      <button
        type="button"
        className={`chip${picked ? ' is-on' : ''}`}
        aria-pressed={picked !== null}
        onClick={() => (picked ? onWhen(null) : picker.current?.showPicker())}
      >
        {picked ? shortDate(picked) : 'Pick date'}
      </button>
      <input
        ref={picker}
        type="date"
        className="when-picker"
        min={todayIso()}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => event.target.value && onWhen(event.target.value)}
      />
      <span className="when-spacer" />
      <button type="button" className={`chip chip-star${important ? ' is-on' : ''}`} aria-pressed={important} onClick={() => onImportant(!important)}>
        ★ Important
      </button>
    </div>
  )
}

/** Add a task: type it, and only then do the When buttons appear. Enter adds it. */
function TaskAdd(): JSX.Element {
  const [text, setText] = useState('')
  const [when, setWhen] = useState<string | null>(null)
  const [important, setImportant] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    const title = text.trim()
    if (title === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      await api.call('task.add', { title, ...(when ? { when } : {}), ...(important ? { priority: 1 } : {}) })
      setText('')
      setWhen(null)
      setImportant(false)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="task-add" onSubmit={(event) => void submit(event)}>
      <div className="quickadd">
        <input autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder="Add a task" aria-label="Add a task" />
        <Button type="submit" kind="primary" icon="plus" disabled={busy || text.trim() === ''}>
          {busy ? '...' : 'Add'}
        </Button>
      </div>
      {text.trim() !== '' ? <WhenRow when={when} important={important} onWhen={setWhen} onImportant={setImportant} /> : null}
      {error ? <p className="form-error">{error}</p> : null}
    </form>
  )
}

function TaskItem({ task }: { task: TaskRow }): JSX.Element {
  const [confirm, setConfirm] = useState(false)
  const [editing, setEditing] = useState(false)
  // The row shows the current deadline as chosen (Today, Tomorrow or its date), so tapping it clears it.
  const [when, setWhen] = useState<string | null>(() => choiceFor(task.dueAt))
  const [error, setError] = useState<string | null>(null)
  const run = (promise: Promise<unknown>): void => {
    promise.catch((reason: unknown) => setError(errorText(reason)))
  }
  const done = task.status === 'done'
  return (
    <li className={`task${done ? ' is-done' : ''}${task.overdue && !done ? ' is-overdue' : ''}`}>
      <button
        type="button"
        className="check"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `${task.title} is done` : `Mark ${task.title} done`}
        disabled={done}
        onClick={() => run(api.call('task.complete', { id: task.id }))}
      >
        {done ? <PixelIcon name="check" scale={1} /> : null}
      </button>
      <div className="task-main">
        <button
          type="button"
          className="task-title"
          disabled={done}
          aria-expanded={editing}
          title={done ? undefined : 'Change when it is due or mark it important'}
          onClick={() => setEditing((open) => !open)}
        >
          {task.title}
        </button>
        <span className="task-meta">
          {task.dueLabel ? <span className={task.overdue ? 'is-hot' : ''}>{task.dueLabel}</span> : null}
          {KIND_LABEL[task.kind] ? <span>{KIND_LABEL[task.kind]}</span> : null}
          {task.estMinutes ? <span>{minutesLabel(task.estMinutes)}</span> : null}
          {task.priority === 1 ? <span className="is-hot">★ Important</span> : null}
        </span>
        {editing && !done ? (
          <WhenRow
            when={when}
            important={task.priority === 1}
            onWhen={(next) => {
              setWhen(next)
              run(api.call('task.update', { id: task.id, when: next }))
            }}
            onImportant={(next) => run(api.call('task.update', { id: task.id, priority: next ? 1 : 2 }))}
          />
        ) : null}
        {error ? <span className="form-error">{error}</span> : null}
      </div>
      {!done ? (
        <span className="task-actions">
          {task.status !== 'doing' ? <Button kind="quiet" icon="play" title="Start" onClick={() => run(api.call('task.update', { id: task.id, status: 'doing' }))} /> : null}
          {confirm ? (
            <>
              <Button kind="danger" onClick={() => run(api.call('task.update', { id: task.id, status: 'dropped' }))}>
                Drop it
              </Button>
              <Button kind="quiet" onClick={() => setConfirm(false)}>
                Keep
              </Button>
            </>
          ) : (
            <Button kind="quiet" icon="trash" title="Drop" onClick={() => setConfirm(true)} />
          )}
        </span>
      ) : (
        <span className="task-actions">
          <Button kind="quiet" icon="trash" title="Remove from the list (it still counts as done)" onClick={() => run(api.call('task.hideDone', { id: task.id }))} />
        </span>
      )}
    </li>
  )
}

function TaskGroup({ title, tasks, action }: { title: string; tasks: TaskRow[]; action?: ReactNode }): JSX.Element | null {
  if (tasks.length === 0) return null
  return (
    <div className="task-group">
      <h3 className="task-group-head">
        <span>{title}</span>
        {action}
      </h3>
      <ul className="tasks">
        {tasks.map((task) => (
          <TaskItem key={task.id} task={task} />
        ))}
      </ul>
    </div>
  )
}

function Quotas({ view }: { view: PlanView }): JSX.Element {
  if (view.quotas.length === 0) return <Empty>No weekly goals yet. Add them in Settings.</Empty>
  return (
    <ul className="quotas">
      {view.quotas.map((quota) => (
        <li key={quota.id} className={quota.behind ? 'is-behind' : ''}>
          <div className="quota-head">
            <span>{quota.name}</span>
            <span className="quota-count">
              {quota.done} of {quota.target}
            </span>
          </div>
          <div className="quota-row">
            <Meter value={quota.done} max={quota.target} tone={quota.behind ? 'sun' : 'mint'} />
            <Button kind="quiet" icon="plus" title={`Log one ${quota.name}`} onClick={() => void api.call('quota.log', { id: quota.id })} />
          </div>
          {quota.behind ? <small className="quota-note">{quota.remaining} to go, {quota.daysLeft === 1 ? '1 day' : `${quota.daysLeft} days`} left</small> : null}
        </li>
      ))}
    </ul>
  )
}

export function PlanTab(): JSX.Element {
  const name = usePetName()
  const { data } = useView('plan.get')
  if (!data) return <div className="loading">Loading</div>
  const open = data.overdue.length + data.dueSoon.length + data.doing.length + data.projects.length + data.other.length
  return (
    <div className="tab-scroll">
      <TaskAdd />
      <Section title="Tasks" aside={<span className="count">{open} open</span>}>
        {open === 0 ? <Empty>Nothing open. Add one above, or tell {name} in chat.</Empty> : null}
        <TaskGroup title="Overdue" tasks={data.overdue} />
        <TaskGroup title="Due within a day" tasks={data.dueSoon} />
        <TaskGroup title="In progress" tasks={data.doing} />
        <TaskGroup title="Projects" tasks={data.projects} />
        <TaskGroup title="Later" tasks={data.other} />
        <TaskGroup
          title="Done today"
          tasks={data.doneToday}
          action={
            <button type="button" className="qbtn" title="Clear the finished tasks from this list. They still count as done." onClick={() => void api.call('task.hideDone', {})}>
              Clear
            </button>
          }
        />
      </Section>
      <Section title="This week">
        <Quotas view={data} />
      </Section>
      <Section title="Goals">
        {data.goals.length === 0 ? <Empty>No goals yet.</Empty> : null}
        <ul className="goals">
          {data.goals.map((goal) => (
            <li key={goal.id}>
              <span>{goal.title}</span>
              <small>{goal.horizon === 'long' ? 'long term' : `this ${goal.horizon}`}</small>
            </li>
          ))}
        </ul>
        <QuickAdd placeholder="Add a goal for this quarter" onSubmit={async (title) => void (await api.call('goal.add', { title, horizon: 'quarter' }))} />
      </Section>
    </div>
  )
}
