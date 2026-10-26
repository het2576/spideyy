// The login LaunchAgent: starts Spidey at login, relaunches it after a crash, leaves it off after Quit.
import { describe, expect, it } from 'vitest'
import { agentPlist } from '../../electron/login'

describe('agentPlist', () => {
  const plist = agentPlist('/Users/me/Applications/Spidey.app')

  it('runs the app binary itself, so launchd can see it exit', () => {
    expect(plist).toContain('<string>/Users/me/Applications/Spidey.app/Contents/MacOS/Spidey</string>')
    expect(plist).not.toContain('/usr/bin/open')
  })

  it('relaunches only after an unsuccessful exit, at most every 30 seconds', () => {
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<dict>\s*<key>SuccessfulExit<\/key>\s*<false\/>/)
    expect(plist).toMatch(/<key>ThrottleInterval<\/key>\s*<integer>30<\/integer>/)
  })

  it('still starts at login in the GUI session', () => {
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/)
    expect(plist).toContain('<string>Aqua</string>')
  })

  it('escapes the path', () => {
    expect(agentPlist('/Apps/A&B.app')).toContain('/Apps/A&amp;B.app/Contents/MacOS/Spidey')
  })
})
