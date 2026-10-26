// App lifecycle. Spidey is a menu bar app with a pet on the Dock: no Dock icon, no window to open,
// it just appears after login (PRD 1, 13.2).
import { app, BrowserWindow, nativeTheme, session } from 'electron'
import { join } from 'node:path'
import { isOnboarded } from '../src/agent/onboarding'
import { getSetting, setSetting } from '../src/db/settings'
import { registerApi } from './api'
import { info } from './companion'
import { db } from './context'
import { getDatabase } from './db'
import { loadDotEnv } from './env'
import { warmKokoro } from './kokoro'
import { currentStreak } from './streak'
import { greetingMoment } from '../src/voice/voicepack'
import { importEnvironment } from './llm'
import { canLaunchAtLogin, launchAtLogin, setLaunchAtLogin } from './login'
import { petMoment, setPetMode } from './pet'
import { currentPet, handlePetScheme, registerPetScheme, syncPetName } from './pets'
import { startRoaming, stopRoaming } from './roam'
import { scheduleSnapshots } from './snapshot'
import { closeSession, initPower } from './power'
import { guessModeOnWake, startScheduler, stopScheduler, tick } from './scheduler'
import { registerHotkey, unregisterShortcuts } from './shortcuts'
import { getMode, onModeChange } from './state'
import { createTray, refreshTray } from './tray'
import { playMoment, stopSpeaking } from './voice'
import { createPetWindow, getPetWindow, openPanel, setShowOverFullscreen, warmPanel } from './windows'

registerPetScheme()

// One Spidey. A second launch (login item plus a manual open) just shows the panel.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // At login the agent may race a manual open; only a deliberate second open shows the panel.
  app.on('second-instance', () => {
    if (process.uptime() > 20) openPanel('now')
  })
  void app.whenReady().then(boot)
}

function boot(): void {
  app.setAppUserModelId('com.het.spidey')
  app.dock?.hide()
  // Spidey is a dark app in both macOS appearances: the panel's vibrancy and native controls follow.
  nativeTheme.themeSource = 'dark'

  if (!app.isPackaged) loadDotEnv(join(process.cwd(), '.env'))
  getDatabase()

  // Launch at login (PRD 13.2): on by default the first time the installed app runs, and kept
  // pointing at wherever the app now lives. Dev builds never register.
  if (canLaunchAtLogin()) {
    if (getSetting(db(), 'login_item_set') === null) {
      setLaunchAtLogin(true)
      setSetting(db(), 'login_item_set', '1')
    } else if (launchAtLogin()) {
      setLaunchAtLogin(true)
    }
  }

  // The microphone is only for push-to-talk in Spidey's own windows (PRD 9.3, 14).
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'media'))
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === 'media')

  handlePetScheme()
  syncPetName()
  registerApi()
  setShowOverFullscreen(getSetting(db(), 'show_over_fullscreen') === 'on')
  const pet = createPetWindow()
  createTray()
  setPetMode(getMode())
  onModeChange((mode) => {
    setPetMode(mode)
    refreshTray()
  })

  const hotkey = getSetting(db(), 'hotkey') ?? 'Alt+Space'
  const hotkeyOk = registerHotkey(hotkey)

  pet.webContents.once('did-finish-load', () => {
    setPetMode(getMode())
    // Hello on arrival, once the sheet has loaded and the pet is on screen.
    if (getMode() !== 'rest') setTimeout(() => petMoment('waving'), 1500)
    // Reading a key can raise a macOS Keychain prompt, and the main process waits for the answer.
    // So keys are touched only after Spidey is on screen, never before (it went invisible once).
    setTimeout(() => {
      // Kokoro is the voice, or Fish Audio's fallback: start it now so the first reply is not the Mac voice.
      if (['kokoro', 'fish'].includes(getSetting(db(), 'tts_provider') ?? 'kokoro')) warmKokoro()
      importEnvironment(db())
      startScheduler()
    }, 3000)
    warmPanel()
    if (!isOnboarded(db())) {
      info(`Hi, I'm ${currentPet().name}. I'll sit here on your Dock and keep track of what's next. Let's set things up.`, [
        { id: 'open_panel', label: 'Set up', style: 'primary', payload: 'onboarding' }
      ])
      setTimeout(() => openPanel('onboarding'), 1600)
    } else {
      guessModeOnWake()
      // One greeting clip the first time Spidey starts each day, after the pet has had time to appear.
      const today = new Date().toLocaleDateString('en-CA')
      if (getSetting(db(), 'voicepack_greeted') !== today) {
        setSetting(db(), 'voicepack_greeted', today)
        const away = currentStreak().daysAway
        setTimeout(() => playMoment(greetingMoment({ daysAway: away, hour: new Date().getHours() })), 4000)
      }
      if (!hotkeyOk) info(`${hotkey} is taken by another app, so pick a new hotkey in Settings.`)
    }
  })

  initPower(() => {
    guessModeOnWake()
    void tick()
  })
  startRoaming()
  scheduleSnapshots()
}

app.on('window-all-closed', () => {
  // A menu bar app keeps running with no windows; Quit is explicit, from the menu.
})

app.on('activate', () => {
  if (!getPetWindow()) createPetWindow()
})

app.on('before-quit', () => {
  stopScheduler()
  stopRoaming()
  stopSpeaking()
  closeSession()
  for (const window of BrowserWindow.getAllWindows()) window.destroy()
})

app.on('will-quit', () => unregisterShortcuts())
