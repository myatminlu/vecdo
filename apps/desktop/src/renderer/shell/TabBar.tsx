import type { Chat, Family } from '@vecdo/protocol'
import dotRunning from '../assets/dot-tab-running.svg'
import dotWaiting from '../assets/dot-tab-waiting.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconPlus from '../assets/icon-plus.svg'
import { Icon, Tile } from '../parts/parts.tsx'
import { useSortable } from '../parts/sortable.ts'
import styles from './TabBar.module.css'

/** A tab above the chat: an open task, or a new conversation that is not sent yet. */
export interface TabItem {
  id: string
  title: string
  /** The account of the last turn, as a letter tile. */
  account: { label: string; family: Family } | null
  status: Chat['status'] | null
}

/**
 * The open tasks of the project shown, as tabs, and the "+" that opens a new conversation beside the tab shown. A tab
 * closes with its × or a middle click, and moves when it is dragged, like in a browser.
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
  return (
    <div className={styles.tabs} role="tablist">
      {sortable.order.flatMap((key, place) => {
        const tab = tabs.find(({ id }) => id === key)
        if (!tab) return []
        const { id, title, account, status } = tab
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
          >
            {account && <Tile name={account.label} family={account.family} />}
            <span className={styles.tabTitle}>{title}</span>
            {status === 'waiting' && <img src={dotWaiting} width={6} height={6} alt="" />}
            {status === 'running' && <img src={dotRunning} width={6} height={6} alt="" />}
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
          </div>,
        ]
      })}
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
