import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { lstat, readdir, statfs } from 'node:fs/promises'
import { basename, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import {
  type Chat,
  type FinishedTask,
  lossText,
  type ProjectStorage,
  type Result,
  type Storage,
  type StorageClean,
  type StorageLeft,
  type TaskStorage,
  type Workspace,
} from '@vecdo/protocol'
import { doubledIn, freeDoubled } from './doubles.ts'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { removeTree } from './own-files.ts'
import { isWindows, systemProgram } from './platform.ts'
import { endingIn, execFile } from './processes.ts'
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
/** How long git may take to read one task: a big one on a busy disk, and not one that waits for something forever. */
const LOOK_MS = 2 * 60_000
/** How many tasks are read with git at once, for all who look for finished tasks together. */
const LOOKING = 6
/**
 * How long a look for finished tasks waits for the server of a project to say what was merged. Not the minute that a
 * fetch may take: one server that does not answer would hold the whole list. Its fetch goes on, for the next look.
 */
const FETCH_MS = 10_000
/** A size that was measured this recently is said again without measuring: the folders of a task that rests change little. */
const SIZE_FRESH_MS = 10 * 60_000

/**
 * What Vecdo's own folder takes on the disk, and freeing it without losing work: what an install or a build makes again,
 * copies of the database it does not read, old logs, what the backups and histories keep twice, and tasks nobody uses,
 * which are archived. The folders of the user's projects are never measured or touched.
 */
export class StorageOfData {
  readonly #dataDir: string
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #unusedMs: number
  readonly #finishedMs: number
  readonly #fetchMs: number
  readonly #terminalRuns: (workspaceId: string) => Promise<boolean>
  readonly #open: (workspaceId: string) => string | null
  readonly #removed: Removes
  readonly #lookMs: number
  #cleaning = false
  /** The freeing of what is kept twice that runs now, which another request joins. */
  #compacting: Promise<{ freed: number; left: StorageLeft[] }> | null = null
  /** The finished tasks that did not go by themselves when Vecdo last tried, each with why. */
  #stayed: { workspaceId: string; why: string }[] = []
  /** Reading tasks with git, and measuring their folders: a few at a time, however many ask at once. */
  readonly #looking = new Turns(LOOKING)
  readonly #measuring = new Turns(AT_ONCE)
  /** What the folders of a task took when they were last measured, and the measuring that runs now. */
  readonly #sizes = new Map<string, { bytes: number; at: number }>()
  readonly #sizing = new Map<string, Promise<number>>()

  /**
   * `unusedMs`: after how long nobody has used a task it counts as unused, and `finishedMs`: a finished one is cleaned up
   * by itself. `fetchMs`: how long a look for finished tasks waits for a server, and `lookMs` for git. Shorter in tests. `terminalRuns`:
   * whether a program runs in a terminal of the task. `open`: what is open in it, so that it is not done (task-states.ts).
   * `removed`: cleans up a task that may go by itself, once it was looked at as closely as for a card of Vecdo Bot
   * (`CleanUp.goes`), and says whether it went, or why not.
   */
  constructor(
    dataDir: string,
    store: Store,
    workspaces: Workspaces,
    {
      unusedMs = UNUSED_MS,
      finishedMs = FINISHED_MS,
      fetchMs = FETCH_MS,
      terminalRuns = async () => false,
      open = () => null,
      removed = async () => ({ went: false, why: null }),
      lookMs = LOOK_MS,
    }: {
      unusedMs?: number
      finishedMs?: number
      fetchMs?: number
      terminalRuns?: (workspaceId: string) => Promise<boolean>
      open?: (workspaceId: string) => string | null
      removed?: Removes
      lookMs?: number
    } = {},
  ) {
    this.#dataDir = resolve(dataDir)
    this.#store = store
    this.#workspaces = workspaces
    this.#unusedMs = unusedMs
    this.#finishedMs = finishedMs
    this.#fetchMs = fetchMs
    this.#terminalRuns = terminalRuns
    this.#open = open
    this.#removed = removed
    this.#lookMs = lookMs
  }

  async measure(): Promise<Storage> {
    const chats = this.#store.listChats()
    const projects: ProjectStorage[] = []
    for (const project of this.#store.listProjects()) {
      const live = this.#store.listWorkspaces(project.id).filter(({ archivedAt }) => archivedAt === null)
      const tasks = await inTurns(live, (workspace) => this.#task(workspace, chats))
      const own = ['backups', 'folders'].map((kind) => join(this.#dataDir, kind, `${project.id}.git`))
      const [[backups = 0, history = 0], twice] = await Promise.all([
        Promise.all(own.map(sizeOf)),
        // Git may write its packs anew while they are read. Then it is said the next time.
        Promise.all(own.map((repository) => doubledIn(repository).catch(() => ({ bytes: 0 })))),
      ])
      const doubled = twice.reduce((sum, { bytes }) => sum + bytes, 0)
      const sorted = tasks.toSorted((a, b) => b.bytes - a.bytes)
      projects.push({ projectId: project.id, tasks: sorted, backups, history, doubled })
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
      ...{ stayed: this.#stillStays(), measuredAt: Date.now() },
    }
  }

  /** Frees what `what` says, see `storage.clean`. */
  async clean(what: StorageClean, workspaceIds?: string[]): Promise<Result<'storage.clean'>> {
    if (what === 'unused') return this.#archiveUnused(workspaceIds)
    if (what !== 'backups') return { freed: await this.#clean(what, workspaceIds) }
    this.#compacting ??= this.#compact().finally(() => {
      this.#compacting = null
    })
    return this.#compacting
  }

  /** The tasks that may be cleaned, all or those of `workspaceIds`: none that works or waits. */
  #idle(chats: Chat[], workspaceIds?: string[]): Workspace[] {
    return this.#store
      .listWorkspaces()
      .filter(({ id, archivedAt }) => archivedAt === null && (!workspaceIds || workspaceIds.includes(id)))
      .filter((workspace) => !isBusy(workspace, chats))
  }

  /**
   * Archives the tasks that nobody has used for long. With many at once, what is still open in one would go out of sight
   * without a word, and so would a file that only its folder has: both stay. One that the user hid they want again.
   */
  async #archiveUnused(workspaceIds?: string[]): Promise<Result<'storage.clean'>> {
    const chats = this.#store.listChats()
    const stayed: { workspaceId: string; why: string }[] = []
    let freed = 0
    for (const task of this.#idle(chats, workspaceIds)) {
      const { id, hiddenAt } = task
      if (hiddenAt || !isUnused(task, chats, this.#unusedMs) || this.#open(id) !== null) continue
      const [loses] = await this.#workspaces.losses([id])
      const why = loses ? lossText(loses) : null
      if (why) {
        stayed.push({ workspaceId: id, why })
        continue
      }
      const before = await sizesOf(this.#foldersOf(task))
      // A task that started working in between stays as it is.
      const archived = await this.#workspaces.archive(id).catch(() => null)
      if (archived) freed += before
    }
    return { freed, stayed }
  }

  /** Returns how many bytes it freed. */
  async #clean(what: Exclude<StorageClean, 'backups' | 'unused'>, workspaceIds?: string[]): Promise<number> {
    if (what === 'copies') return this.#remove(this.#copies())
    if (what === 'logs') return this.#remove(this.#oldLogs())
    const chosen = this.#idle(this.#store.listChats(), workspaceIds)
    let freed = 0
    for (const workspace of chosen) {
      this.#sizes.delete(workspace.id)
      for (const folder of this.#foldersOf(workspace)) {
        const built = await builtIn(folder)
        freed += await sizesOf(built)
        for (const path of built) if (isInside(this.#workspacesRoot(), path)) await removeTree(path)
      }
    }
    return freed
  }

  /**
   * The tasks that could be cleaned up, see `storage.finished`. `fetch` asks the servers what was merged, and `sizes`
   * measures. Both take time, and `quick` does neither. `workspaceIds`: only these.
   *
   * Each project by itself, as the owner chose on 2026-12-19 (D1): its tasks are read once its own server has answered,
   * or has not in time, so that a slow one holds up only its own tasks. The sizes come last, when all is read, because
   * measuring keeps the disk busy.
   */
  async finished(
    projectId?: string,
    {
      quick = false,
      fetch = !quick,
      sizes = !quick,
      workspaceIds,
    }: { quick?: boolean | undefined; fetch?: boolean; sizes?: boolean; workspaceIds?: string[] | undefined } = {},
  ): Promise<{ tasks: FinishedTask[]; working: number }> {
    const projects = this.#store
      .listProjects()
      .filter(({ id, computer }) => !computer && (!projectId || id === projectId))
    const ids = new Set(projects.map(({ id }) => id))
    const mayGo = () =>
      this.#store
        .listWorkspaces()
        .filter((task) => ids.has(task.projectId) && task.archivedAt === null && task.automationId === null)
    const live = mayGo()
    const chats = this.#store.listChats()
    const idle = live.filter((workspace) => !isBusy(workspace, chats))
    const asked = workspaceIds ? idle.filter(({ id }) => workspaceIds.includes(id)) : idle
    // What was merged on the server may not be known here yet. Without it, like offline, a task only looks less finished.
    const servers = new Map<string, Promise<unknown>>()
    const serverOf = (id: string): Promise<unknown> => {
      const known = servers.get(id)
      if (known) return known
      const git = projects.some((project) => project.id === id && project.git)
      const answered = git ? this.#workspaces.fetchOrigin(id, this.#fetchMs).catch(() => false) : Promise.resolve()
      servers.set(id, answered)
      return answered
    }
    const found = await Promise.all(
      asked.map(async (workspace) => {
        if (!fetch) return this.#looking.run(() => this.#look(workspace, live, chats))
        await serverOf(workspace.projectId)
        return this.#looking.run(async () => {
          // It waited for the server: a task that began to work meanwhile is left out, like those that worked before.
          const now = this.#store.listChats(workspace.id)
          const still = mayGo()
          const same = still.find(({ id }) => id === workspace.id)
          return same && !isBusy(same, now) ? this.#look(same, still, now) : null
        })
      }),
    )
    const tasks = found.filter((task) => task !== null)
    if (sizes) {
      const measured = await this.sizes(tasks.map(({ workspaceId }) => workspaceId))
      for (const task of tasks) task.bytes = measured.find((size) => size.workspaceId === task.workspaceId)?.bytes ?? 0
    }
    const order = (a: FinishedTask, b: FinishedTask) => Number(b.finished) - Number(a.finished) || b.bytes - a.bytes
    return { tasks: tasks.toSorted(order), working: live.length - idle.length + (found.length - tasks.length) }
  }

  /** What git and the folders say about one task. Not its size, which `sizes` measures. */
  async #look(workspace: Workspace, live: Workspace[], chats: Chat[]): Promise<FinishedTask> {
    const [left, terminal] = await Promise.all([
      endingIn(this.#lookMs, () => this.#workspaces.leftIn(workspace.id)).catch(() => null),
      this.#terminalRuns(workspace.id),
    ])
    const own = chats.filter(({ workspaceId }) => workspaceId === workspace.id)
    const leads = live.filter(({ leadChatId }) => own.some(({ id }) => id === leadChatId)).length
    const cutOff = own.some(({ status }) => status === 'failed' || status === 'interrupted' || status === 'paused')
    const usedAt = Math.max(lastUse(workspace, chats), this.#madeAt(workspace))
    const { read = false, ...found } = left ?? { changed: false, commits: 0, files: 0, onlyHere: [] }
    const nothingLeft = read && found.commits === 0 && found.files === 0 && found.onlyHere.length === 0
    // One that did nothing may be about to begin, like a task that was only made.
    const begun = found.changed || Date.now() - usedAt >= this.#finishedMs
    const open = this.#open(workspace.id)
    const finished = nothingLeft && begun && !terminal && !cutOff && leads === 0 && open === null
    const is = { bytes: 0, finished, ...(open === null ? {} : { open }) }
    return { workspaceId: workspace.id, ...is, ...found, terminal, cutOff, leads, unknown: !read, usedAt }
  }

  /**
   * What the folders of these tasks take on the disk, see `storage.sizes`. One that was measured a moment ago is not
   * measured again, unless its folders were made anew since, like when it was restored.
   */
  async sizes(workspaceIds: string[]): Promise<{ workspaceId: string; bytes: number }[]> {
    const asked = this.#store
      .listWorkspaces()
      .filter(({ id, archivedAt }) => archivedAt === null && workspaceIds.includes(id))
    return Promise.all(
      asked.map(async (workspace) => ({ workspaceId: workspace.id, bytes: await this.#sizeOf(workspace, true) })),
    )
  }

  /** Measures the folders of a task, a few tasks at a time, and keeps what it found. `known`: one from a moment ago will do. */
  #sizeOf(workspace: Workspace, known = false): Promise<number> {
    const last = this.#sizes.get(workspace.id)
    if (known && last && Date.now() - last.at < SIZE_FRESH_MS && this.#madeAt(workspace) <= last.at) {
      return Promise.resolve(last.bytes)
    }
    const running = this.#sizing.get(workspace.id)
    if (running) return running
    const measuring = this.#measuring
      .run(async () => {
        const at = Date.now()
        const bytes = await sizesOf(this.#foldersOf(workspace))
        this.#sizes.set(workspace.id, { bytes, at })
        return bytes
      })
      .finally(() => this.#sizing.delete(workspace.id))
    this.#sizing.set(workspace.id, measuring)
    return measuring
  }

  /**
   * Archives the finished tasks that nobody has used for a while, when the user turned that on. One at a time, and each
   * is looked at again when its turn comes, because work may have begun in it meanwhile. Nobody looks at what goes here,
   * so whatever keeps a task from a card of Vecdo Bot keeps it here too. Returns which went.
   */
  async cleanFinished(): Promise<string[]> {
    if (this.#cleaning || this.#store.getSettings().cleanUpFinished !== true) return []
    this.#cleaning = true
    const cleaned: string[] = []
    const stayed: { workspaceId: string; why: string }[] = []
    try {
      const { tasks } = await this.finished(undefined, { sizes: false })
      for (const { workspaceId } of tasks.filter((task) => this.#goesByItself(task))) {
        if (this.#store.getSettings().cleanUpFinished !== true) break
        const workspace = this.#store.findWorkspace(workspaceId)
        // One that they hid they want again, so nobody has to hear that it stays.
        if (!workspace || workspace.hiddenAt) continue
        if (!isUnused(workspace, this.#store.listChats(workspaceId), this.#finishedMs)) continue
        // One that stays, like one whose folder a program uses, is as it was until the next time.
        const { went, why } = await this.#removed(workspaceId)
        if (went) {
          this.#store.markTidied(this.#store.getWorkspace(workspaceId))
          cleaned.push(workspaceId)
        } else if (why) stayed.push({ workspaceId, why })
      }
      this.#stayed = stayed
    } finally {
      this.#cleaning = false
    }
    return cleaned
  }

  /** What did not go by itself and is still here, for the page with the switch: else nobody would hear of it. */
  #stillStays(): { workspaceId: string; why: string }[] {
    if (this.#store.getSettings().cleanUpFinished !== true) return []
    return this.#stayed.filter(({ workspaceId }) => this.#store.findWorkspace(workspaceId)?.archivedAt === null)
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
      this.#sizeOf(workspace),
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

  /**
   * What the backups and Vecdo's histories of folders keep a second time goes, one repository after another, and nothing
   * else (`freeDoubled`): not where a task works. What is left as it was is told with why, and never only as less freed.
   */
  async #compact(): Promise<{ freed: number; left: StorageLeft[] }> {
    const projects = new Set(this.#store.listProjects().map(({ id }) => id))
    const left: StorageLeft[] = []
    let freed = 0
    for (const kind of ['folders', 'backups']) {
      const folder = join(this.#dataDir, kind)
      const names = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.git')) : []
      for (const name of names.map((file) => basename(file, '.git'))) {
        const result = await freeDoubled(join(folder, `${name}.git`), this.#workspaces.usersOf(name)).catch(
          (error): Awaited<ReturnType<typeof freeDoubled>> => {
            console.error(`What ${name} keeps twice could not be freed`, error)
            return { why: 'failed', tasks: [] }
          },
        )
        if ('freed' in result) {
          freed += result.freed
          continue
        }
        const projectId = projects.has(name) ? name : null
        // The history and the backups of a project stay for the same tasks: said once.
        if (projectId && left.some((other) => other.projectId === projectId && other.why === result.why)) continue
        left.push({ projectId, why: result.why, workspaceIds: result.tasks })
      }
    }
    return { freed, left }
  }
}

/** Cleans up a task that may go by itself, or says why it stays. */
type Removes = (workspaceId: string) => Promise<{ went: boolean; why: string | null }>

const isBusy = (workspace: Workspace, chats: Chat[]) =>
  chats.some(
    ({ workspaceId, status }) => workspaceId === workspace.id && (status === 'running' || status === 'waiting'),
  )

const lastUse = (workspace: Workspace, chats: Chat[]) =>
  Math.max(
    workspace.createdAt,
    ...chats.filter(({ workspaceId }) => workspaceId === workspace.id).map(({ updatedAt }) => updatedAt),
  )

/** Nobody has written in it for so long. */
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

/** Lets `atOnce` pieces of work run at a time, in the order they came, for all who ask. */
class Turns {
  #free: number
  readonly #waiting: (() => void)[] = []

  constructor(atOnce: number) {
    this.#free = atOnce
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.#free > 0) this.#free--
    else await new Promise<void>((next) => this.#waiting.push(next))
    try {
      return await work()
    } finally {
      // The place goes to the next one that waits, or is free again.
      const next = this.#waiting.shift()
      if (next) next()
      else this.#free++
    }
  }
}
