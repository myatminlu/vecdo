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
const onKey = (event: KeyboardEvent) => set(event.altKey)
// Let go of in another app, ⌥ does not count any more.
const onBlur = () => set(false)

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', onBlur)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('keyup', onKey)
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
