// Where the panel opens: beside the pet, never on top of it.
import { describe, expect, it } from 'vitest'
import { placePanel } from '../../electron/windows'

const work = { x: 0, y: 25, width: 1512, height: 920 }
const panel = { width: 408, height: 640 }
// The pet window is 340 wide; the sprite stands 194 to 322 px inside it.
const petAt = (x: number, y = 545) => ({ x, y, width: 340, height: 400 })
const sprite = (x: number) => ({ left: x + 194, right: x + 322 })

describe('placePanel', () => {
  it('opens to the left of the pet when it fits, without covering it', () => {
    const at = placePanel(petAt(231), work, panel)
    expect(at.x + panel.width).toBeLessThanOrEqual(sprite(231).left)
    expect(at.x).toBeGreaterThanOrEqual(work.x)
  })

  it('opens to the right when the pet is at the left edge', () => {
    const at = placePanel(petAt(-150), work, panel)
    expect(at.x).toBeGreaterThanOrEqual(sprite(-150).right)
  })

  it('stays on screen and bottom-aligns with the pet', () => {
    const at = placePanel(petAt(1172), work, panel)
    expect(at.x).toBeGreaterThanOrEqual(work.x)
    expect(at.x + panel.width).toBeLessThanOrEqual(work.x + work.width)
    expect(at.y + panel.height).toBeLessThanOrEqual(work.y + work.height)
    expect(at.y).toBeGreaterThanOrEqual(work.y)
  })
})
