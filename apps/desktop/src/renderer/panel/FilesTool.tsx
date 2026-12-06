import type { FileEntry } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import dotChanged from '../assets/dot-changed.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconChevronRight from '../assets/icon-chevron-right.svg'
import iconFile from '../assets/icon-file.svg'
import iconFolder from '../assets/icon-folder.svg'
import { Icon } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './FilesTool.module.css'
import { treeRows, unread } from './files.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Indent a level by adding 16 to the left padding, as Panel / Tree row says. */
const INDENT_PX = 16

/**
 * Tool=Files of Panel: the files of the task as a tree, without what `.gitignore` leaves out. A dot marks a file the
 * task changed, and the folders above it. A click on a folder opens it, and on a file shows it as a tab next to Chat.
 */
export function FilesTool({
  state,
  workspaceId,
  version,
  opened,
  onOpen,
}: {
  state: EngineState
  workspaceId: string
  /** Goes up when the task may have changed something, so that the open folders are read again. */
  version: number
  /** The file shown next to Chat. */
  opened: string | null
  onOpen: (path: string) => void
}) {
  const [listing, setListing] = useState<ReadonlyMap<string, readonly FileEntry[]>>(new Map())
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)
  /** Folders being read, and those that could not be read, which are not asked again until the files change. */
  const reading = useRef(new Set<string>())
  const failed = useRef(new Set<string>())
  const now = useRef({ listing, open })
  now.current = { listing, open }

  const read = (path: string) => {
    if (reading.current.has(path)) return
    reading.current.add(path)
    state.client.request('workspace.files', path ? { id: workspaceId, path } : { id: workspaceId }).then(
      (entries) => {
        reading.current.delete(path)
        setListing((before) => new Map(before).set(path, entries))
        if (!path) setProblem(null)
      },
      (error: unknown) => {
        reading.current.delete(path)
        failed.current.add(path)
        // A folder that is gone is left out; the top that cannot be read says why.
        setListing((before) => {
          const after = new Map(before)
          after.delete(path)
          return after
        })
        if (!path) setProblem(messageOf(error))
      },
    )
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: what is shown open is what has to be read
  useEffect(() => {
    for (const path of unread(listing, open)) if (!failed.current.has(path)) read(path)
  }, [listing, open])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what makes it read the folders again
  useEffect(() => {
    failed.current.clear()
    const { listing: shown, open: opened } = now.current
    for (const path of [...shown.keys(), ...unread(shown, opened)]) read(path)
  }, [version])

  const toggle = (head: string) =>
    setOpen((before) => {
      const after = new Set(before)
      if (!after.delete(head)) after.add(head)
      return after
    })

  return (
    <div className={styles.tool}>
      {problem && <p className={styles.problem}>{problem}</p>}
      {!listing.has('') && !problem && <p className={styles.quiet}>Reading the files…</p>}
      {listing.get('')?.length === 0 && <p className={styles.quiet}>No files yet</p>}
      {treeRows(listing, open).map((row) => {
        const selected = row.kind === 'file' && row.path === opened
        return (
          <button
            key={row.head}
            type="button"
            className={selected ? styles.rowSelected : styles.row}
            style={{ paddingLeft: 8 + row.depth * INDENT_PX }}
            title={row.path}
            aria-expanded={row.kind === 'folder' ? row.open : undefined}
            onClick={() => (row.kind === 'folder' ? toggle(row.head) : onOpen(row.path))}
          >
            {row.kind === 'folder' ? (
              <Icon src={row.open ? iconChevronDown : iconChevronRight} size={12} />
            ) : (
              <span className={styles.noArrow} />
            )}
            <Icon src={row.kind === 'folder' ? iconFolder : iconFile} size={14} />
            <span className={selected ? styles.nameSelected : styles.name}>{row.name}</span>
            <span className={styles.space} />
            {row.changed && <img src={dotChanged} width={6} height={6} alt="Changed" />}
          </button>
        )
      })}
    </div>
  )
}
