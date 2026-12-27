import { useSyncExternalStore } from 'react'
import type { Theme } from '../../shared/appearance.ts'
import { bridge } from '../engine.ts'
import { type AppearancePrefs, appearanceOf, DEFAULT_APPEARANCE, movesLess, themeOf } from './plan.ts'

// How Vecdo looks is a matter of this app on this computer, so the choices stay here, like those of the notifications.

const KEY = 'vecdo.appearance'
const listeners = new Set<() => void>()

/**
 * Whether the window is asked for dark: by macOS while the theme is System, else by the theme that the app was told,
 * which then agrees with the choice. `null` outside a window, like in the tests.
 */
const systemDark = asks('(prefers-color-scheme: dark)')
/** Whether the Mac asks every app for less motion. */
const systemLess = asks('(prefers-reduced-motion: reduce)')

/** Not every window of a test has it. */
function asks(query: string): MediaQueryList | null {
  return typeof window === 'undefined' ? null : (window.matchMedia?.(query) ?? null)
}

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

/**
 * Puts the look on the page: the tokens of tokens.css follow `data-theme` and `data-text` at once, the rules for less
 * motion `data-motion`, and everything else `useTheme`.
 */
function show(): void {
  shown = themeOf(current.theme, systemDark?.matches ?? true)
  const root = document.documentElement.dataset
  root.theme = shown
  root.text = current.text
  root.motion = movesLess(current, systemLess?.matches ?? false) ? 'less' : 'full'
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
  systemLess?.addEventListener('change', show)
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

/** Whether things move less now, for motion that scripts make, like scrolling to the end of a chat. */
export const lessMotion = () => document.documentElement.dataset.motion === 'less'

const prefs = () => current
const theme = () => shown
const macAsksLess = () => systemLess?.matches ?? false

export const useAppearance = (): AppearancePrefs => useSyncExternalStore(subscribe, prefs, prefs)

/** The theme that shows now, for what CSS cannot change, like a logo or the colours of the terminal. */
export const useTheme = (): Theme => useSyncExternalStore(subscribe, theme, theme)

/** Whether the Mac asks every app for less motion, which Vecdo follows whatever was chosen. */
export const useMacAsksLessMotion = (): boolean => useSyncExternalStore(subscribe, macAsksLess, macAsksLess)
