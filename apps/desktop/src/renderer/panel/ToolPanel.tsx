import type { FileChange } from '@vecdo/protocol'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import iconTasks from '../assets/icon-agents.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconNewTab from '../assets/icon-new-tab-14.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconTerminal from '../assets/icon-terminal-14.svg'
import { Icon } from '../parts/parts.tsx'
import { ViewTab } from '../parts/ViewTab.tsx'
import type { EngineState } from '../state/engine-state.ts'
import type { CheckStep } from '../task/transcript.ts'
import { type ChangeGroup, ChangesTool } from './ChangesTool.tsx'
import { FilesTool } from './FilesTool.tsx'
import type { TaskFile, TaskFolder } from './files.ts'
import { NewTabTool } from './NewTabTool.tsx'
import { TerminalTool } from './TerminalTool.tsx'
import styles from './ToolPanel.module.css'
import { closeTool, type PanelState, shortcutLabel, showTool, type Tool } from './tools.ts'

/** How often the changes of a task are read again while the panel shows them. */
const CHANGES_EVERY_MS = 60_000

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const ICONS: Record<Tool, string> = {
  changes: iconFile,
  files: iconFolder,
  terminal: iconTerminal,
  tasks: iconTasks,
  new: iconNewTab,
}

type Changes = { files: FileChange[] | null; problem: string | null }

/**
 * Panel: the tools of a task on the right, opened with the panel button of the title bar. Each open tool is a tab:
 * Changes, Files and Terminal, and the plus opens New tab, the list of tools.
 */
export function ToolPanel({
  state,
  workspaceId,
  folders,
  others,
  version,
  checks,
  opened,
  panel,
  mac,
  onPanel,
  onOpen,
  onAlso,
  tasks,
  revealed = null,
}: {
  state: EngineState
  workspaceId: string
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
  mac: boolean
  onPanel: (panel: PanelState) => void
  onOpen: (file: TaskFile) => void
  onAlso: (repository: string) => void
  /** A folder to show open and lit among the files, like one a command of the agent worked in. */
  revealed?: { repository: string | null; path: string; at: number } | null
  /** In a main chat: its tasks and its plans and designs, for the tab Tasks. Elsewhere there is no such tab. */
  tasks?: { count: number; view: ReactNode }
}) {
  /** The changes of each folder, by its repository, `''` for the task's own. */
  const [changes, setChanges] = useState<ReadonlyMap<string, Changes>>(new Map())
  const keyOf = ({ repository }: TaskFolder) => repository ?? ''
  const shown = folders.map(keyOf).join('\n')

  // Another task starts empty, not with the files of the one before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the task is what clears them
  useEffect(() => setChanges(new Map()), [workspaceId])

  // Again every minute too, because what was merged meanwhile leaves the changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` and the folders are what make it read them again
  useEffect(() => {
    let gone = false
    const set = (folder: TaskFolder, next: Partial<Changes>) =>
      setChanges((before) => {
        const known = before.get(keyOf(folder)) ?? { files: null, problem: null }
        return new Map(before).set(keyOf(folder), { ...known, ...next })
      })
    const read = () => {
      for (const folder of folders) {
        const params = folder.repository ? { id: workspaceId, repository: folder.repository } : { id: workspaceId }
        state.client.request('workspace.changes', params).then(
          (found) => !gone && set(folder, { files: found.files, problem: null }),
          (error: unknown) => !gone && set(folder, { problem: messageOf(error) }),
        )
      }
    }
    read()
    const timer = setInterval(read, CHANGES_EVERY_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [state, workspaceId, version, shown])

  const groups: ChangeGroup[] = folders.map((folder) => ({
    ...folder,
    ...(changes.get(keyOf(folder)) ?? { files: null, problem: null }),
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
    return { files: 'Files', terminal: 'Terminal', new: 'New tab' }[tool]
  }
  // Tasks only in a main chat; in another task the panel shows the tool before it instead.
  const tools = panel.tools.filter((tool) => tool !== 'tasks' || tasks)
  const shownTool = panel.shown === 'tasks' && !tasks ? (tools[0] ?? 'new') : panel.shown

  const close = (tool: Tool) => {
    // The shell of the task ends with its tab; another tool or task only hides it.
    if (tool === 'terminal') state.closeTerminal(workspaceId)
    onPanel(closeTool(panel, tool))
  }

  return (
    <aside className={styles.panel} aria-label="Tool panel">
      <div className={styles.tabs} role="tablist">
        {tools.map((tool) => (
          <ViewTab
            key={tool}
            icon={ICONS[tool]}
            name={nameOf(tool)}
            selected={tool === shownTool}
            shortcut={tool === 'new' || tool === 'tasks' ? undefined : shortcutLabel(tool, true)}
            onSelect={() => onPanel(showTool(panel, tool))}
            onClose={() => close(tool)}
          />
        ))}
        <button
          type="button"
          className={styles.addTab}
          aria-label="New tab"
          onClick={() => onPanel(showTool(panel, 'new'))}
        >
          <Icon src={iconPlus} size={14} />
        </button>
      </div>
      <div className={styles.gap} />
      {shownTool === 'tasks' && tasks?.view}
      {shownTool === 'changes' && <ChangesTool {...{ groups, checks, opened, others, onOpen, onAlso }} />}
      {shownTool === 'files' && (
        <FilesTool key={workspaceId} {...{ state, workspaceId, folders, version, opened, onOpen, revealed }} />
      )}
      {shownTool === 'terminal' && (
        <TerminalTool key={workspaceId} state={state} workspaceId={workspaceId} focus={!switched} />
      )}
      {shownTool === 'new' && (
        <NewTabTool changed={changed} mac={mac} onChoose={(tool) => onPanel(showTool(panel, tool))} />
      )}
    </aside>
  )
}
