import type { About } from '@vecdo/protocol'
import { useContext, useEffect, useState } from 'react'
import { lastName } from '../../shared/paths.ts'
import iconFile from '../assets/icon-file-14.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import { Button, Icon } from '../parts/parts.tsx'
import { type Picture, pictureOfFile } from '../parts/picture.ts'
import { isPreviewableFile } from '../parts/viewer.ts'
import type { EngineState } from '../state/engine-state.ts'
import { diskPathOf, REVEAL_LABEL, TaskPlaces, useOnDisk, useWhereOf } from '../task/places.tsx'
import { ChangedLines } from './ChangesTool.tsx'
import styles from './DiffView.module.css'
import { aboutLines, type DiffLine, diffLines, fileLines } from './diff.ts'
import type { TaskFile } from './files.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What a tab of a file shows: its diff, or the file as it is when the task has not changed it. */
interface Shown {
  lines: DiffLine[]
  /** The file has no changes, so its lines are shown as they are, with one number each. */
  plain: boolean
  isText: boolean
  isCut: boolean
  /** A picture, like a render or a screenshot the agent made, shown as it is. */
  picture?: Picture
}

/** Files that are shown as pictures, by the end of their names. */
const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i

/**
 * The diff of one file of a task, as a tab next to Chat: Review / File header and its Diff lines. A file the task has
 * not changed shows as it is. A click on a line selects it, Shift and a click selects up to it, and "Ask about these
 * lines" puts them into the composer.
 */
export function DiffView({
  state,
  workspaceId,
  repository,
  path,
  version,
  onAsk,
  onPreview,
}: {
  state: EngineState
  workspaceId: string
  /** The other repository whose folder of the task has the file, `null` for the task's own folder. */
  repository: string | null
  path: string
  /** Goes up when the task may have changed the file, so that its diff is read again. */
  version: number
  onAsk: (about: About) => void
  onPreview?: ((file: TaskFile) => void) | undefined
}) {
  const [shown, setShown] = useState<Shown | null>(null)
  const onDisk = useOnDisk()
  const disk = diskPathOf(useContext(TaskPlaces), repository, path)
  const whereOf = useWhereOf()
  const [problem, setProblem] = useState<string | null>(null)
  const [selected, setSelected] = useState<{ from: number; to: number } | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what makes it read the diff again
  useEffect(() => {
    let gone = false
    let picture: Picture | undefined
    const { client } = state
    const where = { id: workspaceId, path, ...(repository ? { repository } : {}) }
    const read = async (): Promise<Shown> => {
      if (PICTURE.test(path)) {
        const file = await client.request('workspace.read', where)
        if (file.picture) {
          const made = await pictureOfFile(file.picture, lastName(path))
          return { lines: [], plain: true, isText: false, isCut: false, picture: made }
        }
      }
      const { patch, isCut } = await client.request('workspace.diff', where)
      if (patch !== '') return { lines: diffLines(patch), plain: false, isText: true, isCut }
      const file = await client.request('workspace.read', where)
      const isText = file.text !== null
      return { lines: file.text === null ? [] : fileLines(file.text), plain: true, isText, isCut: file.isCut }
    }
    read().then(
      (next) => {
        if (gone) return next.picture?.drop()
        picture = next.picture
        setShown(next)
        setProblem(null)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
      // What shows it goes on showing it until the next one is read.
      picture?.drop()
    }
  }, [state, workspaceId, repository, path, version])

  // Another file starts without a selection.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the file is what clears it
  useEffect(() => setSelected(null), [repository, path])

  const lines = shown?.lines ?? null
  const plain = shown?.plain ?? false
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
          <span className={styles.path}>{repository ? `${lastName(repository)} · ${path}` : path}</span>
          {shown && !plain && <ChangedLines added={added} removed={removed} />}
          {onPreview && isPreviewableFile(path) && (
            <button type="button" className={styles.preview} onClick={() => onPreview({ repository, path })}>
              Preview
            </button>
          )}
          {onDisk && (
            <button type="button" className={styles.reveal} onClick={() => onDisk.reveal(repository, path)}>
              <Icon src={iconFolderOpen} size={14} />
              <span>{REVEAL_LABEL}</span>
            </button>
          )}
        </div>
        <div className={styles.gap} />
        {problem && <p className={styles.note}>{problem}</p>}
        {!shown && !problem && <p className={styles.note}>Reading the file…</p>}
        {shown && !plain && lines?.length === 0 && (
          <p className={styles.note}>Nothing changed in this file, or it is not text.</p>
        )}
        {shown?.picture && <img className={styles.picture} src={shown.picture.address} alt={lastName(path)} />}
        {shown && !shown.isText && !shown.picture && (
          // A file that Vecdo does not show, like a .zip: where it is, and the way to it in Finder.
          <div className={styles.other}>
            <Icon src={iconFile} size={26} colour="var(--text-soft)" className={styles.otherIcon} />
            <p className={styles.otherName}>{lastName(path)}</p>
            {disk && <p className={styles.where}>{whereOf(disk)}</p>}
            <p className={styles.otherSaid}>Vecdo cannot show this kind of file.</p>
            {onDisk && (
              <span className={styles.otherButtons}>
                <Button onClick={() => onDisk.reveal(repository, path)}>{REVEAL_LABEL}</Button>
              </span>
            )}
          </div>
        )}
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
                {!plain && <span className={styles.number}>{line.old ?? ''}</span>}
                <span className={styles.number}>{line.new ?? ''}</span>
                {plain ? (
                  <span className={styles.plainGap} />
                ) : (
                  <span className={styles.marker}>
                    {line.kind === 'removed' ? '−' : line.kind === 'added' ? '+' : ''}
                  </span>
                )}
                <span className={line.kind === 'same' ? styles.textSame : styles.text}>{line.text}</span>
              </button>
              {index === last && about && (
                <button
                  type="button"
                  className={styles.ask}
                  onClick={() => {
                    onAsk({ path, ...about, ...(repository ? { repository } : {}) })
                    setSelected(null)
                  }}
                >
                  Ask about these lines
                </button>
              )}
            </div>
          ))}
        </div>
        {shown?.isCut && (
          <p className={styles.note}>The rest of this {plain ? 'file' : 'diff'} is too long to show here.</p>
        )}
      </div>
    </div>
  )
}
