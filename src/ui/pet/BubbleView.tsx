// The speech bubble (PRD 5.2): the current suggestion or reply, fading after about 8 seconds unless
// hovered, answered or sticky; click the text to expand it. Text types itself out while Spidey
// "talks", one orchestrated moment, skipped on click and under reduced motion.
import { useEffect, useRef, useState, type JSX } from 'react'
import type { Bubble, BubbleAction, LearnFormat } from '../../shared/contract'
import { PixelIcon } from '../lib/PixelIcon'
import { prefersReducedMotion } from '../lib/bridge'

const FORMAT_LABEL: Record<LearnFormat, string> = {
  claude_session: 'Claude',
  build: 'Build',
  short_video: 'Short video',
  notebooklm: 'NotebookLM',
  read: 'Read'
}

type Props = {
  bubble: Bubble
  onAction: (action: BubbleAction, input?: string) => void
  onClose: () => void
}

function lifetime(bubble: Bubble): number | null {
  if (bubble.sticky || bubble.input) return null
  return Math.max(8000, Math.min(16000, bubble.text.length * 70))
}

export function BubbleView({ bubble, onAction, onClose, name = 'Spidey' }: Props & { name?: string }): JSX.Element {
  const [shown, setShown] = useState(prefersReducedMotion() ? bubble.text.length : 0)
  const [expanded, setExpanded] = useState(false)
  const [held, setHeld] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [answer, setAnswer] = useState('')
  const timer = useRef<number | null>(null)

  // New text types out again; an in-place update (format switch) shows at once.
  const lastText = useRef(bubble.text)
  useEffect(() => {
    if (lastText.current !== bubble.text && shown >= lastText.current.length) setShown(bubble.text.length)
    lastText.current = bubble.text
  }, [bubble.text, shown])

  useEffect(() => {
    if (shown >= bubble.text.length) return
    const id = window.setTimeout(() => setShown((value) => Math.min(bubble.text.length, value + 2)), 18)
    return () => window.clearTimeout(id)
  }, [shown, bubble.text])

  useEffect(() => {
    const life = lifetime(bubble)
    if (life === null || held || expanded || answer !== '') return
    timer.current = window.setTimeout(() => {
      setLeaving(true)
      window.setTimeout(onClose, 220)
    }, life)
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [bubble, held, expanded, answer, onClose])

  const primary = bubble.actions.filter((action) => action.style !== 'quiet')
  const quiet = bubble.actions.filter((action) => action.style === 'quiet')
  const typing = shown < bubble.text.length

  const submit = (): void => {
    const action = bubble.actions.find((item) => item.id === 'answer')
    if (action) onAction(action, answer)
  }

  return (
    <div
      className={`bubble tone-${bubble.tone}${expanded ? ' is-expanded' : ''}${leaving ? ' is-leaving' : ''}`}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      role={bubble.tone === 'question' ? 'dialog' : 'status'}
      aria-live="polite"
      aria-label={bubble.meta ?? name}
    >
      <div className="bubble-frame">
        <div className="bubble-head">
          {bubble.meta ? <span className="bubble-meta">{bubble.meta}</span> : <span className="bubble-meta">{name}</span>}
          <button type="button" className="bubble-close" onClick={onClose} aria-label="Close">
            <PixelIcon name="close" scale={1} />
          </button>
        </div>

        <p
          className="bubble-text"
          onClick={() => (typing ? setShown(bubble.text.length) : setExpanded((value) => !value))}
          title={expanded ? undefined : 'Click to expand'}
        >
          {bubble.text.slice(0, shown)}
          {typing ? <span className="caret" aria-hidden="true" /> : null}
        </p>

        {bubble.warning ? (
          <p className="bubble-warning">
            <PixelIcon name="warn" scale={1} /> {bubble.warning}
          </p>
        ) : null}

        {bubble.formats ? (
          <div className="chips" role="radiogroup" aria-label="Format">
            {bubble.formats.options.map((format) => (
              <button
                key={format}
                type="button"
                role="radio"
                aria-checked={format === bubble.formats?.current}
                className={`chip${format === bubble.formats?.current ? ' is-on' : ''}`}
                onClick={() => onAction({ id: 'format', label: FORMAT_LABEL[format], payload: format })}
              >
                {FORMAT_LABEL[format]}
              </button>
            ))}
          </div>
        ) : null}

        {bubble.input ? (
          <form
            className="bubble-input"
            onSubmit={(event) => {
              event.preventDefault()
              submit()
            }}
          >
            <input value={answer} placeholder={bubble.input.placeholder} onChange={(event) => setAnswer(event.target.value)} aria-label={bubble.text} />
          </form>
        ) : null}

        {bubble.actions.length > 0 ? (
          <div className="bubble-actions">
            {primary.map((action) => (
              <button
                key={`${action.id}-${action.payload ?? ''}-${action.label}`}
                type="button"
                className={`pbtn${action.style === 'primary' ? ' pbtn-primary' : ''}`}
                onClick={() => onAction(action, action.id === 'answer' ? answer : undefined)}
              >
                {action.label}
              </button>
            ))}
            {quiet.length > 0 ? (
              <span className="bubble-quiet">
                {quiet.map((action) => (
                  <button key={`${action.id}-${action.label}`} type="button" className="qbtn" onClick={() => onAction(action)}>
                    {action.label}
                  </button>
                ))}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <span className="bubble-tail" aria-hidden="true" />
    </div>
  )
}
