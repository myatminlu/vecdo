import type { EngineClient } from '@vecdo/client'
import type { ComputerLook, ComputerNow } from '@vecdo/protocol'
import { useEffect, useState } from 'react'

/** How often the numbers are measured again while they are shown, which is as long as the tasks beside the chat are. */
const NOW_EVERY_MS = 15_000
/** A look at all programs takes seconds on a computer that is busy, so it never takes more than a tenth of the time. */
const LOOK_EVERY_MS = 10_000
const LOOK_SHARE = 10
/** After one that failed, like by an engine that does not look. */
const AGAIN_MS = 30_000
/** What was seen this recently is shown at once when it comes back. */
const RECENT_MS = 60_000

interface Looks {
  'computer.now': ComputerNow
  'computer.look': ComputerLook
}
type Known = { [M in keyof Looks]?: Looks[M] }

export interface Seen<T> {
  /** `null` until the first answer. The last one stays while the next is asked for. */
  look: T | null
  /** Why the last one failed. */
  problem: string | null
}

const lastOf = new WeakMap<EngineClient, Known>()

/**
 * How the computer is, asked for again and again only while it is shown (`on`) in a window that is seen: the engine
 * measures when somebody asks, so what nobody looks at costs nothing.
 */
export function useComputer<M extends keyof Looks>(client: EngineClient, method: M, on: boolean): Seen<Looks[M]> {
  const [seen, setSeen] = useState<Seen<Looks[M]>>(() => {
    const last = lastOf.get(client)?.[method] as Looks[M] | undefined
    return { look: last && Date.now() - last.at < RECENT_MS ? last : null, problem: null }
  })
  useEffect(() => {
    if (!on) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let [gone, asking] = [false, false]
    const ask = async () => {
      if (gone || asking || document.visibilityState === 'hidden') return
      asking = true
      clearTimeout(timer)
      let wait = AGAIN_MS
      try {
        const asked =
          method === 'computer.now' ? client.request('computer.now', {}) : client.request('computer.look', {})
        const look = (await asked) as Looks[M]
        lastOf.set(client, { ...lastOf.get(client), [method]: look })
        wait = 'tookMs' in look ? Math.max(LOOK_EVERY_MS, LOOK_SHARE * look.tookMs) : NOW_EVERY_MS
        if (!gone) setSeen({ look, problem: null })
      } catch (error) {
        const problem = error instanceof Error ? error.message : String(error)
        if (!gone) setSeen(({ look }) => ({ look, problem }))
      }
      asking = false
      if (!gone) timer = setTimeout(ask, wait)
    }
    const back = () => void ask()
    document.addEventListener('visibilitychange', back)
    void ask()
    return () => {
      gone = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', back)
    }
  }, [client, method, on])
  return seen
}
