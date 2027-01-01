import { CHAT_LEAST, PANEL_LEAST } from '../panel/tools.ts'

// The chat of a task that comes in from the right, as the owner asked on 2027-01-01: only the list of tasks in the sidebar
// opens the whole page of a task. Whatever else names one shows its chat here, so that the user stays on the page where
// they are. What is open there and how wide it is, without React, so that tests can check both.

/** What the panel at the right shows: the chat of a task. */
export interface Step {
  kind: 'task'
  workspaceId: string
}

/** What was opened there one from another, the last one on the screen. Back goes to the one before. */
export type Trail = readonly Step[]

export const CLOSED: Trail = []

export const taskStep = (workspaceId: string): Step => ({ kind: 'task', workspaceId })

const isSame = (a: Step, b: Step): boolean => a.workspaceId === b.workspaceId

/** Opened from the page or the sidebar: only this. What is on the screen already stays as it is, with its way back. */
export function opened(trail: Trail, step: Step): Trail {
  const last = trail.at(-1)
  return last && isSame(last, step) ? trail : [step]
}

/** Opened from a chat in the panel itself, like one of the tasks of a main chat: Back goes to that chat. */
export function followed(trail: Trail, step: Step): Trail {
  const at = trail.findIndex((one) => isSame(one, step))
  return at === -1 ? [...trail, step] : trail.slice(0, at + 1)
}

export const back = (trail: Trail): Trail => trail.slice(0, -1)

/** Without tasks that are gone, so that what was open before them shows again. */
export function without(trail: Trail, ids: { has: (id: string) => boolean }): Trail {
  const left = trail.filter(({ workspaceId }) => !ids.has(workspaceId))
  return left.length === trail.length ? trail : left
}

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

/** A chat is never narrower than this, in the panel as on its page. */
export const BESIDE_LEAST = CHAT_LEAST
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
  others: readonly number[]
}

/**
 * Over the Board, as the owner drew it: "Needs you" stays in sight and the user goes on pressing there, and the chat lies
 * over the columns after it, as few of them as it needs. They stay as they are under it, so that nothing moves when a chat
 * comes or goes. `chosen`: as wide as the user made it by its edge, `null` while they have not.
 */
export function overBoard(frame: number, laid: Laid | null, chosen: number | null): Lies {
  if (frame <= 0) return NOWHERE
  const most = Math.floor(laid ? frame - laid.needs - GAP : frame - BESIDE_LEAST)
  if (most < BESIDE_LEAST) return { width: frame, most: frame, over: true, covers: true }
  const starts = (laid?.others ?? []).map((left) => frame - left).filter((width) => width <= most + GAP)
  const first = starts.filter((width) => width >= ROOMY).sort((a, b) => a - b)[0] ?? Math.max(most, ...starts)
  return { width: within(chosen ?? Math.min(first, most), most), most, over: true, covers: false }
}

/**
 * Beside any other page, which makes room: half of it for each at first. `beside`: what the page needs to keep what stands
 * beside its own chat, like the tasks at the chat of Vecdo Bot, which it does as long as both chats have enough.
 */
export function besidePage(frame: number, chosen: number | null, beside = 0): Lies {
  if (frame <= 0) return NOWHERE
  const most = frame - BESIDE_LEAST
  if (most < BESIDE_LEAST) return { width: frame, most: frame, over: false, covers: true }
  const half = frame / 2
  const first = beside > 0 && frame - beside >= BESIDE_LEAST ? Math.min(half, frame - beside) : half
  return { width: within(chosen ?? first, most), most, over: false, covers: false }
}
