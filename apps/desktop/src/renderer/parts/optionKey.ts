import { useSyncExternalStore } from 'react'

// Whether ⌥ is held, for a button that does something else with it, like Copy that copies the Markdown, and says so.
// One listener for the whole window, however many buttons ask.

let held = false
const listeners = new Set<() => void>()

const set = (now: boolean) => {
  if (held === now) return
  held = now
  for (const listener of listeners) listener()
}
// Keys say it, and so does the pointer: ⌥ let go of while a menu of macOS had the keys never comes as a keyup.
const onInput = (event: KeyboardEvent | PointerEvent) => set(event.altKey)
// Let go of in another app, ⌥ does not count any more.
const onBlur = () => set(false)
const EVENTS = ['keydown', 'keyup', 'pointermove', 'pointerdown'] as const

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    for (const type of EVENTS) window.addEventListener(type, onInput, { passive: true })
    window.addEventListener('blur', onBlur)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    for (const type of EVENTS) window.removeEventListener(type, onInput)
    window.removeEventListener('blur', onBlur)
    held = false
  }
}

/** Whether ⌥ (Alt) is held now. */
export const useOptionKey = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => held,
    () => false,
  )
