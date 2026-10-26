// Dev only: with SPIDEY_SNAPSHOT_DIR set, save PNGs of Spidey's own windows a few seconds after
// launch (and of each panel tab). capturePage reads the app's own pixels, so it needs no Screen
// Recording permission. Used to review the real UI without a person taking screenshots.
import { app, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PanelTab } from '../src/shared/contract'
import { emitTo } from './bus'
import { getPanelWindow, getPetWindow, openPanel } from './windows'

async function save(win: BrowserWindow | null, dir: string, name: string): Promise<void> {
  if (!win || win.isDestroyed()) return
  const image = await win.webContents.capturePage()
  writeFileSync(join(dir, `${name}.png`), image.toPNG())
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export function scheduleSnapshots(): void {
  const dir = process.env['SPIDEY_SNAPSHOT_DIR']
  if (!dir || app.isPackaged) return
  mkdirSync(dir, { recursive: true })
  void (async () => {
    await wait(5000)
    await save(getPetWindow(), dir, 'pet')
    const tabs: PanelTab[] = (process.env['SPIDEY_SNAPSHOT_TABS'] ?? 'now,plan,learn,posts,settings').split(',') as PanelTab[]
    for (const tab of tabs) {
      openPanel(tab)
      emitTo(getPanelWindow(), 'panel.tab', tab)
      await wait(1500)
      await save(getPanelWindow(), dir, `panel-${tab}`)
    }
    await save(getPetWindow(), dir, 'pet-after')
  })()
}
