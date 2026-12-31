import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type Chat,
  CLEAN_UP_AT_ONCE,
  type CleanUpCard,
  CleanUpChoice,
  type CleanUpOutcome,
  type CleanUpResult,
  type CleanUpTask,
  type FinishedTask,
  finishedText,
  namesText,
  RequestError,
  reasonOf,
  tasksText,
  type Workspace,
} from '@vecdo/protocol'
import {
  besideNotes,
  freesOf,
  handedOnlyHere,
  hasDisk,
  hasForeign,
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
import { withoutSecrets } from './masking.ts'
import { isInside } from './platform.ts'
import { endingIn } from './processes.ts'
import type { StorageOfData } from './storage.ts'
import type { Store } from './store.ts'
import { inLine, withoutUnseen } from './vecdo-bot-lines.ts'
import type { Workspaces } from './workspaces.ts'

/** How many tasks are looked at, and how many are measured, at once. */
const LOOKING = 6
const MEASURING = 3
/**
 * How long the sizes of all tasks together may take. The bot waits for the card, and its CLI gives a tool five minutes.
 * What was not measured by then is told as not known.
 */
const MEASURE_MS = 60_000
/** How long git and the disk may take to say what keeps one task. */
const LOOK_MS = 2 * 60_000
/** And how long keeping a copy of all its files may take before it goes. Then it stays. */
const ARCHIVE_MS = 20 * 60_000

/**
 * A task on a card, and what it was like then. It goes only while it still is, see `CleanUp.clean`. `null`: as it is when
 * the engine looks at it.
 */
export interface CleanUpItem {
  workspaceId: string
  was: string | null
}

/**
 * Why a task stays, for the user, who sees the names that it is about, like those of files and programs. `brief`: the
 * same without them, for the bot, because an agent chooses these names and may write in one what the bot is to do.
 */
interface Kept {
  why: string
  brief: string
}

/** A task that is not on the card, with why. */
export interface CleanUpStays extends Kept {
  workspaceId: string
  /** Its newest chat, by which the bot names it. */
  chatId: string | null
  name: string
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
const DELETED = 'It was deleted'
const WENT = 'It was cleaned up already'
/** Whether a task went another way than by this card, so that this one did not win anything with it. */
export const wentElsewhere = ({ state, why }: CleanUpOutcome) => state === 'gone' && (why === DELETED || why === WENT)
const STOPPED = 'You stopped it before its turn'
const KEPT = 'You kept it when you last cleaned up'
const HIDDEN = 'It is hidden, not finished with'
/** What only a folder has, for the bot. */
const SOME_FILES = 'some files'
/** How long a reason is at most, with the names in it, and the name of a task. */
const WHY_LETTERS = 300
const NAME_LETTERS = 120
/** The kind of its card, and so many of the last cards are looked at for what the user kept. */
export const CLEAN_UP = 'clean-up'
const CARDS = 200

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
  readonly #open: (workspaceId: string) => string | null
  readonly #mounts: typeof mounted
  readonly #frees: typeof freesOf
  readonly #measureMs: number
  readonly #lookMs: number

  /**
   * `folder`: where the folders of the tasks are, whose disk gets free. `eyes`: how the engine sees what runs, `null`
   * when it cannot, so that nothing may go. `shells`: the shells of the terminals of a task, which end with its folder.
   * `open`: what is open in a task, so that it is not done (task-states.ts).
   */
  constructor(parts: {
    store: Store
    workspaces: Workspaces
    storage: StorageOfData
    folder: string
    eyes: ComputerEyes | null
    docker: LocalEyes['containers'] | null
    shells?: (workspaceId: string) => number[]
    open?: (workspaceId: string) => string | null
    mounts?: typeof mounted
    frees?: typeof freesOf
    measureMs?: number
    lookMs?: number
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#storage = parts.storage
    this.#folder = parts.folder
    this.#eyes = parts.eyes
    this.#docker = parts.docker ?? (async () => null)
    this.#shells = parts.shells ?? (() => [])
    this.#open = parts.open ?? (() => null)
    this.#mounts = parts.mounts ?? mounted
    this.#frees = parts.frees ?? freesOf
    this.#measureMs = parts.measureMs ?? MEASURE_MS
    this.#lookMs = parts.lookMs ?? LOOK_MS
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
    const stays = looked.flatMap(({ task, kept }) => (kept ? [this.#stays(task.workspaceId, kept)] : []))
    // A task that works, or of a kind that is never cleaned up, is not among those that were looked at.
    for (const id of asked ?? []) {
      if (tasks.some(({ workspaceId }) => workspaceId === id)) continue
      stays.push(this.#stays(id, this.#keeps(id) ?? keptBy('It worked when Vecdo looked')))
    }
    const before = this.#keptBefore()
    const going = looked.flatMap(({ kept, ...one }) =>
      kept ? [] : [{ ...one, keptBefore: before.get(one.task.workspaceId) === one.was }],
    )
    const { chosen, more } = await this.#measured(going)
    return {
      items: chosen.map(({ task, was }) => ({ workspaceId: task.workspaceId, was })),
      card: chosen.length > 0 ? { tasks: this.#told(chosen.map((one) => this.#shown(one))), more } : null,
      stays,
      unfinished: tasks.length - look.length,
    }
  }

  /**
   * The user pressed: removes the tasks of the card that they left ticked, one after the other. Each is looked at again as
   * its turn comes, all of it, and one that is not as it was on the card stays. `told` hears how it goes before and after
   * each: when it cannot write that down, like on a disk that is full, nothing more begins, because nobody would know of
   * it. Nor does it once `ended` says that the engine ends, or `stopped` that the user pressed Stop.
   */
  async clean(
    items: readonly CleanUpItem[],
    chosen: readonly string[],
    {
      told = () => {},
      ended = () => false,
      stopped = () => false,
    }: { told?: (result: CleanUpResult) => void; ended?: () => boolean; stopped?: () => boolean } = {},
  ): Promise<CleanUpResult> {
    const going = items.filter(({ workspaceId }) => chosen.includes(workspaceId))
    const before = await this.#free()
    let result: CleanUpResult = {
      tasks: going.map(({ workspaceId }) => ({ workspaceId, state: 'waits', why: null })),
      free: before === null ? null : { before, now: before },
    }
    let isTold = true
    const tell = (at: number, outcome: Omit<CleanUpOutcome, 'workspaceId'>, now: number | null) => {
      const tasks = result.tasks.map((one, n) => (n === at ? { ...one, ...outcome } : one))
      result = { tasks, free: result.free && now !== null ? { ...result.free, now } : result.free }
      try {
        told(result)
      } catch (error) {
        isTold = false
        console.error('How the cleaning up goes could not be written down', error)
      }
    }
    for (const [n, item] of going.entries()) {
      if (ended()) return this.settled(result)
      if (stopped()) return this.settled(result, STOPPED)
      if (isTold) tell(n, { state: 'goes', why: null }, null)
      if (!isTold) return this.settled(result, 'Vecdo could not write down how it goes, so it stopped')
      const outcome = await this.#remove(item)
      tell(n, outcome, await this.#free())
    }
    return result
  }

  /** Removes a finished task that nobody ticked, when nothing at all keeps it. Returns whether it went, or why not. */
  async goes(workspaceId: string): Promise<{ went: boolean; why: string | null }> {
    const kept = this.#keeps(workspaceId)
    if (kept) return { went: false, why: kept.why }
    const { state, why } = await this.#remove({ workspaceId, was: null })
    return { went: state === 'gone', why }
  }

  /**
   * How it stands when it did not come to its end, like for when the engine starts again after it ended meanwhile: what the
   * database says is archived has gone, and nothing else goes on by itself. What the disk had free is told only when it
   * was measured after the last one that went.
   */
  settled(result: CleanUpResult, why = 'Vecdo was cut off before it was removed'): CleanUpResult {
    const isOver = ({ state }: CleanUpOutcome) => state === 'gone' || state === 'stays'
    const tasks = result.tasks.map((one): CleanUpOutcome => {
      if (isOver(one)) return one
      const task = this.#store.findWorkspace(one.workspaceId)
      // One whose turn had not come went another way, like through the app's own list.
      if (task && task.archivedAt !== null) return { ...one, state: 'gone', why: one.state === 'waits' ? WENT : null }
      return task ? { ...one, state: 'stays', why } : { ...one, state: 'gone', why: DELETED }
    })
    const measured = tasks.every((one, n) => one.state !== 'gone' || result.tasks[n]?.state === 'gone')
    return { tasks, free: measured ? result.free : null }
  }

  /** Looks at one task again and removes it when it still is what it was on the card. */
  async #remove({ workspaceId: id, was }: CleanUpItem): Promise<Omit<CleanUpOutcome, 'workspaceId'>> {
    // One that went another way meanwhile, like through the app's own list, is not there any more, and did not stay.
    const went = () => {
      const task = this.#store.findWorkspace(id)
      return task && task.archivedAt === null ? null : { state: 'gone' as const, why: task ? WENT : DELETED }
    }
    const stays = (why: string) => went() ?? { state: 'stays' as const, why: plainly(why, WHY_LETTERS) }
    let moved = false
    try {
      const kept = this.#keeps(id)
      if (kept) return stays(kept.why)
      const state = this.#stateOf(id)
      const folders = foldersOf(this.#store.getWorkspace(id)).map((path) => ({ path, made: madeAt(path) }))
      const { tasks } = await this.#storage.finished(undefined, { fetch: false, sizes: false, workspaceIds: [id] })
      const [task] = tasks
      if (!task) return stays(this.#keeps(id)?.why ?? CHANGED)
      const [runs, mounts] = await Promise.all([this.#runs(), this.#mounts()])
      const now = await this.#look(task, runs, mounts)
      if (now.kept) return stays(now.kept.why)
      if (was !== null && now.was !== was) return stays(CHANGED)
      // Nobody ticked it: so what keeps the tick away on a card keeps it here, like that they took it off one as it is now.
      const unasked = () => (was === null ? this.#against(id) : null)
      const against = was === null && this.#keptBefore().get(id) === now.was ? KEPT : unasked()
      if (against) return stays(against)
      let whole = true
      const stayed: string[] = []
      const how = {
        untouched: true,
        // Seconds later, in the same breath as each of its folders goes: one that went already is not there any more.
        still: () => {
          const same =
            this.#stateOf(id) === state && folders.every(({ path, made }) => !existsSync(path) || madeAt(path) === made)
          const why =
            (this.#keeps(id) ?? this.#shellsUnknown(id))?.why ?? this.#leads(id) ?? unasked() ?? (same ? null : CHANGED)
          if (why) throw new RequestError('busy', why)
        },
        moved: () => {
          moved = true
        },
        partly: () => {
          whole = false
        },
        left: (path: string) => {
          stayed.push(path)
        },
      }
      await endingIn(ARCHIVE_MS, () => this.#workspaces.archive(id, how))
      // Somebody else was before it, like the app's own list, for which it waited.
      if (!moved) return stays(CHANGED)
      const why = [
        ...stayed.map((path) => `A file was written in its folder as it went, so Vecdo kept that folder: ${path}`),
        ...(whole ? [] : ['Some of its files could not be removed yet. Vecdo tries again when it starts.']),
      ].join(' ')
      return { state: 'gone', why: why ? plainly(why, WHY_LETTERS) : null }
    } catch (error) {
      if (!(error instanceof RequestError)) console.error(`The task ${id} could not be cleaned up`, error)
      const why = whyOf(error)
      // Its folder went, and only something after that went wrong: it is archived, and can be restored.
      return moved && went() ? { state: 'gone', why: plainly(why, WHY_LETTERS) } : stays(why)
    }
  }

  /** Looks at a task as the engine found it, for all that keeps it: `null` when it may go, with what it is like now. */
  async #look(task: FinishedTask, runs: Runs | null, mounts: string[] | null): Promise<Looked> {
    try {
      return await endingIn(this.#lookMs, () => this.#lookedAt(task, runs, mounts))
    } catch {
      return stays('Vecdo could not read its folder')
    }
  }

  /** The same. Throws when something could not be read. */
  async #lookedAt(task: FinishedTask, runs: Runs | null, mounts: string[] | null): Promise<Looked> {
    const id = task.workspaceId
    // Read before all else, so that what happens while Vecdo looks counts as a change.
    const state = this.#stateOf(id)
    const kept = this.#keeps(id)
    if (kept) return { kept, was: '' }
    if (!task.finished) {
      const only = task.onlyHere.length > 0 && !task.unknown
      const nothing = task.commits + task.files + task.leads === 0 && !task.terminal && !task.cutOff && !task.unknown
      const reason = only && nothing ? [] : [reasonOf(task, this.#store.getWorkspace(id).copy)]
      const saying = (what: string) => [...reason, ...(only ? [`only its folder has ${what}`] : [])].join(' · ')
      return stays(saying(namesText(task.onlyHere)), saying(SOME_FILES))
    }
    const folders = this.#workspaces.folders(id)
    const paths = folders.map(({ path }) => path)
    const made = paths.map(madeAt)
    if (!mounts) return stays('Vecdo could not see whether another disk is mounted in its folder')
    if (paths.some((path) => hasDisk(path, mounts))) return stays('another disk is mounted in it')
    if (!runs) return stays('Vecdo could not see which programs use its folder')
    if (!runs.containers) return stays(runs.unseen)
    const shells = this.#shellsUnknown(id)
    if (shells) return { kept: shells, was: '' }
    const users = usersOf(runs, { id, folders: paths, shells: this.#shells(id) })
    if (users.length > 0) {
      const use = users.length === 1 ? 'uses' : 'use'
      return stays(`${namesText(users)} ${use} its folder`, 'a program or a container uses its folder')
    }
    const handed = this.#store.handedOnDiskOf(id)
    for (const { path, branch } of folders) {
      const byGit = await keptByGit({ path, branch, made: this.#store.madeBranches(id, path) })
      if (byGit) return stays(byGit.why, byGit.brief)
      const foreign = await hasForeign(path)
      if (foreign === null) return stays('Vecdo could not see whether somebody else has folders in it')
      if (foreign) return stays('somebody else has folders in it, like a container, and Vecdo may not remove those')
      const only = [...besideNotes(path), ...(await handedOnlyHere(path, handed))]
      if (only.length > 0) return stays(`only its folder has ${namesText(only)}`, `only its folder has ${SOME_FILES}`)
    }
    const heads = await Promise.all(paths.map(headOf))
    return { kept: null, was: hashOf([state, made, heads]) }
  }

  /**
   * Why a task stays, as the database says it at this moment, `null` when nothing there keeps it. In one breath, because
   * it is asked right before a folder goes.
   */
  #keeps(id: string): Kept | null {
    const task = this.#store.findWorkspace(id)
    if (!task) return keptBy(DELETED)
    if (task.archivedAt !== null) return keptBy(WENT)
    if (this.#store.getProject(task.projectId).computer) return keptBy('It is a chat of This computer')
    if (task.automationId !== null) return keptBy('It is a run of an automation')
    const chats = this.#store.listChats(id)
    const has = (...status: Chat['status'][]) => chats.some((chat) => status.includes(chat.status))
    const isOwn = ({ chatId }: { chatId: string }) => chats.some((chat) => chat.id === chatId)
    if (has('running', 'waiting')) return keptBy('It works or waits for an answer')
    const { pausing } = this.#store.getPause()
    if (has('paused') || chats.some((chat) => chat.id in pausing)) return keptBy('It is paused')
    if (has('failed', 'interrupted')) return keptBy('Its last turn did not finish')
    if (chats.some((chat) => this.#store.heldDecisions(chat.id).length > 0))
      return keptBy('A question of it waits for an answer')
    if (this.#store.listAside(Number.MAX_SAFE_INTEGER).some(isOwn))
      return keptBy('Something that it wanted to do is set aside')
    if (this.#store.listFollowUps().some((one) => one.status === 'waiting' && isOwn(one)))
      return keptBy('It goes on by itself later: a follow-up is planned')
    if (chats.some((chat) => this.#store.listWakes({ chatId: chat.id, status: ['waiting'] }).length > 0))
      return keptBy('It is about to be told of something and goes on then')
    if (this.#isAwaited(chats)) return keptBy('The chat that waits for it has not heard yet that it finished')
    const open = this.#open(id)
    if (open) return keptBy(`It is not done: ${open}`)
    const copy = this.#store
      .localThings(task.projectId)
      .find((one) => one.copyOf !== null && one.madeBy === id && one.status !== 'removed' && one.status !== 'gone')
    if (copy) {
      const goes = (what: string) => `Its own copy of ${what} would go with it`
      return keptBy(goes(`the database ${copy.copyOf}`), goes('a database'))
    }
    return this.#keepsFolder(task)
  }

  /**
   * That a task has a terminal open of which nobody can say whether something runs in it, as on Windows. It would end with
   * the terminal, before its folder moves.
   */
  #shellsUnknown(id: string): Kept | null {
    if (this.#eyes?.system !== 'windows' || this.#shells(id).length === 0) return null
    return keptBy('A terminal of it is open, and Windows does not say what runs in there: close it first')
  }

  /**
   * Whether another chat waits for a task and has not heard yet how it ended, which nobody would tell it any more. Not one
   * that is paused, failed or gone, which may never hear it.
   */
  #isAwaited(chats: Chat[]): boolean {
    const own = new Set(chats.map(({ id }) => id))
    const botId = this.#store.getSettings().vecdoBot?.on === true ? null : this.#store.getBot().chatId
    return this.#store.listWakes({ status: ['waiting'] }).some(({ kind, about, chatId }) => {
      if (!kind.startsWith('task.') || !own.has(about.chatId) || chatId === botId) return false
      const waits = this.#store.findChat(chatId)
      return (
        waits !== undefined &&
        ['running', 'waiting', 'finished'].includes(waits.status) &&
        this.#store.getWorkspace(waits.workspaceId).archivedAt === null
      )
    })
  }

  /** That a task leads others by now, which the look finds as part of what makes a task finished. */
  #leads(id: string): string | null {
    const own = new Set(this.#store.listChats(id).map((chat) => chat.id))
    const led = this.#store
      .listWorkspaces()
      .filter(({ archivedAt, leadChatId }) => archivedAt === null && leadChatId !== null && own.has(leadChatId)).length
    return led === 0 ? null : `${tasksText(led)} it split off ${led === 1 ? 'is' : 'are'} still here`
  }

  /** What else of Vecdo is in the folders of a task or works with them. */
  #keepsFolder(task: Workspace): Kept | null {
    const folders = foldersOf(task).filter((folder) => existsSync(folder))
    if (!folders.every((folder) => this.#workspaces.isOwnFolder(folder)))
      return keptBy('Its folder is not one of Vecdo')
    const isIn = (path: string) => folders.some((folder) => isWithin(folder, path))
    const project = this.#store.listProjects().find((one) => [one.path, ...one.repositories].some(isIn))
    if (project) return keptBy(`The project ${inLine(project.name, 60)} is in its folder`, 'a project is in its folder')
    const others = this.#store.listWorkspaces().filter((one) => one.id !== task.id && one.archivedAt === null)
    const inIt = others.find((one) => foldersOf(one).some((path) => folders.some((folder) => isInside(folder, path))))
    if (inIt) return keptBy(`The task "${this.#nameOf(inIt)}" has a folder in it`, 'another task has a folder in it')
    const busy = this.#store.workingTasks()
    const shared = others.find((one) => busy.has(one.id) && this.#store.sharedFoldersOf(one.id).some(isIn))
    return shared
      ? keptBy(`The task "${this.#nameOf(shared)}" works with its folder`, 'another task works with its folder')
      : null
  }

  /** All of a task that the database knows and that has to be the same as on the card. In one breath, as `#keeps`. */
  #stateOf(id: string): string {
    const { projectId, path, branch, repositories } = this.#store.getWorkspace(id)
    const chats = this.#store.listChats(id).map((chat) => [chat.id, chat.status, chat.updatedAt, chat.lastTurn?.id])
    return JSON.stringify([projectId, path, branch, repositories, chats])
  }

  async #runs(): Promise<Runs | null> {
    return this.#eyes ? await runsNow(this.#eyes, this.#docker).catch(() => null) : null
  }

  /** What is free on the disk with the folders of the tasks. */
  async #free(): Promise<number | null> {
    const disk = await statfs(this.#folder).catch(() => null)
    return disk && disk.bavail * disk.bsize
  }

  #stays(workspaceId: string, kept: Kept): CleanUpStays {
    const task = this.#store.findWorkspace(workspaceId)
    const chatId = this.#store.listChats(workspaceId).at(-1)?.id ?? null
    return { workspaceId, chatId, name: task ? this.#nameOf(task) : 'a task that is gone', ...kept }
  }

  /** The name of a task as the app shows it everywhere: the title of its newest chat. */
  #nameOf({ id, name }: Workspace): string {
    const chat = this.#store.listChats(id).at(-1)
    return plainly(this.#store.quoted(chat?.id ?? '', chat?.title ?? name), NAME_LETTERS)
  }

  /** What the card says of its tasks, with the branch of those that have the same name in one project. */
  #told(tasks: CleanUpTask[]): CleanUpTask[] {
    return tasks.map((one) => {
      const twins = tasks.filter(({ name, project }) => name === one.name && project === one.project)
      if (twins.length === 1) return one
      const branch = `(${plainly(this.#store.getWorkspace(one.workspaceId).branch, 60)})`
      // “Reset password (vecdo/reset-password)” looks like a password with its value, and no card says one.
      const names = [`${one.name} ${branch}`, `${branch} ${one.name}`, `${one.name} (${twins.indexOf(one) + 1})`]
      return { ...one, name: names.find((name) => withoutSecrets(name) === name) ?? one.name }
    })
  }

  /**
   * The tasks that the user took out of a card that they pressed, each as it was on the last one that had it, so that the
   * next one does not come with a tick for what they just kept. Not one that had no tick by itself, because something
   * else spoke against it then.
   */
  #keptBefore(): Map<string, string | null> {
    const kept = new Map<string, string | null>()
    const seen = new Set<string>()
    for (const { kind, change, choice } of this.#store.listCards(CARDS)) {
      const chosen = kind === CLEAN_UP && CleanUpChoice.safeParse(choice).data?.workspaceIds
      if (!chosen) continue
      const { items = [], card } = change as { items?: CleanUpItem[]; card?: CleanUpCard }
      for (const { workspaceId, was } of items) {
        const shown = card?.tasks.find((task) => task.workspaceId === workspaceId)
        const wasTicked = shown !== undefined && shown.asks === 0 && shown.doubt === null
        if (!seen.has(workspaceId) && !chosen.includes(workspaceId) && (wasTicked || shown?.doubt === KEPT))
          kept.set(workspaceId, was)
        seen.add(workspaceId)
      }
    }
    return kept
  }

  /**
   * Those that have room on the card, the most that gets free first, with their sizes, and last what the user kept on the
   * card before. Where the system does not say what gets free, or not in time, what they take counts.
   */
  async #measured(all: Going[]): Promise<{ chosen: Measured[]; more: number }> {
    const until = Date.now() + this.#measureMs
    const inTime = <T>(work: () => Promise<T>) => (Date.now() < until ? doneBy(until, work()) : Promise.resolve(null))
    const free = await eachOf(all, MEASURING, async (one) => ({
      ...one,
      takes: null as number | null,
      frees: await inTime(() => this.#freesOf(one.task.workspaceId)),
    }))
    const most = (one: Measured) => one.frees ?? one.takes ?? -1
    const ordered = (some: Measured[]) =>
      some.toSorted(
        (a, b) =>
          Number(a.keptBefore) - Number(b.keptBefore) ||
          most(b) - most(a) ||
          (b.takes ?? 0) - (a.takes ?? 0) ||
          a.task.usedAt - b.task.usedAt,
      )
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

  #shown({ task, takes, frees, keptBefore }: Measured): CleanUpTask {
    const { workspaceId, usedAt } = task
    const of = this.#store.getWorkspace(workspaceId)
    const chats = this.#store.listChats(workspaceId)
    return {
      ...{ workspaceId, takes, frees, usedAt, name: this.#nameOf(of) },
      project: plainly(this.#store.getProject(of.projectId).name, 60),
      because: finishedText(task, of.copy),
      unread: chats.some(({ lastSeq, readSeq }) => readSeq !== undefined && lastSeq > readSeq),
      asks: this.#asksOf(workspaceId),
      doubt: keptBefore ? KEPT : this.#doubts(of),
    }
  }

  /** What speaks against removing a task that nobody ticked, although nothing of it would be lost. */
  #against(id: string): string | null {
    const asks = this.#asksOf(id)
    if (asks > 0) return `Its last answer left you ${asks === 1 ? '1 point' : `${asks} points`}`
    return this.#doubts(this.#store.getWorkspace(id))
  }

  /** That somebody may still want a task as it is. One that the user hid is only out of sight, for later. */
  #doubts(task: Workspace): string | null {
    return task.hiddenAt ? HIDDEN : this.#mainWorks(task)
  }

  /** How many points the last answers in a task left to the user. */
  #asksOf(id: string): number {
    return this.#store.listChats(id).reduce((sum, chat) => sum + this.#store.asksOf(chat), 0)
  }

  /** That the chat which split off a task works now: it may want to go on with the task, which it cannot any more then. */
  #mainWorks({ leadChatId }: Workspace): string | null {
    const main = leadChatId === null ? undefined : this.#store.findChat(leadChatId)
    if (!main || !['running', 'waiting'].includes(main.status) || main.id === this.#store.getBot().chatId) return null
    return 'Its main chat works and may still go on with it'
  }
}

/** What keeps a task, `null` when it may go, and what it was like then. */
interface Looked {
  kept: Kept | null
  was: string
}
interface Going {
  task: FinishedTask
  was: string
  keptBefore: boolean
}
interface Measured extends Going {
  takes: number | null
  frees: number | null
}

const foldersOf = ({ path, repositories }: Workspace): string[] => [path, ...repositories.map((one) => one.path)]

/**
 * Which folder of a task it is: another one than on the card when the task was restored since, or when something else is
 * in its place. By the number that the disk gives its `.git` file too, because Windows copies a file with its times.
 */
function madeAt(folder: string): string | undefined {
  const file = statSync(join(folder, '.git'), { throwIfNoEntry: false, bigint: true })
  return file && `${file.mtimeNs} ${file.ino}`
}

const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Words with names that an agent or somebody else chose: in one line, all of it seen, and without secrets. */
const plainly = (text: string, most: number) => withoutSecrets(inLine(withoutUnseen(text), most)) || 'Without a name'

const keptBy = (why: string, brief = why): Kept => {
  const said = (text: string) => plainly(`${text.charAt(0).toUpperCase()}${text.slice(1)}`, WHY_LETTERS)
  return { why: said(why), brief: said(brief) }
}

const stays = (why: string, brief?: string): Looked => ({ kept: keptBy(why, brief), was: '' })

/** Why something did not work. Of a program that failed what it said last, and not the command, which nobody can read. */
function whyOf(error: unknown): string {
  const { stderr } = error as { stderr?: unknown }
  const last = typeof stderr === 'string' ? stderr.trim().split('\n').at(-1) : ''
  if (last) return `Git could not do it: ${last}`
  return error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error)
}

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
