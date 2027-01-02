import { type CSSProperties, type ReactNode, type RefObject, useRef, useState } from 'react'
import { PanelEdge } from '../panel/PanelEdge.tsx'
import type { Pane } from '../parts/pane.ts'
import { BOT_LEAST, type Lies } from './beside.ts'
import styles from './FrameViews.module.css'
import { type Frame, type ViewIs, viewsOf } from './frame.ts'
import { Under } from './under.ts'
import type { InFrame } from './useFrame.ts'

/** What the panel at the right shows: its head, the chat of a task, and what it is for who hears the screen. */
export interface BesideView {
  head: ReactNode
  chat: ReactNode
  label: string
}

/** Vecdo Bot at the end of the Board: how it stands there, and what shows. */
export interface BotView {
  at: NonNullable<InFrame['bot']>
  /** Its head and its chat, while it is open. */
  open: ReactNode
  /** Its name, to which it folds. */
  name: ReactNode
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
  bot = null,
  onWidth,
}: {
  box: RefObject<HTMLDivElement | null>
  frame: Frame
  lies: Lies
  page: ReactNode
  beside: BesideView | null
  bot?: BotView | null
  /** The user dragged the edge between them, or gave it back with `null`. */
  onWidth: (width: number | null) => void
}) {
  const isOpen = frame.trail.length > 0
  /** As wide as it is, and as far from the right end, or as it was when it slides out. */
  const last = useRef(lies)
  if (isOpen) last.current = lies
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
        {...{ row: box, width: lies.width, most: lies.most, least: lies.least, name: '--beside-width' }}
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
      data-bot={bot?.at.is}
      data-resizing={resizing || undefined}
      style={
        {
          ...{ '--beside-width': `${last.current.width}px`, '--beside-ends': `${last.current.ends}px` },
          ...(bot ? { '--bot-width': `${bot.at.width}px` } : {}),
        } as CSSProperties
      }
    >
      {viewsOf(frame).map(({ view, is, inPanel }) => {
        const covered = isOpen ? lies.covers : bot?.at.covers === true
        const unseen = is === 'under' || is === 'leaves' || (is === 'page' && covered)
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
      {bot && (
        <BotAtEnd
          {...{ ...bot, box }}
          // Also while that slides out over it.
          below={(isOpen || frame.leaves !== null) && last.current.ends === 0}
          alone={!isOpen}
          onResizing={setResizing}
        />
      )}
    </div>
  )
}

/**
 * Vecdo Bot after the last column of the Board, or its name there. It comes after the page in the frame, as it stands on
 * the screen, so that Tab goes from the tasks to it. `below`: the chat of a task lies over it. `alone`: none stands beside
 * it, so that its edge is the one of the Board.
 */
function BotAtEnd({
  at,
  open,
  name,
  box,
  below,
  alone,
  onResizing,
}: BotView & {
  box: RefObject<HTMLDivElement | null>
  below: boolean
  alone: boolean
  onResizing: (resizing: boolean) => void
}) {
  const { is, width, most, leaves, under, chooseWidth } = at
  const isOpen = is !== 'folded'
  /** It slides in where the user opens it, and is there at once where they come to the Board. */
  const folded = useRef(false)
  if (!isOpen) folded.current = true
  return (
    <>
      {is !== 'beside' && (
        // To who presses it is one more column of the Board.
        <div className={styles.name} data-pane="page" data-below={below || undefined} inert={under || isOpen}>
          {name}
        </div>
      )}
      {(isOpen || leaves) && (
        <section
          className={styles.bot}
          aria-label="The chat of Vecdo Bot"
          data-pane="bot"
          data-below={below || undefined}
          data-comes={(isOpen && folded.current) || undefined}
          data-leaves={leaves || undefined}
          inert={under || leaves}
        >
          <Under value={under || leaves}>
            <Kept frozen={leaves}>
              {is === 'beside' && alone && (
                <div className={styles.edge}>
                  <PanelEdge
                    {...{ row: box, width, most, least: BOT_LEAST, name: '--bot-width', onResizing }}
                    label="Width of Vecdo Bot beside the Board"
                    onWidth={chooseWidth}
                    onReset={() => chooseWidth(null)}
                  />
                </div>
              )}
              {open}
            </Kept>
          </Under>
        </section>
      )}
    </>
  )
}
