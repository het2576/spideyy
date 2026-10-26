// Pixel icons drawn on the same grid engine as Spidey, so the panel and the pet speak one visual
// language. Each icon is a few rows of "x"; it renders in currentColor at a whole-pixel scale.
import type { JSX } from 'react'
import { rasterize, toPaths } from '../pet/overlays'

const ICONS = {
  now: ['....xxx..', '...xxx...', '..xxx....', '.xxxxxx..', '....xxx..', '...xxx...', '..xx.....', '.x.......'],
  plan: ['xxxxxxxxx', 'x.......x', 'x.x.xxx.x', 'x.......x', 'x.x.xxx.x', 'x.......x', 'x.x.xxx.x', 'x.......x', 'xxxxxxxxx'],
  learn: ['xxx...xxx', 'x..x.x..x', 'x..x.x..x', 'x..x.x..x', 'x..x.x..x', 'xxxx.xxxx', '....x....'],
  posts: ['.xxxxxxx.', 'x.......x', 'x.xx.xx.x', 'x.......x', '.xxxxxxx.', '..x......', '.x.......'],
  settings: ['...x.x...', '.x.xxx.x.', '..xx.xx..', 'xxx...xxx', '..x...x..', 'xxx...xxx', '..xx.xx..', '.x.xxx.x.', '...x.x...'],
  mic: ['...xxx...', '..x...x..', '..x...x..', '..x...x..', 'x.x...x.x', 'x..xxx..x', '.x.....x.', '..xxxxx..', '....x....', '..xxxxx..'],
  send: ['x........', 'xxx......', 'x..xx....', 'x....xx..', 'x......xx', 'x....xx..', 'x..xx....', 'xxx......', 'x........'],
  close: ['x.....x', '.x...x.', '..x.x..', '...x...', '..x.x..', '.x...x.', 'x.....x'],
  plus: ['...x...', '...x...', '...x...', 'xxxxxxx', '...x...', '...x...', '...x...'],
  check: ['.......x', '......x.', '.....x..', 'x...x...', '.x.x....', '..x.....'],
  copy: ['..xxxxx', '..x...x', 'xxxxx.x', 'x...x.x', 'x...xxx', 'x...x..', 'xxxxx..'],
  link: ['....xxx', '...x..x', '..x..x.', '.x..x..', 'x..x...', 'x..x...', '.xx....'],
  play: ['x......', 'xxx....', 'xxxxx..', 'xxxxxxx', 'xxxxx..', 'xxx....', 'x......'],
  skip: ['x...x..', 'xx..xx.', 'xxx.xxx', 'xx..xx.', 'x...x..'],
  trash: ['..xxx..', 'xxxxxxx', '.x...x.', '.x.x.x.', '.x.x.x.', '.x...x.', '.xxxxx.'],
  refresh: ['..xxxx.', '.x....x', 'x......', 'x....xx', 'x......', '.x....x', '..xxxx.'],
  clock: ['..xxx..', '.x...x.', 'x..x..x', 'x..xx.x', 'x.....x', '.x...x.', '..xxx..'],
  warn: ['...x...', '..x.x..', '..x.x..', '.x.x.x.', '.x...x.', 'x..x..x', 'xxxxxxx'],
  bolt: ['...xx', '..xx.', '.xxxx', '..xx.', '.xx..', 'x....'],
  chat: ['.xxxxxxx.', 'x.......x', 'x.x.x.x.x', 'x.......x', '.xxxxxxx.', '......xx.', '.......x.'],
  speaker: ['...x.....', '..xx..x..', 'xxxx...x.', 'xxxx.x.x.', 'xxxx...x.', '..xx..x..', '...x.....'],
  mute: ['...x.....', '..xx.....', 'xxxx.x.x.', 'xxxx..x..', 'xxxx.x.x.', '..xx.....', '...x.....']
} as const

export type IconName = keyof typeof ICONS

const cache = new Map<IconName, { width: number; height: number; d: string }>()

function iconPath(name: IconName): { width: number; height: number; d: string } {
  const hit = cache.get(name)
  if (hit) return hit
  const rows = ICONS[name] as readonly string[]
  const [path] = toPaths(rasterize([{ x: 0, y: 0, rows: [...rows] }]))
  const entry = { width: Math.max(...rows.map((row) => row.length)), height: rows.length, d: path?.d ?? '' }
  cache.set(name, entry)
  return entry
}

export function PixelIcon({ name, scale = 2, label }: { name: IconName; scale?: number; label?: string }): JSX.Element {
  const { width, height, d } = iconPath(name)
  return (
    <svg
      className="pixel-icon"
      width={width * scale}
      height={height * scale}
      viewBox={`0 0 ${width} ${height}`}
      shapeRendering="crispEdges"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={d} fill="currentColor" />
    </svg>
  )
}
