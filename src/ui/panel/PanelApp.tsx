// The panel window: header with the pet's face and the mode switch, six tabs, and the onboarding
// interview on first launch (or when re-run from Settings).
import { useEffect, useState, type JSX } from 'react'
import type { Mode, PanelTab, PetInfo } from '../../shared/contract'
import { api, useEvent } from '../lib/bridge'
import { PixelIcon, type IconName } from '../lib/PixelIcon'
import { PetPreview } from '../pet/PetPreview'
import { ChatTab } from './ChatTab'
import { LearnTab } from './LearnTab'
import { NowTab } from './NowTab'
import { Onboarding } from './Onboarding'
import { PlanTab } from './PlanTab'
import { PostsTab } from './PostsTab'
import { SettingsTab } from './SettingsTab'
import { Segmented } from './ui'

const TABS: { id: Exclude<PanelTab, 'onboarding'>; label: string; icon: IconName }[] = [
  { id: 'now', label: 'Now', icon: 'now' },
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'plan', label: 'Plan', icon: 'plan' },
  { id: 'learn', label: 'Learn', icon: 'learn' },
  { id: 'posts', label: 'Posts', icon: 'posts' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
]

const MODES: { value: Mode; label: string }[] = [
  { value: 'class', label: 'Class' },
  { value: 'free', label: 'Free' },
  { value: 'deep', label: 'Deep' },
  { value: 'rest', label: 'Rest' }
]

export function PanelApp(): JSX.Element {
  const [tab, setTab] = useState<PanelTab>('now')
  const [mode, setMode] = useState<Mode>('free')
  const [pet, setPet] = useState<PetInfo | null>(null)

  useEffect(() => {
    void api.call('app.info').then((next) => {
      setMode(next.mode)
      setPet(next.pet)
      if (!next.onboarded) setTab('onboarding')
    })
  }, [])
  useEvent('panel.tab', setTab)
  useEvent('mode.changed', setMode)
  useEvent('pet.skin', setPet)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') void api.call('panel.close')
      if (event.metaKey && /^[1-6]$/.test(event.key)) setTab(TABS[Number(event.key) - 1].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (tab === 'onboarding') {
    return (
      <div className="panel">
        <header className="panel-head drag">
          <span className="brand">{pet?.name ?? 'Spidey'}</span>
          <button type="button" className="icon-close no-drag" onClick={() => void api.call('panel.close')} aria-label="Close">
            <PixelIcon name="close" scale={2} />
          </button>
        </header>
        <main className="panel-body">
          <Onboarding
            pet={pet}
            onDone={() => setTab('now')}
          />
        </main>
      </div>
    )
  }

  return (
    <div className="panel">
      <header className="panel-head drag">
        <span className="brand-pet">{pet ? <PetPreview pet={pet} size={34} /> : null}</span>
        <span className="brand">{pet?.name ?? 'Spidey'}</span>
        <div className="no-drag mode-switch">
          <Segmented label="Mode" value={mode} options={MODES} onChange={(next) => void api.call('mode.set', { mode: next })} />
        </div>
        <button type="button" className="icon-close no-drag" onClick={() => void api.call('panel.close')} aria-label="Close panel">
          <PixelIcon name="close" scale={2} />
        </button>
      </header>

      <main className="panel-body" key={tab}>
        {tab === 'now' ? <NowTab onChat={() => setTab('chat')} onPlan={() => setTab('plan')} /> : null}
        {tab === 'chat' ? <ChatTab pet={pet} mode={mode} /> : null}
        {tab === 'plan' ? <PlanTab /> : null}
        {tab === 'learn' ? <LearnTab /> : null}
        {tab === 'posts' ? <PostsTab /> : null}
        {tab === 'settings' ? <SettingsTab /> : null}
      </main>

      <nav className="tabbar" aria-label="Sections">
        {TABS.map((item, position) => (
          <button key={item.id} type="button" className={`tab${tab === item.id ? ' is-on' : ''}`} aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)} title={`${item.label} (Cmd ${position + 1})`}>
            <span className="tab-icon">
              <PixelIcon name={item.icon} scale={2} />
            </span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}
