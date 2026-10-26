// Codex-format pet sheets in the renderer: load, measure each row's real frame count from its
// transparent cells, and map Spidey's states onto rows, with fallbacks for pets that only have
// the nine standard rows.
import type { PetState } from '../../shared/contract'

export const COLUMNS = 8
export const CELL_RATIO = 208 / 192

export type Anim =
  | 'idle'
  | 'running-right'
  | 'running-left'
  | 'waving'
  | 'jumping'
  | 'failed'
  | 'waiting'
  | 'running'
  | 'review'
  | 'sleeping'
  | 'talking'
  | 'listening'
  | 'held'
  | 'look'

const CODEX_ROW: Partial<Record<Anim, number>> = {
  idle: 0,
  'running-right': 1,
  'running-left': 2,
  waving: 3,
  jumping: 4,
  failed: 5,
  waiting: 6,
  running: 7,
  review: 8
}
const EXTRA_ROW: Partial<Record<Anim, number>> = { sleeping: 0, talking: 1, listening: 2, held: 3, look: 4 }

/** Frames per second per row: brisk for movement, gentle for idling. */
export const FPS: Record<Anim, number> = {
  idle: 6,
  'running-right': 11,
  'running-left': 11,
  waving: 7,
  jumping: 9,
  failed: 6,
  waiting: 6,
  running: 9,
  review: 6,
  sleeping: 3,
  talking: 8,
  listening: 6,
  held: 8,
  look: 5
}

/** Rows that play once and hold their last frame. */
export const ONCE = new Set<Anim>(['jumping', 'failed'])

/** What a standard Codex pet shows for Spidey-only rows it does not have. */
const FALLBACK: Partial<Record<Anim, Anim>> = { sleeping: 'idle', talking: 'waving', listening: 'review', held: 'running-right', look: 'idle' }

export type Sheet = { image: HTMLImageElement; cellW: number; cellH: number; counts: number[] }

const cache = new Map<string, Promise<Sheet>>()

async function measure(url: string): Promise<Sheet> {
  const image = new Image()
  image.crossOrigin = 'anonymous'
  image.src = url
  await image.decode()
  const cellW = image.naturalWidth / COLUMNS
  const cellH = cellW * CELL_RATIO
  const rows = Math.round(image.naturalHeight / cellH)

  // Read alpha at a small size: plenty to tell an empty cell from a drawn one.
  const sample = 4
  const width = Math.max(1, Math.round(image.naturalWidth / sample))
  const height = Math.max(1, Math.round(image.naturalHeight / sample))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const counts: number[] = []
  if (!context) return { image, cellW, cellH, counts: Array.from({ length: rows }, () => COLUMNS) }
  context.drawImage(image, 0, 0, width, height)
  const alpha = context.getImageData(0, 0, width, height).data

  for (let row = 0; row < rows; row++) {
    let last = -1
    for (let col = 0; col < COLUMNS; col++) {
      const x0 = Math.floor((col * cellW) / sample)
      const x1 = Math.floor(((col + 1) * cellW) / sample)
      const y0 = Math.floor((row * cellH) / sample)
      const y1 = Math.min(height, Math.floor(((row + 1) * cellH) / sample))
      let filled = false
      for (let y = y0; y < y1 && !filled; y++) for (let x = x0; x < x1 && !filled; x++) filled = alpha[(y * width + x) * 4 + 3] > 16
      if (filled) last = col
    }
    counts.push(last + 1)
  }
  return { image, cellW, cellH, counts }
}

export function loadSheet(url: string): Promise<Sheet> {
  const hit = cache.get(url)
  if (hit) return hit
  const promise = measure(url)
  cache.set(url, promise)
  promise.catch(() => cache.delete(url))
  return promise
}

/** Which sheet and row to play for an animation, falling back to standard rows when needed. */
export function resolveRow(anim: Anim, main: Sheet, extras: Sheet | null): { sheet: Sheet; row: number; frames: number; anim: Anim } {
  const extraRow = EXTRA_ROW[anim]
  if (extraRow !== undefined && extras && (extras.counts[extraRow] ?? 0) > 0) {
    return { sheet: extras, row: extraRow, frames: extras.counts[extraRow], anim }
  }
  const fallback = extraRow !== undefined ? (FALLBACK[anim] ?? 'idle') : anim
  const row = CODEX_ROW[fallback] ?? 0
  const frames = main.counts[row] ?? 0
  if (frames > 0) return { sheet: main, row, frames, anim: fallback }
  return { sheet: main, row: 0, frames: Math.max(1, main.counts[0] ?? 1), anim: 'idle' }
}

/** Spidey's states onto pet rows (PRD 5.1 states, Codex rows). */
export function animFor(state: PetState, walk: 1 | -1 | null): Anim {
  if (walk !== null) return walk === 1 ? 'running-right' : 'running-left'
  switch (state) {
    case 'talking':
      return 'talking'
    case 'nudging':
      return 'waiting'
    case 'celebrating':
      return 'jumping'
    case 'listening':
      return 'listening'
    case 'thinking':
      // Petdex's "review" row is the focused thinking loop, for as long as the thinking lasts.
      return 'review'
    case 'sleeping':
      return 'sleeping'
    case 'held':
      return 'held'
    case 'idle':
      return 'idle'
  }
}
