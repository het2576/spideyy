// Launch at login (PRD 13.2). The PRD names app.setLoginItemSettings, which on macOS 13+ goes
// through SMAppService and needs a properly signed app; a locally built, ad-hoc signed Spidey can
// be refused silently. A per-user LaunchAgent works for any build, shows up in System Settings,
// Login Items, and is plain to inspect: ~/Library/LaunchAgents/com.het.spidey.plist.
//
// It runs the app binary directly (not `open`, which exits at once), so launchd sees Spidey exit:
// after a crash or a kill it starts Spidey again, at most every 30 seconds; after Quit (a clean
// exit) it leaves it off. A second copy started this way just quits cleanly on the single
// instance lock, so it never loops.
import { app } from 'electron'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const LABEL = 'com.het.spidey'

export function agentPath(): string {
  return join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`)
}

/** /Applications/Spidey.app from /Applications/Spidey.app/Contents/MacOS/Spidey. */
export function appBundlePath(): string | null {
  const match = process.execPath.match(/^(.*?\.app)\//)
  return match ? match[1] : null
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function agentPlist(bundle: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(bundle)}/Contents/MacOS/Spidey</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
`
}

export function canLaunchAtLogin(): boolean {
  return app.isPackaged && appBundlePath() !== null
}

export function launchAtLogin(): boolean {
  return existsSync(agentPath())
}

export function setLaunchAtLogin(enabled: boolean): void {
  const bundle = appBundlePath()
  if (!enabled) {
    rmSync(agentPath(), { force: true })
    return
  }
  if (!bundle || !app.isPackaged) throw new Error('Launch at login works for the installed app, run npm run app:install')
  mkdirSync(dirname(agentPath()), { recursive: true })
  writeFileSync(agentPath(), agentPlist(bundle), 'utf8')
}
