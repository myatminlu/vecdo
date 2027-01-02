import type { Route } from './plan.ts'

// What stands in the frame of the window, under its title bar: the page, and the chat of a task that came in from the
// right, as the owner asked on 2027-01-01. Only the list of tasks in the sidebar and the tabs open the whole page of a task.
// Whatever else names one shows its chat beside the page, where the user stays. Each of them has a view of its own, which it
// keeps when a chat gets the whole page or goes under another one, so that what is typed, open and scrolled in it stays. No
// React here, so that tests can check it.

/** A page, and the view that shows it. */
export interface Page {
  view: number
  route: Route
}

/** The chat of a task in the panel at the right, and the view that shows it. */
export interface Step {
  view: number
  workspaceId: string
}

export interface Frame {
  page: Page
  /** What was there before a chat got the whole page, the last one at the end: Back goes there, and it is as it was. */
  behind: readonly Page[]
  /** What was opened in the panel one from another, the last one on the screen. Its own Back goes to the one before. */
  trail: readonly Step[]
  /** The one that slides out now. */
  leaves: Step | null
  /** The number of the next view. Numbers only go up, so that no view ever moves on the page. */
  next: number
}

/** So many wait under the page, and as many in the panel: each is a whole chat that the window keeps. */
export const MOST_UNDER = 3

const taskPage = (workspaceId: string): Route => ({ kind: 'task', workspaceId })
const isOf = (workspaceId: string, { route }: Page): boolean =>
  route.kind === 'task' && route.workspaceId === workspaceId

export const frameAt = (route: Route): Frame => ({
  ...{ page: { view: 0, route }, behind: [], trail: [], leaves: null, next: 1 },
})

/** The task whose chat is in the panel now. */
export const besideOf = ({ trail }: Frame): string | null => trail.at(-1)?.workspaceId ?? null

/** Another page. What was beside the one before goes, and what waited under it. */
export const goTo = (frame: Frame, route: Route): Frame => ({
  ...frame,
  ...{ page: { ...frame.page, route }, behind: [], trail: [], leaves: null },
})

/** The same page with something else of it open, like Add an account. All beside and under it stays. */
export const turnedTo = (frame: Frame, route: Route): Frame => ({ ...frame, page: { ...frame.page, route } })

/** Back to what was there `before` another page, like from Settings, with the chat beside it, each in a new view. */
export function returned(frame: Frame, before: Frame): Frame {
  const trail = before.trail.map((step, n) => ({ ...step, view: frame.next + n }))
  return { ...goTo(frame, before.page.route), trail, next: frame.next + trail.length }
}

/** Opened from the page or the sidebar: only this. The panel shows it where it shows another one already. */
export function opened(frame: Frame, workspaceId: string): Frame {
  const last = frame.trail.at(-1)
  if (last?.workspaceId === workspaceId) return frame
  if (last) return { ...frame, trail: [{ ...last, workspaceId }] }
  return { ...frame, trail: [{ view: frame.next, workspaceId }], leaves: null, next: frame.next + 1 }
}

/** Opened from a chat in the panel itself, like one of the tasks of a main chat: Back goes to that chat. */
export function followed(frame: Frame, workspaceId: string): Frame {
  const { trail, next } = frame
  const at = trail.findIndex((step) => step.workspaceId === workspaceId)
  if (at !== -1) return at === trail.length - 1 ? frame : { ...frame, trail: trail.slice(0, at + 1) }
  return { ...frame, trail: [...trail, { view: next, workspaceId }], leaves: null, next: next + 1 }
}

/** Back in the panel, to what the chat on the screen was opened from. */
export const back = (frame: Frame): Frame =>
  frame.trail.length > 1 ? { ...frame, trail: frame.trail.slice(0, -1) } : frame

/** Closes the panel. `slides`: its chat is there until it has slid out (`gone`). */
export function closed(frame: Frame, slides = true): Frame {
  const last = frame.trail.at(-1)
  return last ? { ...frame, trail: [], leaves: slides ? last : null } : frame
}

/** The chat that went has slid out. Not once another one came, or the page took its view. */
export const gone = (frame: Frame, { view }: Step): Frame =>
  frame.leaves?.view === view ? { ...frame, leaves: null } : frame

/** The chat in the panel gets the whole page, in its own view. What was the page waits under it. */
export function toPage(frame: Frame): Frame {
  const last = frame.trail.at(-1)
  if (!last) return frame
  const page = { view: last.view, route: taskPage(last.workspaceId) }
  // Nobody goes back to the page where they are.
  const behind = [...frame.behind, frame.page].filter((one) => !isOf(last.workspaceId, one))
  return { ...frame, page, behind: behind.slice(-MOST_UNDER), trail: [], leaves: null }
}

/** A page in a view of its own, like that of Vecdo Bot from the Board. What was the page waits under it, for Back. */
export function withBack(frame: Frame, route: Route): Frame {
  const page = { view: frame.next, route }
  const behind = [...frame.behind, frame.page].filter((one) => one.route.kind !== route.kind)
  return { ...goTo(frame, route), page, behind: behind.slice(-MOST_UNDER), next: frame.next + 1 }
}

/** Back to the page from which the chat got all of it. */
export function backToPage(frame: Frame): Frame {
  const page = frame.behind.at(-1)
  return page ? { ...frame, page, behind: frame.behind.slice(0, -1), trail: [], leaves: null } : frame
}

/**
 * Without tasks that are gone, like archived ones, so that what was open before them shows again: also where one had the
 * whole page, which goes back to what waits under it. `instead`: where the page goes else, and the same page where it stays.
 */
export function without(
  frame: Frame,
  ids: { has: (workspaceId: string) => boolean },
  instead: (route: Route) => Route,
): Frame {
  const isGone = ({ route }: Page) => route.kind === 'task' && ids.has(route.workspaceId)
  const trail = frame.trail.filter(({ workspaceId }) => !ids.has(workspaceId))
  const behind = frame.behind.filter((one) => !isGone(one))
  const before = isGone(frame.page) ? behind.at(-1) : undefined
  if (before) return { ...frame, page: before, behind: behind.slice(0, -1), trail }
  const route = instead(frame.page.route)
  const isSame =
    route === frame.page.route && trail.length === frame.trail.length && behind.length === frame.behind.length
  return isSame ? frame : { ...frame, page: { ...frame.page, route }, trail, behind }
}

/** What a view is in the frame. `under`: it waits, unseen, as it was. `leaves`: it slides out. */
export type ViewIs = 'page' | 'beside' | 'under' | 'leaves'

/** A view, and whether it stands in the panel, also where it waits there under another one. */
export interface View {
  view: number
  is: ViewIs
  inPanel: boolean
}

/** The views of the frame, always in the order in which they came. */
export function viewsOf({ page, behind, trail, leaves }: Frame): View[] {
  const as =
    (is: ViewIs, inPanel = false) =>
    ({ view }: Page | Step) => ({ view, is, inPanel })
  return [
    ...behind.map(as('under')),
    as('page')(page),
    ...trail.slice(0, -1).slice(-MOST_UNDER).map(as('under', true)),
    ...trail.slice(-1).map(as('beside', true)),
    ...(leaves ? [as('leaves', true)(leaves)] : []),
  ].sort((a, b) => a.view - b.view)
}
