import { useSyncExternalStore } from 'react'
import type { UpdateStatus } from '../../shared/updates.ts'
import { bridge } from '../engine.ts'

// The updates of Vecdo for the window, as the app says them: `null` until it has, and in a browser.

let status: UpdateStatus | null = null
const listeners = new Set<() => void>()
let started = false

function set(next: UpdateStatus): void {
  status = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  if (!started && bridge) {
    started = true
    bridge.updates.onStatus(set)
    // A change that came first is newer.
    void bridge.updates.status().then((now) => {
      if (now && !status) set(now)
    })
  }
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useUpdates = () => useSyncExternalStore(subscribe, () => status)
