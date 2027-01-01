import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { lessMotion } from '../appearance/prefs.ts'
import { COLUMNS, type ColumnIs } from '../board/plan.ts'
import { focusComposer } from '../composer/MessageEditor.tsx'
import { byKeys, keysToView, type Pane, paneOf, toFront, watchPanes } from '../parts/pane.ts'
import { SLIDE_MS } from '../parts/Slide.tsx'
import { sameDeep } from '../state/same.ts'
import type { Nudge } from '../task/TaskView.tsx'
import { MEANT_MS } from '../voice/presses.ts'
import { besidePage, coveredBy, keepWidth, keptWidth, type Laid, type Lies, overBoard, type WidthOf } from './beside.ts'
import {
  back,
  backToPage,
  besideOf,
  closed,
  type Frame,
  followed,
  frameAt,
  gone,
  goTo,
  opened,
  returned,
  toPage,
  turnedTo,
  without,
} from './frame.ts'
import { setOpenTask } from './open-task.ts'
import type { Route } from './plan.ts'
import { guardPresses, justCame } from './press-guard.ts'

const NONE: Lies = { width: 0, most: 0, over: false, covers: false }

const isColumn = (name: string | undefined): name is ColumnIs => COLUMNS.some((one) => one === name)

/** The columns of the Board on the page that show, and where they stand in the frame. */
const columnsIn = (box: HTMLElement): HTMLElement[] => [
  ...box.querySelectorAll<HTMLElement>('[data-view="page"] [data-column]'),
]

/** How wide the frame is, and where the columns of the Board are in it, when that is the page. */
function lookAt(box: HTMLElement | null, isBoard: boolean): { width: number; laid: Laid | null } {
  if (!box) return { width: 0, laid: null }
  const width = box.clientWidth
  if (!isBoard) return { width, laid: null }
  const { left: start } = box.getBoundingClientRect()
  const places = columnsIn(box).flatMap((column) => {
    const { left, right, width: wide } = column.getBoundingClientRect()
    const is = column.dataset.column
    return wide > 0 && isColumn(is) ? [{ is, left: left - start, right: right - start }] : []
  })
  const needs = places.find(({ is }) => is === 'needs')
  if (!needs) return { width, laid: null }
  // In a narrow window the others stand under it, and nothing of them is beside it.
  const others = places.filter(({ is, left }) => is !== 'needs' && left >= needs.right - 1)
  return { width, laid: { needs: needs.right, others: others.map(({ is, left }) => ({ is, left })) } }
}

/** What has the keys now, when it is no part of the panel and the user can come back to it. */
function keysAt(): HTMLElement | null {
  const has = document.activeElement
  return has instanceof HTMLElement && has !== document.body && paneOf(has) !== 'beside' ? has : null
}

const shows = (element: HTMLElement): boolean =>
  element.isConnected && element.closest('[inert]') === null && (element.checkVisibility?.() ?? true)

/** What is in the frame of the window, and all that changes it. */
export interface InFrame {
  frame: Frame
  /** The same for what was begun a while ago, like the Undo of a note. */
  now: () => Frame
  box: RefObject<HTMLDivElement | null>
  /** How the chat in the panel lies, all 0 while there is none. */
  lies: Lies
  /** How wide the frame is, as long as a chat is beside the page. */
  width: number
  /** The columns of the Board that are under it. */
  covered: readonly ColumnIs[]
  /** Where the chat of a task shows that was opened once more. */
  nudgeOf: (workspaceId: string) => Nudge | null
  /** The user made the panel as wide as this, or gives it its first width back with `null`. */
  chooseWidth: (width: number | null) => void
  go: (route: Route) => void
  turn: (route: Route) => void
  /** Shows what was there `before` again, with what was beside it. */
  comeBack: (before: Frame) => void
  open: (workspaceId: string) => void
  /** From the chat in the panel. */
  follow: (workspaceId: string) => void
  /** What is on the screen already is where the user looks now. */
  again: (pane: Pane, workspaceId: string, to: Nudge['to']) => void
  back: () => void
  close: () => void
  toPage: () => void
  backToPage: () => void
  without: (ids: { has: (workspaceId: string) => boolean }, instead: (route: Route) => Route) => void
}

/**
 * The page and the chat of a task that came in beside it. `least`: what the page needs to keep what stands beside its own
 * chat, like the tasks at the chat of Vecdo Bot.
 */
export function useFrame(first: Route, least: (route: Route) => number): InFrame {
  const [frame, setFrame] = useState<Frame>(() => frameAt(first))
  const box = useRef<HTMLDivElement>(null)
  const now = useRef(frame)
  now.current = frame
  const { page } = frame
  const beside = besideOf(frame)
  const isOpen = beside !== null
  const isBoard = page.route.kind === 'board'

  const [chosen, setChosen] = useState(() => ({ board: keptWidth('board'), page: keptWidth('page') }))
  const chooseWidth = (width: number | null) => {
    const of: WidthOf = isBoard ? 'board' : 'page'
    setChosen((all) => ({ ...all, [of]: width }))
    keepWidth(of, width)
  }

  const [seen, setSeen] = useState<ReturnType<typeof lookAt>>({ width: 0, laid: null })
  const look = useCallback((ofBoard: boolean) => {
    const next = lookAt(box.current, ofBoard)
    setSeen((before) => (sameDeep(before, next) ? before : next))
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page has other columns
  useLayoutEffect(() => {
    const element = box.current
    if (!isOpen || !element) return
    const measure = () => look(isBoard)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(element)
    // A column that is folded gives its room to the others.
    if (isBoard) for (const column of columnsIn(element)) watch.observe(column)
    return () => watch.disconnect()
  }, [isOpen, isBoard, page.view, look])
  const lies = !isOpen
    ? NONE
    : isBoard
      ? overBoard(seen.width, seen.laid, chosen.board)
      : besidePage(seen.width, chosen.page, least(page.route))
  const covered = isOpen && lies.over && !lies.covers ? coveredBy(lies.width, seen.width, seen.laid) : []

  // The one that slides out is there until it has.
  const { leaves } = frame
  useEffect(() => {
    if (!leaves) return
    const timer = setTimeout(() => setFrame((last) => gone(last, leaves)), SLIDE_MS)
    return () => clearTimeout(timer)
  }, [leaves])

  useEffect(watchPanes, [])
  useEffect(guardPresses, [])
  useEffect(() => setOpenTask(beside), [beside])
  useEffect(() => () => setOpenTask(null), [])

  // A press counts only for what the user has seen: not for a chat that came just now, nor for a page that is another one,
  // came from under it, or stands elsewhere since it made room.
  const shown = { view: page.view, step: isOpen ? `${frame.trail.at(-1)?.view}:${beside}` : null, ...lies }
  const before = useRef(shown)
  useLayoutEffect(() => {
    const last = before.current
    before.current = shown
    if (shown.step !== null && shown.step !== last.step) justCame('beside')
    const turned = (shown.step === null) !== (last.step === null)
    if (shown.view !== last.view || (turned && !(shown.over || last.over)) || (last.covers && !shown.covers))
      justCame('page')
  })

  /** What the user pressed on each page, to which the keys go back. */
  const pressed = useRef(new Map<number, HTMLElement>())
  const openedAt = useRef(0)
  const [nudge, setNudge] = useState<{ workspaceId: string; nudge: Nudge } | null>(null)
  const viewOf = (pane: Pane) => box.current?.querySelector<HTMLElement>(`[data-pane="${pane}"]`) ?? null
  const soon = (then: () => void) => requestAnimationFrame(then)

  /** The keys go back to what was pressed on this page, else to the first of these tasks in it, else to its message box. */
  const keysBack = (view: number, workspaceIds: readonly string[]) =>
    soon(() => {
      const has = document.activeElement
      const onPage = viewOf('page')
      // The user is somewhere else already, and not only on the page as a whole.
      if (has && has !== document.body && has !== onPage && shows(has as HTMLElement)) return
      const was = pressed.current.get(view)
      if (was && shows(was)) return was.focus({ preventScroll: true })
      // A card that went to another column is another one there.
      const rows = workspaceIds.map((id) => onPage?.querySelector<HTMLElement>(`[data-select="${CSS.escape(id)}"]`))
      const row = rows.find((one) => one && shows(one))
      if (row) return row.focus({ preventScroll: true })
      if (onPage?.querySelector('[data-composer]')) return focusComposer(false, onPage)
      if (onPage) keysToView(onPage)
    })
  /**
   * What came in gets the keys where the user works with them, unless they are in it already, like in its message box. Never
   * a button of it, which the next Enter would press.
   */
  const keysIn = (pane: Pane) => {
    toFront(pane)
    if (!byKeys()) return
    soon(() => {
      const view = viewOf(pane)
      if (view && !view.contains(document.activeElement)) keysToView(view)
    })
  }
  const change = (next: (frame: Frame) => Frame) => {
    setNudge(null)
    setFrame(next)
  }

  return {
    ...{ frame, box, lies, covered, chooseWidth, width: isOpen ? seen.width : 0 },
    now: () => now.current,
    nudgeOf: (workspaceId) => (nudge?.workspaceId === workspaceId ? nudge.nudge : null),
    go: (route) =>
      change((last) => (sameDeep(last.page.route, route) ? closed(last, !lessMotion()) : goTo(last, route))),
    turn: (route) => setFrame((last) => turnedTo(last, route)),
    comeBack: (to) => {
      look(to.page.route.kind === 'board')
      change((last) => returned(last, to))
    },
    open: (workspaceId) => {
      const { page: at } = now.current
      const keys = keysAt()
      if (keys) pressed.current.set(at.view, keys)
      look(at.route.kind === 'board')
      openedAt.current = performance.now()
      change((last) => opened(last, workspaceId))
      keysIn('beside')
    },
    follow: (workspaceId) => {
      openedAt.current = performance.now()
      change((last) => followed(last, workspaceId))
      keysIn('beside')
    },
    again: (pane, workspaceId, to) => {
      // The second half of a double click opens nothing once more.
      if (pane === 'beside' && performance.now() - openedAt.current < MEANT_MS) return
      setNudge({ workspaceId, nudge: { n: performance.now(), to } })
      // Its message box may get the keys, and a second Return meant for what was pressed would send what is written there.
      justCame(pane)
      keysIn(pane)
    },
    back: () => {
      change(back)
      keysIn('beside')
    },
    close: () => {
      const { page: at, trail } = now.current
      change((open) => closed(open, !lessMotion()))
      toFront('page')
      // The one that was open last, else the one from which it was opened.
      keysBack(at.view, trail.map(({ workspaceId }) => workspaceId).reverse())
    },
    toPage: () => {
      change(toPage)
      toFront('page')
      // The button that was pressed is gone.
      soon(() => {
        const view = viewOf('page')
        if (view && document.activeElement === document.body) keysToView(view)
      })
    },
    backToPage: () => {
      const to = now.current.behind.at(-1)
      const { route } = now.current.page
      change(backToPage)
      toFront('page')
      if (to) keysBack(to.view, route.kind === 'task' ? [route.workspaceId] : [])
    },
    without: (ids, instead) => setFrame((last) => without(last, ids, instead)),
  }
}
