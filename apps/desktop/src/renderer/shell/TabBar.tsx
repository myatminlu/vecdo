import type { Family } from '@vecdo/protocol'
import { type DragEvent, useEffect, useLayoutEffect, useRef } from 'react'
import { lessMotion } from '../appearance/prefs.ts'
import iconClose from '../assets/icon-close-12.svg'
import iconPlus from '../assets/icon-plus.svg'
import { CLIP_TYPE } from '../composer/chips.ts'
import { PixelV } from '../parts/PixelV.tsx'
import { Dot, Icon, Tile } from '../parts/parts.tsx'
import { useSortable } from '../parts/sortable.ts'
import type { TabMark } from './plan.ts'
import styles from './TabBar.module.css'

/** How far the tab shown stays from the soft edges when it is scrolled into view. */
const EDGE_PX = 28

/** How long chips or files are held over a tab before it opens, so that passing over it on the way opens nothing. */
const OPEN_ON_DRAG_MS = 600

/** Whether a drag carries what a composer takes: chips of Vecdo, or files and folders. */
const carriesChips = (event: DragEvent) =>
  event.dataTransfer.types.includes(CLIP_TYPE) || event.dataTransfer.types.includes('Files')

/** A tab above the chat: an open task, or a new conversation that is not sent yet. */
export interface TabItem {
  id: string
  title: string
  /** The account of the last turn, as a letter tile. */
  account: { label: string; family: Family } | null
  /** What it shows after its title, until the pointer is on it and its × takes that place. */
  mark: TabMark
}

/** What each mark means, for those who hear the screen. */
const MARK_NAMES = { working: 'Working', answer: 'Something new', question: 'Asks you something' } as const

/**
 * The open tasks of the project shown, as tabs, and the "+" that opens a new conversation beside the tab shown, at the
 * right end. A tab closes with its ×, which shows while the pointer is on it, or a middle click, and moves when it is
 * dragged, like in a browser. Tabs that do not fit scroll sideways, with soft edges where more are hidden, and the one
 * shown scrolls into view.
 */
export function TabBar({
  tabs,
  selected,
  onOpen,
  onClose,
  onMove,
  onNew,
}: {
  tabs: TabItem[]
  selected: string
  onOpen: (id: string) => void
  onClose: (id: string) => void
  /** The tabs of the project in their new order. */
  onMove: (order: string[]) => void
  onNew: () => void
}) {
  const sortable = useSortable({ axis: 'x', keys: tabs.map(({ id }) => id), onMove })
  const strip = useRef<HTMLDivElement>(null)
  // Chips or files held over another tab open it, as the owner chose on 2026-12-10 (2A), to drop them in its composer.
  const held = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null)
  const letGo = () => {
    if (held.current) clearTimeout(held.current.timer)
    held.current = null
  }
  useEffect(
    () => () => {
      if (held.current) clearTimeout(held.current.timer)
    },
    [],
  )

  // A trackpad scrolls sideways by itself. A wheel that turns up or down moves the tabs sideways too, also with Shift.
  useEffect(() => {
    const box = strip.current
    if (!box) return
    const wheel = (event: WheelEvent) => {
      if (box.scrollWidth <= box.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      event.preventDefault()
      box.scrollLeft += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  }, [])

  // The tab shown comes into view, away from the soft edges: at once the first time, smoothly after that.
  const placed = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another tab shown, or tabs that come or go, move it
  useLayoutEffect(() => {
    const box = strip.current
    const tab = box?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!box || !tab) return
    const from = tab.offsetLeft - EDGE_PX
    const to = tab.offsetLeft + tab.offsetWidth + EDGE_PX - box.clientWidth
    // A tab wider than the room shows its start.
    const left = box.scrollLeft > from ? from : box.scrollLeft < to ? Math.min(to, from) : null
    const smooth = placed.current && !lessMotion()
    placed.current = true
    if (left !== null) box.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' })
  }, [selected, tabs.length])

  return (
    <div className={styles.tabs}>
      <div ref={strip} className={styles.strip} role="tablist">
        {sortable.order.flatMap((key, place) => {
          const tab = tabs.find(({ id }) => id === key)
          if (!tab) return []
          const { id, title, account, mark } = tab
          return [
            <div
              key={id}
              {...sortable.item(id)}
              {...sortable.handle(id)}
              role="tab"
              tabIndex={0}
              aria-selected={id === selected}
              data-shortcut={place < 9 ? `⌘${place + 1}` : undefined}
              className={`${styles.tab} ${id === selected ? styles.selectedTab : ''} ${sortable.isDragged(id) ? styles.dragged : ''}`}
              title={title}
              onClick={() => onOpen(id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onOpen(id)
                }
              }}
              onAuxClick={(event) => event.button === 1 && onClose(id)}
              onDragEnter={(event) => {
                if (!carriesChips(event) || id === selected || held.current?.id === id) return
                letGo()
                held.current = { id, timer: setTimeout(() => onOpen(id), OPEN_ON_DRAG_MS) }
              }}
              onDragLeave={(event) => {
                if (held.current?.id === id && !event.currentTarget.contains(event.relatedTarget as Node | null))
                  letGo()
              }}
              onDrop={letGo}
            >
              {account && <Tile name={account.label} family={account.family} />}
              <span className={styles.tabTitle}>{title}</span>
              <span className={styles.slot}>
                {mark && (
                  <span className={styles.mark} role="img" aria-label={MARK_NAMES[mark.kind]}>
                    {mark.kind === 'working' ? (
                      <PixelV colour={mark.colour} size={12} />
                    ) : (
                      <Dot
                        colour={mark.kind === 'question' ? 'var(--status-waiting)' : 'var(--status-running)'}
                        size={7}
                      />
                    )}
                  </span>
                )}
                <button
                  type="button"
                  className={styles.close}
                  aria-label={`Close ${title}`}
                  title="Close"
                  // Pressing it closes the tab, it does not drag it.
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    onClose(id)
                  }}
                >
                  <Icon src={iconClose} size={12} />
                </button>
              </span>
            </div>,
          ]
        })}
      </div>
      <button
        type="button"
        className={styles.newTab}
        aria-label="New conversation"
        title="New conversation, beside this one (⌘N)"
        data-shortcut="⌘N"
        onClick={onNew}
      >
        <Icon src={iconPlus} />
      </button>
    </div>
  )
}
