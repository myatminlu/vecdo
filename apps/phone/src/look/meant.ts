import { useCallback, useEffect, useRef } from 'react'

/** So long after something came, a press was meant for what stood there before it. */
export const NEW = 500

/**
 * So long after a press, another one is the second tap of it. Some fingers are slower than others, and a slow phone hears
 * the second later than it came. To see what the first did and to think better of it takes longer than that.
 */
export const AGAIN = 800

/** For how long something takes. Nobody puts this clock back, as they may that of the phone, after which no press counted. */
export const ticks = (): number => performance.now()

/**
 * Says of a press whether the user can have seen what it is on, since that is there. `what`: what that is, where something
 * else may come to its place while the page is there.
 */
export function useMeant(what?: string): () => boolean {
  const came = useRef<{ what?: string; at: number } | null>(null)
  useEffect(() => {
    came.current = { what, at: ticks() }
  }, [what])
  return useCallback(() => {
    const now = came.current
    return now !== null && now.what === what && ticks() - now.at >= NEW
  }, [what])
}

/**
 * Says of each press whether it is a new one, and not the second tap of the one before. That comes before the page knows
 * what the first has done, and would do it once more, or it lands on what took its place.
 */
export function firstTaps(): () => boolean {
  let last = Number.NEGATIVE_INFINITY
  return () => {
    const now = ticks()
    const isFirst = now - last >= AGAIN
    last = now
    return isFirst
  }
}
