// The two windows:
//   pet    transparent, frameless, always on top, every Space; Spidey plus the speech bubble.
//          By default it sits on the Dock at the bottom right, and it remembers where it was dragged.
//          Click-through except on the pet and the bubble (PRD 13.2).
//   panel  a native popover beside the pet: Now, Plan, Learn, Posts, Settings. Hidden, not closed,
//          so it opens instantly.
import { app, BrowserWindow, screen, shell } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PanelTab } from '../src/shared/contract'
import { emitTo } from './bus'

export const PET_WINDOW = { width: 340, height: 400 }
const PANEL_WINDOW = { width: 408, height: 640 }
const DOCK_MARGIN = 20

type Position = { x: number; y: number }

let pet: BrowserWindow | null = null
let panel: BrowserWindow | null = null
let showOverFullscreen = false

function positionFile(): string {
  return join(app.getPath('userData'), 'pet-window.json')
}

/** Feet on the Dock: the bottom of the work area is the top of the Dock. */
export function dockPosition(): Position {
  const { workArea } = screen.getPrimaryDisplay()
  return {
    x: Math.round(workArea.x + workArea.width - PET_WINDOW.width - DOCK_MARGIN),
    y: Math.round(workArea.y + workArea.height - PET_WINDOW.height)
  }
}

function onSomeDisplay(position: Position): boolean {
  const centre = { x: position.x + PET_WINDOW.width / 2, y: position.y + PET_WINDOW.height - 40 }
  return screen.getAllDisplays().some(({ bounds }) => centre.x >= bounds.x && centre.x <= bounds.x + bounds.width && centre.y >= bounds.y && centre.y <= bounds.y + bounds.height)
}

function loadPosition(): Position {
  try {
    if (!existsSync(positionFile())) return dockPosition()
    const parsed = JSON.parse(readFileSync(positionFile(), 'utf8')) as Partial<Position>
    if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number') return dockPosition()
    const position = { x: parsed.x, y: parsed.y }
    // A monitor that was unplugged must not strand Spidey off screen.
    return onSomeDisplay(position) ? position : dockPosition()
  } catch {
    return dockPosition()
  }
}

export function savePetPosition(): void {
  if (!pet || pet.isDestroyed()) return
  const [x, y] = pet.getPosition()
  try {
    writeFileSync(positionFile(), JSON.stringify({ x, y }), 'utf8')
  } catch {
    // Position memory is a convenience; never crash over it.
  }
}

function loadRoute(win: BrowserWindow, route: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(`${devUrl}#${route}`)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: route })
}

/** One line per window problem, for finding out later why Spidey went blank. Kept small. */
function logWindow(route: string, message: string): void {
  try {
    const dir = join(app.getPath('userData'), 'logs')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'windows.log')
    if (existsSync(file) && statSync(file).size > 200_000) writeFileSync(file, '')
    appendFileSync(file, `${new Date().toISOString()} ${route} ${message}\n`)
  } catch {
    // Logging must never be the thing that breaks the window.
  }
}

const WATCHDOG_MS = 15_000
const HANG_MS = 5_000

/**
 * Keeps a window's page alive. When a renderer dies Electron leaves the window up with no page,
 * which for the pet means an invisible Spidey; a failed or stalled load does the same. Each case
 * reloads the route, and a watchdog catches anything the events miss.
 */
function keepAlive(win: BrowserWindow, route: string): void {
  const wc = win.webContents
  let retries = 0
  let hang: NodeJS.Timeout | null = null
  let lastLoad = Date.now()
  const reload = (why: string): void => {
    if (win.isDestroyed()) return
    logWindow(route, `reload: ${why}`)
    lastLoad = Date.now()
    loadRoute(win, route)
  }
  wc.on('render-process-gone', (_event, details) => reload(`renderer gone (${details.reason}, exit ${details.exitCode})`))
  wc.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    // -3 is an aborted load, which a newer load caused on purpose.
    if (!isMainFrame || code === -3 || retries >= 5) return
    retries++
    setTimeout(() => reload(`load failed (${code} ${description})`), 1000 * retries)
  })
  wc.on('did-finish-load', () => {
    retries = 0
  })
  win.on('unresponsive', () => {
    hang ??= setTimeout(() => {
      hang = null
      if (win.isDestroyed()) return
      logWindow(route, 'renderer hung, restarting it')
      wc.forcefullyCrashRenderer()
    }, HANG_MS)
  })
  win.on('responsive', () => {
    if (hang) clearTimeout(hang)
    hang = null
  })
  const watchdog = setInterval(() => {
    if (win.isDestroyed()) return clearInterval(watchdog)
    // A dead page can still say it is loading, so judge by the missing URL, after a fair wait.
    const blank = wc.getURL() === '' && Date.now() - lastLoad > WATCHDOG_MS
    if (wc.isCrashed() || blank) reload('watchdog found no page')
  }, WATCHDOG_MS)
  win.on('closed', () => clearInterval(watchdog))
}

function hardenNavigation(win: BrowserWindow): void {
  // Links open in the browser; the app's own windows never navigate away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(process.env['ELECTRON_RENDERER_URL'] ?? 'file://')) event.preventDefault()
  })
}

const preload = (): string => join(__dirname, '../preload/index.mjs')

export function createPetWindow(): BrowserWindow {
  const position = loadPosition()
  const win = new BrowserWindow({
    ...PET_WINDOW,
    ...position,
    show: false,
    type: 'panel',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    acceptFirstMouse: true,
    webPreferences: { preload: preload(), sandbox: false, backgroundThrottling: false }
  })

  win.setAlwaysOnTop(true, 'floating')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: showOverFullscreen, skipTransformProcessType: true })
  win.setIgnoreMouseEvents(true, { forward: true })
  hardenNavigation(win)
  keepAlive(win, 'pet')
  win.on('moved', savePetPosition)
  loadRoute(win, 'pet')
  win.once('ready-to-show', () => win.showInactive())
  win.on('closed', () => {
    pet = null
  })
  pet = win
  return win
}

export function getPetWindow(): BrowserWindow | null {
  return pet && !pet.isDestroyed() ? pet : null
}

export function setPetInteractive(interactive: boolean): void {
  getPetWindow()?.setIgnoreMouseEvents(!interactive, { forward: true })
}

export function movePet(x: number, y: number): void {
  getPetWindow()?.setPosition(Math.round(x), Math.round(y))
}

export function resetPetPosition(): void {
  const { x, y } = dockPosition()
  movePet(x, y)
  savePetPosition()
}

export function setShowOverFullscreen(enabled: boolean): void {
  showOverFullscreen = enabled
  getPetWindow()?.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: enabled, skipTransformProcessType: true })
  getPanelWindow()?.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: enabled, skipTransformProcessType: true })
}

// Where the sprite stands inside the pet window (.pet-ground: 128 px wide, 18 px from the right).
const SPRITE_LEFT = PET_WINDOW.width - 18 - 128
const SPRITE_RIGHT = PET_WINDOW.width - 18
const PANEL_GAP = 12

type Box = { x: number; y: number; width: number; height: number }

/**
 * Beside the pet, never over it: to the left of the sprite when that fits on screen, else to its
 * right, else whichever side has more room. Bottoms aligned with the pet, kept inside the work area.
 */
export function placePanel(host: Box, workArea: Box, size: { width: number; height: number }): { x: number; y: number } {
  const spriteLeft = host.x + SPRITE_LEFT
  const spriteRight = host.x + SPRITE_RIGHT
  const minX = workArea.x
  const maxX = workArea.x + workArea.width - size.width
  const left = spriteLeft - PANEL_GAP - size.width
  const right = spriteRight + PANEL_GAP
  let x: number
  if (left >= minX) x = left
  else if (right <= maxX) x = right
  else x = spriteLeft - workArea.x > workArea.x + workArea.width - spriteRight ? minX : maxX
  const y = Math.max(workArea.y + 8, Math.min(host.y + host.height - size.height - 8, workArea.y + workArea.height - size.height - 8))
  return { x: Math.round(x), y: Math.round(y) }
}

function panelBounds(): Electron.Rectangle {
  const host = getPetWindow()?.getBounds() ?? { ...dockPosition(), ...PET_WINDOW }
  const { workArea } = screen.getDisplayNearestPoint({ x: host.x + host.width / 2, y: host.y + host.height / 2 })
  return { ...placePanel(host, workArea, PANEL_WINDOW), ...PANEL_WINDOW }
}

function createPanelWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...panelBounds(),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    vibrancy: 'popover',
    visualEffectState: 'active',
    roundedCorners: true,
    hasShadow: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: { preload: preload(), sandbox: false }
  })
  win.setAlwaysOnTop(true, 'floating')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: showOverFullscreen, skipTransformProcessType: true })
  hardenNavigation(win)
  keepAlive(win, 'panel')
  loadRoute(win, 'panel')
  win.on('closed', () => {
    panel = null
  })
  panel = win
  return win
}

export function getPanelWindow(): BrowserWindow | null {
  return panel && !panel.isDestroyed() ? panel : null
}

/** Builds the panel in the background so the first click opens it instantly. */
export function warmPanel(): void {
  if (!getPanelWindow()) createPanelWindow()
}

export function openPanel(tab?: PanelTab): void {
  const win = getPanelWindow() ?? createPanelWindow()
  win.setBounds(panelBounds())
  if (tab) emitTo(win, 'panel.tab', tab)
  const reveal = (): void => {
    win.show()
    win.focus()
  }
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', reveal)
  else reveal()
}

export function closePanel(): void {
  getPanelWindow()?.hide()
}

export function togglePanel(tab?: PanelTab): void {
  const win = getPanelWindow()
  if (win?.isVisible()) closePanel()
  else openPanel(tab)
}
