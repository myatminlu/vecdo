import type { Bounds } from '../../shared/browser.ts'
import { bridge } from '../engine.ts'

// A page of the browser is no part of the window: the system draws it over everything at the place that it is given, and
// only one at a time. Two chats beside each other have a tool for it each, so what puts a page away takes only its own.

/** The tool whose page is over the window now, `null` for none. */
let whose: object | null = null

/** Whether the page of another tool is there. */
export const isTaken = (by: object): boolean => whose !== null && whose !== by

/** Whether nobody has a page there, like after another tool put its own away. */
export const isFree = (): boolean => whose === null

/** Shows the page of a tab at its place, or keeps its size there unseen, with `null`, while its picture stands in for it. */
export function placePage(by: object, tab: string, bounds: Bounds | null): void {
  whose = by
  bridge?.browser.place(tab, bounds)
}

/** Puts away the page that this tool showed. That of another one stays. */
export function putPageAway(by: object): void {
  if (isTaken(by)) return
  whose = null
  bridge?.browser.place(null, null)
}
