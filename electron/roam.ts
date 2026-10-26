// Now and then Spidey takes a short walk along the Dock, like a desktop pet. Only in Free mode,
// never while a bubble is up, the panel is open, a drag is happening or Spidey is talking or
// listening; off entirely with Settings, Pet, "Wander along the Dock". Pure delight, so it backs
// off at the first sign of anything else going on.
import { screen } from 'electron'
import { getSetting } from '../src/db/settings'
import { emit } from './bus'
import { db } from './context'
import { petState } from './pet'
import { getMode } from './state'
import { getPanelWindow, getPetWindow, PET_WINDOW, savePetPosition } from './windows'

const SPEED = 46 // px per second, a stroll
const MIN_GAP_MS = 3 * 60 * 1000
const MAX_GAP_MS = 7 * 60 * 1000

let timer: NodeJS.Timeout | null = null
let walking: NodeJS.Timeout | null = null
let dragging = false
let lastBubbleAt = 0

export function noteBubble(): void {
  lastBubbleAt = Date.now()
}

export function setDragging(next: boolean): void {
  dragging = next
  if (next) stopWalk()
}

function calm(): boolean {
  const panel = getPanelWindow()
  return (
    getSetting(db(), 'pet_roam') !== 'off' &&
    getMode() === 'free' &&
    !dragging &&
    !panel?.isVisible() &&
    Date.now() - lastBubbleAt > 20000 &&
    (petState() === 'idle' || petState() === 'sleeping')
  )
}

export function stopWalk(): void {
  if (!walking) return
  clearInterval(walking)
  walking = null
  emit('pet.walk', null)
  savePetPosition()
}

function walk(): void {
  const pet = getPetWindow()
  if (!pet || walking || !calm()) return
  const [x, y] = pet.getPosition()
  const { workArea } = screen.getDisplayNearestPoint({ x: x + PET_WINDOW.width / 2, y: y + PET_WINDOW.height / 2 })
  // The pet stands near the right edge of its window; keep it fully on screen.
  const minX = workArea.x - PET_WINDOW.width + 190
  const maxX = workArea.x + workArea.width - PET_WINDOW.width
  const distance = 60 + Math.round(Math.random() * 120)
  let direction: 1 | -1 = Math.random() < 0.5 ? -1 : 1
  if (x + direction * distance > maxX) direction = -1
  if (x + direction * distance < minX) direction = 1
  const target = Math.max(minX, Math.min(maxX, x + direction * distance))
  if (Math.abs(target - x) < 20) return

  emit('pet.walk', { direction })
  let current = x
  const step = (SPEED / 60) * direction
  walking = setInterval(() => {
    if (!calm() && petState() !== 'idle') return stopWalk()
    current += step
    pet.setPosition(Math.round(current), y)
    if ((direction === 1 && current >= target) || (direction === -1 && current <= target)) stopWalk()
  }, 1000 / 60)
}

function scheduleNext(): void {
  timer = setTimeout(
    () => {
      walk()
      scheduleNext()
    },
    MIN_GAP_MS + Math.random() * (MAX_GAP_MS - MIN_GAP_MS)
  )
}

export function startRoaming(): void {
  if (!timer) scheduleNext()
}

export function stopRoaming(): void {
  if (timer) clearTimeout(timer)
  timer = null
  stopWalk()
}
