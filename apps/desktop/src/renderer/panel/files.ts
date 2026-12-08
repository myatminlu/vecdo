import type { ArtifactKind, FileEntry } from '@vecdo/protocol'

// The file tree of the tool panel, without React, so that tests can check it.

/** The folders of a task read so far: the path of each, `''` for the top, and what is in it. */
export type Listing = ReadonlyMap<string, readonly FileEntry[]>

/** Panel / Tree row. A folder whose only entry is a folder shows with it on one row, like "account/orders/[id]". */
export interface TreeRow {
  /** The file, or the last folder of the row, whose entries come under it. */
  path: string
  /** The first folder of the row. The row is open while `open` has it. */
  head: string
  name: string
  kind: 'file' | 'folder'
  depth: number
  open: boolean
  changed: boolean
}

const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name)

/** The folders of one row: `head`, and the only folder in it, as long as each has only that one and it has been read. */
export function folderChain(listing: Listing, head: string): string[] {
  const chain = [head]
  let last = head
  for (;;) {
    const entries = listing.get(last)
    const only = entries?.length === 1 ? entries[0] : undefined
    if (only?.kind !== 'folder') return chain
    last = join(last, only.name)
    chain.push(last)
  }
}

/** The rows of the tree, top first, with what is in the open folders under them. */
export function treeRows(listing: Listing, open: ReadonlySet<string>, folder = '', depth = 0): TreeRow[] {
  return (listing.get(folder) ?? []).flatMap((entry): TreeRow[] => {
    const head = join(folder, entry.name)
    const { changed } = entry
    if (entry.kind === 'file')
      return [{ path: head, head, name: entry.name, kind: 'file', depth, open: false, changed }]
    const path = folderChain(listing, head).at(-1) ?? head
    const name = folder ? path.slice(folder.length + 1) : path
    const row: TreeRow = { path, head, name, kind: 'folder', depth, open: open.has(head), changed }
    return row.open ? [row, ...treeRows(listing, open, path, depth + 1)] : [row]
  })
}

/** The folders that the tree shows open, or at the top, but that have not been read yet. */
export function unread(listing: Listing, open: ReadonlySet<string>): string[] {
  if (!listing.has('')) return ['']
  return treeRows(listing, open).flatMap((row) => (row.open && !listing.has(row.path) ? [row.path] : []))
}

/** A file of a task: of its own folder, or of its folder of another repository of the project. */
export interface TaskFile {
  /** `null` for the task's own folder. */
  repository: string | null
  path: string
  /** A page that an agent showed, opened beside the chat like a file. Its path is `artifact:` and its name. */
  artifact?: { name: string; title: string; kind: ArtifactKind }
}

/** The tab of a page that an agent showed. */
export const artifactTab = (artifact: { name: string; title: string; kind: ArtifactKind }): TaskFile => ({
  repository: null,
  path: `artifact:${artifact.name}`,
  artifact,
})

/** Whether two files of a task are the same one. */
export const isSameFile = (a: TaskFile | null, b: TaskFile | null) =>
  a !== null && b !== null && a.repository === b.repository && a.path === b.path

/** A key for React that differs for files of the same path in different repositories. */
export const fileKey = ({ repository, path }: TaskFile) => (repository ? `${repository}\n${path}` : path)

/** The last part of a path, like the name of a repository. */
export const lastName = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path

/** A folder of a task, for the tool panel: its own first, then those of other repositories, each with its name. */
export interface TaskFolder {
  repository: string | null
  name: string
}

/** The folders of a task: its own, named like its project, then those of the other repositories it may change. */
export const foldersOf = (projectName: string, repositories: readonly { repository: string }[]): TaskFolder[] => [
  { repository: null, name: projectName },
  ...repositories.map(({ repository }) => ({ repository, name: lastName(repository) })),
]
