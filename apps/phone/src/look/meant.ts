import { useCallback, useEffect, useState } from 'react'

/**
 * So long after something came, or after the press before, a press was not meant for what it is on. Some fingers are slow
 * with the second tap of a double one, and a slow phone hears it later than it came. To read what came, or to think better
 * of what the first tap did, takes longer than that.
 */
export const SOON = 800

/** For how long something takes. Nobody puts this clock back, as they may that of the phone, after which no press counted. */
export const ticks = (): number => performance.now()

/**
 * Says of each press whether it is a new one, and not the second tap of the one before. That comes before the page knows
 * what the first has done, and would do it once more, or it lands on what took its place. It has to hear of every press:
 * whoever goes on tapping means no more than the first of them.
 */
export function firstTaps(): () => boolean {
  let last = Number.NEGATIVE_INFINITY
  return () => {
    const now = ticks()
    const isFirst = now - last >= SOON
    last = now
    return isFirst
  }
}

/**
 * For a place where one button takes that of another, like "Go on" that of "Stop", or where something comes by itself. A
 * press there is meant when it is a new one and the user can have seen what it is on. One that came too early for that holds
 * up none after it: whoever taps and taps to stop something is heard.
 */
export function place() {
  let last = Number.NEGATIVE_INFINITY
  let now: { what: string | undefined; at: number } | null = null
  return {
    came(what?: string): void {
      now = { what, at: ticks() }
    },
    isMeant(what?: string): boolean {
      const at = ticks()
      const again = at - last < SOON
      if (!again && (now === null || now.what !== what || at - now.at < SOON)) return false
      last = at
      return !again
    },
  }
}

/** The same in a page. `what`: what stands there now, where that changes while the page is there. */
export function useMeant(what?: string): () => boolean {
  const [here] = useState(place)
  useEffect(() => here.came(what), [here, what])
  return useCallback(() => here.isMeant(what), [here, what])
}
