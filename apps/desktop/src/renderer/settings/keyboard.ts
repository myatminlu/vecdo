import { useSyncExternalStore } from 'react'
import { bridge } from '../engine.ts'

// Whether Vecdo keeps the keyboard while the user types (shared/keyboard.ts) is a matter of this app on this computer,
// so the choice stays here, like how Vecdo looks, and the app is told each time the window starts.

const KEY = 'vecdo.keepKeyboard'
const listeners = new Set<() => void>()

/** On unless the user turned it off. */
function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

let current = typeof localStorage === 'undefined' ? true : read()

/** Tells the app what was chosen, before anything is typed. */
export function startKeepKeyboard(): void {
  bridge?.keepKeyboard(current)
}

/** Keeps the choice and tells the app at once. */
export function setKeepKeyboard(on: boolean): void {
  current = on
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // A window that cannot keep it still does what was chosen until it closes.
  }
  bridge?.keepKeyboard(on)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Whether Vecdo keeps the keyboard while the user types. */
export const useKeepKeyboard = () => useSyncExternalStore(subscribe, () => current)
