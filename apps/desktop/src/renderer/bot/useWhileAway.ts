import type { EngineClient } from '@vecdo/client'
import type { BotAway, VecdoBot } from '@vecdo/protocol'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { openPart } from '../board/side-view.ts'

/** Asked for again at most so often while much changes, because each answer counts through the database of the engine. */
const AT_MOST_MS = 5_000
/** And so often while nothing changes: some of it is only told by the time that goes by. */
const EVERY_MS = 60_000

/** So soon after they asked for it it shows. Later nothing takes the keys from what they do by then. */
const SOON_MS = 10_000
let askedAt = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Shows the part, like from the notification that is about it: opened beside the chat, with the keys on it. */
export function openAway(): void {
  openPart('away', true)
  askedAt = Date.now()
  for (const listener of listeners) listener()
}
/** When they asked for it last, which counts while `isSoon` says so. */
export const useAskedAway = (): number => useSyncExternalStore(subscribe, () => askedAt)
export const isSoon = (at: number): boolean => Date.now() - at < SOON_MS

/**
 * What happened while everything was handed over and the user was not there, asked for only while it can be seen. `null`:
 * nothing of it is left to tell. An answer that does not come leaves the last one. `gotIt`: they have seen it, and what
 * happens from then on is counted anew.
 */
export function useWhileAway(
  client: EngineClient,
  bot: VecdoBot,
): { away: BotAway | null; gotIt: () => Promise<void> } {
  const { from: since = null, to: until, back } = bot.away ?? {}
  const [said, setSaid] = useState<BotAway | null>(null)
  const again = useRef(() => {})
  // biome-ignore lint/correctness/useExhaustiveDependencies: once it is over, or the user came back, it is asked for at once
  useEffect(() => {
    if (since === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let [gone, asking, changed, asked] = [false, false, false, 0]
    const ask = async () => {
      if (gone || document.visibilityState === 'hidden') return
      changed = asking
      if (asking) return
      clearTimeout(timer)
      const wait = asked + AT_MOST_MS - Date.now()
      if (wait > 0) {
        timer = setTimeout(ask, wait)
        return
      }
      asking = true
      asked = Date.now()
      const away = await client.request('bot.away', {}).catch(() => undefined)
      asking = false
      if (gone) return
      if (away !== undefined) setSaid(away)
      timer = setTimeout(ask, changed ? AT_MOST_MS : EVERY_MS)
    }
    const seen = () => void ask()
    again.current = seen
    document.addEventListener('visibilitychange', seen)
    seen()
    return () => {
      gone = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', seen)
    }
  }, [client, since, until, back])
  // Something happened: the engine says the bot anew, at most once in a moment.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the bot as it is now makes it ask again
  useEffect(() => again.current(), [bot])
  // One that was put away, here or in another window, is gone at once.
  const away = said && (said.since ?? said.from) === since ? said : null
  const seen = away && (away.at ?? away.to)
  const gotIt = useCallback(async () => {
    if (seen === null) return
    await client.request('bot.awaySeen', { to: seen })
    setSaid(null)
  }, [client, seen])
  return { away, gotIt }
}
