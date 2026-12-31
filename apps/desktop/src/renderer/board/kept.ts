// How the user looks at the Board is a matter of this window, like the view of the sidebar: it is the same after another
// page and after the app starts again, and nothing of it goes to the engine.

/** What the user chose, kept on this computer, as `useSyncExternalStore` reads it. */
export interface Kept<T> {
  now: () => T
  subscribe: (listener: () => void) => () => void
  set: (next: T) => void
}

/** `known` reads what was kept under `key`, whatever that is: another version of the app may have kept it. */
export function keptIn<T>(key: string, known: (kept: unknown) => T): Kept<T> {
  const listeners = new Set<() => void>()
  const read = (): T => {
    try {
      return known(JSON.parse(localStorage.getItem(key) ?? 'null'))
    } catch {
      return known(null)
    }
  }
  let current = read()
  return {
    now: () => current,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: (next) => {
      current = next
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        // Without room, it is so until the window closes.
      }
      for (const listener of listeners) listener()
    },
  }
}
