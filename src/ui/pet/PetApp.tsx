// The pet window: the pet on the Dock, the speech bubble above it, a tiny mode badge, and the
// push-to-talk recorder. Transparent areas stay click-through; only the pet, the bubble and the
// badge take the mouse (PRD 13.2).
import { useCallback, useEffect, useRef, useState, type JSX, type PointerEvent } from 'react'
import type { AppInfo, Bubble, BubbleAction, Mode, PetInfo, PetState } from '../../shared/contract'
import { BubbleView } from './BubbleView'
import { GLYPHS, glyphPaths } from './overlays'
import { PetCanvas } from './PetCanvas'
import { animFor, type Anim } from './sheet'
import { api, errorText, prefersReducedMotion, useEvent } from '../lib/bridge'
import { Recorder } from '../../voice/recorder'

const MODE_LABEL: Record<Mode, string> = { class: 'Class', free: 'Free', deep: 'Deep work', rest: 'Rest' }
const DEV_STATES: PetState[] = ['idle', 'talking', 'nudging', 'celebrating', 'listening', 'thinking', 'sleeping', 'held']
export const PET_WIDTH = 128

let lastInteractive: boolean | null = null

function interactive(on: boolean): void {
  if (lastInteractive === on) return
  lastInteractive = on
  void api.call('pet.interactive', on)
}

// mousemove too: when a bubble vanishes under the cursor, the next move re-claims the pet.
const region = { onMouseEnter: () => interactive(true), onMouseMove: () => interactive(true), onMouseLeave: () => interactive(false) }

function Glyph({ rows, scale = 3, className }: { rows: string[]; scale?: number; className: string }): JSX.Element {
  const paths = glyphPaths(rows)
  const width = paths[0]?.width ?? 1
  const height = paths[0]?.height ?? 1
  return (
    <svg className={`glyph ${className}`} width={width * scale} height={height * scale} viewBox={`0 0 ${width} ${height}`} shapeRendering="crispEdges" aria-hidden="true">
      {paths.map((path) => (
        <path key={path.color} fill={path.color} d={path.d} />
      ))}
    </svg>
  )
}

/** Two clicks closer together than this are a double click (jump), not two single clicks. */
const DOUBLE_CLICK_MS = 260

export function PetApp(): JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [pet, setPet] = useState<PetInfo | null>(null)
  const [state, setState] = useState<PetState>('idle')
  const [mode, setMode] = useState<Mode>('free')
  const [bubble, setBubble] = useState<Bubble | null>(null)
  const [held, setHeld] = useState(false)
  const [walk, setWalk] = useState<1 | -1 | null>(null)
  const [moment, setMoment] = useState<Anim | null>(null)
  const [devOpen, setDevOpen] = useState(false)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const clickTimer = useRef<number | null>(null)
  // Which way the pet is being dragged, so a pet without a "held" row runs the right way.
  const [dragDir, setDragDir] = useState<1 | -1>(1)
  const lastX = useRef(0)
  const frame = useRef<number | null>(null)
  const pending = useRef<{ x: number; y: number } | null>(null)
  // Side effects read the bubble from a ref, never from inside a state updater (StrictMode runs
  // updaters twice, which would send every action twice).
  const current = useRef<Bubble | null>(null)
  current.current = bubble

  useEffect(() => {
    void api.call('app.info').then((next) => {
      setInfo(next)
      setPet(next.pet)
      setMode(next.mode)
      setState(next.mode === 'rest' ? 'sleeping' : 'idle')
    })
  }, [])

  useEvent('pet.state', setState)
  useEvent('pet.skin', setPet)
  useEvent('pet.walk', (next) => setWalk(next ? next.direction : null))
  useEvent('mode.changed', setMode)
  useEvent('bubble.show', (next) => {
    setBubble(next)
    // Something went wrong (voice, a tool): the pet's own "failed" row says so, once.
    if (next.warning) setMoment('failed')
  })
  useEvent('bubble.hide', (id) => {
    if (current.current?.id !== id) return
    setBubble(null)
    interactive(false)
  })

  // A glance around now and then while idle, so the pet feels alive without being busy.
  useEffect(() => {
    if (state !== 'idle' || prefersReducedMotion()) return
    const id = window.setInterval(() => {
      if (!current.current) setMoment((value) => value ?? 'look')
    }, 28000)
    return () => window.clearInterval(id)
  }, [state])
  // Looping rows used as moments end on a timer; play-once rows (jumping, failed) end on their last frame.
  useEffect(() => {
    const ms = moment === 'look' ? 1700 : moment === 'waving' || moment === 'running' ? 2600 : null
    if (ms === null) return
    const id = window.setTimeout(() => setMoment(null), ms)
    return () => window.clearTimeout(id)
  }, [moment])

  // Main asks for a one-off: a wave hello, a failed shrug, a jump. Not while being dragged or walking.
  useEvent('pet.moment', (next) => {
    if (prefersReducedMotion() && next !== 'failed') return
    setMoment(next)
  })


  // Push-to-talk lives here because this window is always open.
  const recorder = useRef<Recorder | null>(null)
  if (!recorder.current) {
    recorder.current = new Recorder((clip) => {
      // Copy into a standalone buffer so only the clip crosses IPC.
      const pcm = clip.pcm.slice().buffer
      void api.call('voice.audio', { pcm, reason: clip.reason, spoke: clip.spoke })
    })
  }
  useEvent('voice.command', (command) => {
    const rec = recorder.current
    if (!rec) return
    if (command === 'start') rec.start().catch((reason: unknown) => void api.call('voice.error', { message: errorText(reason) }))
    else if (command === 'stop') void rec.stop('manual')
    else rec.cancel()
  })

  const closeBubble = useCallback(() => {
    const open = current.current
    if (open) void api.call('bubble.closed', { bubbleId: open.id })
    setBubble(null)
    interactive(false)
  }, [])

  const act = useCallback((action: BubbleAction, input?: string) => {
    const open = current.current
    if (!open) return
    void api.call('bubble.action', {
      bubbleId: open.id,
      action: action.id,
      ...(action.payload ? { payload: action.payload } : {}),
      ...(input !== undefined ? { input } : {})
    })
  }, [])

  function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.screenX, y: event.screenY, moved: false }
    lastX.current = event.screenX
    void api.call('pet.dragStart', { x: event.screenX, y: event.screenY })
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>): void {
    const session = drag.current
    if (!session) return
    if (!session.moved && Math.hypot(event.screenX - session.x, event.screenY - session.y) > 4) {
      session.moved = true
      setHeld(true)
      setMoment(null)
    }
    if (!session.moved) return
    // A few pixels of slack so a shaky hand does not flip the run direction every frame.
    const dx = event.screenX - lastX.current
    if (Math.abs(dx) >= 3) {
      setDragDir(dx < 0 ? -1 : 1)
      lastX.current = event.screenX
    }
    pending.current = { x: event.screenX, y: event.screenY }
    if (frame.current !== null) return
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null
      if (pending.current) void api.call('pet.dragMove', pending.current)
    })
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>): void {
    const session = drag.current
    drag.current = null
    setHeld(false)
    void api.call('pet.dragEnd')
    if (!session || session.moved || event.button !== 0) return
    // One click waves and opens Chat; a second click inside the window makes it jump instead.
    if (clickTimer.current !== null) {
      window.clearTimeout(clickTimer.current)
      clickTimer.current = null
      if (!prefersReducedMotion()) setMoment('jumping')
      return
    }
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null
      void api.call('pet.click')
    }, DOUBLE_CLICK_MS)
  }

  const shown: PetState = held ? 'held' : state
  const base: Anim = animFor(shown, walk)
  // Held with no "held" row of its own: run the way it is being dragged (Run Left or Run Right).
  const anim: Anim = moment ?? (shown === 'held' && !pet?.extrasUrl ? (dragDir === -1 ? 'running-left' : 'running-right') : base)
  const listening = state === 'listening'

  return (
    <div className="pet-stage">
      {bubble ? (
        <div className="bubble-slot" {...region}>
          <BubbleView key={bubble.id} bubble={bubble} onAction={act} onClose={closeBubble} name={pet?.name} />
        </div>
      ) : null}

      {info?.isDev ? (
        <div className={`dev${devOpen ? ' is-open' : ''}`} {...region}>
          <button type="button" className="dev-toggle" onClick={() => setDevOpen((value) => !value)}>
            dev
          </button>
          {devOpen
            ? DEV_STATES.map((name) => (
                <button key={name} type="button" className={`dev-btn${state === name ? ' is-on' : ''}`} onClick={() => void api.call('pet.devState', name)}>
                  {name}
                </button>
              ))
            : null}
          {devOpen ? (
            <>
              <button type="button" className="dev-btn" onClick={() => setMoment('failed')}>
                failed
              </button>
              <button type="button" className="dev-btn" onClick={() => setWalk((value) => (value === null ? 1 : value === 1 ? -1 : null))}>
                walk
              </button>
              <button type="button" className="dev-btn" onClick={() => void api.call('pet.devState', null)}>
                live
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="pet-ground">
        <span className={`mode-badge mode-${mode}${listening ? ' is-rec' : ''}`} {...region} title={`${MODE_LABEL[mode]} mode. Right-click ${pet?.name ?? 'Spidey'} to change.`}>
          {listening ? 'Listening' : MODE_LABEL[mode]}
        </span>
        <div
          className={`pet state-${shown}${walk !== null ? ' is-walking' : ''}`}
          {...region}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onContextMenu={(event) => {
            event.preventDefault()
            void api.call('pet.menu')
          }}
          role="button"
          tabIndex={-1}
          aria-label={`${pet?.name ?? 'Spidey'}. Click to chat, double-click to jump, drag to move, right-click for the menu.`}
        >
          <span className="pet-shadow" aria-hidden="true" />
          {pet ? <PetCanvas pet={pet} anim={anim} width={PET_WIDTH} onDone={() => setMoment(null)} /> : null}
          {state === 'nudging' ? <Glyph rows={GLYPHS.bang} className="glyph-bang" /> : null}
          {state === 'sleeping' ? (
            <>
              <Glyph rows={GLYPHS.zBig} className="glyph-z1" />
              <Glyph rows={GLYPHS.zSmall} className="glyph-z2" />
            </>
          ) : null}
          {state === 'thinking' ? (
            <span className="glyph-dots" aria-hidden="true">
              <Glyph rows={GLYPHS.dot} scale={2} className="dot1" />
              <Glyph rows={GLYPHS.dot} scale={2} className="dot2" />
              <Glyph rows={GLYPHS.dot} scale={2} className="dot3" />
            </span>
          ) : null}
          {listening ? <Glyph rows={GLYPHS.rec} className="glyph-rec" /> : null}
        </div>
      </div>
    </div>
  )
}
