import type { App } from 'electron'

// Vecdo starts with Windows when the user turns that on in Settings › General, off until then. On macOS and Linux the
// engine alone does (service.ts of the engine). On Windows it would show a black window of a console for as long as it
// runs, and no notification: so there the app itself starts, without its window, in the notification area, by the list
// of the user's own programs that Windows starts, which the Task Manager shows and turns off too. No Electron here, for
// the tests.

/** With this Windows starts the app, which then shows no window until the user opens it. */
export const IN_BACKGROUND = '--in-background'

/** The name in that list, which the uninstaller takes away (win-uninstall.nsh). */
export const LOGIN_NAME = 'Vecdo'

export const startedInBackground = (argv = process.argv, platform = process.platform): boolean =>
  platform === 'win32' && argv.includes(IN_BACKGROUND)

type LoginItems = Pick<App, 'getLoginItemSettings' | 'setLoginItemSettings'>

/**
 * Whether Windows starts the program at `path`, as far as the user has not turned it off in the Task Manager. Electron
 * reads this path as the line of a command, so without quotes it would end at a space, like that in the name of a user.
 * Its `openAtLogin` looks for an entry with the id of the app, not with this name, and is never true here.
 */
export function startsAtLogin(items: LoginItems, path: string): boolean {
  const { launchItems } = items.getLoginItemSettings({ path: `"${path}"` })
  return launchItems.some(({ name, enabled }) => name === LOGIN_NAME && enabled)
}

/** Turns it on or off, and gives how it is then: a rule of the computer can keep it as it was. */
export function startAtLogin(items: LoginItems, path: string, on: boolean): boolean {
  items.setLoginItemSettings({ openAtLogin: on, enabled: on, path, args: [IN_BACKGROUND], name: LOGIN_NAME })
  return startsAtLogin(items, path)
}
