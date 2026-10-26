// Spidey, drawn in code (PRD 5.1: built in code, original character, no borrowed IP).
//
// A round mint spider-bot: sphere-shaded body with an ink outline, a cream belly, two big glinting
// eyes plus two tiny spider eyes above them, blush, a glowing antenna bulb, two arms that wave and
// type, and six stubby jointed legs that walk in a tripod gait.
//
// Frames are 64 x 69 logical pixels, rendered at 3x into 192 x 208 cells: exactly the Codex pet
// spritesheet format (8 columns; rows idle, running-right, running-left, waving, jumping, failed,
// waiting, running, review). So the same art runs in Spidey, in Codex and in Petdex. A second
// sheet carries Spidey-only rows (sleeping, talking, listening, held, look around).
//
// Pure: no DOM, no Node. A frame is a grid of palette keys; the PNG writer lives in scripts/.

export const FRAME_W = 64
export const FRAME_H = 69
export const SCALE = 3
export const CELL_W = FRAME_W * SCALE // 192
export const CELL_H = 208
export const COLUMNS = 8

export type RGBA = [number, number, number, number]

const hex = (value: string, alpha = 255): RGBA => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16), alpha]

export const PALETTE: Record<string, RGBA> = {
  o: hex('#2A1F3D'), // ink outline, legs, pupils
  O: hex('#4A3B66'), // leg highlight
  D: hex('#2F8F7A'), // body deep shade
  S: hex('#4FB79B'), // body shade
  B: hex('#7FDCC0'), // body base
  L: hex('#A8EED7'), // body light
  H: hex('#E2FCF2'), // body highlight
  c: hex('#CDF3E4'), // belly
  C: hex('#F4FFFA'), // belly light
  w: hex('#FFFFFF'), // eye glints
  q: hex('#9BE8FF'), // small cool glint
  p: hex('#FF8FB0'), // blush
  P: hex('#FFC1D3'), // blush light
  m: hex('#B8325A'), // mouth inside
  t: hex('#FF7A9C'), // tongue
  y: hex('#FFD447'), // bulb
  Y: hex('#FFF3A6'), // bulb light
  k: hex('#D99A00'), // bulb shade
  r: hex('#FF4D5E'), // recording bulb
  R: hex('#FFB0B8'), // recording light
  x: hex('#B7A9CF'), // dim bulb (asleep)
  g: hex('#8E96B8'), // laptop lid
  G: hex('#C3C9E0'), // laptop lid light
  n: hex('#5E6688'), // laptop shade
  e: hex('#63E2C6'), // laptop glow, code
  u: hex('#BFE9FF'), // lens glass
  U: hex('#FFFFFF'), // lens shine
  a: hex('#6CC6FF'), // tear
  s: hex('#FFE27A') // sparkle
}

// --- a tiny raster ------------------------------------------------------------------

export class Px {
  readonly data: (string | null)[]
  constructor(
    readonly w = FRAME_W,
    readonly h = FRAME_H
  ) {
    this.data = new Array<string | null>(w * h).fill(null)
  }
  get(x: number, y: number): string | null {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null
    return this.data[y * this.w + x]
  }
  set(x: number, y: number, key: string | null): void {
    const ix = Math.round(x)
    const iy = Math.round(y)
    if (ix < 0 || iy < 0 || ix >= this.w || iy >= this.h) return
    this.data[iy * this.w + ix] = key
  }
  /** Paints another raster on top; transparent pixels let this one show through. */
  over(top: Px): this {
    for (let i = 0; i < this.data.length; i++) if (top.data[i] !== null) this.data[i] = top.data[i]
    return this
  }
  /** A 1 px ink line around everything drawn on this layer (outside only). */
  outline(key = 'o'): this {
    const add: number[] = []
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y) !== null) continue
        if (this.get(x + 1, y) || this.get(x - 1, y) || this.get(x, y + 1) || this.get(x, y - 1)) add.push(y * this.w + x)
      }
    }
    for (const index of add) this.data[index] = key
    return this
  }
  mirrored(): Px {
    const out = new Px(this.w, this.h)
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) out.data[y * this.w + x] = this.get(this.w - 1 - x, y)
    return out
  }
  isEmpty(): boolean {
    return this.data.every((key) => key === null)
  }
}

/** Filled ellipse; `shade` picks the colour from the surface normal. */
export function ellipse(px: Px, cx: number, cy: number, rx: number, ry: number, shade: (nx: number, ny: number, nz: number) => string | null): void {
  for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++) {
    for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x++) {
      const nx = (x + 0.5 - cx) / rx
      const ny = (y + 0.5 - cy) / ry
      const d = nx * nx + ny * ny
      if (d > 1) continue
      const key = shade(nx, ny, Math.sqrt(1 - d))
      if (key) px.set(x, y, key)
    }
  }
}

export function solid(key: string): () => string {
  return () => key
}

/** Thick line by stamping squares along the segment. */
export function line(px: Px, x0: number, y0: number, x1: number, y1: number, key: string, thick = 1): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2))
  for (let i = 0; i <= steps; i++) {
    const x = x0 + ((x1 - x0) * i) / steps
    const y = y0 + ((y1 - y0) * i) / steps
    for (let oy = 0; oy < thick; oy++) for (let ox = 0; ox < thick; ox++) px.set(Math.floor(x - (thick - 1) / 2) + ox, Math.floor(y - (thick - 1) / 2) + oy, key)
  }
}

export function stamp(px: Px, x: number, y: number, rows: string[]): void {
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) if (row[dx] !== '.') px.set(x + dx, y + dy, row[dx])
  })
}

// 2 x 2 Bayer threshold, for one row of dither at the shade boundary.
const BAYER = [
  [0.25, 0.75],
  [1, 0.5]
]

// --- the character ------------------------------------------------------------------

export type EyeKind = 'open' | 'blink' | 'happy' | 'sleep' | 'sad' | 'wide' | 'down' | 'closed'
export type MouthKind = 'smile' | 'open' | 'small' | 'grin' | 'sad' | 'flat' | 'o' | 'sleepy'
export type ArmPose = 'rest' | 'up' | 'wave1' | 'wave2' | 'type1' | 'type2' | 'hold' | 'cup' | 'hang' | 'cheer' | 'droop' | 'point'
export type LegPose = 'stand' | 'tuck' | 'hang' | 'slump' | 'tap' | { walk: number; facing: 1 | -1 }

export type Pose = {
  dx?: number
  dy?: number
  sx?: number
  sy?: number
  eyes?: EyeKind
  look?: number // -1 left, 0, 1 right
  lookY?: number
  mouth?: MouthKind
  armL?: ArmPose
  armR?: ArmPose
  legs?: LegPose
  sway?: number
  bulb?: 'y' | 'r' | 'dim' | 'glow'
  droop?: number
  blush?: boolean
  prop?: 'laptop' | 'lens'
  propPhase?: number
  tear?: number
  sparkles?: number
  facing?: number
}

const GROUND = 66
const BASE = { cx: 32, cy: 41, rx: 21.5, ry: 19.5 }
const LIGHT = { x: -0.5, y: -0.72, z: 0.48 }

function bodyShade(nx: number, ny: number, nz: number, x: number, y: number): string {
  const len = Math.hypot(LIGHT.x, LIGHT.y, LIGHT.z)
  const lit = (nx * LIGHT.x + ny * LIGHT.y + nz * LIGHT.z) / len
  const edge = nx * nx + ny * ny
  // Reflected light along the lower right rim keeps the sphere from going flat and muddy.
  if (edge > 0.78 && nx > 0.35 && ny > 0.2) return 'B'
  if (lit > 0.55) return 'L'
  if (lit > 0.18) return 'B'
  if (lit > -0.12) return lit < -0.04 && BAYER[y & 1][x & 1] > 0.5 ? 'D' : 'S'
  return 'D'
}

type Body = { cx: number; cy: number; rx: number; ry: number }

/** Leg layer: a 2 px core in the leg colour, outlined by the caller, with a little foot pad. */
function legsLayer(body: Body, pose: LegPose, front: boolean): Px {
  const px = new Px()
  // Per side: [hip x, hip y, knee x, knee y, foot x] as offsets from the body centre.
  const legs: [number, number, number, number, number][] = front
    ? [
        [-11, 16, -15, 19, -14],
        [-15, 13, -21, 14, -21]
      ]
    : [[-17, 9, -25, 8, -27]]
  const ids = front ? [0, 1] : [2]
  const scale = body.rx / BASE.rx

  for (const side of [-1, 1]) {
    legs.forEach(([hx, hy, kx, ky, fx], i) => {
      const leg = ids[i]
      const hip = { x: body.cx + side * Math.abs(hx) * scale, y: body.cy + hy }
      let knee = { x: body.cx + side * Math.abs(kx) * scale, y: body.cy + ky }
      let foot = { x: body.cx + side * Math.abs(fx), y: GROUND - 1 }

      if (pose === 'tuck') {
        knee = { x: hip.x + side * 4, y: hip.y + 2 }
        foot = { x: hip.x + side * 3, y: hip.y + 5 }
      } else if (pose === 'hang') {
        knee = { x: hip.x + side * 2, y: hip.y + 5 }
        foot = { x: hip.x + side * 1, y: hip.y + 10 - leg }
      } else if (pose === 'slump') {
        knee = { x: hip.x + side * 7, y: hip.y + 1 }
        foot = { x: hip.x + side * 11, y: GROUND - 1 }
      } else if (pose === 'tap' && side === 1 && leg === 0) {
        knee = { x: knee.x + 1, y: knee.y - 2 }
        foot = { x: foot.x + 1, y: GROUND - 4 }
      } else if (typeof pose === 'object') {
        // Tripod gait: legs 0 and 2 of one side move with leg 1 of the other side.
        const group = (leg % 2 === 0) === (side === -1) ? 0 : 4
        const phase = ((pose.walk + group) % 8) / 8
        const lift = phase < 0.5 ? Math.sin(phase * 2 * Math.PI) * 3 : 0
        const swing = Math.cos(phase * 2 * Math.PI) * 2 * pose.facing
        knee = { x: knee.x + swing / 2, y: knee.y - lift / 2 }
        foot = { x: foot.x + swing, y: GROUND - 1 - lift }
      }
      line(px, hip.x, hip.y, knee.x, knee.y, 'O', 2)
      line(px, knee.x, knee.y, foot.x, foot.y, 'O', 2)
      stamp(px, Math.round(foot.x) - 1, Math.round(foot.y), ['OOO'])
    })
  }
  return px.outline()
}

function armLayer(body: Body, pose: ArmPose, side: -1 | 1, phase: number): Px {
  const px = new Px()
  const shoulder = { x: body.cx + side * (body.rx - 4), y: body.cy + 4 }
  let elbow = { x: shoulder.x + side * 3, y: shoulder.y + 5 }
  let hand = { x: shoulder.x - side * 1, y: shoulder.y + 9 }
  switch (pose) {
    case 'up':
    case 'cheer':
      elbow = { x: shoulder.x + side * 6, y: shoulder.y - 5 }
      hand = { x: shoulder.x + side * 7, y: shoulder.y - 12 - (pose === 'cheer' ? phase % 2 : 0) }
      break
    case 'wave1':
      elbow = { x: shoulder.x + side * 6, y: shoulder.y - 4 }
      hand = { x: shoulder.x + side * 5, y: shoulder.y - 12 }
      break
    case 'wave2':
      elbow = { x: shoulder.x + side * 6, y: shoulder.y - 4 }
      hand = { x: shoulder.x + side * 10, y: shoulder.y - 10 }
      break
    case 'type1':
    case 'type2': {
      const lift = (pose === 'type1') === (side === -1) ? 2 : 0
      elbow = { x: shoulder.x + side * 1, y: shoulder.y + 5 }
      hand = { x: body.cx + side * 7, y: body.cy + 11 - lift }
      break
    }
    case 'hold':
      elbow = { x: shoulder.x + side * 2, y: shoulder.y + 6 }
      hand = { x: body.cx + side * 13, y: body.cy + 14 }
      break
    case 'cup':
      elbow = { x: shoulder.x + side * 5, y: shoulder.y - 2 }
      hand = { x: shoulder.x + side * 2, y: shoulder.y - 9 }
      break
    case 'point':
      elbow = { x: shoulder.x + side * 6, y: shoulder.y + 1 }
      hand = { x: shoulder.x + side * 11, y: shoulder.y - 3 }
      break
    case 'hang':
      elbow = { x: shoulder.x + side * 5, y: shoulder.y - 6 }
      hand = { x: shoulder.x + side * 4, y: shoulder.y - 14 }
      break
    case 'droop':
      elbow = { x: shoulder.x + side * 3, y: shoulder.y + 6 }
      hand = { x: shoulder.x + side * 3, y: shoulder.y + 12 }
      break
    case 'rest':
      break
  }
  line(px, shoulder.x, shoulder.y, elbow.x, elbow.y, 'O', 2)
  line(px, elbow.x, elbow.y, hand.x, hand.y, 'O', 2)
  // A round mint mitten, so a hand reads clearly against the belly and the legs.
  stamp(px, Math.round(hand.x) - 2, Math.round(hand.y) - 2, ['.LL.', 'LBBB', 'BBBS', '.SS.'])
  return px.outline()
}

function eyesLayer(px: Px, body: Body, kind: EyeKind, look: number, lookY: number): void {
  const spread = 8 * (body.rx / BASE.rx)
  for (const side of [-1, 1]) {
    const ex = Math.round(body.cx + side * spread + look)
    const ey = Math.round(body.cy - 2 + lookY)
    switch (kind) {
      case 'open':
      case 'wide':
      case 'sad':
      case 'down': {
        const big = kind === 'wide'
        const ry = kind === 'down' ? 3.2 : big ? 4.9 : 4.4
        ellipse(px, ex + 0.5, ey + 0.5, big ? 3.9 : 3.4, ry, solid('o'))
        const gy = kind === 'down' ? ey - 1 : ey - 3
        stamp(px, ex - 2, gy, big ? ['www', 'ww.'] : ['ww', 'ww'])
        px.set(ex + 1, ey + 2, 'q')
        px.set(ex + 2, ey + 2, 'q')
        if (kind === 'sad') line(px, ex - side * 4, ey - 7, ex + side * 1, ey - 8, 'o', 1)
        break
      }
      case 'blink':
        stamp(px, ex - 3, ey + 1, ['o.....o', '.ooooo.'])
        break
      case 'closed':
        line(px, ex - 3, ey + 1, ex + 3, ey + 1, 'o', 1)
        break
      case 'happy':
        stamp(px, ex - 3, ey - 1, ['..ooo..', '.o...o.', 'o.....o'])
        break
      case 'sleep':
        stamp(px, ex - 3, ey, ['o.....o', '.o...o.', '..ooo..'])
        break
    }
  }
  // Two tiny spider eyes up on the forehead: the detail that makes Spidey a spider.
  if (kind !== 'sleep' && kind !== 'closed') {
    for (const side of [-1, 1]) {
      const tx = Math.round(body.cx + side * 4 + look * 0.5)
      const ty = Math.round(body.cy - 11 + lookY * 0.5)
      stamp(px, tx - 1, ty, kind === 'blink' ? ['...', 'ooo'] : ['wo', 'oo'])
    }
  }
}

function mouthLayer(px: Px, body: Body, kind: MouthKind, look: number): void {
  const mx = Math.round(body.cx + look * 0.6)
  const my = Math.round(body.cy + 4)
  const rows: Record<MouthKind, string[]> = {
    smile: ['o.o.o', '.o.o.'],
    open: ['.ooo.', 'ommmo', 'omtmo', '.ooo.'],
    small: ['.oo.', '.oo.'],
    grin: ['ooooooo', 'ommmmmo', '.omttmo', '..oooo.'],
    sad: ['.ooo.', 'o...o'],
    flat: ['ooo'],
    o: ['.oo.', 'o..o', '.oo.'],
    sleepy: ['oo']
  }
  const shape = rows[kind]
  stamp(px, mx - Math.floor(shape[0].length / 2), my, shape)
}

function antennaLayer(body: Body, sway: number, bulb: Pose['bulb'], droop: number): Px {
  const px = new Px()
  const base = { x: body.cx + 3, y: body.cy - body.ry + 1 }
  const tip = { x: base.x + 3 + sway + droop * 3, y: base.y - 9 + droop * 4 }
  const mid = { x: base.x + 1 + sway * 0.4, y: base.y - 5 + droop }
  line(px, base.x, base.y, mid.x, mid.y, 'o', 1)
  line(px, mid.x, mid.y, tip.x, tip.y, 'o', 1)
  const ramp = bulb === 'r' ? ['m', 'r', 'R'] : bulb === 'dim' ? ['x', 'x', 'C'] : ['k', 'y', 'Y']
  const head = new Px()
  ellipse(head, tip.x + 0.5, tip.y - 2.5, 3.4, 3.4, (nx, ny) => (nx + ny < -0.55 ? ramp[2] : nx + ny > 0.55 ? ramp[0] : ramp[1]))
  head.outline()
  head.set(Math.round(tip.x) - 1, Math.round(tip.y) - 4, 'w')
  if (bulb === 'glow') {
    for (const [ox, oy] of [[-6, -3], [6, -3], [0, -9], [-4, -7], [4, -7]]) head.set(Math.round(tip.x) + ox, Math.round(tip.y) + oy, 's')
  }
  return px.over(head)
}

function laptopLayer(body: Body, phase: number): Px {
  const px = new Px()
  const width = 28
  const left = Math.round(body.cx - width / 2)
  const top = Math.round(body.cy + 6)
  // The lid faces us: a slab with a glowing logo, the keyboard edge below it.
  for (let y = 0; y < 11; y++) {
    for (let x = 0; x < width; x++) px.set(left + x, top + y, y === 0 || x === 0 ? 'G' : y > 8 ? 'n' : 'g')
  }
  stamp(px, left + width / 2 - 2, top + 3, ['.ee.', 'eeee', '.ee.'])
  for (let x = -2; x < width + 2; x++) px.set(left + x, top + 11, x < 0 || x >= width ? 'n' : 'G')
  px.outline()
  // Little bits of code float up while Spidey types.
  const bits = [['eee', 'e.e'], ['e.e', '.e.'], ['ee', 'e.']][phase % 3]
  stamp(px, left + 4 + (phase % 3) * 8, top - 7 - (phase % 4), bits)
  return px
}

function lensLayer(body: Body, phase: number): Px {
  const px = new Px()
  const lx = Math.round(body.cx + 8 + Math.sin((phase / 6) * Math.PI * 2) * 3)
  const ly = Math.round(body.cy + 8)
  line(px, lx + 4, ly + 4, lx + 8, ly + 9, 'n', 2)
  ellipse(px, lx + 0.5, ly + 0.5, 6, 6, (nx, ny) => (nx * nx + ny * ny > 0.6 ? 'g' : nx + ny < -0.6 ? 'U' : 'u'))
  return px.outline()
}

function sparkle(px: Px, x: number, y: number, big: boolean): void {
  stamp(px, x - (big ? 2 : 1), y - (big ? 2 : 1), big ? ['..s..', '..s..', 'ssYss', '..s..', '..s..'] : ['.s.', 'sYs', '.s.'])
}

/** One frame from a pose. Layer order: back legs, body, front legs, antenna, face, props, arms. */
export function drawPose(pose: Pose): Px {
  const body: Body = {
    cx: BASE.cx + (pose.dx ?? 0),
    cy: BASE.cy + (pose.dy ?? 0),
    rx: BASE.rx * (pose.sx ?? 1),
    ry: BASE.ry * (pose.sy ?? 1)
  }
  // Squash keeps the bottom of the body where it was, so it sits on its legs.
  body.cy += BASE.ry - body.ry
  const legs: LegPose = pose.legs ?? 'stand'
  const look = pose.look ?? 0
  const lookY = pose.lookY ?? 0

  const frame = new Px()
  frame.over(legsLayer(body, legs, false))

  const shell = new Px()
  ellipse(shell, body.cx, body.cy, body.rx, body.ry, (nx, ny, nz) => bodyShade(nx, ny, nz, Math.round(body.cx + nx * body.rx), Math.round(body.cy + ny * body.ry)))
  // Belly: a soft cream patch, lighter at the top.
  ellipse(shell, body.cx + look * 0.8, body.cy + 10, body.rx * 0.56, body.ry * 0.4, (_nx, ny) => (ny < -0.2 ? 'C' : 'c'))
  // Gloss: a clean light patch with a hard white glint, upper left.
  const gx = body.cx - body.rx * 0.45
  const gy = body.cy - body.ry * 0.55
  ellipse(shell, gx, gy, body.rx * 0.24, body.ry * 0.16, solid('H'))
  stamp(shell, Math.round(gx) - 2, Math.round(gy) - 1, ['.ww', 'ww.'])
  shell.outline()
  frame.over(shell)
  frame.over(legsLayer(body, legs, true))
  frame.over(antennaLayer(body, pose.sway ?? 0, pose.bulb ?? 'y', pose.droop ?? 0))

  const face = new Px()
  if (pose.blush !== false) {
    for (const side of [-1, 1]) stamp(face, Math.round(body.cx + side * 13.5 + look) - 2, Math.round(body.cy + 3), ['.PPp.', 'ppppp'])
  }
  eyesLayer(face, body, pose.eyes ?? 'open', look, lookY)
  mouthLayer(face, body, pose.mouth ?? 'smile', look)
  frame.over(face)

  if (pose.prop === 'laptop') frame.over(laptopLayer(body, pose.propPhase ?? 0))
  if (pose.prop === 'lens') frame.over(lensLayer(body, pose.propPhase ?? 0))
  frame.over(armLayer(body, pose.armL ?? 'rest', -1, pose.propPhase ?? 0))
  frame.over(armLayer(body, pose.armR ?? 'rest', 1, pose.propPhase ?? 0))

  if (pose.tear !== undefined) {
    const tx = Math.round(body.cx - 10 + look)
    const ty = Math.round(body.cy + 1 + pose.tear * 3)
    stamp(frame, tx, ty, ['.a.', 'aaa', 'aaa', '.a.'])
  }
  if (pose.sparkles) {
    const spots: [number, number, boolean][] = [
      [7, 14, true],
      [57, 10, false],
      [4, 36, false],
      [59, 30, true]
    ]
    spots.slice(0, pose.sparkles).forEach(([x, y, big]) => sparkle(frame, x, y, big))
  }
  return frame
}

// --- the rows -------------------------------------------------------------------------

/** Codex pet rows, in order (8 x 9 sheet). */
export const CODEX_ROWS = ['idle', 'running-right', 'running-left', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review'] as const
/** Spidey-only rows, in a second sheet with the same cell size. */
export const EXTRA_ROWS = ['sleeping', 'talking', 'listening', 'held', 'look'] as const

export type RowName = (typeof CODEX_ROWS)[number] | (typeof EXTRA_ROWS)[number]

const breath = [1, 1.01, 1.02, 1.03, 1.03, 1.02, 1.01, 1]

function walk(facing: 1 | -1): Pose[] {
  return Array.from({ length: 8 }, (_, f) => ({
    dy: f % 4 === 1 || f % 4 === 2 ? -1 : 0,
    sy: f % 4 === 0 ? 0.98 : 1.01,
    look: facing * 2,
    legs: { walk: f, facing },
    armL: f % 4 < 2 ? 'rest' : 'droop',
    armR: f % 4 < 2 ? 'droop' : 'rest',
    sway: -facing * (f % 2),
    mouth: 'smile'
  }))
}

export function rowPoses(row: RowName): Pose[] {
  switch (row) {
    case 'idle':
      return breath.map((sy, f) => ({
        sy,
        sx: 2 - sy,
        eyes: f === 5 ? 'blink' : 'open',
        sway: f < 4 ? 0 : 1,
        bulb: f === 3 || f === 4 ? 'glow' : 'y'
      }))
    case 'running-right':
      return walk(1)
    case 'running-left':
      return walk(1).map((pose) => ({ ...pose, mirror: true }) as Pose)
    case 'waving':
      return [0, 1, 2, 3, 4, 5].map((f) => ({
        armR: f % 2 === 0 ? 'wave1' : 'wave2',
        eyes: f === 2 || f === 3 ? 'happy' : 'open',
        mouth: f % 2 === 0 ? 'open' : 'smile',
        sway: f % 2,
        dy: f % 2 === 0 ? 0 : -1
      }))
    case 'jumping': {
      const arc: [number, number, number, LegPose, number][] = [
        // dy, sx, sy, legs, sparkles
        [2, 1.1, 0.88, 'stand', 0],
        [-6, 0.92, 1.1, 'tuck', 0],
        [-12, 0.96, 1.04, 'tuck', 2],
        [-13, 1, 1, 'tuck', 4],
        [-6, 0.95, 1.06, 'stand', 3],
        [2, 1.1, 0.88, 'stand', 1],
        [0, 1, 1, 'stand', 0]
      ]
      return arc.map(([dy, sx, sy, legs, sparkles]) => ({
        dy,
        sx,
        sy,
        legs,
        sparkles,
        eyes: 'happy',
        mouth: 'grin',
        armL: dy < -4 ? 'cheer' : 'rest',
        armR: dy < -4 ? 'cheer' : 'rest',
        bulb: sparkles > 2 ? 'glow' : 'y'
      }))
    }
    case 'failed':
      return [0, 1, 2, 3, 4, 5, 6, 7].map((f) => ({
        eyes: f < 6 ? 'sad' : 'closed',
        mouth: f < 3 ? 'sad' : 'flat',
        tear: f >= 1 && f <= 4 ? f - 1 : undefined,
        sy: 1 - Math.min(f, 6) * 0.025,
        sx: 1 + Math.min(f, 6) * 0.02,
        droop: Math.min(1, f / 5),
        armL: 'droop',
        armR: 'droop',
        legs: f > 4 ? 'slump' : 'stand',
        blush: false
      }))
    case 'waiting':
      return [0, 1, 2, 3, 4, 5].map((f) => ({
        eyes: f === 4 ? 'blink' : 'wide',
        mouth: 'small',
        legs: f % 2 === 0 ? 'tap' : 'stand',
        bulb: f % 3 === 0 ? 'glow' : 'y',
        lookY: -1,
        armL: 'rest',
        armR: f >= 2 && f <= 3 ? 'point' : 'rest'
      }))
    case 'running':
      return [0, 1, 2, 3, 4, 5, 6, 7].map((f) => ({
        prop: 'laptop',
        propPhase: f,
        eyes: f === 6 ? 'blink' : 'down',
        lookY: 1,
        mouth: f % 4 === 0 ? 'small' : 'flat',
        armL: f % 2 === 0 ? 'type1' : 'type2',
        armR: f % 2 === 0 ? 'type1' : 'type2',
        dy: f % 2,
        bulb: f % 4 === 1 ? 'glow' : 'y'
      }))
    case 'review':
      return [0, 1, 2, 3, 4, 5].map((f) => ({
        prop: 'lens',
        propPhase: f,
        eyes: f === 3 ? 'blink' : 'down',
        look: Math.round(Math.sin((f / 6) * Math.PI * 2) * 1.5),
        lookY: 1,
        mouth: 'o',
        armR: 'hold',
        sway: f % 2
      }))
    case 'sleeping':
      return [0, 1, 2, 3, 4, 5].map((f) => ({
        eyes: 'sleep',
        mouth: 'sleepy',
        sy: 0.9 + (f < 3 ? f : 5 - f) * 0.012,
        sx: 1.06,
        legs: 'tuck',
        bulb: 'dim',
        droop: 0.6,
        armL: 'rest',
        armR: 'rest'
      }))
    case 'talking':
      return [0, 1, 2, 3, 4, 5].map((f) => ({
        mouth: ['open', 'smile', 'open', 'small', 'open', 'smile'][f] as MouthKind,
        eyes: f === 4 ? 'blink' : 'open',
        armR: f >= 2 && f <= 3 ? 'point' : 'rest',
        dy: f % 2 === 0 ? 0 : -1,
        sway: f % 2
      }))
    case 'listening':
      return [0, 1, 2, 3, 4, 5].map((f) => ({
        eyes: f === 5 ? 'blink' : 'wide',
        mouth: 'o',
        armL: 'cup',
        bulb: f % 2 === 0 ? 'r' : 'glow',
        look: -1,
        lookY: -1,
        sway: f % 2
      }))
    case 'held':
      return [0, 1, 2, 3].map((f) => ({
        legs: 'hang',
        eyes: 'wide',
        mouth: f % 2 === 0 ? 'open' : 'o',
        armL: 'hang',
        armR: 'hang',
        sway: f % 2 === 0 ? -1 : 1,
        dy: -3
      }))
    case 'look':
      return [0, 1, 2, 3, 4, 5, 6, 7].map((f) => ({
        look: [0, -2, -2, -2, 0, 2, 2, 0][f],
        eyes: f === 4 ? 'blink' : 'open',
        mouth: f > 4 && f < 7 ? 'small' : 'smile',
        sway: [0, -1, -1, 0, 0, 1, 1, 0][f]
      }))
  }
}

export function rowFrames(row: RowName): Px[] {
  return rowPoses(row).map((pose) => {
    const frame = drawPose(pose)
    return (pose as Pose & { mirror?: boolean }).mirror ? frame.mirrored() : frame
  })
}

/** RGBA pixels of a whole sheet: one row per name, 8 columns, 3x scale, 192 x 208 cells. */
export function renderSheet(rows: readonly RowName[]): { width: number; height: number; rgba: Uint8Array } {
  return renderFrames(rows.map((row) => rowFrames(row)), PALETTE)
}

/**
 * Any frames in any palette, laid out as a Codex pet sheet (192 x 208 cells). Skins may draw at
 * a lower resolution with a bigger scale, e.g. 48 x 52 at 4x for chunkier pixels.
 */
export function renderFrames(
  rows: Px[][],
  palette: Record<string, RGBA>,
  size: { w: number; h: number; scale: number } = { w: FRAME_W, h: FRAME_H, scale: SCALE }
): { width: number; height: number; rgba: Uint8Array } {
  const width = CELL_W * COLUMNS
  const height = CELL_H * rows.length
  const rgba = new Uint8Array(width * height * 4)
  rows.forEach((frames, r) => {
    frames
      .slice(0, COLUMNS)
      .forEach((frame, c) => {
        // Bottom-align the frame inside the 208 px cell, centred horizontally.
        const top = r * CELL_H + (CELL_H - size.h * size.scale)
        const left = c * CELL_W + Math.floor((CELL_W - size.w * size.scale) / 2)
        for (let y = 0; y < size.h; y++) {
          for (let x = 0; x < size.w; x++) {
            const key = frame.get(x, y)
            if (!key) continue
            const color = palette[key]
            if (!color) continue
            for (let sy = 0; sy < size.scale; sy++) {
              for (let sx = 0; sx < size.scale; sx++) {
                const i = ((top + y * size.scale + sy) * width + left + x * size.scale + sx) * 4
                rgba[i] = color[0]
                rgba[i + 1] = color[1]
                rgba[i + 2] = color[2]
                rgba[i + 3] = color[3]
              }
            }
          }
        }
      })
  })
  return { width, height, rgba }
}
