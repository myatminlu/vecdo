import type { BotPull, Chat, Workspace } from '@vecdo/protocol'
import { pullLine } from './bot-pull-line.ts'
import { type CiCheck, type GitHub, type PullRequest, repositoryOf } from './github.ts'
import type { Made } from './made-here.ts'
import type { KnownPull, KnownPulls, Store } from './store.ts'

// The pull requests of all tasks, which the engine looks at itself with the GitHub CLI, every few minutes and without a
// model, also while Vecdo Bot is off: a task whose pull request is open is not done (task-states.ts). The bot is woken only
// for those that it leads, when the checks of one end, for each commit once. How they were is kept in the database, so that
// the user hears what changed while they were away also after a restart (while-away.ts).

/** A task that nobody used for this long has no pull request that moves, unless one is known to be open. */
const LOOKED_AT_MS = 3 * 24 * 60 * 60_000
/**
 * How many tasks are looked at in a round at most, so that GitHub is not asked all the time: those with an open one first,
 * then the newest.
 */
const MOST = 30
/**
 * And so many of all the others in turn, each again only after a while: one that waits for a week, or that nobody looked
 * at yet, like in a task that was handed over, is what the round of the bot is for (bot-rounds.ts).
 */
const MOST_OTHERS = 5
const OTHERS_AGAIN_MS = 6 * 60 * 60_000
/** So many of those that nobody looked at since the engine runs, so that how they stand is soon known of all. */
const MOST_NEW = 40
/** Of the branches that a task made itself, so many of the newest are asked for in each round. */
const MOST_BRANCHES = 10
/** So far the clock of this computer and that of GitHub may be from each other. */
const CLOCKS_MS = 10_000
/** So long before a task is there its folder is made, with the branch on which it begins. */
const BEFORE_TASK_MS = 60_000
/** After a round that only failed, like without the internet or `gh`, the next ones wait longer, up to this many. */
const MOST_SKIPPED = 6
/** One that was merged or closed is known for this long. */
const ENDED_MS = 14 * 24 * 60 * 60_000

/** What the checks of a commit come to. */
export function stateOf(checks: CiCheck[]): 'green' | 'red' | 'running' | 'none' {
  if (checks.some(({ state }) => state === 'failed')) return 'red'
  if (checks.some(({ state }) => state === 'running' || state === 'queued')) return 'running'
  // One that GitHub could not run says nothing about the work, so it is neither green nor red.
  if (checks.length === 0 || checks.some(({ state }) => state === 'not-run')) return 'none'
  return 'green'
}

/** Nothing changes in it any more. */
export const isOver = ({ state }: Pick<BotPull, 'state'>): boolean => state === 'merged' || state === 'closed'

/** How it is named in words: with its repository, where that is another one than the task's own folder has. */
export const nameOf = ({ number, beside }: Pick<KnownPull, 'number' | 'beside'>): string => `${beside ?? ''}#${number}`

/** What Vecdo Bot is told of one whose checks ended, by its id in the queue: once for each commit and each end. */
export const pullWake = ({ workspaceId, sha, state }: Pick<BotPull, 'workspaceId' | 'sha' | 'state'>): string =>
  `pull:${workspaceId}:${sha}:${state}`

/**
 * Whether a pull request stands otherwise by now than when somebody was to be told of its checks (`pullWake`): at another
 * commit, with checks that went otherwise since, or over. Who is told late, like after a limit, hears nothing of that.
 */
export function isPast(wakeId: string, url: string, pulls: readonly KnownPull[]): boolean {
  const known = pulls.find((pull) => pull.url === url)
  return known !== undefined && pullWake(known) !== wakeId
}

/** How much an open one holds up its task, the most first: its checks failed, it has conflicts, they still run, or none. */
const holdsUp = ({ state, conflicts }: BotPull): number =>
  state === 'red' ? 0 : conflicts ? 1 : state === 'running' ? 2 : 3

/** When one ended: as GitHub says it, because Vecdo may see in the same look that two of them did. */
export const endOf = ({ endedAt, since }: Pick<KnownPull, 'endedAt' | 'since'>): number => endedAt ?? since

/**
 * Those of a task as they count for it: the open ones, first what holds it up most and then the oldest, so that one that is
 * green never hides one that failed, and then the others, the last one that ended first.
 */
export function inOrder(pulls: readonly KnownPull[]): KnownPull[] {
  const open = pulls.filter((pull) => !isOver(pull)).toSorted((a, b) => holdsUp(a) - holdsUp(b) || a.number - b.number)
  const over = pulls.filter(isOver).toSorted((a, b) => endOf(b) - endOf(a) || b.number - a.number)
  return [...open, ...over]
}

/** The one that is shown for a task. */
const shownOf = (pulls: readonly KnownPull[] = []): KnownPull | undefined => inOrder(pulls)[0]

/** What of an open one says who brings it on, beside its checks. */
const isMovedBy = ({ conflicts, draft, mergesItself, review }: Partial<KnownPull> = {}): string =>
  `${conflicts ?? false} ${draft ?? false} ${mergesItself ?? false} ${review ?? ''}`

/** The same commit, of which GitHub says the same. Where it goes may be otherwise (`#one`). */
const isAsBefore = (pull: Pick<BotPull, 'sha' | 'state'>, before: KnownPull | undefined) =>
  before?.sha === pull.sha && before.state === pull.state

/** Whether a task has no folder with a server: a copy of a folder without git, and no other repository. */
const isElsewhere = ({ copy, repositories }: Workspace): boolean => copy && repositories.length === 0

/** A branch of a task: one that Vecdo made for it, or saw it make (own-branches.ts), or one that it made by `made` alone. */
interface TaskBranch {
  name: string
  /** What git wrote down of it in the folder of the task (made-here.ts). */
  made?: Made
  byLog: boolean
}

/** A repository on GitHub in which a task has a folder, with the branches there that are its own. */
interface Place {
  repo: string
  /** Its name, where it is another one than the task's own folder has. */
  beside?: string
  branches: TaskBranch[]
}

/** One as GitHub has it now. `byLog`: as in `KnownPull`. */
type Found = PullRequest & { byLog: boolean }

export class BotPulls {
  readonly #store: Store
  readonly #github: Pick<GitHub, 'pullRequestOf' | 'ci' | 'filesOf'>
  readonly #origin: (workspaceId: string, repository: string | null) => Promise<string | null>
  /** Whether a commit is all that a task has done in its folders. */
  readonly #isAllIn: (workspaceId: string, commit: string) => Promise<boolean>
  /** The branches that a folder of a task made itself, the newest first. */
  readonly #made: (folder: string) => Promise<Made[]>
  /** The checks of a pull request have ended, or it was merged or closed. */
  readonly #ended: (pull: KnownPull, chatId: string) => void
  /**
   * All that is known of each task, by its workspace. A task can have several, one after the other or at once, and each
   * is told by itself: so none is missed while another one is shown, and none is told once more after it.
   */
  readonly #known = new Map<string, KnownPull[]>()
  /** When GitHub was last asked for the pull request of a task, also where there is none. */
  readonly #asked = new Map<string, number>()
  /** In which repositories it was asked for those of a task since the engine runs. */
  readonly #askedIn = new Map<string, Set<string>>()
  /**
   * For which branches that a task made itself GitHub had none, by its workspace: how each stood then, and when that was,
   * so that one without a pull request is not asked for in every round.
   */
  readonly #without = new Map<string, Map<string, { of: string; at: number }>>()
  /** The turn and the commit for which the folders of a task had more than a pull request, so that it is read once. */
  readonly #more = new Map<string, string>()
  /** Since when GitHub gives no answer. */
  #silent: number | null
  /** When each of the others was looked at, by its workspace. */
  readonly #lookedAt = new Map<string, number>()
  /** The tasks at rest whose folders were looked through for branches of which nothing is known. */
  readonly #lookedThrough = new Set<string>()
  /** The looks at one task that run now, by its workspace, so that nothing is told twice. */
  readonly #lookingAt = new Map<string, Promise<unknown>>()
  /** The repositories on GitHub in which a task has a folder, its own first, by its workspace. */
  readonly #repositories = new Map<string, readonly string[]>()
  /** Which tasks pushed a branch that they made, as git in their folders said last. */
  readonly #pushed = new Map<string, boolean>()
  /** What git reads now in the folders of tasks. */
  readonly #reading = new Set<Promise<unknown>>()
  #looking: Promise<void> | null = null
  #failed = 0
  #skip = 0
  #closed = false

  constructor(parts: {
    store: Store
    github: Pick<GitHub, 'pullRequestOf' | 'ci' | 'filesOf'>
    /** Where origin of the task's own folder is, or of its folder of another repository. */
    origin: (workspaceId: string, repository: string | null) => Promise<string | null>
    isAllIn: (workspaceId: string, commit: string) => Promise<boolean>
    made: (folder: string) => Promise<Made[]>
    ended: (pull: KnownPull, chatId: string) => void
  }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#origin = parts.origin
    this.#isAllIn = parts.isAllIn
    this.#made = parts.made
    this.#ended = parts.ended
    const { list, others = [], silent } = this.#store.getPulls()
    for (const pull of [...list, ...others])
      this.#known.set(pull.workspaceId, [...(this.#known.get(pull.workspaceId) ?? []), pull])
    this.#silent = silent
  }

  /**
   * The engine ends: what GitHub still says is not written any more, and is asked again after the start. Waits for the git
   * that reads a folder of a task, so that none runs there once the engine has ended. None begins after this.
   */
  async close(): Promise<void> {
    this.#closed = true
    await Promise.allSettled(this.#reading)
  }

  /**
   * The repositories on GitHub in which a task has a folder, its own first, as they were at the last look. None once the
   * engine ends.
   */
  async repositories(workspaceId: string): Promise<readonly string[]> {
    const workspace = this.#store.findWorkspace(workspaceId)
    if (this.#closed || !workspace) return []
    return this.#repositories.get(workspaceId) ?? (await this.#placesOf(workspace)).map(({ repo }) => repo)
  }

  /** What git reads in a folder, for which the end of the engine waits. `null`: it ends already, and nothing began. */
  async read<T>(read: () => Promise<T>): Promise<T | null> {
    if (this.#closed) return null
    const reading = read()
    this.#reading.add(reading)
    try {
      return await reading
    } finally {
      this.#reading.delete(reading)
    }
  }

  /**
   * Those that are open, and those that ended since a time, the newest look first, with the order in which they go in
   * best (bot-pull-line.ts). `tasks`: only of these.
   */
  list(from: number, tasks?: ReadonlySet<string>): BotPull[] {
    const shown = this.known().list.filter((pull) => {
      if (this.#store.findWorkspace(pull.workspaceId)?.archivedAt !== null) return false
      return (!isOver(pull) || pull.since >= from) && (tasks?.has(pull.workspaceId) ?? true)
    })
    const line = pullLine(shown)
    const ended = this.#store.placesOf(new Set(this.#store.chatsWithEnough()))
    return shown
      .toSorted((a, b) => b.number - a.number)
      .map((pull) => {
        const {
          since: _since,
          passed: _passed,
          covers: _covers,
          repo: _repo,
          beside: _beside,
          branch: _branch,
          files: _files,
          endedAt: _endedAt,
          mergesItself: _mergesItself,
          review: _review,
          notRun: _notRun,
          byLog: _byLog,
          ...is
        } = pull
        const place = line.get(pull.url)
        const enough = ended.has(pull.workspaceId) && !isOver(pull) ? { enough: true as const } : {}
        return { ...is, ...enough, ...(place ? { line: place } : {}) }
      })
  }

  /**
   * The one that is shown for each task, and in `others` all else that is known of it, also of those that were put away
   * since, each with since when it is so.
   */
  known(): KnownPulls {
    const all = [...this.#known.values()].map(inOrder)
    return {
      list: all.flatMap(([shown]) => shown ?? []),
      others: all.flatMap(([, ...others]) => others),
      silent: this.#silent,
    }
  }

  /** All that is known of one task, the one that is shown for it first. */
  of(workspaceId: string): readonly KnownPull[] {
    return inOrder(this.#known.get(workspaceId) ?? [])
  }

  /** When GitHub last said whether a task has a pull request, and how it is. `null`: not since Vecdo runs. */
  askedAt(workspaceId: string): number | null {
    return this.#asked.get(workspaceId) ?? null
  }

  /** Whether a repository of a task is on GitHub. `null`: nobody has looked yet. */
  isOnGitHub(workspaceId: string): boolean | null {
    const known = this.#repositories.get(workspaceId)
    return known ? known.length > 0 : null
  }

  /** Whether a task pushed a branch that it made, so that GitHub may have a pull request of it. */
  hasPushed(workspaceId: string): boolean {
    return this.#pushed.get(workspaceId) === true
  }

  /** Finds out where the repositories of a task are, which asks GitHub nothing. */
  async finds(chatId: string): Promise<void> {
    const id = this.#store.findChat(chatId)?.workspaceId
    if (id && !this.#repositories.has(id)) await this.repositories(id).catch(() => [])
  }

  /**
   * Looks at the pull requests of one task at once, like when its turn has ended. While GitHub gives no answer only its
   * folders are read, by which it is known whether there may be one.
   */
  async lookAt(chatId: string, now: number): Promise<void> {
    const chat = this.#store.findChat(chatId)
    const workspace = chat && this.#store.findWorkspace(chat.workspaceId)
    if (this.#closed || !workspace || workspace.archivedAt !== null || isElsewhere(workspace)) return
    if (this.#silent !== null) {
      await this.#placesOf(workspace).catch(() => [])
      return
    }
    // One that began before that may have asked too soon.
    await this.#lookingAt.get(workspace.id)?.catch(() => {})
    if (this.#closed || this.#lookingAt.has(workspace.id)) return
    // The next round tells when GitHub gives no answer.
    const isDone = await this.#lookAt(chat, workspace, now).then(
      () => true,
      () => false,
    )
    if (isDone && !this.#closed) this.#keep()
  }

  /**
   * Where the folders of a task are on GitHub, its own first: each repository once, with the branch that Vecdo made for it
   * there, in its own also with those that the engine saw it make itself (own-branches.ts), and with all others that it
   * made by what git wrote down in these folders (made-here.ts).
   */
  async #placesOf(workspace: Workspace): Promise<Place[]> {
    const { id, path, branch, copy, repositories } = workspace
    const seen = this.#store
      .ownBranches(id)
      .filter((one) => one.path === path)
      .toSorted((a, b) => b.since - a.since)
      .slice(0, MOST_BRANCHES)
    const own = { repository: null, path, names: [branch, ...seen.map((one) => one.branch)] }
    const others = repositories.map((other) => ({ ...other, names: [other.branch] }))
    const places = new Map<string, Place>()
    for (const { repository, path: folder, names } of copy ? others : [own, ...others]) {
      const origin = await this.read(() => this.#origin(id, repository))
      const repo = origin && repositoryOf(origin)
      if (!repo) continue
      const made = new Map((await this.#madeIn(workspace, folder)).map((one) => [one.branch, one]))
      const branches = new Map<string, TaskBranch>()
      for (const { name, byLog } of [
        ...names.map((one) => ({ name: one, byLog: false })),
        ...[...made.keys()].map((one) => ({ name: one, byLog: true })),
      ]) {
        const of = made.get(name)
        if (!branches.has(name)) branches.set(name, { name, byLog, ...(of ? { made: of } : {}) })
      }
      const beside = repository === null ? {} : { beside: repo.slice(repo.indexOf('/') + 1) }
      const known = places.get(repo) ?? { repo, ...beside, branches: [] }
      places.set(repo, { ...known, branches: [...known.branches, ...branches.values()] })
    }
    if (!this.#closed) {
      this.#repositories.set(id, [...places.keys()])
      this.#pushed.set(
        id,
        [...places.values()].some(({ branches }) => branches.some(({ made }) => made !== undefined)),
      )
    }
    return [...places.values()]
  }

  /** The branches that a task made itself in a folder of it, but for those that are known as another task's. */
  async #madeIn({ id, projectId, createdAt }: Workspace, folder: string): Promise<Made[]> {
    const made = await this.read(() => this.#made(folder)).catch(() => null)
    const own = (made ?? []).filter(({ since }) => since >= createdAt - BEFORE_TASK_MS)
    if (own.length === 0) return []
    const others = this.#store.listWorkspaces().filter((one) => one.id !== id && one.projectId === projectId)
    const isOther = new Set(others.map((one) => one.id))
    const theirs = new Set([
      ...others.flatMap((one) => [one.branch, ...one.repositories.map(({ branch }) => branch)]),
      ...this.#store.ownBranches().flatMap((one) => (isOther.has(one.workspaceId) ? [one.branch] : [])),
    ])
    return own.filter(({ branch }) => !theirs.has(branch))
  }

  /** Looks at the pull requests of the tasks with these chats. A round that still runs is the one that is meant. */
  look(chatIds: string[], now: number): Promise<void> {
    if (this.#skip > 0) {
      this.#skip--
      return Promise.resolve()
    }
    this.#looking ??= this.#round(chatIds, now).finally(() => {
      this.#looking = null
    })
    return this.#looking
  }

  async #round(chatIds: string[], now: number): Promise<void> {
    const all = chatIds
      .flatMap((chatId) => {
        const chat = this.#store.findChat(chatId)
        const workspace = chat && this.#store.findWorkspace(chat.workspaceId)
        if (!workspace || workspace.archivedAt !== null || isElsewhere(workspace) || !chat.lastTurn) return []
        const known = shownOf(this.#known.get(workspace.id))
        // One that ended is looked at again only when its task went on after it, maybe with another one.
        const isAtRest = known !== undefined && isOver(known) && chat.updatedAt <= known.at
        if (isAtRest && this.#lookedThrough.has(workspace.id)) return []
        const moves = !isAtRest && (known !== undefined || now - chat.updatedAt <= LOOKED_AT_MS)
        return [{ chat, workspace, isAtRest, moves }]
      })
      .toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt)
    const isOpen = ({ workspace }: (typeof all)[number]) =>
      this.of(workspace.id).some((pull) => !isOver(pull)) ? 1 : 0
    const newest = all
      .filter(({ moves }) => moves)
      .toSorted((a, b) => isOpen(b) - isOpen(a))
      .slice(0, MOST)
    const lookedAt = ({ workspace }: (typeof all)[number]) => this.#lookedAt.get(workspace.id) ?? 0
    const rest = all.filter((task) => !newest.includes(task) && now - lookedAt(task) >= OTHERS_AGAIN_MS)
    const others = [
      ...rest.filter((task) => lookedAt(task) === 0).slice(0, MOST_NEW),
      ...rest
        .filter((task) => lookedAt(task) > 0)
        .toSorted((a, b) => lookedAt(a) - lookedAt(b))
        .slice(0, MOST_OTHERS),
    ]
    const tasks = [...newest, ...others]
    let worked = 0
    let failed = 0
    for (const { chat, workspace, isAtRest } of tasks) {
      if (this.#closed) return
      this.#lookedAt.set(workspace.id, now)
      if (this.#lookingAt.has(workspace.id)) continue
      if (isAtRest && !(await this.#hasUnknown(workspace))) continue
      try {
        // One that has nothing on GitHub says nothing of whether GitHub answers.
        if (await this.#lookAt(chat, workspace, now)) worked++
      } catch {
        // No `gh`, not signed in to it, or no internet: the board shows what was known, and it looks again later.
        failed++
      }
    }
    if (this.#closed) return
    this.#failed = worked === 0 && failed > 0 ? this.#failed + 1 : 0
    this.#skip = Math.min(this.#failed, MOST_SKIPPED)
    const silent = this.#failed > 0 ? (this.#silent ?? now) : null
    if (worked + failed === 0 && silent === this.#silent) return
    this.#silent = silent
    for (const [id, pulls] of this.#known) {
      const shown = shownOf(pulls)
      if (shown && this.#store.findWorkspace(id) && !(isOver(shown) && now - shown.at > ENDED_MS)) continue
      this.#known.delete(id)
      this.#asked.delete(id)
      this.#askedIn.delete(id)
    }
    this.#keep()
  }

  /** Writes down what is known. */
  #keep(): void {
    this.#store.setPulls(this.known())
  }

  /**
   * The last turn of a task, when what GitHub says of this commit is about all that the task has done until its end.
   * `undefined`: it works, or it has something that is not committed or not pushed, or Vecdo cannot tell.
   */
  async #covers(
    chatId: string,
    { workspaceId, url, sha }: BotPull,
    before: KnownPull | undefined,
  ): Promise<string | undefined> {
    const ended = () => {
      const turn = this.#store.findChat(chatId)?.lastTurn
      return turn && turn.status !== 'running' ? turn.id : undefined
    }
    const turnId = ended()
    if (!turnId || (before?.covers === turnId && before.sha === sha)) return turnId
    const of = `${turnId} ${sha}`
    if (this.#more.get(url) === of) return undefined
    const isAll = await this.read(() => this.#isAllIn(workspaceId, sha)).catch(() => null)
    if (isAll === false) this.#more.set(url, of)
    // It may have begun to work again while its files were read.
    return isAll === true && ended() === turnId ? turnId : undefined
  }

  /**
   * Whether a task at rest made a branch of which Vecdo does not know what became, like one from before it looked for all
   * of them. That is read once since the engine runs, and GitHub is asked only where there is one.
   */
  async #hasUnknown(workspace: Workspace): Promise<boolean> {
    this.#lookedThrough.add(workspace.id)
    const known = this.of(workspace.id)
    const places = await this.#placesOf(workspace).catch(() => [])
    return places.some(({ branches }) =>
      branches.some(
        ({ name, made, byLog }) =>
          byLog && made && !known.some((one) => one.branch === name && one.sha === made.tip && isOver(one)),
      ),
    )
  }

  #lookAt(chat: Chat, workspace: Workspace, now: number): Promise<boolean> {
    const { id } = workspace
    const looking = this.#ask(chat, workspace, now).finally(() => this.#lookingAt.delete(id))
    this.#lookingAt.set(id, looking)
    return looking
  }

  /**
   * Asks GitHub for the pull requests of a task in all of its repositories, and tells of each what has ended since the last
   * look. Gives whether it was asked: not where none of them is there.
   */
  async #ask(chat: Chat, workspace: Workspace, now: number): Promise<boolean> {
    const { id } = workspace
    const places = await this.#placesOf(workspace)
    const all = this.#known.get(id) ?? []
    const pulls: KnownPull[] = []
    const looks: { pull: KnownPull; before: KnownPull | undefined; isFirst: boolean }[] = []
    const askedIn = new Set(this.#askedIn.get(id))
    const failed: unknown[] = []
    for (const place of places) {
      // In another repository the same number is another one, like when the project got a new server.
      const known = all.filter(({ repo = places[0]?.repo }) => repo === place.repo)
      try {
        const found = await this.#find(place, known, { id, turn: chat.lastTurn, now })
        const isFirst = known.length === 0 && !askedIn.has(place.repo)
        const there: typeof looks = []
        for (const one of found) {
          const before = known.find(({ number }) => number === one.number)
          there.push({ pull: await this.#one(place, chat, workspace, one, { before, now }), before, isFirst })
        }
        looks.push(...there)
        // Nothing changes any more in one that ended, also when its branch is gone here. An open one that is not there is gone.
        pulls.push(...known.filter((one) => isOver(one) && !found.some(({ number }) => number === one.number)))
        askedIn.add(place.repo)
      } catch (error) {
        // One repository that the user cannot reach says nothing of the others.
        pulls.push(...known)
        failed.push(error)
      }
    }
    if (this.#closed) return true
    if (failed.length > 0 && failed.length === places.length) throw failed[0]
    // A look that began before another one and ends after it does not say that nobody has asked since.
    this.#asked.set(id, Math.max(now, this.#asked.get(id) ?? 0))
    if (places.length === 0) return false
    this.#askedIn.set(id, askedIn)
    pulls.push(...looks.map(({ pull }) => pull))
    if (pulls.length > 0) this.#known.set(id, pulls)
    else this.#known.delete(id)
    const shown = shownOf(pulls)
    for (const { pull, before, isFirst } of looks) {
      if (isAsBefore(pull, before) || pull.state === 'running' || pull.state === 'none') continue
      // Those that ended before Vecdo looked there for the first time are no news, but for the one that is shown.
      if (!isFirst || !isOver(pull) || pull === shown) this.#ended(pull, chat.id)
    }
    return true
  }

  /**
   * The pull requests of a task in one repository as GitHub has them now, the oldest first: those of its branches there,
   * and by their numbers the one that is shown and those that were open at the last look, also when their branches are gone
   * here. They are only shown and told by this: whether one is the task's own, a merge looks at itself (merging.ts).
   */
  async #find(
    { repo, branches }: Place,
    known: readonly KnownPull[],
    { id, turn, now }: { id: string; turn: Chat['lastTurn']; now: number },
  ): Promise<Found[]> {
    const found = new Map<number, Found>()
    const ask = async (which: string | number, byLog: boolean, since = 0): Promise<boolean> => {
      const pull = await this.#github.pullRequestOf(repo, which)
      // One from a fork only has a branch with the same name, and a name like "12" is a number to gh. And one that is older
      // than the branch that the task made is of another one that was called the same.
      if (!pull || pull.isCrossRepository || (typeof which === 'string' && pull.headRefName !== which)) return false
      if (pull.openedAt !== undefined && pull.openedAt < since - CLOCKS_MS) return false
      if (!found.has(pull.number)) found.set(pull.number, { ...pull, byLog })
      return true
    }
    const without = this.#without.get(id) ?? new Map<string, { of: string; at: number }>()
    this.#without.set(id, without)
    let asked = 0
    for (const { name, made, byLog } of branches) {
      if (!made || !byLog) {
        await ask(name, false)
        continue
      }
      // Nothing more comes from a branch of which the newest commit went in, and with none there is none until the task
      // goes on, or somebody opens one by hand.
      const isIn = known.some((one) => one.state === 'merged' && one.branch === name && one.sha === made.tip)
      const key = `${repo} ${name}`
      const of = `${made.tip} ${turn?.id} ${turn?.status}`
      const none = without.get(key)
      const isOfNow = turn?.status === 'running' && made.since >= turn.createdAt - CLOCKS_MS
      if (isIn || (none?.of === of && !isOfNow && now - none.at < OTHERS_AGAIN_MS)) continue
      if (asked++ === MOST_BRANCHES) break
      if (await ask(name, true, made.since)) without.delete(key)
      else without.set(key, { of, at: now })
    }
    const shown = shownOf(known)
    for (const one of known)
      if (!found.has(one.number) && (one === shown || !isOver(one))) await ask(one.number, one.byLog ?? false)
    return [...found.values()].toSorted((a, b) => a.number - b.number)
  }

  /** One as it is kept: how GitHub has it now, and since when. */
  async #one(
    place: Place,
    chat: Chat,
    workspace: Workspace,
    found: Found,
    { before, now }: { before: KnownPull | undefined; now: number },
  ): Promise<KnownPull> {
    const is = await this.#isNow(place, workspace, found, before, now)
    const goesElsewhere = before?.base !== undefined && before.base !== is.base
    const isSame = isAsBefore(is, before) && !goesElsewhere && isMovedBy(is) === isMovedBy(before)
    // One that is seen for the first time may be so for long: since GitHub says that it ended, or else not later than its
    // task last did something, or than it was opened after that.
    const first = Math.min(now, is.endedAt ?? Math.max(chat.updatedAt, found.openedAt ?? 0))
    const since = !before ? first : isSame ? before.since : now
    const covers = is.passed ? await this.#covers(chat.id, is, before) : undefined
    return { ...is, since, ...(covers ? { covers } : {}) }
  }

  /** What is told of a pull request. `before`: how it was at the last look. */
  async #isNow(
    { repo, beside }: Place,
    { id: workspaceId, projectId }: Workspace,
    found: Found,
    before: KnownPull | undefined,
    now: number,
  ): Promise<Omit<KnownPull, 'since'> & { passed: boolean }> {
    const running = found.state === 'OPEN' ? await this.#github.ci(repo, found.headRefOid) : []
    const state = found.state === 'MERGED' ? 'merged' : found.state === 'CLOSED' ? 'closed' : stateOf(running)
    const { number, title, url, headRefOid: sha, isDraft: draft, mergeable, baseRefName: base } = found
    // Merged before Vecdo saw that its checks passed: that is asked, and not known when GitHub does not say it.
    const wasGreen = before?.sha === sha && (before.state === 'green' || before.passed === true)
    const isUnseen = state === 'merged' && !wasGreen
    const checks = isUnseen ? await this.#github.ci(repo, sha).catch(() => []) : []
    const passed = state === 'green' || (state === 'merged' && (wasGreen || stateOf(checks) === 'green'))
    // GitHub finds it out only when somebody asks, and says so meanwhile: until then it is as it was for this commit.
    const conflicts =
      mergeable === 'UNKNOWN' ? before?.sha === sha && before.conflicts === true : mergeable === 'CONFLICTING'
    const { name: project } = this.#store.getProject(projectId)
    const { mergesItself, review, byLog } = found
    const moves = {
      ...{ ...(mergesItself ? { mergesItself } : {}), ...(review ? { review } : {}) },
      ...(running.some((one) => one.state === 'not-run') ? { notRun: true } : {}),
    }
    const is = isOver({ state }) ? {} : { ...(conflicts ? { conflicts } : {}), ...(draft ? { draft } : {}), ...moves }
    const files = isOver({ state }) ? undefined : await this.#files(repo, found, before)
    return {
      ...{ workspaceId, project, number, title, url, state, ...is, sha, at: now, passed },
      ...{ repo, ...(beside ? { beside } : {}), base, branch: found.headRefName, ...(files ? { files } : {}) },
      ...(found.endedAt === undefined ? {} : { endedAt: found.endedAt }),
      ...(byLog ? { byLog } : {}),
    }
  }

  /** What it changes, asked once for a commit. Without it, only the order in which they go in is not as good. */
  async #files(repo: string, now: PullRequest, before: KnownPull | undefined): Promise<KnownPull['files']> {
    if (before?.files && before.sha === now.headRefOid && before.base === now.baseRefName) return before.files
    return this.#github.filesOf(repo, now.number).catch(() => undefined)
  }
}
