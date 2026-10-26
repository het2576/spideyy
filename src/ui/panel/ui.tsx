// Small building blocks for the panel. Native controls underneath (real buttons, inputs, selects),
// pixel styling on top, visible focus everywhere.
import { useState, type FormEvent, type JSX, type ReactNode } from 'react'
import { usePetName } from '../lib/bridge'
import { PixelIcon, type IconName } from '../lib/PixelIcon'

export function Button({
  children,
  onClick,
  kind = 'default',
  icon,
  disabled,
  type = 'button',
  title
}: {
  children?: ReactNode
  onClick?: () => void
  kind?: 'primary' | 'default' | 'quiet' | 'danger'
  icon?: IconName
  disabled?: boolean
  type?: 'button' | 'submit'
  title?: string
}): JSX.Element {
  return (
    <button type={type} className={`btn btn-${kind}${children ? '' : ' btn-icon'}`} onClick={onClick} disabled={disabled} title={title} aria-label={children ? undefined : title}>
      {icon ? <PixelIcon name={icon} scale={children ? 1 : 2} /> : null}
      {children}
    </button>
  )
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <section className="section">
      <header className="section-head">
        <h2>{title}</h2>
        {aside ? <div className="section-aside">{aside}</div> : null}
      </header>
      {children}
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }): JSX.Element {
  return <p className="empty">{children}</p>
}

/** A blocky progress bar: one cell per unit when the target is small, a fill otherwise. */
export function Meter({ value, max, tone = 'mint' }: { value: number; max: number; tone?: 'mint' | 'sun' | 'coral' }): JSX.Element {
  const cells = max > 0 && max <= 12 ? max : 0
  return (
    <span className={`meter meter-${tone}`} role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={`${value} of ${max}`}>
      {cells > 0 ? (
        Array.from({ length: cells }, (_, index) => <span key={index} className={`cell${index < value ? ' is-on' : ''}`} />)
      ) : (
        <span className="fill" style={{ width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%` }} />
      )}
    </span>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; label: string }): JSX.Element {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={option.value === value} className={option.value === value ? 'is-on' : ''} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint?: string; disabled?: boolean }): JSX.Element {
  return (
    <label className={`toggle${disabled ? ' is-disabled' : ''}`}>
      <span className="toggle-text">
        <span>{label}</span>
        {hint ? <small>{hint}</small> : null}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="toggle-track" aria-hidden="true" />
    </label>
  )
}

/** One text input with a submit button, cleared after a successful submit. */
export function QuickAdd({ placeholder, onSubmit, button = 'Add', icon = 'plus' }: { placeholder: string; onSubmit: (text: string) => Promise<void> | void; button?: string; icon?: IconName }): JSX.Element {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (text.trim() === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      await onSubmit(text.trim())
      setText('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="quickadd" onSubmit={(event) => void submit(event)}>
      <input value={text} onChange={(event) => setText(event.target.value)} placeholder={placeholder} aria-label={placeholder} />
      <Button type="submit" kind="primary" icon={icon} disabled={busy || text.trim() === ''}>
        {busy ? '...' : button}
      </Button>
      {error ? <p className="form-error">{error}</p> : null}
    </form>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): JSX.Element {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <small className="field-hint">{hint}</small> : null}
    </label>
  )
}

export function minutesLabel(minutes: number | null | undefined): string | null {
  if (!minutes) return null
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

export function timeLabel(iso: string | null): string | null {
  if (!iso) return null
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** The character's name inside running text; follows the chosen pet. */
export function PetName(): JSX.Element {
  return <>{usePetName()}</>
}
