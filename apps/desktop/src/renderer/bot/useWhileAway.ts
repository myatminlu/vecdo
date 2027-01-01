import type { EngineClient } from '@vecdo/client'
import type { BotAway, VecdoBot } from '@vecdo/protocol'
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { AtEnd } from '../task/at-end.ts'
import { showsAway, withoutAnswered } from './away.ts'

/** Asked for again at most so often while much changes, because each answer counts through the database of the engine. */
const AT_MOST_MS = 5_000
/** And so often while nothing changes: that something stands still is only told by the time that goes by. */
const EVERY_MS = 60_000
/** Nobody moved anything in this window for so long: whoever does now came back. */
const GONE_MS = 30 * 60_000

/**
 * Whether the user is here, for this window as long as it is open: once they folded the card, put one away or wrote on in
 * the chat, it is only a line. When they come back it is open again. `opened` counts how often it was opened, and `asked`
 * says whether they wanted to see it then.
 */
let here = { folded: false, opened: 0, asked: false }
const listeners = new Set<() => void>()
function change(folded: boolean, asked: boolean): void {
  if (folded && here.folded) return
  here = { folded, opened: here.opened + (folded ? 0 : 1), asked }
  for (const listener of listeners) listener()
}
/** The user folds the card, or opens it. */
const fold = (folded: boolean) => change(folded, true)

/** Opens the card, like from the notification that is about it. */
export const openAway = () => fold(false)

let movedAt: number | null = null
/** Something that only a person does. What the page does itself under a pointer that lies still is not. */
function moved(event: Event): void {
  if (event.type === 'focus' && event.target !== window) return
  if (event instanceof MouseEvent && event.type === 'pointermove' && !event.movementX && !event.movementY) return
  const before = movedAt
  movedAt = Date.now()
  if (before !== null && movedAt - before >= GONE_MS) change(false, false)
}

function subscribe(listener: () => void): () => void {
  // From the first card on for as long as the window is open, also while it shows another page.
  if (movedAt === null) {
    movedAt = Date.now()
    for (const kind of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'focus'])
      window.addEventListener(kind, moved, { capture: true, passive: true })
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const now = () => here

export interface WhileAway {
  /** What there is to tell, as the engine counted it last. `null`: no card. */
  away: BotAway | null
  folded: boolean
  fold: (folded: boolean) => void
  opened: number
  /** Whether the user asked for it when it was opened last, and did not only come back. */
  asked: boolean
  /** "Got it": what happens after what stands there comes in a new card. */
  gotIt: () => Promise<void>
}

/**
 * What happened while everything was handed over and the user was not asked, asked for only while their chat with Vecdo
 * Bot shows. An answer that does not come leaves the last one: the time on the card says until when it counts.
 * `isAnswered`: see `withoutAnswered`.
 */
export function useWhileAway(
  client: EngineClient,
  bot: VecdoBot,
  isAnswered: Parameters<typeof withoutAnswered>[1],
): WhileAway {
  const [since, until] = [bot.away?.from ?? null, bot.away?.to]
  const [said, setSaid] = useState<BotAway | null>(null)
  const { folded, opened, asked } = useSyncExternalStore(subscribe, now)
  const again = useRef(() => {})
  // biome-ignore lint/correctness/useExhaustiveDependencies: once it is over, it is asked for at once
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
  }, [client, since, until])
  // Something happened: the engine says the bot anew, at most once in a moment.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the bot as it is now, and that the user is back, make it ask again
  useEffect(() => again.current(), [bot, opened])
  // One that was put away, here or in another window, is gone at once.
  const left = said && said.from === since ? withoutAnswered(said, isAnswered) : null
  // The same as long as the same is left, so that a chat which follows its end is not pulled there at every drawing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was answered never waits again, so the number says which
  const counted = useMemo(() => left, [said, since, left?.trouble.length])
  const away = showsAway(counted) ? counted : null
  const to = away?.to
  const gotIt = useCallback(async () => {
    if (to === undefined) return
    await client.request('bot.awaySeen', { to })
    setSaid(null)
    fold(true)
  }, [client, to])
  return { away, folded, fold, opened, asked, gotIt }
}

/** So far under the top of the chat its card begins. */
const OVER_PX = 14

/**
 * A chat shows its end. Each time that its card is opened, like when the user comes back, it shows the card from its
 * beginning instead, because what went wrong stands there and the end would hide it. Then it follows nothing, until the
 * user goes to the end again. What they read further up it moves only when they asked for the card.
 */
export function useBeginsAt(
  end: AtEnd,
  card: RefObject<HTMLElement | null>,
  { away, folded, opened, asked, ready }: Pick<WhileAway, 'away' | 'folded' | 'opened' | 'asked'> & { ready: boolean },
): void {
  /** Which opening of the card was shown last. */
  const shown = useRef<number | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: with another count the card may be there first
  useLayoutEffect(() => {
    const box = end.scroller.current
    if (!box || !card.current || !ready || folded || shown.current === opened) return
    shown.current = opened
    if (!end.follows && !asked) return
    const top = card.current.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - OVER_PX
    if (top >= box.scrollHeight - box.clientHeight) return
    end.leave()
    box.scrollTop = top
  }, [end, card, away, folded, opened, asked, ready])
  // Another count can make it higher or lower, and so does folding it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what changes its height
  useLayoutEffect(() => void end.look(), [end, away, folded])
}
