import { useSyncExternalStore } from 'react'
import { type BoardView, keptBoard } from './plan.ts'

// How the user looks at the Board is a matter of this window, like the view of the sidebar: it is the same after another
// page and after the app starts again. The filters stand in the bar above the page, so both read it here.

const KEY = 'vecdo.board'
const listeners = new Set<() => void>()

function read(): BoardView {
  try {
    return keptBoard(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return keptBoard(null)
  }
}

let current = read()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setBoardView(change: Partial<BoardView>): void {
  current = { ...current, ...change }
  try {
    localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // Without room, it is so until the window closes.
  }
  for (const listener of listeners) listener()
}

const view = () => current

export const useBoardView = (): BoardView => useSyncExternalStore(subscribe, view, view)
