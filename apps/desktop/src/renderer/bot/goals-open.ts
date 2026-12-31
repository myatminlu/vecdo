import { useSyncExternalStore } from 'react'
import { keptIn } from '../board/kept.ts'

// Which goals of Vecdo Bot stand open beside its chat (GoalCards.tsx), by their ids: each is a line until the user opens it,
// and then as they left it, also after the app starts again. This is only how a window looks.

/** More goals than any list has. Those that were opened last stay, because one that is over never comes back. */
const MOST = 200

/** Those that were kept. What is no id opens nothing. */
export const keptGoals = (kept: unknown): string[] =>
  Array.isArray(kept) ? kept.filter((one) => typeof one === 'string') : []

const { now, subscribe, set } = keptIn('vecdo.goals-open', keptGoals)

export const useGoalsOpen = (): readonly string[] => useSyncExternalStore(subscribe, now, now)

export function openGoal(id: string, isOpen: boolean): void {
  const others = now().filter((one) => one !== id)
  set((isOpen ? [...others, id] : others).slice(-MOST))
}
