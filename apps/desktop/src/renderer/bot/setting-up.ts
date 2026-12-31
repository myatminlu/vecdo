import type { Account, BotSettings } from '@vecdo/protocol'
import { useSyncExternalStore } from 'react'
import { type Draft, isSame, isUnderWay, keptOf, type SetUp, saidIn } from './setup.ts'
import { isUnsettled } from './turn-on.ts'

// That "Set up Vecdo Bot" is open, which its buttons in the sidebar, in the chat of the bot and in Settings begin, and what
// was chosen in it when it was closed half way. Both are only in the memory of this window: the settings get nothing of it
// before "Turn on", and what a file could change is never sent as a choice of the user.

let open = false
const listeners = new Set<() => void>()

function set(next: boolean): void {
  open = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const openSetUp = (): void => set(true)
export const closeSetUp = (): void => set(false)
export const isSetUpOpen = (): boolean => open
export const useSetUpOpen = (): boolean => useSyncExternalStore(subscribe, isSetUpOpen)

/** What was chosen, and what the settings said then. */
let kept: { setUp: SetUp; said: Draft } | null = null

/** Keeps what is chosen for the next time that the dialog opens. `null`: it is done, or nothing is to be kept. */
export function keepSetUp(setUp: SetUp | null, own?: BotSettings | null): void {
  kept = setUp && isUnderWay(setUp) ? { setUp, said: saidIn(own) } : null
}

/**
 * What was chosen when the dialog was closed half way. Not once the settings say something else than they did then, because
 * the user, or the bot by their words, chose that later. An account that was removed is no such choice.
 */
export function keptSetUp(own: BotSettings | null | undefined, accounts: readonly Account[]): SetUp | null {
  if (!kept) return null
  const isAsThen = isSame(keptOf(kept.said, accounts), keptOf(saidIn(own), accounts))
  // Of a press whose end nobody knows yet the settings may have the choices for a moment.
  return isAsThen || isUnsettled() ? kept.setUp : null
}
