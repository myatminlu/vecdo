import { execFile } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { type FileChange, type Params, type Project, RequestError, type Workspace } from '@vecdo/protocol'
import { type Backups, currentTree } from './backups.ts'
import type { Store } from './store.ts'

const exec = promisify(execFile)

const SLUG_LENGTH = 24
const MAX_PATCH = 400_000

async function git(cwd: string, ...args: string[]): Promise<string> {
  try {
    return (await exec('git', ['-C', cwd, ...args])).stdout.trim()
  } catch (error) {
    throw new RequestError('invalid', (error as { stderr?: string }).stderr?.trim() || String(error))
  }
}

/** Projects and the worktrees made from them. */
export class Workspaces {
  readonly #store: Store
  readonly #root: string
  readonly #backups: Backups
  readonly #queue = new Map<string, Promise<unknown>>()

  constructor(store: Store, backups: Backups, root: string) {
    this.#store = store
    this.#backups = backups
    this.#root = root
  }

  async addProject({ id, path }: Params<'project.add'>): Promise<Project> {
    if (!existsSync(path)) throw new RequestError('not_found', `No folder ${path}`)
    const top = realpathSync(await git(path, 'rev-parse', '--show-toplevel'))
    await git(top, 'rev-parse', '--verify', 'HEAD') // a branch cannot start from a repository without commits
    return this.#store.addProject({ id, name: basename(top), path: top })
  }

  create(params: Params<'workspace.create'>): Promise<Workspace> {
    return this.#alone(params.projectId, () => this.#create(params))
  }

  /** The commit a workspace is on. */
  head(workspaceId: string): Promise<string> {
    return git(this.#store.getWorkspace(workspaceId).path, 'rev-parse', 'HEAD')
  }

  /** Keeps what the workspace looks like before a turn. Returns the tree of its files. */
  save(workspaceId: string, turnId: string): Promise<string> {
    const workspace = this.#store.getWorkspace(workspaceId)
    const project = this.#store.getProject(workspace.projectId)
    return this.#alone(project.id, () => this.#backups.save(project, workspace, turnId))
  }

  /** The files of the workspace as a git tree, also those that are not committed. The same files give the same tree. */
  tree(workspaceId: string): Promise<string> {
    const workspace = this.#store.getWorkspace(workspaceId)
    const index = join(this.#root, `.${workspace.id}.index`)
    return this.#alone(workspace.projectId, () => currentTree(workspace.path, index))
  }

  /** Goes back to what it looked like before the turn. The current state is kept as well. */
  undo(workspaceId: string, turnId: string): Promise<void> {
    const workspace = this.#store.getWorkspace(workspaceId)
    const project = this.#store.getProject(workspace.projectId)
    return this.#alone(project.id, async () => {
      await this.#backups.save(project, workspace, `undo-${turnId}`)
      await this.#backups.restore(project, workspace, turnId)
    })
  }

  /** The files that differ between two trees of the workspace. */
  async changedBetween(workspaceId: string, from: string, to: string): Promise<string[]> {
    const { path } = this.#store.getWorkspace(workspaceId)
    const names = await git(path, 'diff', '--name-only', '-z', '-M', from, to)
    return names.split('\0').filter(Boolean)
  }

  /** The patch between two trees of the workspace. A very long one is cut. */
  async patchBetween(workspaceId: string, from: string, to: string, length: number) {
    const { path } = this.#store.getWorkspace(workspaceId)
    const patch = await git(path, 'diff', '-M', from, to)
    return { patch: patch.slice(0, length), isCut: patch.length > length }
  }

  /** Files that git does not know, with their paths in the workspace. */
  async untracked(workspaceId: string): Promise<string[]> {
    const { path } = this.#store.getWorkspace(workspaceId)
    const files = await git(path, 'ls-files', '--others', '--exclude-standard', '-z')
    return files.split('\0').filter(Boolean)
  }

  /** What the task has changed since it started, also what is not committed yet. */
  changes(id: string): Promise<{ base: string; files: FileChange[] }> {
    return this.#compare(id, async (path, base, tree) => {
      const [statuses, counts] = await Promise.all([
        git(path, 'diff', '--name-status', '-z', '-M', base, tree),
        git(path, 'diff', '--numstat', '-z', '-M', base, tree),
      ])
      return { base, files: changesIn(statuses, counts) }
    })
  }

  /** The changes as a patch, of one file or of all. */
  diff(id: string, file?: string): Promise<{ patch: string; isCut: boolean }> {
    return this.#compare(id, async (path, base, tree) => {
      const patch = await git(path, 'diff', '-M', base, tree, '--', ...(file ? [file] : []))
      return { patch: patch.slice(0, MAX_PATCH), isCut: patch.length > MAX_PATCH }
    })
  }

  async #compare<T>(id: string, work: (path: string, base: string, tree: string) => Promise<T>): Promise<T> {
    const workspace = this.#store.getWorkspace(id)
    const project = this.#store.getProject(workspace.projectId)
    const { path } = workspace
    // Workspaces of older versions did not keep where they started.
    const base = workspace.base ?? (await git(path, 'merge-base', 'HEAD', await git(project.path, 'rev-parse', 'HEAD')))
    return work(path, base, await this.tree(id))
  }

  /** One at a time per project, because git locks the repository. */
  #alone<T>(projectId: string, work: () => Promise<T>): Promise<T> {
    const before = this.#queue.get(projectId) ?? Promise.resolve()
    const result = before.catch(() => {}).then(work)
    this.#queue.set(projectId, result)
    return result
  }

  async #create({ id, projectId, name }: Params<'workspace.create'>): Promise<Workspace> {
    const existing = this.#store.findWorkspace(id)
    if (existing) return existing
    const project = this.#store.getProject(projectId)
    const folder = join(this.#root, slug(project.name, 'project'))
    await mkdir(folder, { recursive: true })
    const taken = new Set((await git(project.path, 'branch', '--format=%(refname:short)')).split('\n'))
    const short = slug(name, 'task')
    for (let n = 1; ; n++) {
      const unique = n === 1 ? short : `${short}-${n}`
      const branch = `vecdo/${unique}`
      const path = join(realpathSync(folder), unique)
      if (taken.has(branch) || existsSync(path)) continue
      await git(project.path, 'worktree', 'add', '--quiet', '-b', branch, path, 'HEAD')
      const base = await git(path, 'rev-parse', 'HEAD')
      return this.#store.addWorkspace({ id, projectId, name, branch, path, base })
    }
  }
}

/** A short name of whole words that is safe in paths and branches. Names in other scripts become the fallback. */
export function slug(name: string, fallback: string): string {
  const words = name.toLowerCase().match(/[a-z0-9]+/g) ?? []
  let short = words[0]?.slice(0, SLUG_LENGTH) ?? fallback
  for (const word of words.slice(1)) {
    if (short.length + 1 + word.length > SLUG_LENGTH) break
    short += `-${word}`
  }
  return short
}

/** The repository folder that holds the commits of a worktree. Agents need to write there to commit. */
export function gitCommonDir(worktree: string): string {
  try {
    const gitDir = resolve(
      worktree,
      readFileSync(join(worktree, '.git'), 'utf8')
        .replace(/^gitdir: /, '')
        .trim(),
    )
    return realpathSync(resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim()))
  } catch (error) {
    throw new RequestError('not_found', `The project of ${worktree} was moved or deleted (${(error as Error).message})`)
  }
}

const STATUSES: Record<string, FileChange['status']> = { A: 'added', D: 'deleted', R: 'renamed', C: 'added' }

/** Reads what `git diff --name-status -z` and `--numstat -z` print. */
export function changesIn(statuses: string, counts: string): FileChange[] {
  const lines = new Map<string, { added: number | null; removed: number | null }>()
  const words = counts.split('\0')
  for (let n = 0; n < words.length; n++) {
    const [, added = '', removed = '', path = ''] = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(words[n] ?? '') ?? []
    if (!added) continue
    // A renamed file comes with both paths after it.
    if (!path) n += 2
    const name = path || words[n] || ''
    const count = (value: string) => (value === '-' ? null : Number(value))
    lines.set(name, { added: count(added), removed: count(removed) })
  }
  const changes: FileChange[] = []
  const fields = statuses.split('\0')
  for (let n = 0; n < fields.length - 1; n++) {
    const letter = fields[n]?.[0] ?? ''
    const isRename = letter === 'R' || letter === 'C'
    const from = isRename ? (fields[++n] ?? null) : null
    const path = fields[++n] ?? ''
    const status = STATUSES[letter] ?? 'modified'
    changes.push({
      path,
      status,
      from: letter === 'R' ? from : null,
      ...(lines.get(path) ?? { added: null, removed: null }),
    })
  }
  return changes
}
