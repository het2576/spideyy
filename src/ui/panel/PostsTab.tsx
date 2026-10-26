// Posts (PRD 11): drafts only from logged facts, shown right here so nothing feels magic. Copy and
// Mark as posted; never auto-post.
import { useState, type JSX } from 'react'
import type { DraftCard } from '../../shared/contract'
import { api, errorText, useView } from '../lib/bridge'
import { Button, Empty, Meter, Section } from './ui'

function Draft({ draft }: { draft: DraftCard }): JSX.Element {
  const [copied, setCopied] = useState(false)
  const over = draft.platform === 'x' && draft.chars > 280
  return (
    <li className={`draft${draft.status === 'posted' ? ' is-posted' : ''}`}>
      <div className="draft-head">
        <span className="draft-platform">{draft.platform === 'x' ? 'X' : 'LinkedIn'}</span>
        {draft.platform === 'x' ? <span className={`draft-count${over ? ' is-hot' : ''}`}>{draft.chars} / 280</span> : null}
        {draft.status === 'posted' ? <span className="draft-count">posted</span> : null}
      </div>
      <p className="draft-body">{draft.body}</p>
      {draft.status !== 'posted' ? (
        <div className="row">
          <Button
            kind="primary"
            icon="copy"
            onClick={() => {
              void api.call('clipboard.write', { text: draft.body })
              setCopied(true)
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button icon="check" onClick={() => void api.call('posts.posted', { id: draft.id })}>
            Mark as posted
          </Button>
          <Button kind="quiet" icon="trash" title="Discard" onClick={() => void api.call('posts.discard', { id: draft.id })} />
        </div>
      ) : null}
    </li>
  )
}

export function PostsTab(): JSX.Element {
  const { data } = useView('posts.get')
  const [note, setNote] = useState('')
  const [question, setQuestion] = useState<string | null>(null)
  const [busy, setBusy] = useState<'x' | 'linkedin' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function draft(platform: 'x' | 'linkedin'): Promise<void> {
    setBusy(platform)
    setError(null)
    try {
      const result = await api.call('posts.draft', { platform, ...(note.trim() ? { note: note.trim() } : {}) })
      if ('question' in result) setQuestion(result.question)
      else {
        setQuestion(null)
        setNote('')
      }
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(null)
    }
  }

  if (!data) return <div className="loading">Loading</div>
  const facts = data.facts.split('\n').filter((line) => line.trim() !== '')
  return (
    <div className="tab-scroll">
      {data.quota ? (
        <div className="posts-quota">
          <span>
            {data.quota.name}: {data.quota.done} of {data.quota.target} this week
          </span>
          <Meter value={data.quota.done} max={data.quota.target} tone={data.quota.behind ? 'sun' : 'mint'} />
        </div>
      ) : null}

      <Section title="From your last 24 hours">
        {facts.length === 0 ? <Empty>Nothing logged yet. Finish a task or a learning session and it shows up here.</Empty> : null}
        <ul className="facts">
          {facts.map((fact, index) => (
            <li key={index}>{fact}</li>
          ))}
        </ul>
        {question ? <p className="question">{question} Write it below and draft again.</p> : null}
        <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} placeholder="Add one real detail, like what you figured out" aria-label="Your note" />
        <div className="row">
          <Button kind="primary" disabled={busy !== null} onClick={() => void draft('x')}>
            {busy === 'x' ? 'Drafting' : 'Draft for X'}
          </Button>
          <Button disabled={busy !== null} onClick={() => void draft('linkedin')}>
            {busy === 'linkedin' ? 'Drafting' : 'Draft for LinkedIn'}
          </Button>
        </div>
        {error ? <p className="form-error">{error}</p> : null}
      </Section>

      <Section title="Drafts">
        {data.drafts.length === 0 ? <Empty>No drafts yet.</Empty> : null}
        <ul className="drafts">
          {data.drafts.map((item) => (
            <Draft key={item.id} draft={item} />
          ))}
        </ul>
      </Section>
    </div>
  )
}
