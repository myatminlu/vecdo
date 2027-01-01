import { useEffect, useRef, useState } from 'react'
import type { Read } from '../state/feed.ts'

/** What the tasks of a main chat say comes with it. So long it waits for one that does not. */
const WAIT_MS = 300

/**
 * Whether a main chat shows: once what it shows of its tasks is there too, so that it opens at once and is not drawn
 * anew as each of them comes. One that needs longer keeps nobody waiting, and nor does a task that is split off later.
 */
export function useAllThere(chatId: string, reads: readonly Read[]): boolean {
  const shown = useRef<string | null>(null)
  const [late, setLate] = useState<string | null>(null)
  if (late === chatId || reads.every(({ opened, problem }) => opened || problem !== null)) shown.current = chatId
  const isThere = shown.current === chatId
  useEffect(() => {
    if (isThere) return
    const timer = setTimeout(() => setLate(chatId), WAIT_MS)
    return () => clearTimeout(timer)
  }, [isThere, chatId])
  return isThere
}
