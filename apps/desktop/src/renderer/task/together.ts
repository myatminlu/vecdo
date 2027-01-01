import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

// Several cards on one page, whose answers go with one press: whoever comes back to ten tasks gives their answers once and
// is done. A card says here when all that it asks has its answer, so that only Send is left, and what sends it. Each card
// still sends its own answers itself, as one message to its own task, and keeps what does not go, so the one press is
// nothing else than Send in each of them. In a chat nobody listens, and nothing is different.

/** `send`: sends what the user picked in the card with this id, `null` while something is left to answer there. */
type SaysReady = (id: string, send: (() => void) | null) => void

export const Together = createContext<SaysReady | null>(null)

/** Tells the page around a card that its answers only wait for Send. */
export function useReady(id: string, send: (() => void) | null): void {
  const says = useContext(Together)
  // What sends them is another one each time that the card is drawn.
  const newest = useRef(send)
  newest.current = send
  const isReady = send !== null
  useEffect(() => {
    if (!says || !isReady) return
    says(id, () => newest.current?.())
    return () => says(id, null)
  }, [says, id, isReady])
}

/** The cards of a page whose answers only wait for Send: for the context, how many there are, and what sends all of them. */
export function useTogether(): { says: SaysReady; count: number; sendAll: () => void } {
  const [ready, setReady] = useState<ReadonlyMap<string, () => void>>(new Map())
  const says = useCallback<SaysReady>((id, send) => {
    setReady((before) => {
      const next = new Map(before)
      if (send) next.set(id, send)
      else next.delete(id)
      return next
    })
  }, [])
  return useMemo(
    () => ({
      says,
      count: ready.size,
      sendAll: () => {
        for (const send of ready.values()) send()
      },
    }),
    [says, ready],
  )
}
