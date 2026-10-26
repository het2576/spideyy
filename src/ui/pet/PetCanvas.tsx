// Plays one row of a pet sheet on a canvas, pixel crisp at any device pixel ratio.
import { useEffect, useRef, useState, type JSX } from 'react'
import type { PetInfo } from '../../shared/contract'
import { prefersReducedMotion } from '../lib/bridge'
import { CELL_RATIO, FPS, ONCE, loadSheet, resolveRow, type Anim, type Sheet } from './sheet'

type Props = {
  pet: PetInfo
  anim: Anim
  width: number
  /** Called when a play-once row reaches its last frame. */
  onDone?: () => void
  /** Static first frame, for small previews. */
  still?: boolean
  /** Flip horizontally, e.g. to face the way Spidey is dragged. */
  flip?: boolean
  className?: string
}

export function PetCanvas({ pet, anim, width, onDone, still, flip, className }: Props): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [sheets, setSheets] = useState<{ main: Sheet; extras: Sheet | null } | null>(null)
  const [failed, setFailed] = useState(false)
  const height = Math.round(width * CELL_RATIO)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    let alive = true
    setFailed(false)
    Promise.all([loadSheet(pet.url), pet.extrasUrl ? loadSheet(pet.extrasUrl).catch(() => null) : Promise.resolve(null)])
      .then(([main, extras]) => alive && setSheets({ main, extras }))
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [pet.url, pet.extrasUrl])

  useEffect(() => {
    const element = canvas.current
    if (!element || !sheets) return
    const ratio = window.devicePixelRatio || 1
    element.width = Math.round(width * ratio)
    element.height = Math.round(height * ratio)
    const context = element.getContext('2d')
    if (!context) return
    context.imageSmoothingEnabled = false

    const { sheet, row, frames, anim: played } = resolveRow(anim, sheets.main, sheets.extras)
    const reduced = prefersReducedMotion()
    const interval = 1000 / FPS[played] / (anim === 'sleeping' && played !== 'sleeping' ? 0.4 : 1)
    const once = ONCE.has(played)
    let frame = 0
    let last = performance.now()
    let raf = 0

    const draw = (): void => {
      context.clearRect(0, 0, element.width, element.height)
      context.save()
      if (flip) {
        context.translate(element.width, 0)
        context.scale(-1, 1)
      }
      context.drawImage(sheet.image, frame * sheet.cellW, row * sheet.cellH, sheet.cellW, sheet.cellH, 0, 0, element.width, element.height)
      context.restore()
    }
    draw()
    if (still || reduced || frames <= 1) {
      if (once) done.current?.()
      return
    }
    const tick = (now: number): void => {
      if (now - last >= interval) {
        last = now
        if (frame + 1 >= frames) {
          if (once) {
            done.current?.()
            return
          }
          frame = 0
        } else {
          frame += 1
        }
        draw()
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [sheets, anim, width, height, still, flip])

  if (failed) return <span className={`pet-missing ${className ?? ''}`} style={{ width, height }} aria-hidden="true" />
  return <canvas ref={canvas} className={`pet-canvas ${className ?? ''}`} style={{ width, height }} aria-hidden="true" />
}
