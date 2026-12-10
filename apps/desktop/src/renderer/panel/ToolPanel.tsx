import type { Behind, FileChange, UpdateFromMain } from '@vecdo/protocol'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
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
import type { EngineState } from '../state/engine-state.ts'
import { ArtifactView } from '../task/ArtifactView.tsx'
import type { CheckStep } from '../task/transcript.ts'
import { BrowserTool } from './BrowserTool.tsx'
import { forgetAddress } from './browser.ts'
import { type ChangeGroup, ChangesTool } from './ChangesTool.tsx'
import { FilesTool } from './FilesTool.tsx'
import type { TaskFile, TaskFolder } from './files.ts'
import { NewTabTool } from './NewTabTool.tsx'
import { closePage, showPage, type TaskPages } from './pages.ts'
import { TerminalTool } from './TerminalTool.tsx'
import styles from './ToolPanel.module.css'
import { closePanelTabs, pageKey, panelKeys, toolKey } from './tabs.ts'
import { closeTool, type PanelState, shortcutLabel, showTool, type Tool } from './tools.ts'
import { clashText, updateWords } from './update.ts'

/** How often the changes of a task are read again while the panel shows them. */
const CHANGES_EVERY_MS = 60_000

/** What closing a tab of the panel does, at the end of its menu. */
const CLOSING_NOTE = 'Pages open again from the chat. Closing the Terminal ends its shell.'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const ICONS: Record<Tool, string> = {
  changes: iconFile,
  files: iconFolder,
  terminal: iconTerminal,
  browser: iconBrowser,
  tasks: iconTasks,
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
  onAlso,
  busy,
  onAskAgent,
  tasks,
  revealed = null,
  whole = false,
  onWhole = () => {},
}: {
  state: EngineState
  workspaceId: string
  /** The project of the task, whose notes have the pages that agents showed. */
  projectId: string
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
  onAlso: (repository: string) => void
  /** Whether the task works or waits for the user now, when main cannot be brought in. */
  busy: boolean
  /** Sends the agent a message, like the user writing it. */
  onAskAgent: (words: string) => Promise<void>
  /** A folder to show open and lit among the files, like one a command of the agent worked in. */
  revealed?: { repository: string | null; path: string; at: number } | null
  /** In a main chat: its tasks and its plans and designs, for the tab Tasks. Elsewhere there is no such tab. */
  tasks?: { count: number; view: ReactNode }
  /** It lies over the whole window, the chat under it. */
  whole?: boolean
  onWhole?: (whole: boolean) => void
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

  // The terminal takes the keys when the user opens it, not when it comes with another task.
  const seen = useRef(workspaceId)
  const switched = seen.current !== workspaceId
  useEffect(() => {
    seen.current = workspaceId
  }, [workspaceId])

  const nameOf = (tool: Tool) => {
    if (tool === 'changes') return changed === null ? 'Changes' : `Changes ${changed}`
    if (tool === 'tasks') return `Tasks ${tasks?.count ?? ''}`.trim()
    return { files: 'Files', terminal: 'Terminal', browser: 'Browser', new: 'New tab' }[tool]
  }
  // Tasks only in a main chat; in another task the panel shows the tool before it instead.
  const tools = panel.tools.filter((tool) => tool !== 'tasks' || tasks)
  const shownTool = panel.shown === 'tasks' && !tasks ? (tools[0] ?? 'new') : panel.shown
  /** A page shown instead of the tool. */
  const page = pages.list.find(({ name }) => name === pages.shown) ?? null

  /** Shows a tool, also in place of a page. */
  const show = (tool: Tool) => {
    if (page) onPages((now) => showPage(now, null))
    onPanel(showTool(panel, tool))
  }

  /** What goes with a tool: the shell of the task ends with its tab, and so does the page of its browser. */
  const endOf = (tool: Tool) => {
    if (tool === 'terminal') state.closeTerminal(workspaceId)
    if (tool === 'browser') {
      bridge?.browser.close(workspaceId)
      forgetAddress(workspaceId)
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
  /** The tab whose menu is open, the list of all tabs, and tabs that close once the user answers the question. */
  const [menu, setMenu] = useState<string | null>(null)
  const menuAnchor = useRef<HTMLElement | null>(null)
  const [listing, setListing] = useState(false)
  const listAnchor = useRef<HTMLButtonElement>(null)
  const [asking, setAsking] = useState<{ keys: string[]; at: string | null; question: CloseQuestion } | null>(null)
  useEffect(() => {
    if (!overflows) setListing(false)
  }, [overflows])
  // They are about the tabs of one task.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another task is what closes them
  useEffect(() => {
    setMenu(null)
    setListing(false)
    setAsking(null)
  }, [workspaceId])

  /** After tabs closed from a menu, the list or the question, the keys go to the tab shown, to go on from there. */
  const refocus = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tab shown and the tabs that stay are what change it
  useLayoutEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }, [shownTab, order.length])
  /** A menu or the question that closed without closing tabs leaves the keys on the tab shown, not nowhere. */
  const keepKeys = () =>
    requestAnimationFrame(() => {
      const now = document.activeElement
      if (now === null || now === document.body)
        strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
    })

  /** The panel as it is now, also after the engine was asked what runs in the Terminal. */
  const now = useRef({ panel, pages, tools, shownTool })
  now.current = { panel, pages, tools, shownTool }
  /** Closes tabs together; the panel stays open, with New tab when no tool is left. */
  const finish = (keys: string[], at: string | null) => {
    if (keys.length === 0) return
    refocus.current = true
    for (const key of keys) if (key.startsWith('tool:')) endOf(key.slice('tool:'.length) as Tool)
    const { panel: before, pages: open, tools: shown, shownTool: tool } = now.current
    const after = closePanelTabs(before, open, shown, tool, keys, at)
    onPanel(after.panel)
    onPages(() => after.pages)
  }
  /** Closes what a row of a menu or the list says; asks once when the Terminal goes with others while something runs. */
  const closeSome = async (what: CloseWhat, at: string | null) => {
    const keys = tabsToClose(order, what, at, shownTab)
    const [first] = keys
    if (first === undefined) return
    // Like its ×.
    if (what === 'close') {
      refocus.current = true
      if (first.startsWith('tool:')) close(first.slice('tool:'.length) as Tool)
      else onPages((open) => closePage(open, first.slice('page:'.length)))
      return
    }
    const terminal = toolKey('terminal')
    const command = keys.includes(terminal) ? await state.terminalRunning(workspaceId) : null
    const question = panelCloseQuestion(
      keys,
      terminal,
      command,
      keys.some((key) => key.startsWith('page:')),
    )
    if (!question) return finish(keys, at)
    setAsking({ keys, at, question })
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
              shortcut={tool === 'new' || tool === 'tasks' ? undefined : shortcutLabel(tool, true)}
              scrolls
              lit={menu === toolKey(tool)}
              onSelect={() => show(tool)}
              onClose={() => close(tool)}
              onMenu={(event) => openMenu(toolKey(tool), event.currentTarget)}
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
              onMenu={(event) => openMenu(pageKey(name), event.currentTarget)}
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
        <button
          type="button"
          className={whole ? styles.back : styles.addTab}
          data-whole-toggle
          data-shortcut="⇧⌘↩"
          aria-label={whole ? 'Back to the chat' : 'Over the whole window'}
          aria-pressed={whole}
          title={whole ? `Back to the chat (Esc, ${wholeKeys})` : `Over the whole window (${wholeKeys})`}
          onClick={() => onWhole(!whole)}
        >
          <Icon src={whole ? iconCollapse : iconExpand} size={14} />
          {whole && (
            <>
              <span>Back to the chat</span>
              <kbd className={styles.key}>Esc</kbd>
            </>
          )}
        </button>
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
            keepKeys()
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
          asks={false}
          onShow={(key) => {
            refocus.current = true
            if (key.startsWith('page:')) onPages((open) => showPage(open, key.slice('page:'.length)))
            else show(key.slice('tool:'.length) as Tool)
          }}
          onPick={(what) => void closeSome(what, null)}
          onClose={() => {
            setListing(false)
            keepKeys()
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
                      asking.keys.filter((key) => !asking.question.keep.includes(key)),
                      asking.at,
                    ),
                }
              : undefined
          }
          onConfirm={async () => finish(asking.keys, asking.at)}
          onClose={() => {
            setAsking(null)
            keepKeys()
          }}
        >
          {asking.question.words}
        </Confirm>
      )}
      {page ? (
        // It slides in from the side when it was just opened, and the chat stays where it is.
        <div
          key={page.name}
          className={page.name === pages.arriving ? styles.arriving : styles.page}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) onPages((now) => ({ ...now, arriving: null }))
          }}
        >
          <ArtifactView state={state} projectId={projectId} name={page.name} title={page.title} kind={page.kind} />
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
            <FilesTool key={workspaceId} {...{ state, workspaceId, folders, version, opened, onOpen, revealed }} />
          )}
          {shownTool === 'terminal' && (
            <TerminalTool key={workspaceId} state={state} workspaceId={workspaceId} focus={!switched} />
          )}
          {shownTool === 'browser' && <BrowserTool tab={workspaceId} />}
          {shownTool === 'new' && <NewTabTool changed={changed} mac={mac} onChoose={show} />}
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
