import type { EngineClient } from '@vecdo/client'
import { useEffect, useMemo, useRef } from 'react'

/** Whoever can be asked for what the engine does. */
export type Asks = Pick<EngineClient, 'request'>

/**
 * Asks the engine over the connection that the app has when it is asked, and not over the one that it had when a button
 * was drawn: an Undo is pressed later, and by then the app may have connected again (App.tsx), like after an update of the
 * engine. When the connection is lost before the answer, it asks once more over the next one, as the same request: the
 * engine does it once and says again what it said. One that ended meanwhile does not know that, so this is only for what
 * does nothing twice when it is asked twice.
 */
export function useLasting(client: EngineClient): Asks {
  const newest = useRef(client)
  const waiting = useRef(new Set<() => void>())
  useEffect(() => {
    newest.current = client
    for (const go of waiting.current) go()
    waiting.current.clear()
  }, [client])
  return useMemo(() => {
    const request: Asks['request'] = async (method, params) => {
      const asked = newest.current
      const same = { once: crypto.randomUUID() }
      try {
        return await asked.request(method, params, same)
      } catch (error) {
        if (!asked.isClosed) throw error
        if (newest.current === asked) await new Promise<void>((resolve) => waiting.current.add(resolve))
        return newest.current.request(method, params, same)
      }
    }
    return { request }
  }, [])
}
