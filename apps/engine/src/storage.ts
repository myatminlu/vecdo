import { execFile } from 'node:child_process'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { lstat, readdir, statfs } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { CacheKind, Chat, ProjectStorage, Storage, StorageClean, TaskStorage, Workspace } from '@vecdo/protocol'
import { UNGUARDED_GIT } from './guard.ts'
import { cleanCaches, cleanDocker, measureCaches, measureDocker } from './outside-storage.ts'
import { isWindows } from './platform.ts'
import type { Store } from './store.ts'
import { BUILT, type Workspaces } from './workspaces.ts'

const exec = promisify(execFile)

/** Logs older than this go with `logs`. */
const OLD_LOG_MS = 7 * 24 * 60 * 60_000
/** Tasks that nobody has used for this long are archived with `unused`. */
export const UNUSED_MS = 30 * 24 * 60 * 60_000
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
  readonly #outside: OutsideStorage | null

  /**
   * `unusedMs`: after how long nobody has used a task it counts as unused. Shorter in tests. `outside`: what agents left
   * outside Vecdo's folder is measured and cleaned too, Docker and the caches of tools. Only for the engine of the user,
   * never in tests, which must not touch the caches of this computer.
   */
  constructor(
    dataDir: string,
    store: Store,
    workspaces: Workspaces,
    { unusedMs = UNUSED_MS, outside = null }: { unusedMs?: number | undefined; outside?: OutsideStorage | null } = {},
  ) {
    this.#dataDir = resolve(dataDir)
    this.#store = store
    this.#workspaces = workspaces
    this.#unusedMs = unusedMs
    this.#outside = outside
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
    const [bytes, attachments, database, copied, logs] = await Promise.all([
      sizeOf(this.#dataDir),
      sizeOf(join(this.#dataDir, 'attachments')),
      sizesOf(['data.db', 'data.db-wal', 'data.db-shm'].map((name) => join(this.#dataDir, name))),
      sizesOf(copies),
      sizeOf(join(this.#dataDir, 'logs')),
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
      logs
    const space = await statfs(this.#dataDir).catch(() => null)
    const outside = this.#outside
    const [docker, caches] = await Promise.all([
      outside ? measureDocker(this.#store.listWorkspaces(), outside.docker()) : null,
      outside?.caches ? measureCaches(sizeOf) : [],
    ])
    return {
      ...{ folder: this.#dataDir, bytes, free: space ? space.bavail * space.bsize : null, projects },
      ...{ attachments, database, copies: copied, logs, oldLogs, other: Math.max(0, bytes - known) },
      ...{ docker, caches },
      measuredAt: Date.now(),
    }
  }

  /** Frees what `what` says, see `storage.clean`. Returns how many bytes it freed. */
  async clean(what: StorageClean, workspaceIds?: string[], caches?: CacheKind[]): Promise<number> {
    if (what === 'copies') return this.#remove(this.#copies())
    if (what === 'logs') return this.#remove(this.#oldLogs())
    if (what === 'backups') return this.#compact()
    const outside = this.#outside
    if (what === 'docker' || what === 'volumes') {
      if (!outside) return 0
      // Volumes are data: only those of the tasks named, never all at once.
      if (what === 'volumes' && !workspaceIds) return 0
      const all = this.#store.listWorkspaces()
      return cleanDocker(all, { volumes: what === 'volumes', workspaceIds }, outside.docker())
    }
    if (what === 'caches') {
      if (!outside?.caches) return 0
      const { freed, failed } = await cleanCaches(caches, sizeOf)
      // Like pnpm that is not on the PATH of the engine: the user hears why, instead of nothing freed.
      if (failed.length > 0 && freed === 0) throw new Error(`Not cleaned: ${failed.join('; ')}`)
      return freed
    }
    if (what === 'safe') {
      // All that loses no work, one after the other: never volumes, and of the caches only those that come back.
      let freed = 0
      for (const part of ['built', 'copies', 'logs', 'backups', 'docker', 'caches'] as const) {
        freed += await this.clean(part).catch(() => 0)
      }
      return freed
    }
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
      await exec('git', [...UNGUARDED_GIT, '-C', repository, 'gc', '--quiet', '--prune=now']).catch(() => {})
    }
    return Math.max(0, before - (await sizesOf(repositories)))
  }
}

/** Where Docker listens, and whether the caches of tools count. */
export interface OutsideStorage {
  docker: () => string | null
  caches: boolean
}

const isBusy = (workspace: Workspace, chats: Chat[]) =>
  chats.some(
    ({ workspaceId, status }) => workspaceId === workspace.id && (status === 'running' || status === 'waiting'),
  )

/** Nobody has written in it for so long, 30 days unless a test says otherwise. */
const isUnused = (workspace: Workspace, chats: Chat[], after: number, now = Date.now()) => {
  const own = chats.filter(({ workspaceId }) => workspaceId === workspace.id)
  const last = Math.max(workspace.createdAt, ...own.map(({ updatedAt }) => updatedAt))
  return now - last >= after
}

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
  const { stdout } = await exec('git', [...UNGUARDED_GIT, '-C', folder, 'check-ignore', '--', ...asked]).catch(
    (error: { stdout?: string }) => ({ stdout: error.stdout ?? '' }),
  )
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
  const { stdout } = await exec('du', ['-sk', '--', path], { maxBuffer: 1024 * 1024 }).catch(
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
