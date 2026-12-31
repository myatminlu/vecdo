import { useCallback, useEffect, useRef } from 'react'

/** So long after something came, a press was meant for what stood there before it. */
const NEW = 500

/** Says of a press whether the user can have seen what it is on, since that is there. */
export function useMeant(): () => boolean {
  const since = useRef(Number.POSITIVE_INFINITY)
  useEffect(() => {
    since.current = Date.now()
  }, [])
  return useCallback(() => Date.now() - since.current >= NEW, [])
}
