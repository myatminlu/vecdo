import { type ReactNode, useEffect, useRef, useState } from 'react'
import iconBoard from '../assets/icon-board-14.svg'
import iconChevron from '../assets/icon-chevron-down-14.svg'
import iconClose from '../assets/icon-close.svg'
import iconCollapse from '../assets/icon-collapse.svg'
import iconComputer from '../assets/icon-computer.svg'
import iconExpand from '../assets/icon-expand.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconNotes from '../assets/icon-notes-12.svg'
import { bridge } from '../engine.ts'
import { FilePreview } from '../panel/FilePreview.tsx'
import { closePage, showPage } from '../panel/pages.ts'
import { type CloseWhat, closeCounts, tabsToClose } from '../parts/closing.ts'
import { Icon } from '../parts/parts.tsx'
import { AllTabs, TabMenu } from '../parts/TabMenus.tsx'
import { useTabStrip } from '../parts/tabStrip.ts'
import { ViewTab } from '../parts/ViewTab.tsx'
import type { EngineState } from '../state/engine-state.ts'
import { ArtifactView } from '../task/ArtifactView.tsx'
import styles from './BotPanel.module.css'
import { type BotPages, type BotTab, closeTabs, TASKS } from './panel.ts'

/** What closing a tab does, at the end of its menu. */
const CLOSING_NOTE = 'They open again from the question, from the line over your tasks, or from Memory below them.'

const MAC = (bridge?.platform ?? 'darwin') === 'darwin'

const iconOf = ({ kind }: BotTab) => (kind === 'computer' ? iconComputer : kind === 'memory' ? iconNotes : iconFile)

/** What the chat under the panel has that the user has not seen, on Back to the chat. */
export type ChatNews = { icon: ReactNode; label: string } | null

interface TabsProps {
  pages: BotPages
  onPages: (change: (pages: BotPages) => BotPages) => void
  /** Whether it stands beside the chat. In a narrow window it lies over it, and a button goes back to the chat. */
  beside: boolean
  /** Puts it away, so that the chat has all of the page. */
  onClose: () => void
  /** It lies over the whole window, the chat under it. */
  whole: boolean
  onWhole: (whole: boolean) => void
  news: ChatNews
}

/**
 * What stands beside the chat of Vecdo Bot: all tasks with what is about the bot itself below them, and what was opened there
 * as tabs after them, like the page that a task made for its question, as the owner chose on 2026-12-23 (A1), so that a
 * question is looked at here like in the chat of its task. While nothing is opened there are no tabs, only its name.
 */
export function BotPanel({
  state,
  over,
  list,
  computer,
  memory,
  onOpenBoard,
  ...tabs
}: TabsProps & {
  state: EngineState
  /** What stands over the tasks and does not scroll away with them: how this computer is (ComputerRow.tsx). */
  over: ReactNode
  /** The tasks, the goals and the bot itself (SideList.tsx, GoalCards.tsx, Board.tsx). */
  list: ReactNode
  /** What the tab Computer shows. */
  computer: ReactNode
  /** The same of the tab Memory (memory/MemoryPane.tsx). */
  memory: ReactNode
  /** Shows the same tasks as a page of its own. */
  onOpenBoard: () => void
}) {
  const { pages, onPages } = tabs
  const shown = pages.list.find(({ name }) => name === pages.shown) ?? null
  const panel = useRef<HTMLDivElement>(null)
  const before = useRef(shown?.name)
  // What opened a tab may go away with that, like the line over the tasks, and a tab goes when it closes: the keys stay here.
  useEffect(() => {
    if (before.current === shown?.name) return
    before.current = shown?.name
    if (document.activeElement !== document.body) return
    const at = (what: string) => panel.current?.querySelector<HTMLElement>(what)
    ;(at('[role="tab"][aria-selected="true"]') ?? at('[data-over-tasks]') ?? at('button'))?.focus()
  }, [shown?.name])
  return (
    <div ref={panel} className={styles.panel} data-whole={tabs.whole || undefined}>
      {pages.list.length > 0 ? (
        <Tabs {...tabs} />
      ) : (
        <Head beside={tabs.beside} onOpenBoard={onOpenBoard} onClose={tabs.onClose} />
      )}
      {!shown && over}
      {/* It stays while a tab is before it, with its lines as they were opened. */}
      <aside className={shown ? styles.behind : styles.scroll} aria-label="Tasks and Vecdo Bot">
        <div className={styles.list}>{list}</div>
      </aside>
      {shown && (
        <div
          key={shown.name}
          className={shown.name === pages.arriving ? styles.arriving : styles.page}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) onPages((now) => ({ ...now, arriving: null }))
          }}
        >
          {shown.kind === 'computer' ? (
            computer
          ) : shown.kind === 'memory' ? (
            memory
          ) : shown.kind === 'attachment' ? (
            // What the chat keeps, not a file in the folder of a task.
            <FilePreview
              {...{ state, page: shown, workspaceId: '', version: 0 }}
              onClose={() => onPages((now) => closePage(now, shown.name))}
            />
          ) : (
            <ArtifactView
              {...{ state, projectId: shown.projectId, chatId: shown.chatId, name: shown.page }}
              {...{ title: shown.title, kind: shown.kind }}
              opened={shown}
            />
          )}
        </div>
      )}
    </div>
  )
}

function Head({
  beside,
  onOpenBoard,
  onClose,
}: Pick<TabsProps, 'beside' | 'onClose'> & {
  onOpenBoard: () => void
}) {
  return (
    <div className={styles.head}>
      <h2 className={styles.name}>Tasks</h2>
      <button
        type="button"
        className={styles.end}
        aria-label="Open the Board"
        title="Open the Board"
        onClick={onOpenBoard}
      >
        <Icon src={iconExpand} size={14} />
      </button>
      <button
        type="button"
        className={styles.end}
        aria-label={beside ? 'Close Tasks' : 'Back to the chat'}
        title={beside ? 'Close' : 'Back to the chat (Esc)'}
        onClick={onClose}
      >
        <Icon src={iconClose} size={14} />
      </button>
    </div>
  )
}

/** All tasks and what was opened, as tabs like those of the panel of a task: they scroll, and a menu closes several. */
function Tabs({ pages, onPages, beside, onClose, whole, onWhole, news }: TabsProps) {
  const names = pages.list.map(({ name }) => name)
  const shown = pages.shown ?? TASKS
  const strip = useRef<HTMLDivElement>(null)
  const overflows = useTabStrip(strip, shown, names.length)
  /** The tab whose menu is open, and the list of all tabs. */
  const [menu, setMenu] = useState<string | null>(null)
  const menuAnchor = useRef<HTMLElement | null>(null)
  const [listing, setListing] = useState(false)
  const listAnchor = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!overflows) setListing(false)
  }, [overflows])
  /** After a menu the keys go back to what opened it, or to the tab shown when that one closed with it. */
  const keepKeys = (opener: HTMLElement | null) =>
    requestAnimationFrame(() => {
      if (document.activeElement !== null && document.activeElement !== document.body) return
      const tab = strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')
      ;(opener?.isConnected ? opener : tab)?.focus()
    })
  const close = (what: CloseWhat, at: string | null) =>
    onPages((now) => {
      const open = now.list.map(({ name }) => name)
      return closeTabs(now, tabsToClose(open, what, at, now.shown), at)
    })
  const show = (name: string) => onPages((now) => showPage(now, name === TASKS ? null : name))
  const wholeKeys = MAC ? '⇧⌘↩' : 'Ctrl+Shift+Enter'
  return (
    <div className={styles.tabs}>
      <div ref={strip} className={styles.strip} role="tablist">
        <ViewTab icon={iconBoard} name="Tasks" selected={shown === TASKS} scrolls onSelect={() => show(TASKS)} />
        {pages.list.map((tab) => (
          <ViewTab
            key={tab.name}
            icon={iconOf(tab)}
            name={tab.title}
            title={tab.title}
            selected={tab.name === shown}
            arriving={tab.name === pages.arriving}
            scrolls
            lit={menu === tab.name}
            onSelect={() => show(tab.name)}
            onClose={() => onPages((now) => closePage(now, tab.name))}
            onMenu={(anchor) => {
              menuAnchor.current = anchor
              setListing(false)
              setMenu(tab.name)
            }}
          />
        ))}
      </div>
      {overflows && (
        <button
          ref={listAnchor}
          type="button"
          className={listing ? styles.on : styles.end}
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
      {beside ? (
        // One button both ways, so that the keys stay on it.
        <button
          type="button"
          className={whole ? styles.back : styles.end}
          data-whole-toggle
          data-shortcut="⇧⌘↩"
          aria-label={
            whole
              ? news
                ? `Back to the chat, ${news.label.toLowerCase()}`
                : 'Back to the chat'
              : 'Over the whole window'
          }
          title={whole ? `Back to the chat (Esc, ${wholeKeys})` : `Over the whole window (${wholeKeys})`}
          onClick={() => onWhole(!whole)}
        >
          <Icon src={whole ? iconCollapse : iconExpand} size={14} />
          {whole && (
            <>
              <span>Back to the chat</span>
              {news?.icon}
              <kbd className={styles.key}>Esc</kbd>
            </>
          )}
        </button>
      ) : (
        <button
          type="button"
          className={styles.end}
          data-whole-toggle
          aria-label="Back to the chat"
          title="Back to the chat (Esc)"
          onClick={onClose}
        >
          <Icon src={iconClose} size={14} />
        </button>
      )}
      {menu !== null && names.includes(menu) && (
        <TabMenu
          anchor={menuAnchor}
          counts={closeCounts(names, menu, shown)}
          seen={false}
          note={CLOSING_NOTE}
          onPick={(what) => close(what, menu)}
          onClose={() => {
            setMenu(null)
            keepKeys(menuAnchor.current)
          }}
        />
      )}
      {listing && overflows && (
        <AllTabs
          anchor={listAnchor}
          tabs={[
            { key: TASKS, name: 'Tasks', lead: <Icon src={iconBoard} size={14} /> },
            ...pages.list.map((tab) => ({
              ...{ key: tab.name, name: tab.title },
              lead: <Icon src={iconOf(tab)} size={14} />,
            })),
          ]}
          shown={shown}
          seen={null}
          asks={false}
          onShow={show}
          onPick={(what) => close(what, null)}
          onClose={() => {
            setListing(false)
            keepKeys(listAnchor.current)
          }}
        />
      )}
    </div>
  )
}
