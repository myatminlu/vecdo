import { useCallback, useEffect, useRef } from 'react'

/** So long after something came, a press was meant for what stood there before it. */
export const NEW = 500

/** For how long something takes. Nobody puts this clock back, as they may that of the phone, after which no press counted. */
export const ticks = (): number => performance.now()

/** Says of a press whether the user can have seen what it is on, since that is there. */
export function useMeant(): () => boolean {
  const since = useRef(Number.POSITIVE_INFINITY)
  useEffect(() => {
    since.current = ticks()
  }, [])
  return useCallback(() => ticks() - since.current >= NEW, [])
}

/**
 * Says of each press whether it is a new one, and not the second tap of the one before. That comes before the page knows
 * what the first has done, and would do it once more, or it lands on what took its place.
 */
export function firstTaps(): () => boolean {
  let last = Number.NEGATIVE_INFINITY
  return () => {
    const now = ticks()
    const isFirst = now - last >= NEW
    last = now
    return isFirst
  }
}
