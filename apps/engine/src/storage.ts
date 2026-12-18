import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { lstat, readdir, statfs } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { Chat, FinishedTask, ProjectStorage, Storage, StorageClean, TaskStorage, Workspace } from '@vecdo/protocol'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { isWindows, systemProgram } from './platform.ts'
import { execFile } from './processes.ts'
import type { Store } from './store.ts'
import { BUILT, type Workspaces } from './workspaces.ts'

const exec = promisify(execFile)

/** Logs older than this go with `logs`. */
const OLD_LOG_MS = 7 * 24 * 60 * 60_000
/** Tasks that nobody has used for this long are archived with `unused`. */
export const UNUSED_MS = 30 * 24 * 60 * 60_000
/** A finished task is cleaned up by itself only when nobody has used it for this long, and one that did nothing too. */
export const FINISHED_MS = 3 * 24 * 60 * 60_000
/** How deep built folders are looked for in a task, like apps/web/node_modules of a monorepo. */
const BUILT_DEPTH = 4
/** How many measurements run at once. */
const AT_ONCE = 4

/**
 * What Vecdo's own folder takes on the disk, and freeing it without losing work: what an install or a build makes again,
 * copies of the database it does not read, old logs, what deleted tasks left in the backups, and tasks nobody uses,
 * which are archived. The folders of the user's projects are never measured or touched.
 */
export class StorageOfData {
  readonly #dataDir: string
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #unusedMs: number
  readonly #finishedMs: number
  readonly #terminalRuns: (workspaceId: string) => Promise<boolean>
  #cleaning = false

  /**
   * `unusedMs`: after how long nobody has used a task it counts as unused, and `finishedMs`: a finished one is cleaned up
   * by itself. Shorter in tests. `terminalRuns`: whether a program runs in a terminal of the task.
   */
  constructor(
    dataDir: string,
    store: Store,
    workspaces: Workspaces,
    {
      unusedMs = UNUSED_MS,
      finishedMs = FINISHED_MS,
      terminalRuns = async () => false,
    }: { unusedMs?: number; finishedMs?: number; terminalRuns?: (workspaceId: string) => Promise<boolean> } = {},
  ) {
    this.#dataDir = resolve(dataDir)
    this.#store = store
    this.#workspaces = workspaces
    this.#unusedMs = unusedMs
    this.#finishedMs = finishedMs
    this.#terminalRuns = terminalRuns
  }

  async measure(): Promise<Storage> {
    const chats = this.#store.listChats()
    const projects: ProjectStorage[] = []
    for (const project of this.#store.listProjects()) {
      const live = this.#store.listWorkspaces(project.id).filter(({ archivedAt }) => archivedAt === null)
      const tasks = await inTurns(live, (workspace) => this.#task(workspace, chats))
      const [backups, history] = await Promise.all([
        sizeOf(join(this.#dataDir, 'backups', `${project.id}.git`)),
        sizeOf(join(this.#dataDir, 'folders', `${project.id}.git`)),
      ])
      projects.push({ projectId: project.id, tasks: tasks.toSorted((a, b) => b.bytes - a.bytes), backups, history })
    }
    const copies = this.#copies()
    const [bytes, attachments, database, copied, logs, kept] = await Promise.all([
      sizeOf(this.#dataDir),
      sizeOf(join(this.#dataDir, 'attachments')),
      sizesOf(['data.db', 'data.db-wal', 'data.db-shm'].map((name) => join(this.#dataDir, name))),
      sizesOf(copies),
      sizeOf(join(this.#dataDir, 'logs')),
      // What was kept of what commands took away, for Undo (`Backups.keep`).
      sizeOf(join(this.#dataDir, 'backups', 'kept')),
    ])
    const oldLogs = this.#oldLogs().reduce(
      (sum, file) => sum + (statSync(file, { throwIfNoEntry: false })?.size ?? 0),
      0,
    )
    const known =
      projects.reduce(
        (sum, { tasks, backups, history }) =>
          sum + backups + history + tasks.reduce((all, { bytes }) => all + bytes, 0),
        0,
      ) +
      attachments +
      database +
      copied +
      logs +
      kept
    const space = await statfs(this.#dataDir).catch(() => null)
    return {
      ...{ folder: this.#dataDir, bytes, free: space ? space.bavail * space.bsize : null, projects },
      ...{ attachments, database, copies: copied, logs, oldLogs, kept, other: Math.max(0, bytes - known) },
      measuredAt: Date.now(),
    }
  }

  /** Frees what `what` says, see `storage.clean`. Returns how many bytes it freed. */
  async clean(what: StorageClean, workspaceIds?: string[]): Promise<number> {
    if (what === 'copies') return this.#remove(this.#copies())
    if (what === 'logs') return this.#remove(this.#oldLogs())
    if (what === 'backups') return this.#compact()
    const chats = this.#store.listChats()
    const chosen = this.#store
      .listWorkspaces()
      .filter(({ id, archivedAt }) => archivedAt === null && (!workspaceIds || workspaceIds.includes(id)))
      .filter((workspace) => !isBusy(workspace, chats))
    if (what === 'unused') {
      let freed = 0
      for (const workspace of chosen.filter((task) => isUnused(task, chats, this.#unusedMs))) {
        const before = await sizesOf(this.#foldersOf(workspace))
        // A task that started working in between stays as it is.
        const archived = await this.#workspaces.archive(workspace.id).catch(() => null)
        if (archived) freed += before
      }
      return freed
    }
    let freed = 0
    for (const workspace of chosen) {
      for (const folder of this.#foldersOf(workspace)) {
        const built = await builtIn(folder)
        freed += await sizesOf(built)
        for (const path of built)
          if (isInside(this.#workspacesRoot(), path)) rmSync(path, { recursive: true, force: true })
      }
    }
    return freed
  }

  /**
   * The tasks that could be cleaned up, see `storage.finished`. `fetch` asks the servers what was merged, and `sizes`
   * measures. Both take time, and `quick` does neither.
   */
  async finished(
    projectId?: string,
    {
      quick = false,
      fetch = !quick,
      sizes = !quick,
    }: { quick?: boolean | undefined; fetch?: boolean; sizes?: boolean } = {},
  ): Promise<{ tasks: FinishedTask[]; working: number }> {
    const projects = this.#store
      .listProjects()
      .filter(({ id, computer }) => !computer && (!projectId || id === projectId))
    const ids = new Set(projects.map(({ id }) => id))
    const chats = this.#store.listChats()
    const live = this.#store
      .listWorkspaces()
      .filter((task) => ids.has(task.projectId) && task.archivedAt === null && task.automationId === null)
    const idle = live.filter((workspace) => !isBusy(workspace, chats))
    // What was merged on the server may not be known here yet. Without it, like offline, a task only looks less finished.
    const asked = projects.filter(({ id, git }) => git && idle.some((task) => task.projectId === id))
    if (fetch) await inTurns(asked, ({ id }) => this.#workspaces.fetchBranches(id).catch(() => null))
    const tasks = await inTurns(idle, async (workspace): Promise<FinishedTask> => {
      const [left, terminal, bytes] = await Promise.all([
        this.#workspaces.leftIn(workspace.id).catch(() => null),
        this.#terminalRuns(workspace.id),
        sizes ? sizesOf(this.#foldersOf(workspace)) : 0,
      ])
      const own = chats.filter(({ workspaceId }) => workspaceId === workspace.id)
      const leads = live.filter(({ leadChatId }) => own.some(({ id }) => id === leadChatId)).length
      const cutOff = own.some(({ status }) => status === 'failed' || status === 'interrupted')
      const usedAt = Math.max(lastUse(workspace, chats), this.#madeAt(workspace))
      const { read = false, ...found } = left ?? { changed: false, commits: 0, files: 0, onlyHere: [] }
      const nothingLeft = read && found.commits === 0 && found.files === 0 && found.onlyHere.length === 0
      // One that did nothing may be about to begin, like a task that was only made.
      const begun = found.changed || Date.now() - usedAt >= this.#finishedMs
      const finished = nothingLeft && begun && !terminal && !cutOff && leads === 0
      return { workspaceId: workspace.id, bytes, finished, ...found, terminal, cutOff, leads, unknown: !read, usedAt }
    })
    const order = (a: FinishedTask, b: FinishedTask) => Number(b.finished) - Number(a.finished) || b.bytes - a.bytes
    return { tasks: tasks.toSorted(order), working: live.length - idle.length }
  }

  /**
   * Archives the finished tasks that nobody has used for a while, when the user turned that on. One at a time, and each
   * is looked at again when its turn comes, because work may have begun in it meanwhile. Returns which.
   */
  async cleanFinished(): Promise<string[]> {
    if (this.#cleaning || this.#store.getSettings().cleanUpFinished !== true) return []
    this.#cleaning = true
    const cleaned: string[] = []
    try {
      const { tasks } = await this.finished(undefined, { sizes: false })
      for (const { workspaceId } of tasks.filter((task) => this.#goesByItself(task))) {
        if (this.#store.getSettings().cleanUpFinished !== true) break
        // Gone, or a program holds its folder: it stays as it is until the next time.
        const left = await this.#workspaces.leftIn(workspaceId).catch(() => null)
        if (!left?.read || left.commits > 0 || left.files > 0 || left.onlyHere.length > 0) continue
        if (await this.#terminalRuns(workspaceId)) continue
        if (await this.#workspaces.archive(workspaceId).catch(() => null)) cleaned.push(workspaceId)
      }
    } finally {
      this.#cleaning = false
    }
    return cleaned
  }

  #goesByItself({ finished, usedAt }: FinishedTask): boolean {
    return finished && Date.now() - usedAt >= this.#finishedMs
  }

  /** When the folder of a task was made: later than its last turn when the user restored it, so that it stays then. */
  #madeAt({ path }: Workspace): number {
    return Math.round(statSync(join(path, '.git'), { throwIfNoEntry: false })?.mtimeMs ?? 0)
  }

  async #task(workspace: Workspace, chats: Chat[]): Promise<TaskStorage> {
    const folders = this.#foldersOf(workspace)
    const [bytes, built] = await Promise.all([
      sizesOf(folders),
      Promise.all(folders.map(async (folder) => sizesOf(await builtIn(folder)))).then((all) =>
        all.reduce((sum, size) => sum + size, 0),
      ),
    ])
    return { workspaceId: workspace.id, bytes, built, busy: isBusy(workspace, chats) }
  }

  /** The folders of a task that are there: its own, and those of other repositories. */
  #foldersOf(workspace: Workspace): string[] {
    return [workspace.path, ...workspace.repositories.map(({ path }) => path)].filter((path) => existsSync(path))
  }

  #workspacesRoot(): string {
    return join(this.#dataDir, 'workspaces')
  }

  /** Copies of the database, like data.db.before-15-18, which Vecdo does not read. */
  #copies(): string[] {
    return readdirSync(this.#dataDir)
      .filter((name) => name.startsWith('data.db.'))
      .map((name) => join(this.#dataDir, name))
  }

  #oldLogs(): string[] {
    const folder = join(this.#dataDir, 'logs')
    if (!existsSync(folder)) return []
    const before = Date.now() - OLD_LOG_MS
    return readdirSync(folder)
      .map((name) => join(folder, name))
      .filter((file) => {
        const info = statSync(file, { throwIfNoEntry: false })
        return info?.isFile() === true && info.mtimeMs < before
      })
  }

  async #remove(files: string[]): Promise<number> {
    const freed = await sizesOf(files)
    for (const file of files) if (isInside(this.#dataDir, file)) rmSync(file, { force: true })
    return freed
  }

  /** What deleted tasks left in the backups and in Vecdo's histories of folders goes when git cleans up now. */
  async #compact(): Promise<number> {
    const repositories = ['backups', 'folders'].flatMap((kind) => {
      const folder = join(this.#dataDir, kind)
      if (!existsSync(folder)) return []
      return readdirSync(folder)
        .filter((name) => name.endsWith('.git'))
        .map((name) => join(folder, name))
    })
    const before = await sizesOf(repositories)
    for (const repository of repositories) {
      await Promise.resolve()
        .then(() =>
          exec(gitProgram(), [...unguardedGit(repository), 'gc', '--quiet', '--prune=now'], { env: gitEnv() }),
        )
        .catch(() => {})
    }
    return Math.max(0, before - (await sizesOf(repositories)))
  }
}

const isBusy = (workspace: Workspace, chats: Chat[]) =>
  chats.some(
    ({ workspaceId, status }) => workspaceId === workspace.id && (status === 'running' || status === 'waiting'),
  )

const lastUse = (workspace: Workspace, chats: Chat[]) =>
  Math.max(
    workspace.createdAt,
    ...chats.filter(({ workspaceId }) => workspaceId === workspace.id).map(({ updatedAt }) => updatedAt),
  )

/** Nobody has written in it for so long, 30 days unless a test says otherwise. */
const isUnused = (workspace: Workspace, chats: Chat[], after: number, now = Date.now()) =>
  now - lastUse(workspace, chats) >= after

const isInside = (parent: string, path: string) => resolve(path).startsWith(`${resolve(parent)}${sep}`)

/**
 * The folders in a folder of a task that an install or a build makes again, like node_modules, .next or dist, a few
 * folders deep. Only those that git ignores: a folder named build that the repository has is part of the code.
 */
export async function builtIn(folder: string): Promise<string[]> {
  const found: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === '.git') continue
      const path = join(dir, entry.name)
      if (BUILT.includes(entry.name)) found.push(path)
      else if (depth < BUILT_DEPTH && !entry.name.startsWith('.')) await walk(path, depth + 1)
    }
  }
  await walk(folder, 0)
  if (found.length === 0) return []
  // Exits with 1 when git ignores none of them. Git writes paths with forward slashes, also on Windows.
  const inGit = (path: string) => relative(folder, path).split(sep).join('/')
  const asked = found.map((path) => `${inGit(path)}/`)
  const { stdout } = await Promise.resolve()
    .then(() => exec(gitProgram(), [...unguardedGit(folder), 'check-ignore', '--', ...asked], { env: gitEnv() }))
    .catch((error: { stdout?: string }) => ({ stdout: error.stdout ?? '' }))
  const ignored = new Set(stdout.split('\n').map((line) => line.replace(/\/$/, '')))
  return found.filter((path) => ignored.has(inGit(path)))
}

/**
 * The size of a folder or a file on the disk, as `du` measures it, 0 when it is not there. Windows has no `du`: there the
 * sizes of the files are added up, without following links, like `du`.
 */
export async function sizeOf(path: string): Promise<number> {
  if (!existsSync(path)) return 0
  if (isWindows) return await sizeOfFiles(path)
  // du says what it could read when it cannot read everything, and exits with 1.
  const { stdout } = await exec(systemProgram('du'), ['-sk', '--', path], { maxBuffer: 1024 * 1024 }).catch(
    (error: { stdout?: string }) => ({ stdout: error.stdout ?? '' }),
  )
  const kilobytes = Number.parseInt(stdout, 10)
  return Number.isFinite(kilobytes) ? kilobytes * 1024 : 0
}

async function sizeOfFiles(path: string): Promise<number> {
  const found = await lstat(path).catch(() => null)
  if (!found || found.isSymbolicLink()) return 0
  if (!found.isDirectory()) return found.size
  const entries = await readdir(path).catch(() => [])
  let total = 0
  for (const entry of entries) total += await sizeOfFiles(join(path, entry))
  return total
}

/** The sizes of several, each measured by itself, so that a file linked from two of them counts in both. */
async function sizesOf(paths: string[]): Promise<number> {
  const all = await inTurns(paths, sizeOf)
  return all.reduce((sum, size) => sum + size, 0)
}

/** Runs `work` for each, a few at a time, in the order given. */
async function inTurns<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const at = next++
      results[at] = await work(items[at] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker))
  return results
}
