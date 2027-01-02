import { useCallback, useRef } from 'react'

/**
 * A function that stays the same while it always does what the newest `act` does, so that the parts that get it are not
 * drawn again for every letter typed in a composer.
 */
export function useSteady<A extends unknown[], R = void>(act: (...args: A) => R): (...args: A) => R {
  const latest = useRef(act)
  latest.current = act
  return useCallback((...args: A) => latest.current(...args), [])
}
