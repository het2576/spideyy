// Pixel glyphs drawn over any pet, so every skin (Spidey, a Codex pet, a Petdex pet) shows the
// same signals: Z's while asleep, "!" for a nudge, dots while thinking, a red light while the
// microphone is on (PRD 9.3: never record silently). Plus the tiny grid-to-SVG renderer the
// panel icons share.

export type Layer = { x: number; y: number; rows: string[] }

export const OVERLAY_PALETTE: Record<string, string> = {
  o: '#2A1F3D',
  w: '#FFFFFF',
  y: '#FFD447',
  r: '#FF4D5E',
  R: '#FFB0B8'
}

export function rasterize(layers: Layer[]): Map<string, string> {
  const cells = new Map<string, string>()
  for (const layer of layers) {
    layer.rows.forEach((row, dy) => {
      for (let dx = 0; dx < row.length; dx++) {
        const key = row[dx]
        if (key === '.' || key === ' ') continue
        cells.set(`${layer.x + dx},${layer.y + dy}`, key)
      }
    })
  }
  return cells
}

/** One SVG path per colour, with horizontal runs merged. */
export function toPaths(cells: Map<string, string>, palette: Record<string, string> = OVERLAY_PALETTE): { color: string; d: string }[] {
  const byColor = new Map<string, Map<number, number[]>>()
  for (const [position, key] of cells) {
    const [x, y] = position.split(',').map(Number)
    const rows = byColor.get(key) ?? new Map<number, number[]>()
    rows.set(y, [...(rows.get(y) ?? []), x])
    byColor.set(key, rows)
  }
  const out: { color: string; d: string }[] = []
  for (const [key, rows] of byColor) {
    const parts: string[] = []
    for (const [y, xs] of [...rows.entries()].sort((a, b) => a[0] - b[0])) {
      xs.sort((a, b) => a - b)
      let start = xs[0]
      let previous = xs[0]
      for (let index = 1; index <= xs.length; index++) {
        const x = xs[index]
        if (x === previous + 1) {
          previous = x
          continue
        }
        parts.push(`M${start} ${y}h${previous - start + 1}v1h${-(previous - start + 1)}z`)
        start = x
        previous = x
      }
    }
    out.push({ color: palette[key] ?? key, d: parts.join('') })
  }
  return out
}

/** An ink outline around a glyph so it reads on any wallpaper. */
export function outlined(rows: string[], fill = 'w'): string[] {
  const height = rows.length + 2
  const width = Math.max(...rows.map((row) => row.length)) + 2
  const filled = (x: number, y: number): boolean => {
    const row = rows[y - 1]
    return row !== undefined && row[x - 1] !== undefined && row[x - 1] !== '.'
  }
  const out: string[] = []
  for (let y = 0; y < height; y++) {
    let line = ''
    for (let x = 0; x < width; x++) {
      if (filled(x, y)) line += fill
      else if (filled(x + 1, y) || filled(x - 1, y) || filled(x, y + 1) || filled(x, y - 1)) line += 'o'
      else line += '.'
    }
    out.push(line)
  }
  return out
}

export const GLYPHS = {
  bang: outlined(['xx', 'xx', 'xx', '..', 'xx'], 'y'),
  zBig: outlined(['xxxx', '..x.', '.x..', 'xxxx']),
  zSmall: outlined(['xxx', '.x.', 'xxx']),
  dot: outlined(['xx', 'xx']),
  rec: outlined(['.xx.', 'xxxx', 'xxxx', '.xx.'], 'r')
}

export function glyphPaths(rows: string[]): { color: string; d: string; width: number; height: number }[] {
  const width = Math.max(...rows.map((row) => row.length))
  return toPaths(rasterize([{ x: 0, y: 0, rows }])).map((path) => ({ ...path, width, height: rows.length }))
}
