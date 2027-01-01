import type { ColumnIs } from '../board/plan.ts'
import { CHAT_LEAST, PANEL_LEAST } from '../panel/tools.ts'

// How wide the chat of a task is that came in from the right (frame.ts), and how it lies there. Without React, so that tests
// can check it.

/** How the panel lies in the frame of the window, in which the page is. */
export interface Lies {
  width: number
  /** As wide as its edge can be dragged. */
  most: number
  /** It lies over the right part of the page, which stays as wide as it is. Else the page makes room for it. */
  over: boolean
  /** There is no room for both, so the panel has all of it, and the page is under it. */
  covers: boolean
}

/**
 * A chat in the panel is never narrower than this. It is a little less than what one keeps on its page (`CHAT_LEAST`), so
 * that in the window of a small laptop the tasks beside the chat of Vecdo Bot stay in sight, where the user goes on
 * pressing.
 */
export const BESIDE_LEAST = 400
/** What a chat needs to have its full width, with the room around it. */
const ROOMY = 760
/** Between the columns of the Board. */
const GAP = 6

const NOWHERE: Lies = { width: 0, most: 0, over: false, covers: false }

/** A chat has no room for tools beside it here, like its changes: these lie over it while they are open. */
export const isTight = (width: number): boolean => width > 0 && width < CHAT_LEAST + PANEL_LEAST

const within = (wanted: number, most: number): number =>
  Math.round(Math.max(BESIDE_LEAST, Math.min(Math.floor(most), wanted)))

/** Where the columns of the Board stand in the frame: the right edge of "Needs you", and the left edge of each other one. */
export interface Laid {
  needs: number
  others: readonly { is: ColumnIs; left: number }[]
}

/**
 * Over the Board, as the owner drew it: "Needs you" stays in sight and the user goes on pressing there, and the chat lies
 * over the columns after it, as few of them as it needs. They stay as they are under it, so that nothing moves when a chat
 * comes or goes. `chosen`: as wide as the user made it by its edge, `null` while they have not.
 */
export function overBoard(frame: number, laid: Laid | null, chosen: number | null): Lies {
  if (frame <= 0) return NOWHERE
  const most = Math.floor(laid ? frame - laid.needs - GAP : frame - CHAT_LEAST)
  if (most < BESIDE_LEAST) return { width: frame, most: frame, over: true, covers: true }
  const starts = (laid?.others ?? []).map(({ left }) => frame - left).filter((width) => width <= most + GAP)
  const first = starts.filter((width) => width >= ROOMY).sort((a, b) => a - b)[0] ?? Math.max(most, ...starts)
  return { width: within(chosen ?? Math.min(first, most), most), most, over: true, covers: false }
}

/** The columns of which nothing is left to see beside a panel of this width, so that the keys do not go there. */
export const coveredBy = (width: number, frame: number, laid: Laid | null): ColumnIs[] =>
  (laid?.others ?? []).filter(({ left }) => left >= frame - width - 2).map(({ is }) => is)

/**
 * Beside any other page, which makes room: half of it for each at first. `beside`: what the page needs to keep what stands
 * beside its own chat, like the tasks at the chat of Vecdo Bot, which it does as long as both chats have enough.
 */
export function besidePage(frame: number, chosen: number | null, beside = 0): Lies {
  if (frame <= 0) return NOWHERE
  const most = frame - CHAT_LEAST
  if (most < BESIDE_LEAST) return { width: frame, most: frame, over: false, covers: true }
  const half = frame / 2
  const first = beside > 0 && frame - beside >= BESIDE_LEAST ? Math.min(half, frame - beside) : half
  return { width: within(chosen ?? first, most), most, over: false, covers: false }
}

/** Over the Board and beside other pages it has a width each, as the user made it, the same for every task. */
export type WidthOf = 'board' | 'page'

const KEYS: Record<WidthOf, string> = { board: 'vecdo.besideBoard', page: 'vecdo.besideWidth' }

/** The width that the user gave it on this computer. `null` while they have not. */
export function keptWidth(of: WidthOf): number | null {
  const kept = Number(localStorage.getItem(KEYS[of]))
  return Number.isFinite(kept) && kept >= BESIDE_LEAST ? Math.round(kept) : null
}

/** Keeps it, or forgets it with `null`, which gives back the width that it has at first. */
export function keepWidth(of: WidthOf, width: number | null): void {
  if (width === null) localStorage.removeItem(KEYS[of])
  else localStorage.setItem(KEYS[of], String(Math.round(width)))
}
