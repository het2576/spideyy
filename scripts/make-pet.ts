// Renders Spidey from src/ui/pet/spidey-art.ts into real files:
//   resources/pets/spidey/spritesheet.png   Codex pet sheet, 8 x 9 cells of 192 x 208
//   resources/pets/spidey/extras.png        Spidey-only rows (sleeping, talking, listening, held, look)
//   resources/pets/spidey/pet.json          Codex / Petdex manifest
//   build/icon.png, build/icon.icns         the app icon
//   resources/tray/trayTemplate(@2x).png    the menu bar icon
//
//   npm run pet:build                       (also run by npm run build)
//   npm run pet:build -- --codex            also copies Spidey into ~/.codex/pets and ~/.petdex/pets
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CODEX_ROWS, EXTRA_ROWS, PALETTE, drawPose, renderSheet, type RGBA } from '../src/ui/pet/spidey-art'
import { encodePng } from './png'

const root = resolve(process.cwd())
const petDir = join(root, 'resources', 'pets', 'spidey')
mkdirSync(petDir, { recursive: true })

const main = renderSheet(CODEX_ROWS)
writeFileSync(join(petDir, 'spritesheet.png'), encodePng(main.width, main.height, main.rgba))
const extras = renderSheet(EXTRA_ROWS)
writeFileSync(join(petDir, 'extras.png'), encodePng(extras.width, extras.height, extras.rgba))
writeFileSync(
  join(petDir, 'pet.json'),
  `${JSON.stringify(
    {
      id: 'spidey',
      displayName: 'Spidey',
      description: 'A round little spider-bot who keeps track of what is next and tells you when to rest.',
      spritesheetPath: 'spritesheet.png'
    },
    null,
    2
  )}\n`
)
console.log(`pet: ${main.width}x${main.height} sheet, ${extras.width}x${extras.height} extras`)

// --- app icon: Spidey on a soft plum tile, at a whole pixel scale ----------------------------

function icon(size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4)
  const inset = Math.round(size * 0.1)
  const radius = size * 0.2
  const top = hexToRgba('#3A2C55')
  const bottom = hexToRgba('#1E1530')
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // A rounded square with an anti-aliased edge.
      const qx = Math.max(Math.abs(x + 0.5 - size / 2) - (size / 2 - inset - radius), 0)
      const qy = Math.max(Math.abs(y + 0.5 - size / 2) - (size / 2 - inset - radius), 0)
      const coverage = Math.max(0, Math.min(1, radius - Math.hypot(qx, qy) + 0.5))
      if (coverage <= 0) continue
      const t = (y - inset) / (size - 2 * inset)
      const i = (y * size + x) * 4
      for (let k = 0; k < 3; k++) rgba[i + k] = Math.round(top[k] * (1 - t) + bottom[k] * t)
      rgba[i + 3] = Math.round(255 * coverage)
    }
  }
  const frame = drawPose({ eyes: 'open', bulb: 'glow', mouth: 'smile' })
  const scale = Math.floor((size * 0.72) / 64)
  const offsetX = Math.round((size - 64 * scale) / 2)
  const offsetY = Math.round((size - 69 * scale) / 2 + size * 0.03)
  for (let y = 0; y < 69; y++) {
    for (let x = 0; x < 64; x++) {
      const key = frame.get(x, y)
      if (!key) continue
      const color = PALETTE[key]
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const i = ((offsetY + y * scale + sy) * size + offsetX + x * scale + sx) * 4
          rgba.set(color, i)
        }
      }
    }
  }
  return rgba
}

function hexToRgba(value: string): RGBA {
  return [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16), 255]
}

const buildDir = join(root, 'build')
mkdirSync(buildDir, { recursive: true })
writeFileSync(join(buildDir, 'icon.png'), encodePng(1024, 1024, icon(1024)))

if (process.platform === 'darwin') {
  const iconset = join(mkdtempSync(join(tmpdir(), 'spidey-icon-')), 'icon.iconset')
  mkdirSync(iconset)
  for (const size of [16, 32, 128, 256, 512]) {
    writeFileSync(join(iconset, `icon_${size}x${size}.png`), encodePng(size, size, icon(size)))
    writeFileSync(join(iconset, `icon_${size}x${size}@2x.png`), encodePng(size * 2, size * 2, icon(size * 2)))
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(buildDir, 'icon.icns')])
  rmSync(iconset, { recursive: true, force: true })
  console.log('icon: build/icon.icns')
}

// --- menu bar icon: a template silhouette, eyes cut out --------------------------------------

const TRAY = [
  '.......oo.......',
  '......oooo......',
  '.......oo.......',
  '........o.......',
  '....oooooooo....',
  '..oooooooooooo..',
  '.oooooooooooooo.',
  '.ooo..oooo..ooo.',
  'oooo..oooo..oooo',
  '.oooooooooooooo.',
  '.oooooooooooooo.',
  '..oooooooooooo..',
  '...oooooooooo...',
  '..o.o......o.o..',
  '.o..o......o..o.'
]

function tray(scale: number): { size: number; rgba: Uint8Array } {
  const size = 18 * scale
  const rgba = new Uint8Array(size * size * 4)
  TRAY.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== 'o') continue
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const i = (((y + 2) * scale + sy) * size + (x + 1) * scale + sx) * 4
          rgba.set([0, 0, 0, 255], i)
        }
      }
    }
  })
  return { size, rgba }
}

const trayDir = join(root, 'resources', 'tray')
mkdirSync(trayDir, { recursive: true })
for (const [scale, name] of [
  [1, 'trayTemplate.png'],
  [2, 'trayTemplate@2x.png']
] as const) {
  const { size, rgba } = tray(scale)
  writeFileSync(join(trayDir, name), encodePng(size, size, rgba))
}
console.log('tray: resources/tray/trayTemplate.png')

if (process.argv.includes('--codex')) {
  for (const base of [join(homedir(), '.codex', 'pets'), join(homedir(), '.petdex', 'pets')]) {
    const target = join(base, 'spidey')
    mkdirSync(target, { recursive: true })
    for (const file of ['pet.json', 'spritesheet.png']) cpSync(join(petDir, file), join(target, file))
    console.log(`installed into ${target}`)
  }
}
