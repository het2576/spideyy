// Menu bar icon plus the same menu on right-click of the pet (PRD 5.2): ask for the next thing,
// switch mode, say how much time there is, snooze, talk, settings, and the escape hatches (bring
// Spidey back to the Dock, hide it) from the risk table in PRD 19.
import { Menu, Tray, app, nativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Mode } from '../src/core/types'
import { callTool } from '../src/agent/tools'
import { deleteSetting, getSetting, RUNTIME_KEYS } from '../src/db/settings'
import { emit } from './bus'
import { presentSuggestion } from './companion'
import { db, toolContext } from './context'
import { currentPet } from './pets'
import { getMode, MODE_LABEL, MODES, setMode } from './state'
import { toggleVoice } from './voice'
import { getPetWindow, openPanel, resetPetPosition } from './windows'

let tray: Tray | null = null

function resource(...parts: string[]): string | null {
  const candidates = [join(process.resourcesPath, ...parts), join(__dirname, '../../resources', ...parts)]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

function trayIcon(): Electron.NativeImage {
  const file = resource('tray', 'trayTemplate.png')
  const image = file ? nativeImage.createFromPath(file) : nativeImage.createEmpty()
  image.setTemplateImage(true)
  return image
}

function snoozeLabel(): string {
  const until = getSetting(db(), RUNTIME_KEYS.snoozeUntil)
  if (!until || new Date(until).getTime() <= Date.now()) return 'Snooze nudges'
  const time = new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return `Snoozed until ${time}`
}

function changed(): void {
  emit('data.changed', 'menu')
  refreshTray()
}

export function buildMenu(): Menu {
  const current = getMode()
  const hotkey = getSetting(db(), 'hotkey') ?? 'Alt+Space'
  const pet = getPetWindow()
  // The character's name follows the chosen pet; "Quit Spidey" stays, because that is the app.
  const name = currentPet().name
  const snooze = (minutes: number): void => {
    void callTool('snooze_nudges', { minutes }, toolContext())
    changed()
  }
  const available = (minutes: number): void => {
    void callTool('set_available_minutes', { minutes }, toolContext())
    changed()
  }

  return Menu.buildFromTemplate([
    { label: `${name}, ${MODE_LABEL[current]} mode`, enabled: false },
    { label: 'What should I do now?', click: () => void presentSuggestion('manual') },
    { label: `Open ${name}`, click: () => openPanel('now') },
    { type: 'separator' },
    ...MODES.map((mode: Mode) => ({
      label: MODE_LABEL[mode],
      type: 'radio' as const,
      checked: mode === current,
      click: () => setMode(mode)
    })),
    { type: 'separator' },
    {
      label: 'I have...',
      submenu: [
        { label: '15 minutes', click: () => available(15) },
        { label: '30 minutes', click: () => available(30) },
        { label: '1 hour', click: () => available(60) },
        { type: 'separator' },
        {
          label: 'Clear',
          click: () => {
            deleteSetting(db(), RUNTIME_KEYS.availableMinutes)
            deleteSetting(db(), RUNTIME_KEYS.availableUntil)
            changed()
          }
        }
      ]
    },
    {
      label: snoozeLabel(),
      submenu: [
        { label: '30 minutes', click: () => snooze(30) },
        { label: '1 hour', click: () => snooze(60) },
        { label: '2 hours', click: () => snooze(120) },
        { type: 'separator' },
        {
          label: 'Resume nudges',
          click: () => {
            deleteSetting(db(), RUNTIME_KEYS.snoozeUntil)
            changed()
          }
        }
      ]
    },
    { label: `Talk to ${name}`, accelerator: hotkey, click: () => toggleVoice() },
    { type: 'separator' },
    { label: 'Settings...', click: () => openPanel('settings') },
    { label: `Bring ${name} back to the Dock`, click: () => resetPetPosition() },
    {
      label: pet?.isVisible() ? `Hide ${name}` : `Show ${name}`,
      click: () => {
        const win = getPetWindow()
        if (!win) return
        if (win.isVisible()) win.hide()
        else win.showInactive()
        refreshTray()
      }
    },
    { type: 'separator' },
    { label: 'Quit Spidey', click: () => app.quit() }
  ])
}

export function refreshTray(): void {
  tray?.setContextMenu(buildMenu())
  tray?.setToolTip(`${currentPet().name}, ${MODE_LABEL[getMode()]}`)
}

export function createTray(): Tray {
  tray = new Tray(trayIcon())
  refreshTray()
  return tray
}

/** Right-click on the pet shows the same menu (PRD 5.2). */
export function popupPetMenu(): void {
  const pet = getPetWindow()
  if (pet) buildMenu().popup({ window: pet })
}
