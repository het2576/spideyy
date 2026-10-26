// First launch (PRD 12): Spidey asks six questions one at a time; every answer is saved the moment
// it is given; skipping is always fine; then default quotas and a one-screen summary.
import { useEffect, useState, type JSX } from 'react'
import type { OnboardingAnswer, OnboardingStep, OnboardingSummary, PetInfo } from '../../shared/contract'
import { api, errorText } from '../lib/bridge'
import { PetPreview } from '../pet/PetPreview'
import { Button } from './ui'

export function Onboarding({ pet, onDone }: { pet: PetInfo | null; onDone: () => void }): JSX.Element {
  const [steps, setSteps] = useState<OnboardingStep[]>([])
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<OnboardingAnswer | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<OnboardingSummary | null>(null)

  useEffect(() => {
    void api.call('onboarding.steps').then((data) => setSteps(data.steps))
  }, [])

  const step = steps[index]
  const last = index === steps.length - 1

  async function next(skip: boolean): Promise<void> {
    if (!step || busy) return
    setBusy(true)
    setError(null)
    try {
      if (result?.topicSuggestions && picked.length > 0) await api.call('onboarding.addTopics', { names: picked })
      const sent = result ? null : await api.call('onboarding.answer', { step: step.id, answer: skip ? 'skip' : answer })
      // A skip on topics can come back with ideas to accept; show them before moving on.
      if (sent?.topicSuggestions?.length) {
        setResult(sent)
        setPicked(sent.topicSuggestions)
        return
      }
      if (sent && sent.notes.length > 0 && !result) {
        setResult(sent)
        return
      }
      setResult(null)
      setPicked([])
      setAnswer('')
      if (last) setSummary(await api.call('onboarding.finish'))
      else setIndex((value) => value + 1)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  if (summary) {
    const rows: [string, number][] = [
      ['goals', summary.goals],
      ['topics', summary.topics],
      ['channels and podcasts', summary.sources],
      ['tracks', summary.tracks],
      ['on the watchlist', summary.watchlist],
      ['weekly goals', summary.quotas]
    ]
    return (
      <div className="onboarding">
        <div className="ob-pet">{pet ? <PetPreview pet={pet} animate state="jumping" /> : null}</div>
        <h1 className="ob-question">All set.</h1>
        <ul className="ob-summary">
          {rows.map(([label, count]) => (
            <li key={label}>
              <strong>{count}</strong> {label}
            </li>
          ))}
        </ul>
        <p className="card-note">Weekly goals are editable in Settings. I will ask once whether you are in class when I am not sure, and I never invent tasks.</p>
        <Button kind="primary" onClick={onDone}>
          Start
        </Button>
      </div>
    )
  }

  if (!step) return <div className="loading">Loading</div>
  return (
    <div className="onboarding">
      <ol className="ob-progress" aria-label={`Question ${index + 1} of ${steps.length}`}>
        {steps.map((entry, position) => (
          <li key={entry.id} className={position < index ? 'is-done' : position === index ? 'is-on' : ''} />
        ))}
      </ol>
      <div className="ob-pet">{pet ? <PetPreview pet={pet} animate state={busy ? 'review' : 'waving'} /> : null}</div>
      <h1 className="ob-question">{step.question}</h1>

      {result?.topicSuggestions ? (
        <div className="ob-ideas">
          <p className="card-note">Ideas from your goals. Keep the ones you want.</p>
          <div className="chips">
            {result.topicSuggestions.map((name) => (
              <button key={name} type="button" className={`chip${picked.includes(name) ? ' is-on' : ''}`} aria-pressed={picked.includes(name)} onClick={() => setPicked((current) => (current.includes(name) ? current.filter((item) => item !== name) : [...current, name]))}>
                {name}
              </button>
            ))}
          </div>
        </div>
      ) : result ? (
        <ul className="ob-notes">
          {[...result.saved.map((line) => `Saved ${line}.`), ...result.notes].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <textarea
          className="ob-answer"
          autoFocus
          rows={4}
          value={answer}
          placeholder={step.placeholder}
          onChange={(event) => setAnswer(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void next(false)
          }}
          aria-label={step.question}
        />
      )}

      {error ? <p className="form-error">{error}</p> : null}
      <div className="row ob-actions">
        <Button kind="primary" disabled={busy || (!result && answer.trim() === '')} onClick={() => void next(false)}>
          {busy ? 'Saving' : result ? 'Continue' : last ? 'Finish' : 'Next'}
        </Button>
        {!result ? (
          <Button kind="quiet" disabled={busy} onClick={() => void next(true)}>
            Skip
          </Button>
        ) : null}
        <span className="ob-count">
          {index + 1} of {steps.length}
        </span>
      </div>
    </div>
  )
}
