import type { FileChange } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import iconFile from '../assets/icon-file-14.svg'
import { Icon } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import type { CheckStep } from '../task/transcript.ts'
import { ChangesTool } from './ChangesTool.tsx'
import styles from './ToolPanel.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Panel: the tools of a task on the right, opened with the panel button of the title bar. Changes is its first tool;
 * Files and Terminal come next.
 */
export function ToolPanel({
  state,
  workspaceId,
  version,
  checks,
  opened,
  onOpen,
}: {
  state: EngineState
  workspaceId: string
  /** Goes up when the task may have changed something, so that its changes are read again. */
  version: number
  checks: CheckStep[]
  opened: string | null
  onOpen: (path: string) => void
}) {
  const [files, setFiles] = useState<FileChange[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  // Another task starts empty, not with the files of the one before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the task is what clears them
  useEffect(() => setFiles(null), [workspaceId])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what makes it read the changes again
  useEffect(() => {
    let gone = false
    state.client.request('workspace.changes', { id: workspaceId }).then(
      (changes) => {
        if (gone) return
        setFiles(changes.files)
        setProblem(null)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [state, workspaceId, version])

  return (
    <aside className={styles.panel} aria-label="Tool panel">
      <div className={styles.tabs}>
        <span className={styles.tab}>
          <Icon src={iconFile} size={14} />
          <span className={styles.tabName}>{files ? `Changes ${files.length}` : 'Changes'}</span>
        </span>
      </div>
      <div className={styles.gap} />
      <ChangesTool files={files} checks={checks} opened={opened} problem={problem} onOpen={onOpen} />
    </aside>
  )
}
