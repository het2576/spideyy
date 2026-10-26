// The global hotkey (PRD 5.2, 9.3). Electron's globalShortcut fires on key press only, so it
// toggles recording: press to start, press again to stop, or just pause and it stops itself.
// Pressing it while Spidey talks stops the speech (barge-in).
import { globalShortcut } from 'electron'
import { toggleVoice } from './voice'

let registered: string | null = null

export function registerHotkey(accelerator: string): boolean {
  if (registered) globalShortcut.unregister(registered)
  registered = null
  try {
    if (!globalShortcut.register(accelerator, toggleVoice)) return false
  } catch {
    return false
  }
  registered = accelerator
  return true
}

export function unregisterShortcuts(): void {
  globalShortcut.unregisterAll()
  registered = null
}
