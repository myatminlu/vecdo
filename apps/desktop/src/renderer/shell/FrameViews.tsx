import { type CSSProperties, type ReactNode, type RefObject, useRef, useState } from 'react'
import { PanelEdge } from '../panel/PanelEdge.tsx'
import type { Pane } from '../parts/pane.ts'
import { BESIDE_LEAST, type Lies } from './beside.ts'
import styles from './FrameViews.module.css'
import { type Frame, type ViewIs, viewsOf } from './frame.ts'
import { Under } from './under.ts'

/** What the panel at the right shows: its head, the chat of a task, and what it is for who hears the screen. */
export interface BesideView {
  head: ReactNode
  chat: ReactNode
  label: string
}

/** What waits unseen or slides out stays as it was drawn last: the window has nothing new for it. */
function Kept({ frozen, children }: { frozen: boolean; children: ReactNode }) {
  const last = useRef(children)
  if (!frozen) last.current = children
  return last.current
}

const PANE_OF: Partial<Record<ViewIs, Pane>> = { page: 'page', beside: 'beside' }

/**
 * The page, and the chat of a task that came in from the right, over the page or beside it (frame.ts). A chat that gets the
 * whole page stays what it is, in its own view: only its head goes, so that what is typed, folded and scrolled in it stays.
 */
export function FrameViews({
  box,
  frame,
  lies,
  page,
  beside,
  onWidth,
}: {
  box: RefObject<HTMLDivElement | null>
  frame: Frame
  lies: Lies
  page: ReactNode
  beside: BesideView | null
  /** The user dragged the edge between them, or gave it back with `null`. */
  onWidth: (width: number | null) => void
}) {
  const isOpen = frame.trail.length > 0
  /** As wide as it is, or was when it slides out. */
  const width = useRef(0)
  if (isOpen) width.current = lies.width
  /** The view with which the panel came in. Only that one slides in: what shows in the panel after it is there at once. */
  const came = useRef<number | null>(null)
  const shown = frame.trail.at(-1)?.view ?? null
  if (shown === null) came.current = null
  else if (came.current === null) came.current = shown
  else if (came.current !== shown) came.current = -1
  const [resizing, setResizing] = useState(false)
  const edge = (
    <div className={styles.edge}>
      <PanelEdge
        {...{ row: box, width: lies.width, most: lies.most, least: BESIDE_LEAST, name: '--beside-width' }}
        label="Width of the chat beside the page"
        onResizing={setResizing}
        onWidth={onWidth}
        onReset={() => onWidth(null)}
      />
    </div>
  )
  return (
    <div
      ref={box}
      className={styles.frame}
      data-beside={isOpen ? (lies.covers ? 'covers' : lies.over ? 'over' : 'room') : undefined}
      data-resizing={resizing || undefined}
      style={{ '--beside-width': `${width.current}px` } as CSSProperties}
    >
      {viewsOf(frame).map(({ view, is, inPanel }) => {
        const unseen = is === 'under' || is === 'leaves' || (is === 'page' && isOpen && lies.covers)
        return (
          <div
            key={view}
            className={styles.view}
            data-view={is}
            data-in={inPanel ? 'panel' : undefined}
            data-pane={PANE_OF[is]}
            data-comes={(is === 'beside' && view === came.current) || undefined}
            inert={unseen}
            {...(is === 'beside' ? { role: 'region', 'aria-label': beside?.label } : {})}
          >
            <Under value={unseen}>
              <Kept frozen={is === 'under' || is === 'leaves'}>
                {/* Two places that are always there, so that a chat stays what it is when it gets the page. */}
                {is === 'beside' && (
                  <>
                    {!lies.covers && edge}
                    {beside?.head}
                  </>
                )}
                {is === 'beside' ? beside?.chat : page}
              </Kept>
            </Under>
          </div>
        )
      })}
    </div>
  )
}
