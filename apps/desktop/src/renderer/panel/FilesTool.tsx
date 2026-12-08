import type { FileEntry } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import dotChanged from '../assets/dot-changed.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconChevronRight from '../assets/icon-chevron-right.svg'
import iconCopy from '../assets/icon-copy.svg'
import iconFile from '../assets/icon-file.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconRepository from '../assets/icon-repository.svg'
import type { MenuRow } from '../parts/Menu.tsx'
import { Icon } from '../parts/parts.tsx'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import type { EngineState } from '../state/engine-state.ts'
import { REVEAL_LABEL, useOnDisk } from '../task/places.tsx'
import styles from './FilesTool.module.css'
import { isSameFile, type TaskFile, type TaskFolder, treeRows, unread } from './files.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Indent a level by adding 16 to the left padding, as Panel / Tree row says. */
const INDENT_PX = 16

/**
 * Tool=Files of Panel: the files of the task as a tree, without what `.gitignore` leaves out. A dot marks a file the
 * task changed, and the folders above it. A click on a folder opens it, and on a file shows it as a tab next to Chat. A
 * task that changes other repositories too shows one folder at a time, with a row of their names above.
 */
export function FilesTool({
  state,
  workspaceId,
  folders,
  version,
  opened,
  onOpen,
  revealed = null,
}: {
  state: EngineState
  workspaceId: string
  /** The folders of the task: its own first, then those of other repositories. */
  folders: TaskFolder[]
  /** Goes up when the task may have changed something, so that the open folders are read again. */
  version: number
  /** The file shown next to Chat. */
  opened: TaskFile | null
  onOpen: (file: TaskFile) => void
  /** A folder to show open and lit, like one a command of the agent worked in. */
  revealed?: Revealed | null
}) {
  const [chosen, setChosen] = useState<string | null>(null)
  // A folder of another repository shows that repository's files.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time a folder is to be shown, also the same again
  useEffect(() => {
    if (revealed) setChosen(revealed.repository)
  }, [revealed?.at])
  // One that the task no longer has shows its own folder.
  const repository = folders.some((folder) => folder.repository === chosen) ? chosen : null
  return (
    <>
      {folders.length > 1 && (
        <div className={styles.folders} role="tablist" aria-label="Folders of the task">
          {folders.map((folder) => (
            <button
              key={folder.repository ?? ''}
              type="button"
              role="tab"
              aria-selected={folder.repository === repository}
              className={folder.repository === repository ? styles.folderShown : styles.folder}
              title={folder.repository ?? undefined}
              onClick={() => setChosen(folder.repository)}
            >
              <Icon src={iconRepository} size={14} />
              <span className={styles.folderName}>{folder.name}</span>
            </button>
          ))}
        </div>
      )}
      <FileTree
        key={repository ?? ''}
        {...{ state, workspaceId, repository, version, opened, onOpen }}
        revealed={revealed?.repository === repository ? revealed : null}
      />
    </>
  )
}

/** A folder to show among the files: its repository, its path, and when it was asked, to show it again. */
interface Revealed {
  repository: string | null
  path: string
  at: number
}

/** The files of one folder of the task. */
function FileTree({
  state,
  workspaceId,
  repository,
  version,
  opened,
  onOpen,
  revealed,
}: {
  state: EngineState
  workspaceId: string
  repository: string | null
  version: number
  opened: TaskFile | null
  onOpen: (file: TaskFile) => void
  revealed: Revealed | null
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
    const where = { id: workspaceId, ...(repository ? { repository } : {}) }
    state.client.request('workspace.files', path ? { ...where, path } : where).then(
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

  const onDisk = useOnDisk()
  const rowMenu = useRowMenu()
  // A folder to show opens with the folders above it, is lit for a moment, and comes into view.
  const [lit, setLit] = useState<string | null>(null)
  const litRow = useRef<HTMLButtonElement | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time a folder is to be shown, also the same again
  useEffect(() => {
    if (!revealed) return
    const parts = revealed.path.split('/')
    setOpen((before) => new Set([...before, ...parts.map((_, n) => parts.slice(0, n + 1).join('/'))]))
    setLit(revealed.path)
    const timer = setTimeout(() => setLit(null), 2600)
    return () => clearTimeout(timer)
  }, [revealed?.at])

  const toggle = (head: string) =>
    setOpen((before) => {
      const after = new Set(before)
      if (!after.delete(head)) after.add(head)
      return after
    })

  const rows = treeRows(listing, open)
  // The deepest folder shown on the way to it, while the folders below are still read.
  const shownLit = lit
    ? rows.filter((row) => row.kind === 'folder' && (lit === row.path || lit.startsWith(`${row.path}/`))).at(-1)
    : undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: a deeper row may come once its folder is read
  useEffect(() => {
    litRow.current?.scrollIntoView({ block: 'nearest' })
  }, [shownLit?.path])

  return (
    <div className={styles.tool}>
      {problem && <p className={styles.problem}>{problem}</p>}
      {!listing.has('') && !problem && <p className={styles.quiet}>Reading the files…</p>}
      {listing.get('')?.length === 0 && <p className={styles.quiet}>No files yet</p>}
      {rows.map((row) => {
        const selected = row.kind === 'file' && isSameFile({ repository, path: row.path }, opened)
        const isLit = row === shownLit
        const open = () => onOpen({ repository, path: row.path })
        const diskRows: MenuRow[] = onDisk
          ? [
              {
                key: 'reveal',
                icon: iconFolderOpen,
                name: REVEAL_LABEL,
                onPick: () => onDisk.reveal(repository, row.path),
              },
              { key: 'copy', icon: iconCopy, name: 'Copy path', onPick: () => onDisk.copyPath(repository, row.path) },
            ]
          : []
        return (
          <div key={row.head} className={styles.rowLine}>
            <button
              ref={isLit ? litRow : undefined}
              type="button"
              className={isLit ? styles.rowLit : selected ? styles.rowSelected : styles.row}
              style={{ paddingLeft: 8 + row.depth * INDENT_PX }}
              title={row.path}
              aria-expanded={row.kind === 'folder' ? row.open : undefined}
              onClick={() => (row.kind === 'folder' ? toggle(row.head) : open())}
              onContextMenu={(event) => {
                event.preventDefault()
                const rows: MenuRow[] =
                  row.kind === 'file'
                    ? [{ key: 'open', icon: iconFile, name: 'Open', onPick: open }, ...diskRows]
                    : diskRows
                if (rows.length > 0) rowMenu.open(row.head, rows, event.currentTarget)
              }}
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
            {onDisk && (
              <button
                type="button"
                className={styles.reveal}
                title={REVEAL_LABEL}
                aria-label={`${REVEAL_LABEL}: ${row.path}`}
                onClick={() => onDisk.reveal(repository, row.path)}
              >
                <Icon src={iconFolderOpen} size={14} />
              </button>
            )}
          </div>
        )
      })}
      {rowMenu.menu}
    </div>
  )
}
