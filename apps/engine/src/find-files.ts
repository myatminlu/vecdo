import { readdir } from 'node:fs/promises'
import { posix } from 'node:path'
import { promisify } from 'node:util'
import type { FoundPath } from '@vecdo/protocol'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { isWindows } from './platform.ts'
import { execFile } from './processes.ts'
import type { Store } from './store.ts'
import type { Workspaces } from './workspaces.ts'

const exec = promisify(execFile)

/** How long the paths of a folder are kept: typing "@" and a few letters asks many times in a row. */
const KEEP_MS = 15_000
/** At most this many are found, the best first. */
export const MOST_FOUND = 50
/** A folder without git is looked through up to this many entries. */
const MOST_WALKED = 20_000
/** Folders that are never looked through in a folder without git, like those that tools fill. */
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', '__pycache__'])

/**
 * How well a path fits what the user typed, lower is better, `null` when it does not: its name is the words, starts with
 * them or has them, then the whole path has them, then it has their letters in this order.
 */
export function scoreOf(path: string, query: string): number | null {
  const lower = path.toLowerCase()
  const name = posix.basename(lower)
  if (name === query) return 0
  if (name.startsWith(query)) return 1
  if (name.includes(query)) return 2
  if (lower.includes(query)) return 3
  let at = 0
  for (const letter of query) {
    at = lower.indexOf(letter, at) + 1
    if (at === 0) return null
  }
  return 4
}

/**
 * The files of `files`, and the folders they are in, that fit what the user typed after "@", the best first, then the
 * shortest. Without words, what is at the top, folders first.
 */
export function findPaths(files: string[], typed: string, most = MOST_FOUND): FoundPath[] {
  const folders = new Set<string>()
  for (const file of files) {
    for (let folder = posix.dirname(file); folder !== '.' && !folders.has(folder); folder = posix.dirname(folder))
      folders.add(folder)
  }
  const all: FoundPath[] = [
    ...[...folders].map((path) => ({ path, kind: 'folder' as const })),
    ...files.map((path) => ({ path, kind: 'file' as const })),
  ]
  const slashes = isWindows ? typed.replaceAll('\\', '/') : typed
  const query = slashes.trim().toLowerCase().replace(/^\.\//, '')
  if (!query) {
    const depth = (path: string) => path.split('/').length
    return all
      .toSorted((a, b) => depth(a.path) - depth(b.path) || Number(b.kind === 'folder') - Number(a.kind === 'folder'))
      .slice(0, most)
      .toSorted((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.path.localeCompare(b.path))
  }
  return all
    .flatMap((found) => {
      const score = scoreOf(found.path, query)
      return score === null ? [] : [{ found, score }]
    })
    .sort(
      (a, b) =>
        a.score - b.score || a.found.path.length - b.found.path.length || a.found.path.localeCompare(b.found.path),
    )
    .slice(0, most)
    .map(({ found }) => found)
}

/** The paths of the files in a folder without git, without hidden ones and those that tools fill. */
async function walk(root: string): Promise<string[]> {
  const files: string[] = []
  const folders = ['']
  let seen = 0
  while (folders.length > 0 && seen < MOST_WALKED) {
    const folder = folders.shift() ?? ''
    const entries = await readdir(posix.join(root, folder), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (++seen > MOST_WALKED) break
      if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue
      const path = folder ? `${folder}/${entry.name}` : entry.name
      if (entry.isDirectory()) folders.push(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  return files
}

/**
 * Files and folders for "@" in a message: of the task, as they are now, or of the folder of the project before it has a
 * task. Never what `.gitignore` leaves out of a repository.
 */
export class FileFinder {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #kept = new Map<string, { at: number; files: Promise<string[]> }>()

  constructor(store: Store, workspaces: Workspaces) {
    this.#store = store
    this.#workspaces = workspaces
  }

  async find(projectId: string, workspaceId: string | undefined, typed: string): Promise<FoundPath[]> {
    return findPaths(await this.#files(projectId, workspaceId), typed)
  }

  #files(projectId: string, workspaceId: string | undefined): Promise<string[]> {
    const key = workspaceId ?? projectId
    const kept = this.#kept.get(key)
    if (kept && Date.now() - kept.at < KEEP_MS) return kept.files
    const files = workspaceId ? this.#workspaces.paths(workspaceId) : this.#ofProject(projectId)
    this.#kept.set(key, { at: Date.now(), files })
    files.catch(() => this.#kept.delete(key))
    return files
  }

  async #ofProject(projectId: string): Promise<string[]> {
    const { path, git } = this.#store.getProject(projectId)
    if (!git) return walk(path)
    const { stdout } = await exec(
      gitProgram(),
      [...unguardedGit(path), 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { maxBuffer: 256 * 1024 * 1024, env: gitEnv() },
    )
    return [...new Set(stdout.split('\0').filter(Boolean))]
  }
}
