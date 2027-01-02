import type { EngineClient } from '@vecdo/client'
import { useEffect } from 'react'

// That the user is here. The engine hears now and then that they do something in the app, and not what, so that "While you
// were away" is of the time in which they really were away (`user.here`).

/** At most so often: it only has to know until when they were here. */
const AT_MOST_MS = 60_000
/** Sooner where it did not arrive, like while the engine starts anew. */
const AGAIN_MS = 5_000

const KINDS = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const

/**
 * Something that only a person does in this window. What the app passes on to itself is none, like a key that an agent
 * pressed in a page. Nor is a pointer that lies still while the page moves under it, or one that only passes over the window
 * on its way in another app.
 */
function isTheirs(event: Event): boolean {
  const { type, isTrusted, movementX = 0, movementY = 0 } = event as PointerEvent
  return isTrusted && (type !== 'pointermove' || ((movementX !== 0 || movementY !== 0) && document.hasFocus()))
}

/** Tells the engine that the user is here, as long as it has something to tell them of when they were not (`on`). */
export function useSaysHere(client: EngineClient, on: boolean): void {
  useEffect(() => {
    if (!on) return
    let [said, wait] = [0, 0]
    const says = (event: Event) => {
      const now = Date.now()
      // Also once the clock of the computer was put back.
      if (Math.abs(now - said) < wait || !isTheirs(event)) return
      said = now
      wait = AT_MOST_MS
      client.request('user.here', {}).catch(() => {
        wait = AGAIN_MS
      })
    }
    for (const kind of KINDS) window.addEventListener(kind, says, { capture: true, passive: true })
    return () => {
      for (const kind of KINDS) window.removeEventListener(kind, says, { capture: true })
    }
  }, [client, on])
}
