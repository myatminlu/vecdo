import type { Behind, FileChange, UpdateFromMain } from '@vecdo/protocol'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import iconTasks from '../assets/icon-agents.svg'
import iconBrowser from '../assets/icon-browser-14.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconNewTab from '../assets/icon-new-tab-14.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconTerminal from '../assets/icon-terminal-14.svg'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Icon } from '../parts/parts.tsx'
import { ViewTab } from '../parts/ViewTab.tsx'
import { type EngineState, useBrowsed } from '../state/engine-state.ts'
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
import { closeTool, type PanelState, shortcutLabel, showTool, type Tool, withBrowsed } from './tools.ts'
import { clashText, updateWords } from './update.ts'

/** How often the changes of a task are read again while the panel shows them. */
const CHANGES_EVERY_MS = 60_000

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
 * are tabs after them.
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
  /** Whether an agent used the browser of this task while the user did not see it: its tab has a quiet dot. */
  const browsed = useBrowsed(state, workspaceId)
  // Tasks only in a main chat; in another task the panel shows the tool before it instead.
  const tools = withBrowsed(
    panel.tools.filter((tool) => tool !== 'tasks' || tasks),
    browsed,
  )
  const shownTool = panel.shown === 'tasks' && !tasks ? (tools[0] ?? 'new') : panel.shown
  /** A page shown instead of the tool. */
  const page = pages.list.find(({ name }) => name === pages.shown) ?? null

  /** Shows a tool, also in place of a page. */
  const show = (tool: Tool) => {
    if (page) onPages((now) => showPage(now, null))
    onPanel(showTool(panel, tool))
  }

  const close = (tool: Tool) => {
    // The shell of the task ends with its tab; another tool or task only hides it.
    if (tool === 'terminal') state.closeTerminal(workspaceId)
    // So does the page of its browser, and what the agent did in it.
    if (tool === 'browser') {
      bridge?.browser.close(workspaceId)
      forgetAddress(workspaceId)
      state.browsed.forget(workspaceId)
    }
    onPanel(closeTool(panel, tool))
  }

  return (
    <aside className={styles.panel} aria-label="Tool panel">
      <div className={styles.tabs}>
        <div className={styles.strip} role="tablist">
          {tools.map((tool) => (
            <ViewTab
              key={tool}
              icon={ICONS[tool]}
              name={nameOf(tool)}
              selected={!page && tool === shownTool}
              dot={tool === 'browser' && browsed ? 'The agent used the browser' : undefined}
              shortcut={tool === 'new' || tool === 'tasks' ? undefined : shortcutLabel(tool, true)}
              onSelect={() => show(tool)}
              onClose={() => close(tool)}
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
              onSelect={() => onPages((now) => showPage(now, name))}
              onClose={() => onPages((now) => closePage(now, name))}
            />
          ))}
        </div>
        <button type="button" className={styles.addTab} aria-label="New tab" onClick={() => show('new')}>
          <Icon src={iconPlus} size={14} />
        </button>
      </div>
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
