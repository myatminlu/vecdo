import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type Chat,
  CLEAN_UP_AT_ONCE,
  type CleanUpCard,
  type CleanUpOutcome,
  type CleanUpResult,
  type CleanUpTask,
  type FinishedTask,
  finishedText,
  namesText,
  RequestError,
  reasonOf,
  type Workspace,
} from '@vecdo/protocol'
import {
  besideNotes,
  freesOf,
  handedOnlyHere,
  headOf,
  isWithin,
  keptByGit,
  mounted,
  type Runs,
  runsNow,
  usersOf,
} from './clean-up-look.ts'
import type { ComputerEyes } from './computer-look.ts'
import type { LocalEyes } from './local-look.ts'
import { isInside } from './platform.ts'
import type { StorageOfData } from './storage.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'
import type { Workspaces } from './workspaces.ts'

/** How many tasks are looked at, and how many are measured, at once. */
const LOOKING = 6
const MEASURING = 3
/**
 * How long the sizes of all tasks together may take. The bot waits for the card, and its CLI gives a tool five minutes.
 * What was not measured by then is told as not known.
 */
const MEASURE_MS = 60_000

/** A task on a card, and what it was like then. It goes only while it still is, see `CleanUp.clean`. */
export interface CleanUpItem {
  workspaceId: string
  was: string
}

/** A task that is not on the card, with why. */
export interface CleanUpStays {
  workspaceId: string
  name: string
  why: string
}

export interface CleanUpFound {
  items: CleanUpItem[]
  /** What the card shows of them, in the same order: the most that gets free first. `null` without any. */
  card: CleanUpCard | null
  /** Of the tasks that were named, all that stay. Without names only those that look finished and stay anyway. */
  stays: CleanUpStays[]
  /** How many are not finished, when none was named. */
  unfinished: number
}

/** Something happened in it: another turn, its folder made again, or a commit. */
const CHANGED = 'Something happened in it since the card was made'

/**
 * Cleaning up finished tasks with a card of Vecdo Bot, as the owner chose on 2026-12-23 (D1): the engine finds them and
 * says what they are, and once the user pressed, it looks at each again and removes one after the other. Cleaning up is
 * archiving (`Workspaces.archive`), the same that the user does in the app's own list: the folders go, and the chats, the
 * branches with their commits and the files come back with Restore. There is no second way to remove anything.
 *
 * Which tasks look finished only `StorageOfData.finished` says, as for that list. But there the user looks at each task
 * and ticks it, and here a bot asks them for all at once. So more keeps a task here: whatever waits in it or is planned
 * for it, whatever uses its folder, and whatever only its folder has. What cannot be known keeps it as well.
 */
export class CleanUp {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #storage: StorageOfData
  readonly #folder: string
  readonly #eyes: ComputerEyes | null
  readonly #docker: LocalEyes['containers']
  readonly #shells: (workspaceId: string) => number[]
  readonly #mounts: typeof mounted
  readonly #frees: typeof freesOf
  readonly #measureMs: number

  /**
   * `folder`: Vecdo's own, whose disk gets free. `eyes`: how the engine sees what runs, `null` when it cannot, so that
   * nothing may go. `shells`: the shells of the terminals of a task, which end with its folder.
   */
  constructor(parts: {
    store: Store
    workspaces: Workspaces
    storage: StorageOfData
    folder: string
    eyes: ComputerEyes | null
    docker: LocalEyes['containers'] | null
    shells?: (workspaceId: string) => number[]
    mounts?: typeof mounted
    frees?: typeof freesOf
    measureMs?: number
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#storage = parts.storage
    this.#folder = parts.folder
    this.#eyes = parts.eyes
    this.#docker = parts.docker ?? (async () => null)
    this.#shells = parts.shells ?? (() => [])
    this.#mounts = parts.mounts ?? mounted
    this.#frees = parts.frees ?? freesOf
    this.#measureMs = parts.measureMs ?? MEASURE_MS
  }

  /** Finds the tasks for a card: of those that are named, or with `null` of all, or of all of one project. */
  async find(named: readonly string[] | null, projectId?: string): Promise<CleanUpFound> {
    const asked = named && [...new Set(named)]
    const [{ tasks }, runs, mounts] = await Promise.all([
      this.#storage.finished(projectId, { sizes: false, workspaceIds: asked ?? undefined }),
      this.#runs(),
      this.#mounts(),
    ])
    const look = asked ? tasks : tasks.filter(({ finished }) => finished)
    const looked = await eachOf(look, LOOKING, async (task) => ({ task, ...(await this.#look(task, runs, mounts)) }))
    const stays = looked.flatMap(({ task, why }) => (why === null ? [] : [this.#stays(task.workspaceId, why)]))
    // A task that works, or of a kind that is never cleaned up, is not among those that were looked at.
    for (const id of asked ?? []) {
      if (tasks.some(({ workspaceId }) => workspaceId === id)) continue
      stays.push(this.#stays(id, this.#keeps(id) ?? 'It worked when Vecdo looked'))
    }
    const { chosen, more } = await this.#measured(looked.filter(({ why }) => why === null))
    return {
      items: chosen.map(({ task, was }) => ({ workspaceId: task.workspaceId, was })),
      card: chosen.length > 0 ? { tasks: chosen.map((one) => this.#shown(one)), more } : null,
      stays,
      unfinished: tasks.length - look.length,
    }
  }

  /**
   * The user pressed: removes the tasks of the card that they left ticked, one after the other. Each is looked at again as
   * its turn comes, all of it, and one that is not as it was on the card stays. `told` hears how it goes before and after
   * each, and once `ended` says that the engine ends, nothing more begins.
   */
  async clean(
    items: readonly CleanUpItem[],
    chosen: readonly string[],
    { told = () => {}, ended = () => false }: { told?: (result: CleanUpResult) => void; ended?: () => boolean } = {},
  ): Promise<CleanUpResult> {
    const going = items.filter(({ workspaceId }) => chosen.includes(workspaceId))
    const before = await this.#free()
    let result: CleanUpResult = {
      tasks: going.map(({ workspaceId }) => ({ workspaceId, state: 'waits', why: null })),
      free: before === null ? null : { before, now: before },
    }
    const tell = (at: number, outcome: Omit<CleanUpOutcome, 'workspaceId'>, now: number | null) => {
      const tasks = result.tasks.map((one, n) => (n === at ? { ...one, ...outcome } : one))
      result = { tasks, free: result.free && now !== null ? { ...result.free, now } : result.free }
      told(result)
    }
    for (const [n, item] of going.entries()) {
      if (ended()) return this.settled(result)
      tell(n, { state: 'goes', why: null }, null)
      const outcome = await this.#remove(item)
      tell(n, outcome, await this.#free())
    }
    return result
  }

  /**
   * How it stands when the engine ended while it cleaned up, for when it starts again: what the database says is archived
   * has gone, and nothing else goes on by itself.
   */
  settled(result: CleanUpResult): CleanUpResult {
    const tasks = result.tasks.map((one): CleanUpOutcome => {
      if (one.state === 'gone' || one.state === 'stays') return one
      return this.#store.findWorkspace(one.workspaceId)?.archivedAt === null
        ? { ...one, state: 'stays', why: 'Vecdo ended before it was removed' }
        : { ...one, state: 'gone', why: null }
    })
    return { ...result, tasks }
  }

  /** Looks at one task again and removes it when it still is what it was on the card. */
  async #remove({ workspaceId: id, was }: CleanUpItem): Promise<Omit<CleanUpOutcome, 'workspaceId'>> {
    const stays = (why: string) => ({ state: 'stays' as const, why })
    try {
      const state = this.#stateOf(id)
      const kept = this.#keeps(id)
      if (kept) return stays(kept)
      const { tasks } = await this.#storage.finished(undefined, { fetch: false, sizes: false, workspaceIds: [id] })
      const [task] = tasks
      if (!task) return stays(this.#keeps(id) ?? CHANGED)
      const [runs, mounts] = await Promise.all([this.#runs(), this.#mounts()])
      const now = await this.#look(task, runs, mounts)
      if (now.why !== null) return stays(now.why)
      if (now.was !== was) return stays(CHANGED)
      let whole = true
      await this.#workspaces.archive(id, {
        // Seconds later, in the same breath as its folder goes.
        still: () => {
          const why = this.#keeps(id) ?? (this.#stateOf(id) === state ? null : CHANGED)
          if (why) throw new RequestError('busy', why)
        },
        partly: () => {
          whole = false
        },
      })
      return {
        state: 'gone',
        why: whole ? null : 'Some of its files could not be removed yet. Vecdo tries again when it starts.',
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      // Its folder went, and only something after that went wrong: it is archived, and can be restored.
      return this.#store.findWorkspace(id)?.archivedAt === null ? stays(why) : { state: 'gone', why }
    }
  }

  /** Looks at a task as the engine found it, for all that keeps it: `null` when it may go, with what it is like now. */
  async #look(
    task: FinishedTask,
    runs: Runs | null,
    mounts: string[] | null,
  ): Promise<{ why: string; was: '' } | { why: null; was: string }> {
    const id = task.workspaceId
    const stays = (why: string) => ({ why: `${why.charAt(0).toUpperCase()}${why.slice(1)}`, was: '' as const })
    try {
      // Read before all else, so that what happens while Vecdo looks counts as a change.
      const state = this.#stateOf(id)
      const kept = this.#keeps(id)
      if (kept) return stays(kept)
      if (!task.finished) {
        const only = task.onlyHere.length > 0 && !task.unknown ? `only its folder has ${namesText(task.onlyHere)}` : ''
        const nothing = task.commits + task.files + task.leads === 0 && !task.terminal && !task.cutOff && !task.unknown
        const reason = reasonOf(task, this.#store.getWorkspace(id).copy)
        return stays([only && nothing ? '' : reason, only].filter(Boolean).join(' · '))
      }
      const folders = this.#workspaces.folders(id)
      const paths = folders.map(({ path }) => path)
      if (!mounts) return stays('Vecdo could not see whether another disk is mounted in its folder')
      if (mounts.some((at) => paths.some((path) => isWithin(path, at)))) return stays('another disk is mounted in it')
      if (!runs?.containers) return stays('Vecdo could not see which programs use its folder')
      const users = usersOf(runs, { id, folders: paths, shells: this.#shells(id) })
      if (users.length > 0) return stays(`${namesText(users)} ${users.length === 1 ? 'uses' : 'use'} its folder`)
      const handed = this.#store.handedOnDiskOf(id)
      for (const { path, branch } of folders) {
        const byGit = await keptByGit({ path, branches: [branch, ...this.#store.madeBranches(id, path)] })
        if (byGit) return stays(byGit)
        const only = [...besideNotes(path), ...(await handedOnlyHere(path, handed))]
        if (only.length > 0) return stays(`only its folder has ${namesText(only)}`)
      }
      const heads = await Promise.all(paths.map(headOf))
      return { why: null, was: hashOf([state, heads]) }
    } catch {
      return stays('Vecdo could not read its folder')
    }
  }

  /**
   * Why a task stays, as the database says it at this moment, `null` when nothing there keeps it. In one breath, because
   * it is asked right before a folder goes.
   */
  #keeps(id: string): string | null {
    const task = this.#store.findWorkspace(id)
    if (!task) return 'It was deleted'
    if (task.archivedAt !== null) return 'It was cleaned up already'
    if (this.#store.getProject(task.projectId).computer) return 'It is a chat of This computer'
    if (task.automationId !== null) return 'It is a run of an automation'
    const chats = this.#store.listChats(id)
    const has = (...status: Chat['status'][]) => chats.some((chat) => status.includes(chat.status))
    const isOwn = ({ chatId }: { chatId: string }) => chats.some((chat) => chat.id === chatId)
    if (has('running', 'waiting')) return 'It works or waits for an answer'
    const { pausing } = this.#store.getPause()
    if (has('paused') || chats.some((chat) => chat.id in pausing)) return 'It is paused'
    if (has('failed', 'interrupted')) return 'Its last turn did not finish'
    if (chats.some((chat) => this.#store.heldDecisions(chat.id).length > 0)) return 'A question of it waits for you'
    if (this.#store.listAside(Number.MAX_SAFE_INTEGER).some(isOwn)) return 'Something that it wanted waits for you'
    if (this.#store.listFollowUps().some((one) => one.status === 'waiting' && isOwn(one)))
      return 'It goes on by itself later: a follow-up is planned'
    if (chats.some((chat) => this.#store.listWakes({ chatId: chat.id, status: ['waiting'] }).length > 0))
      return 'It is about to be told of something and goes on then'
    const copy = this.#store
      .localThings(task.projectId)
      .find((one) => one.copyOf !== null && one.madeBy === id && one.status !== 'removed' && one.status !== 'gone')
    if (copy) return `Its own copy of the database ${copy.copyOf} would go with it`
    return this.#keepsFolder(task)
  }

  /** What else of Vecdo is in the folders of a task or works with them. */
  #keepsFolder(task: Workspace): string | null {
    const folders = foldersOf(task).filter((folder) => existsSync(folder))
    if (!folders.every((folder) => this.#workspaces.isOwnPlace(folder))) return 'Its folder is not one of Vecdo'
    const isIn = (path: string) => folders.some((folder) => isWithin(folder, path))
    const project = this.#store.listProjects().find((one) => [one.path, ...one.repositories].some(isIn))
    if (project) return `The project ${inLine(project.name, 60)} is in its folder`
    const others = this.#store.listWorkspaces().filter((one) => one.id !== task.id && one.archivedAt === null)
    const inIt = others.find((one) => foldersOf(one).some((path) => folders.some((folder) => isInside(folder, path))))
    if (inIt) return `The task "${inLine(inIt.name, 60)}" has a folder in it`
    const busy = new Set(
      this.#store
        .listChats()
        .flatMap(({ workspaceId, status }) => (status === 'running' || status === 'waiting' ? [workspaceId] : [])),
    )
    const shared = others.find((one) => busy.has(one.id) && this.#store.sharedFoldersOf(one.id).some(isIn))
    return shared ? `The task "${inLine(shared.name, 60)}" works with its folder` : null
  }

  /** All of a task that has to be the same at the press as on the card, but for git. In one breath, as `#keeps`. */
  #stateOf(id: string): string {
    const task = this.#store.getWorkspace(id)
    const chats = this.#store.listChats(id).map((chat) => [chat.id, chat.status, chat.updatedAt, chat.lastTurn?.id])
    // Made when its folder was: later than on the card when the task was restored since.
    const made = foldersOf(task).map((folder) => statSync(join(folder, '.git'), { throwIfNoEntry: false })?.mtimeMs)
    return JSON.stringify([task.projectId, task.path, task.branch, task.repositories, chats, made])
  }

  async #runs(): Promise<Runs | null> {
    return this.#eyes ? await runsNow(this.#eyes, this.#docker).catch(() => null) : null
  }

  /** What is free on the disk of Vecdo. */
  async #free(): Promise<number | null> {
    const disk = await statfs(this.#folder).catch(() => null)
    return disk && disk.bavail * disk.bsize
  }

  #stays(workspaceId: string, why: string): CleanUpStays {
    return { workspaceId, name: this.#store.findWorkspace(workspaceId)?.name ?? 'a task that is gone', why }
  }

  /**
   * Those that have room on the card, the most that gets free first, with their sizes. Where the system does not say what
   * gets free, or not in time, what they take counts.
   */
  async #measured(all: Looked[]): Promise<{ chosen: Measured[]; more: number }> {
    const until = Date.now() + this.#measureMs
    const inTime = <T>(work: () => Promise<T>) => (Date.now() < until ? doneBy(until, work()) : Promise.resolve(null))
    const free = await eachOf(all, MEASURING, async (one) => ({
      ...one,
      takes: null as number | null,
      frees: await inTime(() => this.#freesOf(one.task.workspaceId)),
    }))
    const most = (one: Measured) => one.frees ?? one.takes ?? -1
    const ordered = (some: Measured[]) =>
      some.toSorted((a, b) => most(b) - most(a) || (b.takes ?? 0) - (a.takes ?? 0) || a.task.usedAt - b.task.usedAt)
    // Without any that the system said, all are measured for what they take, and else only those on the card.
    const some = free.some(({ frees }) => frees !== null) ? ordered(free).slice(0, CLEAN_UP_AT_ONCE) : free
    const later = Date.now() + this.#measureMs
    const full = await eachOf(some, MEASURING, async (one) => {
      const [size] =
        Date.now() < later ? ((await doneBy(later, this.#storage.sizes([one.task.workspaceId]))) ?? []) : []
      // A folder always takes something: nothing means that it could not be measured.
      return { ...one, takes: size?.bytes ? size.bytes : null }
    })
    const chosen = ordered(full).slice(0, CLEAN_UP_AT_ONCE)
    return { chosen, more: all.length - chosen.length }
  }

  /** What surely gets free with all folders of a task, `null` when the system does not say it of one of them. */
  async #freesOf(id: string): Promise<number | null> {
    let sum = 0
    for (const { path } of this.#workspaces.folders(id)) {
      const frees = await this.#frees(path)
      if (frees === null) return null
      sum += frees
    }
    return sum
  }

  #shown({ task, takes, frees }: Measured): CleanUpTask {
    const { workspaceId, usedAt } = task
    const { name, projectId, copy } = this.#store.getWorkspace(workspaceId)
    const chats = this.#store.listChats(workspaceId)
    return {
      ...{ workspaceId, takes, frees, usedAt },
      name: plainly(this.#store.quoted(chats[0]?.id ?? '', name), 120),
      project: plainly(this.#store.getProject(projectId).name, 60),
      because: finishedText(task, copy),
      unread: chats.some(({ lastSeq, readSeq }) => readSeq !== undefined && lastSeq > readSeq),
      asks: chats.reduce((sum, chat) => sum + this.#store.asksOf(chat), 0),
    }
  }
}

interface Looked {
  task: FinishedTask
  was: string
}
interface Measured extends Looked {
  takes: number | null
  frees: number | null
}

const foldersOf = ({ path, repositories }: Workspace): string[] => [path, ...repositories.map((one) => one.path)]

const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** A name that an agent or somebody else chose, in one line, without signs that turn the words beside it around. */
const plainly = (name: string, most: number) =>
  inLine(name.replace(/[\p{Cc}\p{Bidi_Control}\p{Default_Ignorable_Code_Point}]/gu, ' '), most) || 'Without a name'

/** What `work` gives, `null` when it fails or is not done by then. */
async function doneBy<T>(until: number, work: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, Math.max(0, until - Date.now()), null)
  })
  try {
    return await Promise.race([work.catch(() => null), late])
  } finally {
    clearTimeout(timer)
  }
}

/** `work` for each, a few at a time, in their order. */
async function eachOf<T, R>(items: readonly T[], atOnce: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const at = next++
      results[at] = await work(items[at] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker))
  return results
}
