import type { ColumnIs } from '../board/plan.ts'
import { CHAT_LEAST, PANEL_LEAST } from '../panel/tools.ts'

// How wide the chat of a task is that came in from the right (frame.ts), and how it lies there. Without React, so that tests
// can check it.

/** How the panel lies in the frame of the window, in which the page is. */
export interface Lies {
  width: number
  /** As narrow and as wide as its edge can be dragged. */
  least: number
  most: number
  /** What stays in sight at its right, like Vecdo Bot at the end of the Board. 0: it lies over that, or nothing is there. */
  ends: number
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
/** So narrow Vecdo Bot can be at the end of the Board: all that stands in its message box has room from there on. */
export const BOT_LEAST = 360
/** What a chat needs to have its full width, with the room around it. */
const ROOMY = 760
/** Between the columns of the Board. */
export const GAP = 6

export const NOWHERE: Lies = { width: 0, least: BESIDE_LEAST, most: 0, ends: 0, over: false, covers: false }

/** A chat has no room for tools beside it here, like its changes: these lie over it while they are open. */
export const isTight = (width: number): boolean => width > 0 && width < CHAT_LEAST + PANEL_LEAST

const within = (wanted: number, { least, most }: Pick<Lies, 'least' | 'most'>): number =>
  Math.round(Math.max(least, Math.min(Math.floor(most), wanted)))

/** Where the columns of the Board stand in the frame: the right edge of "Needs you", and the left edge of each other one. */
export interface Laid {
  needs: number
  others: readonly { is: ColumnIs; left: number }[]
}

/**
 * Over the Board, as the owner drew it: "Needs you" stays in sight and the user goes on pressing there, and the chat lies
 * over the columns after it, as few of them as it needs. They stay as they are under it, so that nothing moves when a chat
 * comes or goes. `chosen`: as wide as the user made it by its edge, `null` while they have not.
 *
 * `ends`: how much at the right Vecdo Bot has (board-bot.ts). The chat stands between the two, so that neither lies on the
 * other. Where that leaves it too little it lies over the bot as well, and then over all of it: a part of a chat that looks
 * out from under another one is neither to be read nor to be pressed.
 */
export function overBoard(frame: number, laid: Laid | null, chosen: number | null, ends = 0): Lies {
  const beside = ends > 0 ? between(frame - ends, laid, chosen, BESIDE_LEAST) : null
  const over = beside ?? between(frame, laid, chosen, Math.max(BESIDE_LEAST, ends))
  if (over) return { ...over, ends: beside ? ends : 0, over: true, covers: false }
  return frame <= 0 ? NOWHERE : { ...NOWHERE, width: frame, most: frame, over: true, covers: true }
}

/** From "Needs you" to this place, which both stay in sight. `null`: that is less than a chat needs. */
function between(
  end: number,
  laid: Laid | null,
  chosen: number | null,
  least: number,
): Pick<Lies, 'width' | 'least' | 'most'> | null {
  // Rounded up, so that no line of the column under it looks out.
  const most = Math.ceil(laid ? end - laid.needs - GAP : end - CHAT_LEAST)
  if (most < least) return null
  const starts = (laid?.others ?? []).map(({ left }) => end - left).filter((width) => width <= most + GAP)
  const first = starts.filter((width) => width >= ROOMY).sort((a, b) => a - b)[0] ?? Math.max(most, ...starts)
  return { width: within(chosen ?? Math.min(first, most), { least, most }), least, most }
}

/** The columns of which nothing is left to see right of this place, so that the keys do not go there. */
export const coveredFrom = (left: number, laid: Laid | null): ColumnIs[] =>
  (laid?.others ?? []).filter((column) => column.left >= left - 2).map(({ is }) => is)

/**
 * Beside any other page, which makes room: half of it for each at first. `beside`: what the page needs to keep what stands
 * beside its own chat, like the tasks at the chat of Vecdo Bot, which it does as long as both chats have enough.
 */
export function besidePage(frame: number, chosen: number | null, beside = 0): Lies {
  if (frame <= 0) return NOWHERE
  const most = frame - CHAT_LEAST
  if (most < BESIDE_LEAST) return { ...NOWHERE, width: frame, most: frame, covers: true }
  const half = frame / 2
  const first = beside > 0 && frame - beside >= BESIDE_LEAST ? Math.min(half, frame - beside) : half
  return { ...NOWHERE, width: within(chosen ?? first, { least: BESIDE_LEAST, most }), most }
}

/**
 * Over the Board and beside other pages it has a width each, as the user made it, the same for every task. Vecdo Bot at the
 * end of the Board has its own.
 */
export type WidthOf = 'board' | 'page' | 'bot'

const KEPT: Record<WidthOf, { key: string; least: number }> = {
  board: { key: 'vecdo.besideBoard', least: BESIDE_LEAST },
  page: { key: 'vecdo.besideWidth', least: BESIDE_LEAST },
  bot: { key: 'vecdo.boardBotWidth', least: BOT_LEAST },
}

/** The width that the user gave it on this computer. `null` while they have not. */
export function keptWidth(of: WidthOf): number | null {
  const { key, least } = KEPT[of]
  const kept = Number(localStorage.getItem(key))
  return Number.isFinite(kept) && kept >= least ? Math.round(kept) : null
}

/** Keeps it, or forgets it with `null`, which gives back the width that it has at first. */
export function keepWidth(of: WidthOf, width: number | null): void {
  if (width === null) localStorage.removeItem(KEPT[of].key)
  else localStorage.setItem(KEPT[of].key, String(Math.round(width)))
}
