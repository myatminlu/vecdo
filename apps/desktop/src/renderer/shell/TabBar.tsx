import type { Family } from '@vecdo/protocol'
import { type DragEvent, useEffect, useRef, useState } from 'react'
import iconChevron from '../assets/icon-chevron-down-14.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconPlus from '../assets/icon-plus.svg'
import { CLIP_TYPE } from '../composer/chips.ts'
import { Confirm } from '../parts/Confirm.tsx'
import {
  type CloseQuestion,
  type CloseWhat,
  chatCloseQuestion,
  closeCounts,
  type NewsKind,
  tabsToClose,
} from '../parts/closing.ts'
import { Dot, Icon, Tile } from '../parts/parts.tsx'
import { useSortable } from '../parts/sortable.ts'
import { AllTabs, TabMenu } from '../parts/TabMenus.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { useTabStrip } from '../parts/tabStrip.ts'
import { NAME_OF_MARK } from '../parts/task-marks.ts'
import { onMac } from '../where.ts'
import type { TabMark } from './plan.ts'
import { keysOf } from './shortcuts.ts'
import styles from './TabBar.module.css'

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
  mark: TabMark | null
}

/** What the mark of a tab means, for those who hear the screen. */
export const nameOfTabMark = ({ is }: TabMark): string => (is === 'fresh' ? 'Something new' : NAME_OF_MARK[is])

/** What the news of a tab is in the question before tabs close together. */
const NEWS_WORDS: Record<NewsKind, string> = {
  working: NAME_OF_MARK.works,
  answer: 'New answer',
  question: NAME_OF_MARK.needs,
}

/** How many tabs with news the question names; the rest it counts. */
const NAMED = 5

/** What closing a tab above the chat does, at the end of its menu. */
const CLOSING_NOTE = 'Tasks keep working. Closing only hides the tab; the sidebar still has it.'

/**
 * What the mark of a tab looks like: a blue dot for something that the user has not read yet, else the mark that its task
 * has in the sidebar. Also on Back to the chat, while the panel lies over the whole window.
 */
export function TabMarkIcon({ mark }: { mark: TabMark }) {
  return (
    <span className={styles.mark}>
      {mark.is === 'fresh' ? (
        <Dot colour="var(--status-running)" size={7} label={nameOfTabMark(mark)} />
      ) : (
        <TaskMark is={mark.is} colour={mark.colour} />
      )}
    </span>
  )
}

/**
 * The open tasks of the project shown, as tabs, and the "+" that opens a new conversation beside the tab shown, at the
 * right end. A tab closes with its ×, which shows while the pointer is on it, or a middle click, and moves when it is
 * dragged, like in a browser. Its menu, by a right click, closes it, the others, those to its right or left, those seen
 * or all, as the owner chose on 2026-12-10; closing only hides tabs, and when some that close have news it asks once.
 * Tabs that do not fit scroll sideways, with soft edges where more are hidden, the one shown scrolls into view, and a
 * button at the end lists them all.
 */
export function TabBar({
  tabs,
  selected,
  onOpen,
  onClose,
  onCloseTabs,
  onMove,
  onNew,
}: {
  tabs: TabItem[]
  selected: string
  onOpen: (id: string) => void
  onClose: (id: string) => void
  /** Closes several at once, from the menu of the tab `at` or the list of all tabs. Their tasks go on. */
  onCloseTabs: (ids: string[], at: string | null) => void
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

  const overflows = useTabStrip(strip, selected, tabs.length)

  /** The tab whose menu is open. */
  const [menu, setMenu] = useState<string | null>(null)
  const menuAnchor = useRef<HTMLElement | null>(null)
  /** The list of all tabs is open. */
  const [listing, setListing] = useState(false)
  const listAnchor = useRef<HTMLButtonElement>(null)
  /** Tabs that close once the user answers, and the question: tabs as they were when it was asked. */
  const [asking, setAsking] = useState<{
    ids: string[]
    at: string | null
    question: CloseQuestion
    named: TabItem[]
  } | null>(null)
  // The list goes with its button, when the tabs fit again.
  useEffect(() => {
    if (!overflows) setListing(false)
  }, [overflows])

  const keys = tabs.map(({ id }) => id)
  const newsOf = (id: string) => tabs.find((tab) => tab.id === id)?.mark?.news ?? null
  const seen = (id: string) => newsOf(id) === null

  // A menu goes with its tab, like one of another project.
  useEffect(() => {
    if (menu !== null && !keys.includes(menu)) setMenu(null)
  })

  /**
   * After tabs closed from a menu, the list or the question, the keys go to the tab shown, to go on from there: once the
   * tabs that stay are drawn, since an answer of the question changes them after a moment.
   */
  const [focusAsked, setFocusAsked] = useState(0)
  const focusShown = () => setFocusAsked((count) => count + 1)
  useEffect(() => {
    if (focusAsked > 0) strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }, [focusAsked])
  /** A menu or the question that closed without closing tabs gives the keys back to what opened it, else the tab shown. */
  const keepKeys = (opener: HTMLElement | null) =>
    requestAnimationFrame(() => {
      const now = document.activeElement
      if (now !== null && now !== document.body) return
      const back = opener?.isConnected ? opener : strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')
      back?.focus()
    })

  const finish = (ids: string[], at: string | null) => {
    if (ids.length === 0) return
    onCloseTabs(ids, at)
    focusShown()
  }
  /** Closes what a row of a menu or the list says, asking once when some that close together have news. */
  const closeSome = (what: CloseWhat, at: string | null) => {
    const ids = tabsToClose(keys, what, at, selected, seen)
    const [first] = ids
    if (first === undefined) return
    // Like its ×.
    if (what === 'close') {
      onClose(first)
      return focusShown()
    }
    const closing = tabs.filter(({ id }) => ids.includes(id))
    const question = what === 'seen' ? null : chatCloseQuestion(ids.map((key) => ({ key, news: newsOf(key) })))
    if (!question) return finish(ids, at)
    setAsking({ ids, at, question, named: closing.filter(({ id }) => question.keep.includes(id)) })
  }

  const allAsk = chatCloseQuestion(keys.map((key) => ({ key, news: newsOf(key) }))) !== null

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
              aria-haspopup="menu"
              data-tab
              data-shortcut={place < 9 ? `⌘${place + 1}` : undefined}
              className={`${styles.tab} ${id === selected ? styles.selectedTab : ''} ${sortable.isDragged(id) ? styles.dragged : ''} ${menu === id ? styles.menuOpen : ''}`}
              title={title}
              onClick={() => onOpen(id)}
              onContextMenu={(event) => {
                event.preventDefault()
                menuAnchor.current = event.currentTarget
                setListing(false)
                setMenu(id)
              }}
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
                {mark && <TabMarkIcon mark={mark} />}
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
        title={`New conversation, beside this one (${keysOf('⌘N', onMac)})`}
        data-shortcut="⌘N"
        onClick={onNew}
      >
        <Icon src={iconPlus} />
      </button>
      {overflows && (
        <button
          ref={listAnchor}
          type="button"
          className={`${styles.newTab} ${listing ? styles.listOpen : ''}`}
          aria-label="All tabs"
          aria-haspopup="menu"
          aria-expanded={listing}
          title="All tabs"
          onClick={() => {
            setMenu(null)
            setListing((open) => !open)
          }}
        >
          <Icon src={iconChevron} size={14} />
        </button>
      )}
      {menu !== null && keys.includes(menu) && (
        <TabMenu
          anchor={menuAnchor}
          counts={closeCounts(keys, menu, selected, seen)}
          seen
          note={CLOSING_NOTE}
          onPick={(what) => closeSome(what, menu)}
          onClose={() => {
            setMenu(null)
            keepKeys(menuAnchor.current)
          }}
        />
      )}
      {listing && overflows && (
        <AllTabs
          anchor={listAnchor}
          tabs={tabs.map(({ id, title, account, mark }) => ({
            key: id,
            name: title,
            lead: account ? <Tile name={account.label} family={account.family} /> : <span className={styles.noTile} />,
            end: mark ? <TabMarkIcon mark={mark} /> : undefined,
          }))}
          shown={selected}
          seen={tabsToClose(keys, 'seen', null, selected, seen).length}
          asks={allAsk}
          onShow={(id) => {
            onOpen(id)
            focusShown()
          }}
          onPick={(what) => closeSome(what, null)}
          onClose={() => {
            setListing(false)
            keepKeys(listAnchor.current)
          }}
        />
      )}
      {asking && (
        <Confirm
          title={asking.question.title}
          action={asking.question.closeLabel}
          look="primary"
          other={
            asking.question.keepLabel
              ? {
                  label: asking.question.keepLabel,
                  onClick: () =>
                    finish(
                      asking.ids.filter((id) => !asking.question.keep.includes(id)),
                      asking.at,
                    ),
                }
              : undefined
          }
          onConfirm={async () => finish(asking.ids, asking.at)}
          onClose={() => {
            setAsking(null)
            keepKeys(null)
          }}
        >
          <p>{asking.question.words}</p>
          <ul className={styles.news}>
            {asking.named.slice(0, NAMED).map(({ id, title, mark }) => (
              <li key={id} className={styles.newsRow}>
                <span className={styles.newsMark}>{mark && <TabMarkIcon mark={mark} />}</span>
                <span className={styles.newsTitle}>{title}</span>
                <span className={styles.newsWhat}>{mark?.news ? NEWS_WORDS[mark.news] : ''}</span>
              </li>
            ))}
            {asking.named.length > NAMED && <li className={styles.newsMore}>and {asking.named.length - NAMED} more</li>}
          </ul>
        </Confirm>
      )}
    </div>
  )
}
