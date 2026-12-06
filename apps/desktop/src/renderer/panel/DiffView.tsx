import type { About } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import type { EngineState } from '../state/engine-state.ts'
import { ChangedLines } from './ChangesTool.tsx'
import styles from './DiffView.module.css'
import { aboutLines, type DiffLine, diffLines } from './diff.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The diff of one file of a task, as a tab next to Chat: Review / File header and its Diff lines. A click on a line
 * selects it, Shift and a click selects up to it, and "Ask about these lines" puts them into the composer.
 */
export function DiffView({
  state,
  workspaceId,
  path,
  version,
  onAsk,
}: {
  state: EngineState
  workspaceId: string
  path: string
  /** Goes up when the task may have changed the file, so that its diff is read again. */
  version: number
  onAsk: (about: About) => void
}) {
  const [lines, setLines] = useState<DiffLine[] | null>(null)
  const [cut, setCut] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [selected, setSelected] = useState<{ from: number; to: number } | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what makes it read the diff again
  useEffect(() => {
    let gone = false
    state.client.request('workspace.diff', { id: workspaceId, path }).then(
      ({ patch, isCut }) => {
        if (gone) return
        setLines(diffLines(patch))
        setCut(isCut)
        setProblem(null)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [state, workspaceId, path, version])

  // Another file starts without a selection.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the path is what clears it
  useEffect(() => setSelected(null), [path])

  const added = lines?.filter((line) => line.kind === 'added').length ?? 0
  const removed = lines?.filter((line) => line.kind === 'removed').length ?? 0
  const about = lines && selected ? aboutLines(lines, selected.from, selected.to) : null
  const [first, last] = selected
    ? [Math.min(selected.from, selected.to), Math.max(selected.from, selected.to)]
    : [0, -1]

  return (
    <div className={styles.view}>
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.path}>{path}</span>
          {lines && <ChangedLines added={added} removed={removed} />}
        </div>
        <div className={styles.gap} />
        {problem && <p className={styles.note}>{problem}</p>}
        {!lines && !problem && <p className={styles.note}>Reading the changes…</p>}
        {lines && lines.length === 0 && <p className={styles.note}>Nothing changed in this file, or it is not text.</p>}
        <div>
          {lines?.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines of a diff are its places
            <div key={index} className={styles.row}>
              <button
                type="button"
                className={`${styles[line.kind]} ${index >= first && index <= last ? styles.selected : ''}`}
                onClick={(event) =>
                  setSelected(
                    event.shiftKey && selected ? { from: selected.from, to: index } : { from: index, to: index },
                  )
                }
              >
                <span className={styles.number}>{line.old ?? ''}</span>
                <span className={styles.number}>{line.new ?? ''}</span>
                <span className={styles.marker}>
                  {line.kind === 'removed' ? '−' : line.kind === 'added' ? '+' : ''}
                </span>
                <span className={line.kind === 'same' ? styles.textSame : styles.text}>{line.text}</span>
              </button>
              {index === last && about && (
                <button
                  type="button"
                  className={styles.ask}
                  onClick={() => {
                    onAsk({ path, ...about })
                    setSelected(null)
                  }}
                >
                  Ask about these lines
                </button>
              )}
            </div>
          ))}
        </div>
        {cut && <p className={styles.note}>The rest of this diff is too long to show here.</p>}
      </div>
    </div>
  )
}
