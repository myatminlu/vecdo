import { useSyncExternalStore } from 'react'
import type { Theme } from '../../shared/appearance.ts'
import { bridge } from '../engine.ts'
import { type AppearancePrefs, appearanceOf, DEFAULT_APPEARANCE, themeOf } from './plan.ts'

// How Vecdo looks is a matter of this app on this computer, so the choices stay here, like those of the notifications.

const KEY = 'vecdo.appearance'
const listeners = new Set<() => void>()

/**
 * Whether the window is asked for dark: by macOS while the theme is System, else by the theme that the app was told,
 * which then agrees with the choice. `null` outside a window, like in the tests.
 */
const systemDark = typeof window === 'undefined' ? null : window.matchMedia('(prefers-color-scheme: dark)')

let current = read()
let shown: Theme = themeOf(current.theme, systemDark?.matches ?? true)

/** What was chosen, with the defaults for what is missing. */
function read(): AppearancePrefs {
  try {
    return appearanceOf(JSON.parse(localStorage.getItem(KEY) ?? '{}'))
  } catch {
    return DEFAULT_APPEARANCE
  }
}

/** Puts the look on the page: the tokens of tokens.css follow `data-theme` at once, everything else with `useTheme`. */
function show(): void {
  shown = themeOf(current.theme, systemDark?.matches ?? true)
  document.documentElement.dataset.theme = shown
  for (const listener of listeners) listener()
}

/**
 * Shows the chosen look before the window shows anything, and tells the app, which draws its menus, dialogs and the window
 * behind the page in the same theme. A change of macOS, like dark in the evening, shows at once.
 */
export function startAppearance(): void {
  show()
  bridge?.theme(current.theme)
  systemDark?.addEventListener('change', show)
}

/**
 * Keeps a change and shows it at once. Going back to System shows the theme that showed until the app has followed
 * macOS again, and then the one of macOS.
 */
export function setAppearance(prefs: AppearancePrefs): void {
  current = prefs
  localStorage.setItem(KEY, JSON.stringify(prefs))
  bridge?.theme(prefs.theme)
  show()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const prefs = () => current
const theme = () => shown

export const useAppearance = (): AppearancePrefs => useSyncExternalStore(subscribe, prefs, prefs)

/** The theme that shows now, for what CSS cannot change, like a logo or the colours of the terminal. */
export const useTheme = (): Theme => useSyncExternalStore(subscribe, theme, theme)
