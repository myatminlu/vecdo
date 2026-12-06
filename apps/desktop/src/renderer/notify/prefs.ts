import { useSyncExternalStore } from 'react'
import { DEFAULT_PREFS, type NoteKind, type NotePrefs } from './plan.ts'

// The notifications are a matter of this app on this computer, so the choices stay here, like the folded projects.

const KEY = 'vecdo.notifications'
const listeners = new Set<() => void>()
let current = read()

/** What was chosen, with the default for what is missing or not a yes or no. */
function read(): NotePrefs {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    const yes = (value: unknown, otherwise: boolean) => (typeof value === 'boolean' ? value : otherwise)
    const kinds = (kept.kinds ?? {}) as Record<string, unknown>
    return {
      kinds: Object.fromEntries(
        Object.entries(DEFAULT_PREFS.kinds).map(([kind, on]) => [kind, yes(kinds[kind], on)]),
      ) as Record<NoteKind, boolean>,
      answers: yes(kept.answers, DEFAULT_PREFS.answers),
      sound: yes(kept.sound, DEFAULT_PREFS.sound),
      badge: yes(kept.badge, DEFAULT_PREFS.badge),
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function setNotePrefs(prefs: NotePrefs): void {
  current = prefs
  localStorage.setItem(KEY, JSON.stringify(prefs))
  for (const listener of listeners) listener()
}

export function useNotePrefs(): NotePrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )
}
