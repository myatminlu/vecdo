import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LoginItemSettings, Settings } from 'electron'
import { expect, test } from 'vitest'
import {
  IN_BACKGROUND,
  LOGIN_NAME,
  startAtLogin,
  startedInBackground,
  startsAtLogin,
} from '../src/main/start-at-login.ts'

const PATH = 'C:\\Users\\Ann Lee\\AppData\\Local\\Programs\\Vecdo\\Vecdo.exe'

/** The program of a line, as Electron reads it: up to the first space outside quotes. */
const programOf = (line = '') => /^"([^"]*)"|^\S+/.exec(line)?.[1] ?? line.split(' ')[0]

/**
 * What Windows keeps, as Electron 45 says it on a real one: `openAtLogin` only of an entry with the id of the app, and the
 * others by the program that they start. `ruled`: a rule of the computer keeps it as it is.
 */
function windows({ ruled = false } = {}) {
  const set: Settings[] = []
  let entry: Settings | null = null
  return {
    set,
    /** What the Task Manager does. */
    turnOff: () => {
      entry = entry && { ...entry, enabled: false }
    },
    items: {
      getLoginItemSettings: (asked?: { path?: string }) => {
        const found = entry?.path === programOf(asked?.path) ? [{ name: entry?.name, enabled: entry?.enabled }] : []
        return { openAtLogin: false, launchItems: found } as LoginItemSettings
      },
      setLoginItemSettings: (settings: Settings) => {
        set.push(settings)
        if (!ruled) entry = settings.openAtLogin ? settings : null
      },
    },
  }
}

test('Vecdo starts with Windows only once the user turns it on, and then without its window', () => {
  const { items, set } = windows()
  expect(startsAtLogin(items, PATH)).toBe(false)
  // Looking changes nothing of what starts with the computer.
  expect(set).toEqual([])
  expect(startAtLogin(items, PATH, true)).toBe(true)
  expect(set).toEqual([{ openAtLogin: true, enabled: true, path: PATH, args: [IN_BACKGROUND], name: LOGIN_NAME }])
  expect(startsAtLogin(items, PATH)).toBe(true)
  expect(startAtLogin(items, PATH, false)).toBe(false)
  expect(startsAtLogin(items, PATH)).toBe(false)
})

test('what the user turned off in the Task Manager shows as off, and a rule of the computer is not taken for a yes', () => {
  const user = windows()
  startAtLogin(user.items, PATH, true)
  user.turnOff()
  expect(startsAtLogin(user.items, PATH)).toBe(false)
  expect(startAtLogin(user.items, PATH, true)).toBe(true)
  expect(startAtLogin(windows({ ruled: true }).items, PATH, true)).toBe(false)
})

test('only Windows starts it without a window, and the uninstaller takes away what starts it', () => {
  expect(startedInBackground([PATH, IN_BACKGROUND], 'win32')).toBe(true)
  expect(startedInBackground([PATH], 'win32')).toBe(false)
  expect(startedInBackground([PATH, IN_BACKGROUND], 'darwin')).toBe(false)
  const uninstaller = readFileSync(join(import.meta.dirname, '..', 'scripts', 'win-uninstall.nsh'), 'utf8')
  const run = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'
  expect(uninstaller).toContain(`DeleteRegValue HKCU "${run}" "${LOGIN_NAME}"`)
})
