import type { BotLeft } from '@vecdo/protocol'
import { useState } from 'react'

// How much the user wants to see of what stands at the end of the chat of Vecdo Bot, the list of what is set aside
// (AsideList.tsx) and the goals (GoalCards.tsx), kept on this computer, so that it is the same after the app starts again, as
// the owner asked on 2026-12-27. This is only how a window looks: nothing of it goes to the engine, so folding a step
// neither allows nor drops it.

const OPEN_KEY = 'vecdo.aside-open'
const SEEN_KEY = 'vecdo.told-seen'
const GOALS_KEY = 'vecdo.goals-open'
/** More chats than ask something at once. */
const MOST = 200

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Without room, it is so until the window closes.
  }
}

/** Whether the list stands open at the end of the chat of Vecdo Bot: folded until the user opens it, then as they left it. */
export function useAsideOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => read(OPEN_KEY) === true)
  const change = (next: boolean) => {
    write(OPEN_KEY, next)
    setOpen(next)
  }
  return [open, change]
}

/**
 * The goals that stand open, by their ids: each is a line until the user opens it, and then as they left it. In it is also
 * what stands for all of them, where there are many.
 */
export function useGoalsOpen(): [ReadonlySet<string>, (open: ReadonlySet<string>) => void] {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => idsOf(read(GOALS_KEY)))
  const change = (next: ReadonlySet<string>) => {
    // Those that were opened last, because a goal that is over never comes back.
    write(GOALS_KEY, [...next].slice(-MOST))
    setOpen(next)
  }
  return [open, change]
}

const idsOf = (value: unknown): ReadonlySet<string> =>
  new Set(Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [])

type Told = Pick<BotLeft, 'chatId' | 'at'>

function seenOf(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([, at]) => typeof at === 'number'))
}

/**
 * What tasks only told with full permission (`BotLeft.told`), without what the user put away with "Got it". What a task
 * asks after that is there again. Those that wait for the user always are.
 */
export function useTold<T extends Told & Pick<BotLeft, 'told'>>(left: readonly T[]): [T[], () => void] {
  const [seen, setSeen] = useState(() => seenOf(read(SEEN_KEY)))
  const shown = left.filter(({ chatId, at, told }) => !told || at > (seen[chatId] ?? 0))
  const gotIt = () => {
    const told = left.filter((one) => one.told).map(({ chatId, at }) => [chatId, at] as const)
    const all = Object.entries({ ...seen, ...Object.fromEntries(told) })
    const next = Object.fromEntries(all.toSorted(([, a], [, b]) => b - a).slice(0, MOST))
    write(SEEN_KEY, next)
    setSeen(next)
  }
  return [shown, gotIt]
}
