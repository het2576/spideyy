// What Spidey looks like right now. Several things can want a state at once (recording, waiting on
// the model, speaking, a fresh nudge); the highest priority wins, and the mode decides the rest
// (Rest mode is asleep).
import type { Accessory, Mode, PetMoment, PetState } from '../src/shared/contract'
import { emit } from './bus'

type Flag = 'listening' | 'thinking' | 'talking' | 'celebrating' | 'nudging'
const PRIORITY: Flag[] = ['listening', 'thinking', 'talking', 'celebrating', 'nudging']

const flags = new Set<Flag>()
const timers = new Map<Flag, NodeJS.Timeout>()
let mode: Mode = 'free'
let override: PetState | null = null
let last: PetState | null = null

function compute(): PetState {
  if (override) return override
  const flag = PRIORITY.find((name) => flags.has(name))
  if (flag) return flag
  return mode === 'rest' ? 'sleeping' : 'idle'
}

function publish(): void {
  const next = compute()
  if (next === last) return
  last = next
  emit('pet.state', next)
}

export function petState(): PetState {
  return compute()
}

export function setPetFlag(flag: Flag, on: boolean, forMs?: number): void {
  const timer = timers.get(flag)
  if (timer) clearTimeout(timer)
  timers.delete(flag)
  if (on) flags.add(flag)
  else flags.delete(flag)
  if (on && forMs) timers.set(flag, setTimeout(() => setPetFlag(flag, false), forMs))
  publish()
}

/** A one-off animation (wave, failed, jump) that plays once over whatever state the pet is in. */
export function petMoment(moment: PetMoment): void {
  emit('pet.moment', moment)
}

export function celebrate(): void {
  setPetFlag('celebrating', true, 2600)
}

export function accessoryFor(next: Mode): Accessory {
  return next === 'class' ? 'glasses' : next === 'deep' ? 'headband' : 'none'
}

export function setPetMode(next: Mode): void {
  mode = next
  emit('pet.accessory', accessoryFor(next))
  publish()
}

/** Dev panel only: pin a state to inspect it, null to release. */
export function setPetOverride(state: PetState | null): void {
  override = state
  publish()
}
