import { useSyncExternalStore } from 'react'
import { bridge } from '../engine.ts'

// Whether English words that are not right are underlined while the user writes (main/spelling.ts). A matter of this app
// on this computer, so the choice stays here, and the app is told each time the window starts, like in keyboard.ts.

const KEY = 'vecdo.spelling'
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

/** Tells the app what was chosen, before anything is written. */
export function startSpelling(): void {
  bridge?.voice.spelling(current)
}

/** Keeps the choice and tells the app at once. */
export function setSpelling(on: boolean): void {
  current = on
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // A window that cannot keep it still does what was chosen until it closes.
  }
  bridge?.voice.spelling(on)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Whether words that are not right are underlined. */
export const useSpelling = () => useSyncExternalStore(subscribe, () => current)
