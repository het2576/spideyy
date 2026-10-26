// Main -> renderer events, typed by the shared contract. Every window gets every event; each
// renderer subscribes to what it shows.
import { BrowserWindow } from 'electron'
import { EVENT_PREFIX, type EventName, type Events } from '../src/shared/contract'

export function emit<E extends EventName>(event: E, payload: Events[E]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(EVENT_PREFIX + event, payload)
  }
}

export function emitTo<E extends EventName>(win: BrowserWindow | null, event: E, payload: Events[E]): void {
  if (win && !win.isDestroyed()) win.webContents.send(EVENT_PREFIX + event, payload)
}
