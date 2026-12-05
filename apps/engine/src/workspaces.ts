import { execFile } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { type FileChange, type Params, type Project, RequestError, type Result, type Workspace } from '@vecdo/protocol'
import { type Backups, currentTree, US } from './backups.ts'
import type { Store } from './store.ts'

const exec = promisify(execFile)

const SLUG_LENGTH = 24
const MAX_PATCH = 400_000
/** The branch in Vecdo's history of a folder without git that has the folder as it was each time. */
const FOLDER = 'vecdo/folder'
/** Left out of the history of a folder without git, like the packages of a project, which a task installs itself. */
const LEFT_OUT = ['node_modules/', '.venv/', 'venv/', '__pycache__/', '.next/', '.turbo/', '.cache/', '.pnpm-store/']
/** What `git diff-tree` says for a file that is not there. */
const NONE = /^0+$/

async function git(cwd: string, ...args: string[]): Promise<string> {
  try {
    return (await exec('git', ['-C', cwd, ...args])).stdout.trim()
  } catch (error) {
    throw new RequestError('invalid', (error as { stderr?: string }).stderr?.trim() || String(error))
  }
}

/**
 * Projects and the worktrees made from them. A folder without git gets a git folder of its own in Vecdo's data, which
 * keeps the folder as it was each time a task started, so that its tasks work in worktrees like those of a repository.
 */
export class Workspaces {
  readonly #store: Store
  readonly #root: string
  readonly #backups: Backups
  /** Where the histories of folders without git are, and Vecdo's own data, which is no project. */
  readonly #folders: string
  readonly #dataDir: string
  readonly #queue = new Map<string, Promise<unknown>>()

  constructor(store: Store, backups: Backups, root: string, folders: string, dataDir: string) {
    this.#store = store
    this.#backups = backups
    this.#root = root
    this.#folders = folders
    this.#dataDir = dataDir
  }

  async addProject({ id, path, create = false }: Params<'project.add'>): Promise<Project> {
    if (create) await mkdir(path, { recursive: true })
    if (!existsSync(path) || !lstatSync(realpathSync(path)).isDirectory())
      throw new RequestError('not_found', `No folder ${path}`)
    const top = await git(path, 'rev-parse', '--show-toplevel').catch(() => null)
    if (top === null) return this.#addFolder(id, realpathSync(path))
    const real = realpathSync(top)
    await git(real, 'rev-parse', '--verify', 'HEAD') // a branch cannot start from a repository without commits
    return this.#store.addProject({ id, name: basename(real), path: real, git: true })
  }

  /** A folder without git. Nothing is written into it, it never gets git by itself. */
  #addFolder(id: string, folder: string): Project {
    const known = this.#store.listProjects().find((project) => project.path === folder)
    if (known) return known
    const isInside = (parent: string, child: string) => `${child}${sep}`.startsWith(`${parent}${sep}`)
    if (folder === real(homedir()) || dirname(folder) === folder)
      throw new RequestError('invalid', `Choose the folder of the work, not ${folder} as a whole`)
    // Its history would hold Vecdo's own data, which changes all the time.
    const data = real(this.#dataDir)
    if (isInside(data, folder)) throw new RequestError('invalid', `${folder} belongs to Vecdo itself`)
    if (isInside(folder, data)) throw new RequestError('invalid', `${folder} holds the data of Vecdo`)
    return this.#store.addProject({ id, name: basename(folder), path: folder, git: false })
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
    return this.#alone(project.id, () => this.#backups.save(project, gitCommonDir(workspace.path), workspace, turnId))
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
      const source = gitCommonDir(workspace.path)
      await this.#backups.save(project, source, workspace, `undo-${turnId}`)
      await this.#backups.restore(project, source, workspace, turnId)
    })
  }

  /**
   * Puts what a task of a folder without git has changed into the folder, file by file. A file that the folder has
   * changed as well since the task started is only written when `keep` says so.
   */
  apply(id: string, keep: Record<string, 'folder' | 'task'> = {}): Promise<Result<'workspace.apply'>> {
    const workspace = this.#store.getWorkspace(id)
    const project = this.#store.getProject(workspace.projectId)
    if (project.git) {
      throw new RequestError('invalid', `${project.name} is a repository: merge the branch ${workspace.branch} instead`)
    }
    return this.#alone(project.id, async () => {
      const history = await this.#history(project)
      const now = await this.#snapshot(project, history, `Before ${workspace.name} was put into the folder`)
      const task = await currentTree(workspace.path, join(this.#root, `.${workspace.id}.index`))
      const base = workspace.base ?? now
      const inFolder = filesOf(await git(history, 'ls-tree', '-r', '-z', '--full-tree', now))
      const changed = diffOf(await git(history, 'diff-tree', '-r', '-z', '--no-renames', base, task))
      const conflicts: string[] = []
      const take: typeof changed = []
      for (const change of changed) {
        const folder = inFolder.get(change.path)?.sha ?? null
        if (folder === change.sha) continue // the folder has it like this already
        if (keep[change.path] === 'folder') continue
        if (folder === change.before || keep[change.path] === 'task') take.push(change)
        else conflicts.push(change.path)
      }
      if (conflicts.length > 0) return { written: [], removed: [], conflicts }
      const written: string[] = []
      const removed: string[] = []
      for (const { path, sha, mode } of take) {
        const file = resolve(project.path, path)
        if (!file.startsWith(`${project.path}${sep}`)) continue
        rmSync(file, { force: true })
        if (sha === null) {
          removed.push(path)
          continue
        }
        await mkdir(dirname(file), { recursive: true })
        const content = await blob(history, sha)
        if (mode === '120000') symlinkSync(content.toString(), file)
        else {
          writeFileSync(file, content)
          chmodSync(file, mode === '100755' ? 0o755 : 0o644)
        }
        written.push(path)
      }
      if (take.length > 0) await this.#snapshot(project, history, `${workspace.name} was put into the folder`)
      return { written, removed, conflicts: [] }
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
    // A folder without git starts as it is now.
    const history = project.git ? null : await this.#history(project)
    const source = history ?? project.path
    const start = history ? await this.#snapshot(project, history, `Before ${name}`) : 'HEAD'
    const folder = join(this.#root, slug(project.name, 'project'))
    await mkdir(folder, { recursive: true })
    const taken = new Set((await git(source, 'branch', '--format=%(refname:short)')).split('\n'))
    const short = slug(name, 'task')
    for (let n = 1; ; n++) {
      const unique = n === 1 ? short : `${short}-${n}`
      const branch = `vecdo/${unique}`
      const path = join(realpathSync(folder), unique)
      if (taken.has(branch) || existsSync(path)) continue
      await git(source, 'worktree', 'add', '--quiet', '-b', branch, path, start)
      const base = await git(path, 'rev-parse', 'HEAD')
      return this.#store.addWorkspace({ id, projectId, name, branch, path, base })
    }
  }

  /** Vecdo's git folder for a folder without git, made the first time. Nothing in it is ever forgotten. */
  async #history(project: Project): Promise<string> {
    const history = join(this.#folders, `${project.id}.git`)
    if (existsSync(history)) return history
    await mkdir(this.#folders, { recursive: true, mode: 0o700 })
    const unfinished = `${history}.new`
    rmSync(unfinished, { recursive: true, force: true })
    await exec('git', ['init', '--quiet', '--bare', unfinished])
    const settings: [string, string][] = [
      ['core.logAllRefUpdates', 'always'],
      ['gc.reflogExpire', 'never'],
      ['gc.reflogExpireUnreachable', 'never'],
    ]
    for (const [key, value] of settings) await git(unfinished, 'config', key, value)
    writeFileSync(join(unfinished, 'info', 'exclude'), `${LEFT_OUT.join('\n')}\n`)
    renameSync(unfinished, history)
    return history
  }

  /** Keeps the folder as it is now, when it has changed since the last time. Returns that commit. */
  async #snapshot(project: Project, history: string, message: string): Promise<string> {
    // An index of its own, so that only changed files are read again.
    const env = { ...process.env, ...US, GIT_DIR: history, GIT_WORK_TREE: project.path }
    const own = { ...env, GIT_INDEX_FILE: join(history, 'folder.index') }
    const run = async (args: string[], withIndex = false) =>
      (await exec('git', args, { cwd: project.path, env: withIndex ? own : env })).stdout.trim()
    await run(['add', '--all'], true)
    const tree = await run(['write-tree'], true)
    const last = await run(['rev-parse', '--verify', '--quiet', `refs/heads/${FOLDER}`]).catch(() => null)
    if (last && (await run(['rev-parse', `${last}^{tree}`])) === tree) return last
    const commit = await run(['commit-tree', tree, ...(last ? ['-p', last] : []), '-m', message])
    await run(['update-ref', `refs/heads/${FOLDER}`, commit, ...(last ? [last] : [])])
    return commit
  }
}

/** The files of a tree, from `git ls-tree -r -z`. */
function filesOf(listing: string): Map<string, { mode: string; sha: string }> {
  const files = new Map<string, { mode: string; sha: string }>()
  for (const entry of listing.split('\0')) {
    const [, mode = '', sha = '', path = ''] = /^(\d+) \w+ (\w+)\t(.*)$/s.exec(entry) ?? []
    if (path) files.set(path, { mode, sha })
  }
  return files
}

/** The files that differ between two trees, from `git diff-tree -r -z --no-renames`. `null`: it is not there. */
function diffOf(raw: string): { path: string; mode: string; before: string | null; sha: string | null }[] {
  const words = raw.split('\0')
  const changes = []
  for (let n = 0; n < words.length - 1; n += 2) {
    const [, , mode = '', before = '', sha = ''] = /^:(\d+) (\d+) (\w+) (\w+) /.exec(words[n] ?? '') ?? []
    const path = words[n + 1] ?? ''
    if (!path) continue
    changes.push({ path, mode, before: NONE.test(before) ? null : before, sha: NONE.test(sha) ? null : sha })
  }
  return changes
}

/** The content of a file in a git folder, as it is, also when it is not text. */
async function blob(gitDir: string, sha: string): Promise<Buffer> {
  const { stdout } = await exec('git', ['-C', gitDir, 'cat-file', 'blob', sha], {
    encoding: 'buffer',
    maxBuffer: 1024 * 1024 * 1024,
  })
  return stdout
}

function real(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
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
