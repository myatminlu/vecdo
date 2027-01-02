import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Under } from '../shell/under.ts'

// An answer to a decision, from the press until the engine has it. Its card says at once that it is on its way, however
// busy the engine is, and goes only when the engine has decided it: a press never looks done before it is. It counts
// once, and what the engine does not take is said, with all that was picked and written still in the card.

/**
 * By the decision and not in its card: the user may look at another one meanwhile, and the card is drawn anew when they
 * come back, where a press would be a second answer.
 */
const going = new Map<string, { answer: string; went: Promise<boolean> }>()
const watching = new Set<() => void>()

/** The engine has decided it, and its card goes in the next moment. Until then it takes no other press. */
const GONE_AFTER_MS = 1_000
/** An answer that takes this long is told in words: most are there before anybody could read them. */
const LATE_AFTER_MS = 300

const tell = () => {
  for (const each of [...watching]) each()
}
const subscribe = (listener: () => void) => {
  watching.add(listener)
  return () => void watching.delete(listener)
}

/** Sends an answer with `go`, which says whether the engine took it. While one is on its way, no other one goes. */
export function answerOnce(id: string, answer: string, go: () => Promise<boolean>): Promise<boolean> {
  const before = going.get(id)
  if (before) return before.went
  const done = () => {
    going.delete(id)
    tell()
  }
  const went = go().then(
    (isTaken) => {
      if (isTaken) setTimeout(done, GONE_AFTER_MS)
      else done()
      return isTaken
    },
    () => {
      done()
      return false
    },
  )
  going.set(id, { answer, went })
  tell()
  return went
}

/** The answer to a decision that is on its way, or `null`, and whether that takes so long that the user wonders. */
export function useAnswering(id: string): { answer: string | null; late: boolean } {
  const now = () => going.get(id)?.answer ?? null
  const answer = useSyncExternalStore(subscribe, now, now)
  const [late, setLate] = useState(false)
  const goes = answer !== null
  useEffect(() => {
    if (!goes) return
    const timer = setTimeout(() => setLate(true), LATE_AFTER_MS)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [goes])
  return { answer, late: goes && late }
}

/**
 * Says why something did not work: in the chat where the user pressed it, and with its title over all pages where they
 * are elsewhere by then, or another chat lies over it.
 */
export function useProblemOf(
  chat: { id: string; title: string },
  here: (problem: string) => void,
  elsewhere: ((note: string) => void) | undefined,
): (problem: string) => void {
  const shown = useRef<string | null>(null)
  const under = useContext(Under)
  useLayoutEffect(() => {
    if (under) return
    shown.current = chat.id
    return () => {
      shown.current = null
    }
  }, [chat.id, under])
  return (problem) =>
    shown.current === chat.id ? here(problem) : elsewhere?.(`Your answer in “${chat.title}” did not go. ${problem}`)
}
