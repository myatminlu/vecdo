import type { BotPull, Chat, Workspace } from '@vecdo/protocol'
import { pullLine } from './bot-pull-line.ts'
import { type CiCheck, type GitHub, type PullRequest, repositoryOf } from './github.ts'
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

/** Those of a task as they count for it: the open ones, the oldest first, and then the others, the last one that ended first. */
function inOrder(pulls: readonly KnownPull[]): KnownPull[] {
  const open = pulls.filter((pull) => !isOver(pull)).toSorted((a, b) => a.number - b.number)
  const over = pulls.filter(isOver).toSorted((a, b) => b.since - a.since || b.number - a.number)
  return [...open, ...over]
}

/** The one that is shown for a task. */
const shownOf = (pulls: readonly KnownPull[] = []): KnownPull | undefined => inOrder(pulls)[0]

/** The same commit, of which GitHub says the same. */
const isAsBefore = (pull: Pick<BotPull, 'sha' | 'state'>, before: KnownPull | undefined) =>
  before?.sha === pull.sha && before.state === pull.state

export class BotPulls {
  readonly #store: Store
  readonly #github: Pick<GitHub, 'pullRequestOf' | 'ci' | 'filesOf'>
  readonly #origin: (workspaceId: string) => Promise<string | null>
  /** Whether a commit is all that a task has done in its folders. */
  readonly #isAllIn: (workspaceId: string, commit: string) => Promise<boolean>
  /** The checks of a pull request have ended, or it was merged or closed. */
  readonly #ended: (pull: KnownPull, chatId: string) => void
  /**
   * All that is known of each task, by its workspace. A task can have several, one after the other or at once, and each
   * is told by itself: so none is missed while another one is shown, and none is told once more after it.
   */
  readonly #known = new Map<string, KnownPull[]>()
  /** When GitHub was last asked for the pull request of a task, also where there is none. */
  readonly #asked = new Map<string, number>()
  /** The turn and the commit for which the folders of a task had more than a pull request, so that it is read once. */
  readonly #more = new Map<string, string>()
  /** Since when GitHub gives no answer. */
  #silent: number | null
  /** When each of the others was looked at, by its workspace. */
  readonly #lookedAt = new Map<string, number>()
  /** The looks at one task that run now, by its workspace, so that nothing is told twice. */
  readonly #lookingAt = new Map<string, Promise<void>>()
  /** Whether the repository of a task is on GitHub, by its workspace. */
  readonly #onGitHub = new Map<string, boolean>()
  /** What git reads now in the folders of tasks. */
  readonly #reading = new Set<Promise<unknown>>()
  #looking: Promise<void> | null = null
  #failed = 0
  #skip = 0
  #closed = false

  constructor(parts: {
    store: Store
    github: Pick<GitHub, 'pullRequestOf' | 'ci' | 'filesOf'>
    origin: (workspaceId: string) => Promise<string | null>
    isAllIn: (workspaceId: string, commit: string) => Promise<boolean>
    ended: (pull: KnownPull, chatId: string) => void
  }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#origin = parts.origin
    this.#isAllIn = parts.isAllIn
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

  /** Where origin of a task is. `null`: it has none, or the engine ends. */
  origin(workspaceId: string): Promise<string | null> {
    return this.read(() => this.#origin(workspaceId))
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
    return shown
      .toSorted((a, b) => b.number - a.number)
      .map((pull) => {
        const {
          since: _since,
          passed: _passed,
          covers: _covers,
          repo: _repo,
          branch: _branch,
          files: _files,
          endedAt: _endedAt,
          ...is
        } = pull
        const place = line.get(pull.url)
        return place ? { ...is, line: place } : is
      })
  }

  /** The one that is shown for each task, also of those that were put away since, each with since when it is so. */
  known(): KnownPulls {
    return { list: [...this.#known.values()].flatMap((pulls) => shownOf(pulls) ?? []), silent: this.#silent }
  }

  /** All that is known of one task, the one that is shown for it first. */
  of(workspaceId: string): readonly KnownPull[] {
    return inOrder(this.#known.get(workspaceId) ?? [])
  }

  /** When GitHub last said whether a task has a pull request, and how it is. `null`: not since Vecdo runs. */
  askedAt(workspaceId: string): number | null {
    return this.#asked.get(workspaceId) ?? null
  }

  /** Whether the repository of a task is on GitHub. `null`: nobody has looked yet. */
  isOnGitHub(workspaceId: string): boolean | null {
    return this.#onGitHub.get(workspaceId) ?? null
  }

  /** Finds out where the repository of a task is, which asks GitHub nothing. */
  async finds(chatId: string): Promise<void> {
    const id = this.#store.findChat(chatId)?.workspaceId
    if (id && !this.#onGitHub.has(id)) await this.#repositoryOf(id).catch(() => null)
  }

  /** Looks at the pull requests of one task at once, like when its turn has ended. Nothing while GitHub gives no answer. */
  async lookAt(chatId: string, now: number): Promise<void> {
    const chat = this.#store.findChat(chatId)
    const workspace = chat && this.#store.findWorkspace(chat.workspaceId)
    if (this.#silent !== null || !workspace || workspace.archivedAt !== null || workspace.copy) return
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

  async #repositoryOf(workspaceId: string): Promise<string | null> {
    const origin = await this.origin(workspaceId)
    const repository = origin && repositoryOf(origin)
    this.#onGitHub.set(workspaceId, Boolean(repository))
    return repository || null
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
        if (!workspace || workspace.archivedAt !== null || workspace.copy || !chat.lastTurn) return []
        const known = shownOf(this.#known.get(workspace.id))
        // One that ended is looked at again only when its task went on after it, maybe with another one.
        if (known && isOver(known) && chat.updatedAt <= known.at) return []
        return [{ chat, workspace, moves: known !== undefined || now - chat.updatedAt <= LOOKED_AT_MS }]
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
    for (const { chat, workspace } of tasks) {
      if (this.#closed) return
      this.#lookedAt.set(workspace.id, now)
      if (this.#lookingAt.has(workspace.id)) continue
      try {
        await this.#lookAt(chat, workspace, now)
        worked++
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
    }
    this.#keep()
  }

  /** Writes down what is known. */
  #keep(): void {
    const shown = this.known()
    const rest = [...this.#known.values()].flat().filter((pull) => !shown.list.includes(pull))
    this.#store.setPulls({ ...shown, others: rest })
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

  #lookAt(chat: Chat, workspace: Workspace, now: number): Promise<void> {
    const { id } = workspace
    const looking = this.#ask(chat, workspace, now).finally(() => this.#lookingAt.delete(id))
    this.#lookingAt.set(id, looking)
    return looking
  }

  /** Asks GitHub for the pull requests of a task, and tells of each what has ended since the last look. */
  async #ask(chat: Chat, workspace: Workspace, now: number): Promise<void> {
    const { id } = workspace
    const repository = await this.#repositoryOf(id)
    if (!repository) return void this.#asked.set(id, now)
    const all = this.#known.get(id) ?? []
    // In another repository the same number is another one, like when the project got a new server.
    const known = all.filter(({ repo = repository }) => repo === repository)
    const found = await this.#find(repository, workspace, known)
    const looks: { pull: KnownPull; before: KnownPull | undefined }[] = []
    for (const one of found) {
      const before = known.find(({ number }) => number === one.number)
      const is = await this.#one(repository, workspace, one, before, now)
      const isSame = isAsBefore(is, before) && (before?.conflicts ?? false) === (is.conflicts ?? false)
      // One of a task of which none was known yet may be so for long: not later than its task last did something.
      const since = isSame && before ? before.since : known.length > 0 ? now : Math.min(now, chat.updatedAt)
      const covers = is.passed ? await this.#covers(chat.id, is, before) : undefined
      looks.push({ pull: { ...is, since, ...(covers ? { covers } : {}) }, before })
    }
    if (this.#closed) return
    // Those that ended before Vecdo looked at this task for the first time are no news, but for the one that is shown.
    const isFirst = known.length === 0 && (all.length > 0 || !this.#asked.has(id))
    this.#asked.set(id, now)
    // Nothing changes any more in one that ended, also when its branch is gone here. An open one that is not there is gone.
    const ended = known.filter((one) => isOver(one) && !found.some(({ number }) => number === one.number))
    const pulls = [...ended, ...looks.map(({ pull }) => pull)]
    if (pulls.length > 0) this.#known.set(id, pulls)
    else this.#known.delete(id)
    const shown = shownOf(pulls)
    for (const { pull, before } of looks) {
      if (isAsBefore(pull, before) || pull.state === 'running' || pull.state === 'none') continue
      if (!isFirst || !isOver(pull) || pull === shown) this.#ended(pull, chat.id)
    }
  }

  /**
   * The pull requests of a task as GitHub has them now, the oldest first: those of the branch that Vecdo made for it and
   * of the branches that the engine saw it make itself (own-branches.ts), and by their numbers the one that is shown and
   * those that were open at the last look, also when their branches are gone here. They are only shown and told by this:
   * whether one is the task's own, a merge looks at itself (merging.ts).
   */
  async #find(
    repository: string,
    { id, path, branch }: Workspace,
    known: readonly KnownPull[],
  ): Promise<PullRequest[]> {
    const found = new Map<number, PullRequest>()
    const ask = async (which: string | number) => {
      const pull = await this.#github.pullRequestOf(repository, which)
      // One from a fork only has a branch with the same name, and a name like "12" is a number to gh.
      if (!pull || pull.isCrossRepository || (typeof which === 'string' && pull.headRefName !== which)) return
      found.set(pull.number, pull)
    }
    const made = this.#store
      .ownBranches(id)
      .filter((one) => one.path === path)
      .toSorted((a, b) => b.since - a.since)
      .slice(0, MOST_BRANCHES)
    for (const name of new Set([branch, ...made.map((one) => one.branch)])) await ask(name)
    const shown = shownOf(known)
    for (const one of known) if (!found.has(one.number) && (one === shown || !isOver(one))) await ask(one.number)
    return [...found.values()].toSorted((a, b) => a.number - b.number)
  }

  /** What is told of a pull request. `before`: how it was at the last look. */
  async #one(
    repository: string,
    { id: workspaceId, projectId }: Workspace,
    found: PullRequest,
    before: KnownPull | undefined,
    now: number,
  ): Promise<Omit<KnownPull, 'since'> & { passed: boolean }> {
    const state =
      found.state === 'MERGED'
        ? 'merged'
        : found.state === 'CLOSED'
          ? 'closed'
          : stateOf(await this.#github.ci(repository, found.headRefOid))
    const { number, title, url, headRefOid: sha, isDraft: draft, mergeable, baseRefName: base } = found
    // Merged before Vecdo saw that its checks passed: that is asked, and not known when GitHub does not say it.
    const wasGreen = before?.sha === sha && (before.state === 'green' || before.passed === true)
    const isUnseen = state === 'merged' && !wasGreen
    const checks = isUnseen ? await this.#github.ci(repository, sha).catch(() => []) : []
    const passed = state === 'green' || (state === 'merged' && (wasGreen || stateOf(checks) === 'green'))
    // GitHub finds it out only when somebody asks, and says so meanwhile: until then it is as it was for this commit.
    const conflicts =
      mergeable === 'UNKNOWN' ? before?.sha === sha && before.conflicts === true : mergeable === 'CONFLICTING'
    const { name: project } = this.#store.getProject(projectId)
    const is = isOver({ state }) ? {} : { ...(conflicts ? { conflicts } : {}), ...(draft ? { draft } : {}) }
    const files = isOver({ state }) ? undefined : await this.#files(repository, found, before)
    return {
      ...{ workspaceId, project, number, title, url, state, ...is, sha, at: now, passed },
      ...{ repo: repository, base, branch: found.headRefName, ...(files ? { files } : {}) },
      ...(found.endedAt === undefined ? {} : { endedAt: found.endedAt }),
    }
  }

  /** What it changes, asked once for a commit. Without it, only the order in which they go in is not as good. */
  async #files(repo: string, now: PullRequest, before: KnownPull | undefined): Promise<KnownPull['files']> {
    if (before?.files && before.sha === now.headRefOid && before.base === now.baseRefName) return before.files
    return this.#github.filesOf(repo, now.number).catch(() => undefined)
  }
}
