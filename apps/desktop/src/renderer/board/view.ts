import { useSyncExternalStore } from 'react'
import { keptIn } from './kept.ts'
import { type BoardView, keptBoard } from './plan.ts'

// The filters of the Board and its folded columns. The filters stand in the bar above the page, so both read it here.

const { now, subscribe, set } = keptIn('vecdo.board', keptBoard)

export const setBoardView = (change: Partial<BoardView>): void => set({ ...now(), ...change })

export const useBoardView = (): BoardView => useSyncExternalStore(subscribe, now, now)
