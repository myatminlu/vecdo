import type { Behind, FileChange, UpdateFromMain } from '@vecdo/protocol'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import iconTasks from '../assets/icon-agents.svg'
import iconBrowser from '../assets/icon-browser-14.svg'
import iconChevron from '../assets/icon-chevron-down-14.svg'
import iconCollapse from '../assets/icon-collapse.svg'
import iconExpand from '../assets/icon-expand.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconNewTab from '../assets/icon-new-tab-14.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconTerminal from '../assets/icon-terminal-14.svg'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { type CloseQuestion, type CloseWhat, closeCounts, panelCloseQuestion, tabsToClose } from '../parts/closing.ts'
import { Icon } from '../parts/parts.tsx'
import { AllTabs, TabMenu } from '../parts/TabMenus.tsx'
import { useTabStrip } from '../parts/tabStrip.ts'
import { ViewTab } from '../parts/ViewTab.tsx'
import { type EngineState, useBrowsed } from '../state/engine-state.ts'
import { ArtifactView } from '../task/ArtifactView.tsx'
import type { CheckStep } from '../task/transcript.ts'
import { BrowserTool } from './BrowserTool.tsx'
import { forgetAddress } from './browser.ts'
import { type ChangeGroup, ChangesTool } from './ChangesTool.tsx'
import { FilePreview } from './FilePreview.tsx'
import { FilesTool } from './FilesTool.tsx'
import type { TaskFile, TaskFolder } from './files.ts'
import { NetworkTool } from './NetworkTool.tsx'
import { NewTabTool } from './NewTabTool.tsx'
import { closePage, showPage, type TaskPages } from './pages.ts'
import { TerminalTool } from './TerminalTool.tsx'
import styles from './ToolPanel.module.css'
import { browserOnClose, closePanelTabs, pageKey, panelKeys, toolKey } from './tabs.ts'
import {
  BROWSED,
  closeTool,
  type PanelState,
  shortcutLabel,
  shownToolOf,
  showTool,
  type Tool,
  toolTabsOf,
  withBrowsed,
} from './tools.ts'
import { clashText, updateWords } from './update.ts'

/** How often the changes of a task are read again while the panel shows them. */
const CHANGES_EVERY_MS = 60_000

/** What closing a tab of the panel does, at the end of its menu. */
const CLOSING_NOTE = 'Pages open again from the chat. Closing the Terminal ends its shell, and the Browser its page.'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const ICONS: Record<Tool, string> = {
  changes: iconFile,
  files: iconFolder,
  terminal: iconTerminal,
  browser: iconBrowser,
  tasks: iconTasks,
  network: iconBrowser,
  new: iconNewTab,
}

type Changes = { files: FileChange[] | null; problem: string | null; behind: Behind | null }

/**
 * Panel: the tools of a task on the right, opened with the panel button of the title bar, from the top of the window
 * with its tabs on the line of the tabs of the chat, as the owner chose on 2026-12-09. Each open tool is a tab: Changes,
 * Files and Terminal, and the plus opens New tab, the list of tools. The pages of the chat that were opened beside it
 * are tabs after them. As the owner chose on 2026-12-10, its tabs scroll sideways like those of the chat, with a list
 * of all of them when they do not fit; the menu of a tab closes it, the others, those to its right or left, or all;
 * and the button at the end lays the panel over the whole window and back.
 */
export function ToolPanel({
  state,
  workspaceId,
  projectId,
  chatId,
  folders,
  others,
  version,
  checks,
  opened,
  panel,
  pages,
  mac,
  onPanel,
  onPages,
  onOpen,
  onPreview,
  onAlso,
  busy,
  onAskAgent,
  tasks,
  revealed = null,
  whole = false,
  onWhole,
  news = null,
  byUser = true,
}: {
  state: EngineState
  workspaceId: string
  /** The project of the task, whose notes have the pages that agents showed. */
  projectId: string
  /** The chat whose pages open here. */
  chatId?: string | undefined
  /** The folders of the task: its own first, then those of other repositories it may change. */
  folders: TaskFolder[]
  /** The other repositories of the project that the task does not change yet. */
  others: string[]
  /** Goes up when the task may have changed something, so that its changes and files are read again. */
  version: number
  checks: CheckStep[]
  /** The file shown next to Chat. */
  opened: TaskFile | null
  panel: PanelState
  /** The pages of the task opened beside the chat, and the one shown instead of a tool. */
  pages: TaskPages
  mac: boolean
  onPanel: (panel: PanelState) => void
  onPages: (change: (pages: TaskPages) => TaskPages) => void
  onOpen: (file: TaskFile) => void
  onPreview?: (file: TaskFile) => void
  onAlso: (repository: string) => void
  /** Whether the task works or waits for the user now, when main cannot be brought in. */
  busy: boolean
  /** Sends the agent a message, like the user writing it. */
  onAskAgent: (words: string) => Promise<void>
  /** A folder to show open and lit among the files, like one a command of the agent worked in. */
  revealed?: { repository: string | null; path: string; at: number } | null
  /** In a main chat: its tasks and its plans and designs, for the tab Tasks. Elsewhere there is no such tab. */
  tasks?: { count: number; view: ReactNode }
  /** It lies over the whole window, the chat under it, or only over its own `chat`, where nothing fits beside that. */
  whole?: boolean | 'chat'
  /** Lays it there and back. None where it stands beside its chat and nothing may lie over the chat beside that. */
  onWhole?: ((whole: boolean) => void) | undefined
  /** What the chat under it has that the user has not seen, like a new answer, on Back to the chat, and its words. */
  news?: { icon: ReactNode; label: string } | null
  /** The user opened it as it came. Else it came with the page of its task, beside which it was open already. */
  byUser?: boolean
}) {
  /** The changes of each folder, by its repository, `''` for the task's own. */
  const [changes, setChanges] = useState<ReadonlyMap<string, Changes>>(new Map())
  const keyOf = ({ repository }: TaskFolder) => repository ?? ''
  const shown = folders.map(keyOf).join('\n')
  /** Goes up after main was brought in, so that the changes are read again. */
  const [reread, setReread] = useState(0)
  /** The folder whose main is brought in now, `''` for the task's own. */
  const [updating, setUpdating] = useState<string | null>(null)
  /** What git could not bring in alone, while the user is asked whether the agent should. */
  const [clash, setClash] = useState<UpdateFromMain | null>(null)

  // Another task starts empty, not with the files of the one before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the task is what clears them
  useEffect(() => setChanges(new Map()), [workspaceId])

  // Again every minute too, because what was merged meanwhile leaves the changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` and the folders are what make it read them again
  useEffect(() => {
    let gone = false
    const set = (folder: TaskFolder, next: Partial<Changes>) => !gone && setFolder(keyOf(folder), next)
    const read = () => {
      for (const folder of folders) {
        const params = folder.repository ? { id: workspaceId, repository: folder.repository } : { id: workspaceId }
        state.client.request('workspace.changes', params).then(
          (found) => set(folder, { files: found.files, problem: null, behind: found.behind }),
          (error: unknown) => set(folder, { problem: messageOf(error) }),
        )
      }
    }
    read()
    const timer = setInterval(read, CHANGES_EVERY_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [state, workspaceId, version, shown, reread])

  function setFolder(key: string, next: Partial<Changes>) {
    setChanges((before) => {
      const known = before.get(key) ?? { files: null, problem: null, behind: null }
      return new Map(before).set(key, { ...known, ...next })
    })
  }

  /** Brings the newest of main into a folder; what git cannot merge alone goes to the agent when the user agrees. */
  const onUpdate = (repository: string | null) => {
    const key = repository ?? ''
    setUpdating(key)
    const params = repository ? { id: workspaceId, repository } : { id: workspaceId }
    state.client.request('workspace.update', params).then(
      (result) => {
        setUpdating(null)
        if (result.state === 'agent') setClash(result)
        setReread((count) => count + 1)
      },
      (error: unknown) => {
        setUpdating(null)
        setFolder(key, { problem: messageOf(error) })
      },
    )
  }

  const groups: ChangeGroup[] = folders.map((folder) => ({
    ...folder,
    ...(changes.get(keyOf(folder)) ?? { files: null, problem: null, behind: null }),
  }))
  const counted = groups.every(({ files }) => files !== null)
  const changed = counted ? groups.reduce((sum, { files }) => sum + (files?.length ?? 0), 0) : null

  // The terminal and the browser take the keys when the user opens them, not when they come with a task.
  const seen = useRef(byUser ? workspaceId : null)
  const switched = seen.current !== workspaceId
  useEffect(() => {
    seen.current = workspaceId
  }, [workspaceId])

  const nameOf = (tool: Tool) => {
    if (tool === 'changes') return changed === null ? 'Changes' : `Changes ${changed}`
    if (tool === 'tasks') return `Tasks ${tasks?.count ?? ''}`.trim()
    return { files: 'Files', terminal: 'Terminal', browser: 'Browser', network: 'Network', new: 'New tab' }[tool]
  }
  /** Whether an agent used the browser of this task while the user did not see it: its tab has a quiet dot. */
  const browsed = useBrowsed(state, workspaceId)
  /** A page shown instead of the tool. */
  const page = pages.list.find(({ name }) => name === pages.shown) ?? null
  // Tasks only in a main chat; in another task the panel shows the tool before it instead.
  const hasTasks = tasks !== undefined
  const shownTool = shownToolOf(panel, hasTasks)
  const tools = withBrowsed(toolTabsOf(panel, { pageShown: page !== null, hasTasks }), browsed)

  /** Shows a tool, also in place of a page. */
  const show = (tool: Tool) => {
    if (page) onPages((now) => showPage(now, null))
    onPanel(showTool(panel, tool))
  }

  /**
   * What goes with a tool: the shell of the task ends with its tab, and so does the page of its browser, with the dot of
   * what the agent did in it.
   */
  const closeExtraPages = () => {
    for (const id of state.browsed.closeExtras(workspaceId)) bridge?.browser.close(id)
  }
  const endOf = (tool: Tool) => {
    if (tool === 'terminal') state.closeTerminal(workspaceId)
    if (tool === 'browser') {
      // Like closing it with others: while the agent works its page and address stay, unseen; its dot goes either way.
      const browser = browserOnClose([toolKey('browser')], busy)
      if (browser.page) {
        bridge?.browser.close(workspaceId)
        forgetAddress(workspaceId)
      }
      closeExtraPages()
      if (browser.dot) state.browsed.forget(workspaceId)
    }
  }
  // Another tool or task only hides them.
  const close = (tool: Tool) => {
    endOf(tool)
    onPanel(closeTool(panel, tool))
  }

  /** The tabs in their order, as keys, and the one shown. */
  const order = panelKeys(tools, pages)
  const shownTab = page ? pageKey(page.name) : toolKey(shownTool)
  const strip = useRef<HTMLDivElement>(null)
  const overflows = useTabStrip(strip, shownTab, order.length)
  /** The tab whose menu is open, the list of all tabs, and the question before tabs close, with its two answers. */
  const [menu, setMenu] = useState<string | null>(null)
  const menuAnchor = useRef<HTMLElement | null>(null)
  const [listing, setListing] = useState(false)
  const listAnchor = useRef<HTMLButtonElement>(null)
  const [asking, setAsking] = useState<{ question: CloseQuestion; yes: () => void; keep: (() => void) | null } | null>(
    null,
  )
  useEffect(() => {
    if (!overflows) setListing(false)
  }, [overflows])
  // A menu goes with its tab.
  useEffect(() => {
    if (menu !== null && !order.includes(menu)) setMenu(null)
  })
  // They are about the tabs of one task.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another task is what closes them
  useEffect(() => {
    setMenu(null)
    setListing(false)
    setAsking(null)
  }, [workspaceId])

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

  /** The task of the panel now, so that an answer of the engine that comes after another task was shown is dropped. */
  const taskNow = useRef(workspaceId)
  taskNow.current = workspaceId
  /** What runs in the Terminal of this task, like `node` for `pnpm dev`; `undefined` when another task came meanwhile. */
  const runningNow = async (): Promise<string | null | undefined> => {
    const asked = workspaceId
    const command = await state.terminalRunning(asked)
    return taskNow.current === asked ? command : undefined
  }
  /**
   * The panel as it is now, also after the engine was asked what runs in the Terminal and while its question waits, when
   * the agent may have opened its browser or the user closed another tab.
   */
  const now = useRef({ panel, pages, tools, shownTool, busy })
  now.current = { panel, pages, tools, shownTool, busy }
  /**
   * The Terminal's tab closes like the others, but asks first while a program runs in it, which closing stops, as
   * decided on 2026-12-10: from its ×, a middle click and its menu's Close alike. It closes in the panel as it is then.
   */
  const closeTerminal = async () => {
    const command = await runningNow()
    if (command === undefined) return
    const terminal = toolKey('terminal')
    const question = panelCloseQuestion([terminal], terminal, command, { pages: false, browser: false })
    const yes = () => {
      endOf('terminal')
      onPanel(closeTool(now.current.panel, 'terminal'))
      focusShown()
    }
    if (question) setAsking({ question, yes, keep: null })
    else yes()
  }
  /**
   * Closes tabs together; the panel stays open, with New tab when no tool is left. The shell of the Terminal ends. The
   * Browser's page goes too, unless the agent of the task works and may be using it, and then it stays behind, unseen;
   * its address stays either way, so that the page comes back with the tab.
   */
  const finish = (keys: string[], at: string | null) => {
    if (keys.length === 0) return
    const { panel: before, pages: open, tools: shown, shownTool: tool, busy: working } = now.current
    if (keys.includes(toolKey('terminal'))) state.closeTerminal(workspaceId)
    const browser = browserOnClose(keys, working)
    if (browser.dot) closeExtraPages()
    if (browser.page) bridge?.browser.close(workspaceId)
    if (browser.dot) state.browsed.forget(workspaceId)
    const after = closePanelTabs(before, open, shown, tool, keys, at)
    onPanel(after.panel)
    onPages(() => after.pages)
    focusShown()
  }
  /** Closes what a row of a menu or the list says; asks once while a program runs in a Terminal that closes. */
  const closeSome = async (what: CloseWhat, at: string | null) => {
    const keys = tabsToClose(order, what, at, shownTab)
    const [first] = keys
    if (first === undefined) return
    if (what === 'close') {
      // Like its ×.
      if (first === toolKey('terminal')) return closeTerminal()
      if (first.startsWith('tool:')) close(first.slice('tool:'.length) as Tool)
      else onPages((open) => closePage(open, first.slice('page:'.length)))
      return focusShown()
    }
    const terminal = toolKey('terminal')
    const command = keys.includes(terminal) ? await runningNow() : null
    if (command === undefined) return
    const question = panelCloseQuestion(keys, terminal, command, {
      pages: keys.some((key) => key.startsWith('page:')),
      browser: keys.includes(toolKey('browser')) && !now.current.busy,
    })
    if (!question) return finish(keys, at)
    const kept = keys.filter((key) => !question.keep.includes(key))
    setAsking({ question, yes: () => finish(keys, at), keep: question.keepLabel ? () => finish(kept, at) : null })
  }
  const openMenu = (key: string, anchor: HTMLElement) => {
    menuAnchor.current = anchor
    setListing(false)
    setMenu(key)
  }
  const wholeKeys = mac ? '⇧⌘↩' : 'Ctrl+Shift+Enter'

  return (
    <aside className={styles.panel} aria-label="Tool panel" data-whole={whole || undefined}>
      <div className={styles.tabs}>
        <div ref={strip} className={styles.strip} role="tablist">
          {tools.map((tool) => (
            <ViewTab
              key={tool}
              icon={ICONS[tool]}
              name={nameOf(tool)}
              selected={!page && tool === shownTool}
              dot={tool === 'browser' && browsed ? BROWSED : undefined}
              shortcut={
                tool === 'new' || tool === 'tasks' || tool === 'network' ? undefined : shortcutLabel(tool, true)
              }
              scrolls
              lit={menu === toolKey(tool)}
              onSelect={() => show(tool)}
              onClose={() => (tool === 'terminal' ? void closeTerminal() : close(tool))}
              onMenu={(anchor) => openMenu(toolKey(tool), anchor)}
            />
          ))}
          {pages.list.map(({ name, title }) => (
            <ViewTab
              key={`page:${name}`}
              icon={iconFile}
              name={title}
              title={title}
              selected={name === page?.name}
              arriving={name === pages.arriving}
              scrolls
              lit={menu === pageKey(name)}
              onSelect={() => onPages((open) => showPage(open, name))}
              onClose={() => onPages((open) => closePage(open, name))}
              onMenu={(anchor) => openMenu(pageKey(name), anchor)}
            />
          ))}
        </div>
        <button type="button" className={styles.addTab} aria-label="New tab" onClick={() => show('new')}>
          <Icon src={iconPlus} size={14} />
        </button>
        {overflows && (
          <button
            ref={listAnchor}
            type="button"
            className={`${styles.addTab} ${listing ? styles.on : ''}`}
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
        {/* One button both ways, so that the keys stay on it. */}
        {onWhole && (
          <button
            type="button"
            className={whole ? styles.back : styles.addTab}
            data-whole-toggle
            data-shortcut={whole === 'chat' ? undefined : '⇧⌘↩'}
            aria-label={
              whole
                ? news
                  ? `Back to the chat, ${news.label.toLowerCase()}`
                  : 'Back to the chat'
                : 'Over the whole window'
            }
            title={
              whole === 'chat'
                ? 'Back to the chat (Esc)'
                : whole
                  ? `Back to the chat (Esc, ${wholeKeys})`
                  : `Over the whole window (${wholeKeys})`
            }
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
        )}
      </div>
      {menu !== null && order.includes(menu) && (
        <TabMenu
          anchor={menuAnchor}
          counts={closeCounts(order, menu, shownTab)}
          seen={false}
          note={CLOSING_NOTE}
          onPick={(what) => void closeSome(what, menu)}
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
            ...tools.map((tool) => ({
              key: toolKey(tool),
              name: nameOf(tool),
              lead: <Icon src={ICONS[tool]} size={14} />,
            })),
            ...pages.list.map(({ name, title }) => ({
              key: pageKey(name),
              name: title,
              lead: <Icon src={iconFile} size={14} />,
            })),
          ]}
          shown={shownTab}
          seen={null}
          asks={order.includes(toolKey('terminal'))}
          onShow={(key) => {
            if (key.startsWith('page:')) onPages((open) => showPage(open, key.slice('page:'.length)))
            else show(key.slice('tool:'.length) as Tool)
            focusShown()
          }}
          onPick={(what) => void closeSome(what, null)}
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
            asking.keep && asking.question.keepLabel
              ? { label: asking.question.keepLabel, onClick: asking.keep }
              : undefined
          }
          onConfirm={async () => asking.yes()}
          onClose={() => {
            setAsking(null)
            keepKeys(null)
          }}
        >
          {asking.question.words}
        </Confirm>
      )}
      {page ? (
        // It slides in from the side when it was just opened, and the chat stays where it is.
        <div
          key={`${workspaceId}:${page.name}`}
          className={page.name === pages.arriving ? styles.arriving : styles.page}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) onPages((now) => ({ ...now, arriving: null }))
          }}
        >
          {page.kind === 'attachment' || page.kind === 'workspace' ? (
            <FilePreview
              {...{ page, state, workspaceId, version }}
              onClose={() => onPages((now) => closePage(now, page.name))}
            />
          ) : (
            <ArtifactView
              state={state}
              projectId={page.projectId ?? projectId}
              chatId={page.projectId ? page.chatId : chatId}
              name={page.name}
              title={page.title}
              kind={page.kind}
              opened={page}
            />
          )}
        </div>
      ) : (
        <div className={styles.tool}>
          {shownTool === 'tasks' && tasks?.view}
          {shownTool === 'changes' && (
            <ChangesTool
              {...{ groups, checks, opened, others, onOpen, onAlso }}
              update={{ busy, updating, onUpdate }}
            />
          )}
          {shownTool === 'files' && (
            <FilesTool
              key={workspaceId}
              {...{ state, workspaceId, folders, version, opened, onOpen: onPreview ?? onOpen, revealed }}
            />
          )}
          {shownTool === 'terminal' && (
            <TerminalTool key={workspaceId} state={state} workspaceId={workspaceId} focus={!switched} />
          )}
          {shownTool === 'browser' && (
            <BrowserTool
              key={workspaceId}
              task={workspaceId}
              pages={state.browsed}
              unread={browsed}
              focus={!switched}
            />
          )}
          {shownTool === 'network' && <NetworkTool key={workspaceId} state={state} workspaceId={workspaceId} />}
          {shownTool === 'new' && (
            <NewTabTool changed={changed} mac={mac} network={bridge?.platform === 'win32'} onChoose={show} />
          )}
        </div>
      )}
      {clash && (
        <Confirm
          title={`Ask the agent to bring in ${clash.branch}?`}
          action="Ask the agent"
          look="primary"
          onConfirm={() => onAskAgent(updateWords(clash))}
          onClose={() => setClash(null)}
        >
          {clashText(clash)}
        </Confirm>
      )}
    </aside>
  )
}
