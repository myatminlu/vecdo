import { useSyncExternalStore } from 'react'
import { type Column, type Filter, NO_FILTER } from './views'

// What the user looks for on the board. Its page and the sheet of its filter share it, and it is gone with the app.

interface Board {
  filter: Filter
  /** The column that somebody asked for, like with a number on the home screen. `null`: it was shown. */
  goTo: Column | null
}
let now: Board = { filter: NO_FILTER, goTo: null }
const listeners = new Set<() => void>()

export function setBoard(change: Partial<Board>): void {
  now = { ...now, ...change }
  for (const listener of listeners) listener()
}
export const setFilter = (change: Partial<Filter>): void => setBoard({ filter: { ...now.filter, ...change } })

export const useBoard = (): Board =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => now,
  )
