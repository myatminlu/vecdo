import { useSyncExternalStore } from 'react'
import { firstIdeaKey, type IdeaKey, isIdeaKey } from '../../shared/idea-key.ts'
import { bridge } from '../engine.ts'

// The key that opens the box for an idea from any app (shared/idea-key.ts) is a matter of this app on this computer, so
// the choice stays here, like how Vecdo looks, and the app registers it with the system each time its window starts.

const KEY = 'vecdo.ideaKey'
/** The choice of no key, apart from none made yet. */
const NONE = 'none'
const listeners = new Set<() => void>()

/** The key, and whether the system gave it to Vecdo: another app may have it. */
export interface IdeaKeyNow {
  key: IdeaKey
  taken: boolean
}

function read(): IdeaKey {
  const first = firstIdeaKey(bridge?.platform ?? 'darwin')
  try {
    const kept = localStorage.getItem(KEY)
    if (kept === NONE) return null
    return isIdeaKey(kept) ? kept : first
  } catch {
    return first
  }
}

let now: IdeaKeyNow = { key: typeof localStorage === 'undefined' ? null : read(), taken: false }

const show = (next: IdeaKeyNow) => {
  now = next
  for (const listener of listeners) listener()
}

async function register(key: IdeaKey): Promise<void> {
  const works = (await bridge?.idea.key(key).catch(() => false)) ?? true
  // Another one was chosen meanwhile, which says for itself whether it works.
  if (now.key === key) show({ key, taken: !works })
}

/** Registers the key, before anything is typed. */
export function startIdeaKey(): void {
  void register(now.key)
}

/** Keeps the choice and registers it at once. `null` turns it off. */
export function setIdeaKey(key: IdeaKey): void {
  show({ key, taken: false })
  try {
    localStorage.setItem(KEY, key ?? NONE)
  } catch {
    // A window that cannot keep it still does what was chosen until it closes.
  }
  void register(key)
}

/** While a new key is pressed for the setting, the one there is opens nothing. `false`: it does again. */
export function pauseIdeaKey(paused: boolean): void {
  if (paused) void bridge?.idea.key(null)
  else void register(now.key)
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useIdeaKey = () => useSyncExternalStore(subscribe, () => now)
