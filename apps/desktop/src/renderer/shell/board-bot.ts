import { BOT_LEAST, GAP, type Laid } from './beside.ts'

// Vecdo Bot on the Board, as the owner asked on 2027-01-02: they write to it there and read what it says without leaving the
// tasks. Its chat is what stands last, at the right end, like one more column, and like a column it folds to its name. It is
// the same chat as on its page, and never both at once. Without React, so that tests can check it.

/** How it stands there. */
export interface BoardBot {
  /**
   * `folded`: to its name, as it was left. `beside`: the columns make room for it. `over`: in a narrow window it lies over
   * them, from the press that opened it until it is folded again.
   */
  is: 'folded' | 'beside' | 'over'
  width: number
  /** As wide as its edge can be dragged. */
  most: number
  /** How much at the right is its own, folded too, so that the chat of a task stands at its left (`overBoard`). */
  ends: number
  /** There is no room for both, so it has all of it, and the Board is under it. */
  covers: boolean
}

/**
 * From this width of the frame on all columns of the Board stand beside each other (Columns.module.css), and the bot beside
 * them. In a narrower one there are two, and a third would leave none of them wide enough to read.
 */
const WIDE = 941
/** More than this its chat does not need beside the columns, which then get what a wider window has. */
const ROOMY = 440
/** "Needs you" and the column after it keep this beside it, however wide the user makes it. */
const COLUMNS_LEAST = 412
/** Folded: as wide as a folded column, with what is between the columns and at the end of them. */
export const FOLDED_ENDS = 34 + GAP + 10

/** In a narrow window it only lies over the columns, and then only while the user wants it there. */
export const isNarrow = (frame: number): boolean => frame < WIDE

/** `shows`: it is open. `chosen`: as wide as the user made it by its edge, `null` while they have not. */
export function boardBot(frame: number, shows: boolean, laid: Laid | null, chosen: number | null): BoardBot {
  const most = frame - COLUMNS_LEAST
  const wanted = chosen ?? Math.min(ROOMY, frame * 0.29)
  const beside = Math.round(Math.max(BOT_LEAST, Math.min(most, wanted)))
  if (!shows) return { is: 'folded', width: beside, most, ends: FOLDED_ENDS, covers: false }
  if (!isNarrow(frame)) return { is: 'beside', width: beside, most, ends: beside, covers: false }
  // As the chat of a task lies there: "Needs you" stays in sight where there is room for both.
  const left = laid ? Math.ceil(frame - laid.needs - GAP) : 0
  const covers = left < BOT_LEAST
  const width = covers ? frame : left
  return { is: 'over', width, most: width, ends: width, covers }
}

const KEY = 'vecdo.boardBot'

/** Whether the user left it open beside the columns on this computer. So it is at first, or nobody would know of it. */
export const keptOpen = (): boolean => localStorage.getItem(KEY) !== 'folded'
export const keepOpen = (open: boolean): void => localStorage.setItem(KEY, open ? 'open' : 'folded')
