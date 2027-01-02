import { type ComponentProps, createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'
import type { EngineData } from '../state/engine-state.ts'
import { Character } from './Character.tsx'
import { changesAt, justFinished, type Mood, moodOf } from './mood.ts'
import { type BotLook, botQuestions } from './plan.ts'

type Shown = Pick<ComponentProps<typeof Character>, 'mood' | 'starts'>

const Now = createContext<Shown>({ mood: 'quiet', starts: 0 })

/**
 * How Vecdo Bot is now, worked out once for every place that shows its character, so that they all change together.
 * What only the clock changes draws those places again and not the window.
 */
export function BotMood({
  look,
  data,
  led,
  children,
}: {
  look: BotLook
  /** All of the engine's data, with the chat of the bot itself. */
  data: Pick<EngineData, 'bot' | 'chats' | 'waiting'>
  led: ReadonlySet<string>
  children: ReactNode
}) {
  const { chats, waiting, bot } = data
  // What it saw before is compared while it is drawn, so that no other mood shows in between.
  const [seen, setSeen] = useState({ chats, finishedAt: null as number | null })
  if (seen.chats !== chats)
    setSeen({ chats, finishedAt: justFinished(seen.chats, chats, led) ? Date.now() : seen.finishedAt })
  const [quietSince, setQuietSince] = useState<number | null>(null)
  if ((look === 'quiet') !== (quietSince !== null)) setQuietSince(look === 'quiet' ? Date.now() : null)

  const [ticks, setTicks] = useState(0)
  const { finishedAt } = seen
  const now = Date.now()
  const next = changesAt({ finishedAt, quietSince, now })
  // biome-ignore lint/correctness/useExhaustiveDependencies: a timer that was a little early is set again
  useEffect(() => {
    if (next === null) return
    const timer = setTimeout(() => setTicks((last) => last + 1), next - Date.now())
    return () => clearTimeout(timer)
  }, [next, ticks])

  const asks = look === 'asking' ? botQuestions(led, waiting, chats) : []
  const mood = moodOf({ look, asks, finishedAt, quietSince, now })
  // Only for a light that flies off, so a bot without its board breaks nothing.
  const starts = bot?.board?.brakes.tasks.used ?? 0
  const shown = useMemo(() => ({ mood, starts }), [mood, starts])
  return <Now value={shown}>{children}</Now>
}

export const useBotMood = (): Mood => useContext(Now).mood

/** How long it stays awake after the pointer moved. */
export const HERE_MS = 60_000

/** Whether the user is at the window: the pointer moved in it not long ago. Looked for only while that `matters`. */
function useHere(matters: boolean): boolean {
  const [here, setHere] = useState(false)
  useEffect(() => {
    if (!matters) return
    let timer: ReturnType<typeof setTimeout>
    const moved = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setHere(false), HERE_MS)
      setHere(true)
    }
    window.addEventListener('pointermove', moved)
    return () => {
      window.removeEventListener('pointermove', moved)
      clearTimeout(timer)
      setHere(false)
    }
  }, [matters])
  return here
}

/**
 * Its character as it is now. `awake`: it does not sleep, because the user writes to it. `wakes`: nor while the pointer
 * moves, which it looks at.
 */
export function BotCharacter({
  awake = false,
  wakes = false,
  ...how
}: Omit<ComponentProps<typeof Character>, keyof Shown> & { awake?: boolean; wakes?: boolean }) {
  const { mood, starts } = useContext(Now)
  const here = useHere(wakes && mood === 'asleep')
  return <Character mood={(awake || here) && mood === 'asleep' ? 'quiet' : mood} starts={starts} {...how} />
}
