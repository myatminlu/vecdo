import type { FileChange } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconNewTab from '../assets/icon-new-tab-14.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconTerminal from '../assets/icon-terminal-14.svg'
import { Icon } from '../parts/parts.tsx'
import { ViewTab } from '../parts/ViewTab.tsx'
import type { EngineState } from '../state/engine-state.ts'
import type { CheckStep } from '../task/transcript.ts'
import { ChangesTool } from './ChangesTool.tsx'
import { FilesTool } from './FilesTool.tsx'
import { NewTabTool } from './NewTabTool.tsx'
import { TerminalTool } from './TerminalTool.tsx'
import styles from './ToolPanel.module.css'
import { closeTool, type PanelState, showTool, type Tool } from './tools.ts'

/** How often the changes of a task are read again while the panel shows them. */
const CHANGES_EVERY_MS = 60_000

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const ICONS: Record<Tool, string> = {
  changes: iconFile,
  files: iconFolder,
  terminal: iconTerminal,
  new: iconNewTab,
}

/**
 * Panel: the tools of a task on the right, opened with the panel button of the title bar. Each open tool is a tab:
 * Changes, Files and Terminal, and the plus opens New tab, the list of tools.
 */
export function ToolPanel({
  state,
  workspaceId,
  version,
  checks,
  opened,
  panel,
  mac,
  onPanel,
  onOpen,
}: {
  state: EngineState
  workspaceId: string
  /** Goes up when the task may have changed something, so that its changes and files are read again. */
  version: number
  checks: CheckStep[]
  /** The file shown next to Chat. */
  opened: string | null
  panel: PanelState
  mac: boolean
  onPanel: (panel: PanelState) => void
  onOpen: (path: string) => void
}) {
  const [files, setFiles] = useState<FileChange[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  // Another task starts empty, not with the files of the one before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the task is what clears them
  useEffect(() => setFiles(null), [workspaceId])

  // Again every minute too, because what was merged meanwhile leaves the changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what makes it read the changes again
  useEffect(() => {
    let gone = false
    const read = () =>
      state.client.request('workspace.changes', { id: workspaceId }).then(
        (changes) => {
          if (gone) return
          setFiles(changes.files)
          setProblem(null)
        },
        (error: unknown) => !gone && setProblem(messageOf(error)),
      )
    void read()
    const timer = setInterval(read, CHANGES_EVERY_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [state, workspaceId, version])

  // The terminal takes the keys when the user opens it, not when it comes with another task.
  const seen = useRef(workspaceId)
  const switched = seen.current !== workspaceId
  useEffect(() => {
    seen.current = workspaceId
  }, [workspaceId])

  const nameOf = (tool: Tool) => {
    if (tool === 'changes') return files ? `Changes ${files.length}` : 'Changes'
    return { files: 'Files', terminal: 'Terminal', new: 'New tab' }[tool]
  }

  const close = (tool: Tool) => {
    // The shell of the task ends with its tab; another tool or task only hides it.
    if (tool === 'terminal') state.closeTerminal(workspaceId)
    onPanel(closeTool(panel, tool))
  }

  return (
    <aside className={styles.panel} aria-label="Tool panel">
      <div className={styles.tabs} role="tablist">
        {panel.tools.map((tool) => (
          <ViewTab
            key={tool}
            icon={ICONS[tool]}
            name={nameOf(tool)}
            selected={tool === panel.shown}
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
      {panel.shown === 'changes' && (
        <ChangesTool files={files} checks={checks} opened={opened} problem={problem} onOpen={onOpen} />
      )}
      {panel.shown === 'files' && <FilesTool key={workspaceId} {...{ state, workspaceId, version, opened, onOpen }} />}
      {panel.shown === 'terminal' && (
        <TerminalTool key={workspaceId} state={state} workspaceId={workspaceId} focus={!switched} />
      )}
      {panel.shown === 'new' && (
        <NewTabTool changed={files?.length ?? null} mac={mac} onChoose={(tool) => onPanel(showTool(panel, tool))} />
      )}
    </aside>
  )
}
