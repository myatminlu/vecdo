import {
  createContext,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import { onMac } from '../where.ts'
import { rowAt, rowBeside, tasksIn } from './rows.ts'
import styles from './Selection.module.css'
import { type Chosen, NOTHING_CHOSEN, type Place, TaskSelection } from './store.ts'

// Choosing tasks, the same in the sidebar, on the Board, on the page of a project and in "Hidden and archived": the box of
// a row, ⌘-click for one more, Shift-click for all up to there, and the same with the keys. A plain click opens the task:
// in the list of the sidebar also while some are chosen, and elsewhere only while none is, because its chat comes in over
// the others there. Each of these places spreads `usePlace` on what holds its rows. A row is a line
// (`SELECT_LINE`) of a `SelectBox` and the button that opens the task, which has `data-select`, and what that begins with
// is a `Lead`, whose place the box takes.

/** The class of the line that holds the box and the row. */
export const SELECT_LINE = styles.line

/** What a row begins with, like the mark of its task. It is out of sight while the box stands in its place. */
export const Lead = ({ children }: { children: ReactNode }) => <span className={styles.lead}>{children}</span>

/** The one selection of the window. `null` where nothing can be chosen, like in a test of one list. */
export const SelectionContext = createContext<TaskSelection | null>(null)

/** The selection for a window, of the tasks that its page shows. */
export const createSelection = () => new TaskSelection(() => tasksIn(document))

const never = () => () => {}

/** What is chosen now, for what says it or acts on it. */
export function useChosen(selection: TaskSelection | null): Chosen {
  return useSyncExternalStore(selection?.subscribe ?? never, selection?.now ?? (() => NOTHING_CHOSEN))
}

/** Whether anything is chosen or about to be, for what only cares about that and must not be drawn for each tick. */
export function useIsSelecting(selection: TaskSelection): boolean {
  return useSyncExternalStore(selection.subscribe, () => {
    const { ids, asked } = selection.now()
    return asked || ids.length > 0
  })
}

/** The key that goes with a click or a key for one more: ⌘ on a Mac, where Ctrl-click opens the menu, and Ctrl elsewhere. */
export const isMore = ({ metaKey, ctrlKey }: Pick<MouseEvent | KeyboardEvent, 'metaKey' | 'ctrlKey'>): boolean =>
  onMac ? metaKey && !ctrlKey : ctrlKey && !metaKey

/** What a place spreads on the element that holds its rows. */
export interface PlaceProps<Element extends HTMLElement> {
  ref: RefObject<Element | null>
  onMouseDownCapture: (event: MouseEvent) => void
  onClickCapture: (event: MouseEvent) => void
  onKeyDownCapture: (event: KeyboardEvent) => void
}

/**
 * A list in which tasks can be chosen. It takes a press before the row does, so that a row knows nothing of it: one with
 * ⌘ or Shift chooses, and any other goes on to what it was for. `whole`: see `Place`. `beside`: its rows open a chat that
 * comes in over the page, and would hide what is chosen there, so while any is, a plain press on a row chooses too.
 */
export function usePlace<Element extends HTMLElement = HTMLDivElement>(
  name: string,
  { whole, beside = false }: { whole?: Place['whole']; beside?: boolean } = {},
): PlaceProps<Element> {
  const selection = useContext(SelectionContext)
  const ref = useRef<Element>(null)
  const all = useRef(whole)
  all.current = whole
  const place = useMemo<Place>(
    () => ({
      name,
      shown: () => (ref.current ? tasksIn(ref.current) : []),
      get whole() {
        return all.current
      },
    }),
    [name],
  )
  useEffect(() => selection?.add(place), [selection, place])
  const ids = whole?.ids
  // biome-ignore lint/correctness/useExhaustiveDependencies: "Select all" says how many of them there are
  useEffect(() => selection?.changed(), [selection, ids])

  const rowOf = (event: MouseEvent | KeyboardEvent) => ref.current && rowAt(event.target, ref.current)
  const isChoosing = () => {
    const { asked, ids } = selection?.now() ?? NOTHING_CHOSEN
    return asked || ids.length > 0
  }
  const taken = (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  return {
    ref,
    // Shift-click also marks the text up to there, which nobody wants here.
    onMouseDownCapture: (event) => {
      if (selection && event.button === 0 && event.shiftKey && rowOf(event)) event.preventDefault()
    },
    onClickCapture: (event) => {
      const row = selection && rowOf(event)
      if (!row || event.altKey) return
      if (event.shiftKey) selection.reach(row.id, tasksIn(row.list), place)
      else if (row.box || isMore(event) || (beside && isChoosing())) selection.toggle(row.id, place)
      else return
      taken(event)
      // The keys go on from there. The box keeps them itself when it was pressed with one.
      if (!row.box || event.detail > 0) row.element.focus({ preventScroll: true })
    },
    onKeyDownCapture: (event) => {
      const row = selection && rowOf(event)
      if (!row || event.altKey) return
      const more = isMore(event)
      const up = event.key === 'ArrowUp'
      if (event.key === 'Enter' && more && !event.shiftKey) selection.toggle(row.id, place)
      else if (event.key === 'Enter' && event.shiftKey && !event.metaKey && !event.ctrlKey)
        selection.reach(row.id, tasksIn(row.list), place)
      else if ((up || event.key === 'ArrowDown') && event.shiftKey && !event.metaKey && !event.ctrlKey) {
        const next = rowBeside(row, up ? -1 : 1)
        const list = tasksIn(row.list)
        // From any other row than where the last one ended a range begins anew, and takes nothing far away along.
        if (!selection.goesOnFrom(row.id, list)) selection.begin(row.id, place)
        if (next) {
          next.element.focus()
          selection.reach(next.id, list, place)
        }
      } else if (more && !event.shiftKey && (event.key.toLowerCase() === 'a' || event.code === 'KeyA'))
        selection.chooseAll(place)
      else return
      taken(event)
    },
  }
}

/**
 * The box of a row, before it in its line. It stands in the place of what the row begins with while the pointer or the
 * keyboard is on it, and as long as its task is chosen. It takes no press itself: the place does, for the box as for the row.
 */
export function SelectBox({ id, title }: { id: string; title: string }) {
  const selection = useContext(SelectionContext)
  const box = useRef<HTMLButtonElement>(null)
  const ticked = useSyncExternalStore(selection?.subscribe ?? never, () => selection?.has(id) ?? false)
  const asked = useSyncExternalStore(selection?.subscribe ?? never, () => selection?.now().asked ?? false)
  // Its row came, or goes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another task in the same row is another row
  useLayoutEffect(() => {
    selection?.changed()
    return () => selection?.changed()
  }, [selection, id])
  // A column that is folded, or that a narrow window leaves out, is there all the same and has no size any more.
  useEffect(() => {
    if (!ticked || !selection || !box.current || typeof ResizeObserver === 'undefined') return
    const watching = new ResizeObserver(() => selection.changed())
    watching.observe(box.current)
    return () => watching.disconnect()
  }, [selection, ticked])
  if (!selection) return null
  return (
    // biome-ignore lint/a11y/useSemanticElements: a press on it can also mean all up to there, which no input says
    <button
      ref={box}
      type="button"
      role="checkbox"
      aria-checked={ticked}
      aria-label={`Select ${title}`}
      title={
        ticked
          ? 'Selected'
          : `Select. ${onMac ? '⌘' : 'Ctrl'}-click does it too, and Shift-click selects all up to there.`
      }
      className={styles.box}
      data-select-box
      data-there={ticked || asked || undefined}
      // Without a request to select, Tab goes from task to task as always. The keys of a row choose it too.
      tabIndex={asked ? 0 : -1}
    />
  )
}
