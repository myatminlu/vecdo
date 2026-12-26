import type { BotPull, Workspace } from '@vecdo/protocol'
import { pullLine } from './bot-pull-line.ts'
import { type CiCheck, type GitHub, type PullRequest, repositoryOf } from './github.ts'
import type { KnownPull, KnownPulls, Store } from './store.ts'

// The pull requests of the tasks that Vecdo Bot leads, which the engine looks at itself with the GitHub CLI, every few
// minutes and without a model. The bot is woken only when the checks of one end, for each commit once. How they were is
// kept in the database, so that the user hears what changed while they were away also after a restart (while-away.ts).

/** A task that nobody used for this long has no pull request that moves, unless one is known to be open. */
const LOOKED_AT_MS = 3 * 24 * 60 * 60_000
/** How many tasks are looked at in a round at most, the newest first, so that GitHub is not asked all the time. */
const MOST = 20
/**
 * And so many of all the others in turn, each again only after a while: one that waits for a week, or that nobody looked
 * at yet, like in a task that was handed over, is what the round of the bot is for (bot-rounds.ts).
 */
const MOST_OTHERS = 5
const OTHERS_AGAIN_MS = 6 * 60 * 60_000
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
const isOver = ({ state }: Pick<BotPull, 'state'>) => state === 'merged' || state === 'closed'

export class BotPulls {
  readonly #store: Store
  readonly #github: Pick<GitHub, 'pullRequestOf' | 'ci' | 'filesOf'>
  readonly #origin: (workspaceId: string) => Promise<string | null>
  /** Whether a commit is all that a task has done in its folders. */
  readonly #isAllIn: (workspaceId: string, commit: string) => Promise<boolean>
  /** The checks of a pull request have ended, or it was merged or closed. */
  readonly #ended: (pull: KnownPull, chatId: string) => void
  readonly #known: Map<string, KnownPull>
  /** When GitHub was last asked for the pull request of a task, also where there is none. */
  readonly #asked = new Map<string, number>()
  /** The turn and the commit for which the folders of a task had more than its pull request, so that it is read once. */
  readonly #more = new Map<string, string>()
  /** Since when GitHub gives no answer. */
  #silent: number | null
  /** When each of the others was looked at, by its workspace. */
  readonly #lookedAt = new Map<string, number>()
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
    const { list, silent } = this.#store.getPulls()
    this.#known = new Map(list.map((pull) => [pull.workspaceId, pull]))
    this.#silent = silent
  }

  /** The engine ends: what GitHub still says is not written any more, and is asked again after the start. */
  close(): void {
    this.#closed = true
  }

  /**
   * Those that are open, and those that ended since a time, the newest look first, with the order in which they go in
   * best (bot-pull-line.ts).
   */
  list(from: number): BotPull[] {
    const shown = [...this.#known.values()].filter((pull) => {
      if (this.#store.findWorkspace(pull.workspaceId)?.archivedAt !== null) return false
      return !isOver(pull) || pull.since >= from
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
          ...is
        } = pull
        const place = line.get(pull.url)
        return place ? { ...is, line: place } : is
      })
  }

  /** All that it knows, also of tasks that were put away since, each with since when it is so. */
  known(): KnownPulls {
    return { list: [...this.#known.values()], silent: this.#silent }
  }

  /** When GitHub last said whether a task has a pull request, and how it is. `null`: not since Vecdo runs. */
  askedAt(workspaceId: string): number | null {
    return this.#asked.get(workspaceId) ?? null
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
        const known = this.#known.get(workspace.id)
        // One that ended is looked at again only when its task went on after it, maybe with another one.
        if (known && isOver(known) && chat.updatedAt <= known.at) return []
        return [{ chat, workspace, moves: known !== undefined || now - chat.updatedAt <= LOOKED_AT_MS }]
      })
      .toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt)
    const newest = all.filter(({ moves }) => moves).slice(0, MOST)
    const lookedAt = ({ workspace }: (typeof all)[number]) => this.#lookedAt.get(workspace.id) ?? 0
    const others = all
      .filter((task) => !newest.includes(task) && now - lookedAt(task) >= OTHERS_AGAIN_MS)
      .toSorted((a, b) => lookedAt(a) - lookedAt(b))
      .slice(0, MOST_OTHERS)
    const tasks = [...newest, ...others]
    let worked = 0
    let failed = 0
    for (const { chat, workspace } of tasks) {
      if (this.#closed) return
      this.#lookedAt.set(workspace.id, now)
      try {
        const pulls = await this.#pullsOf(workspace, now)
        worked++
        this.#asked.set(workspace.id, now)
        for (const pull of pulls) {
          const before = this.#known.get(workspace.id)
          const isSame = before?.sha === pull.sha && before.state === pull.state
          const same = isSame && (before.conflicts ?? false) === (pull.conflicts ?? false)
          const wasGreen = before?.sha === pull.sha && (before.state === 'green' || before.passed === true)
          // One that was not known yet may be so for long: not later than its task last did something.
          const since = same ? before.since : before ? now : Math.min(now, chat.updatedAt)
          const passed = pull.state === 'merged' ? wasGreen || pull.passed : pull.state === 'green'
          const covers = passed ? await this.#covers(chat.id, pull, before) : undefined
          if (this.#closed) return
          const is = { ...pull, since, passed, ...(covers ? { covers } : {}) }
          this.#known.set(workspace.id, is)
          if (!isSame && pull.state !== 'running' && pull.state !== 'none') this.#ended(is, chat.id)
        }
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
    for (const [id, pull] of this.#known)
      if (!this.#store.findWorkspace(id) || (isOver(pull) && now - pull.at > ENDED_MS)) this.#known.delete(id)
    this.#store.setPulls(this.known())
  }

  /**
   * The last turn of a task, when what GitHub says of this commit is about all that the task has done until its end.
   * `undefined`: it works, or it has something that is not committed or not pushed, or Vecdo cannot tell.
   */
  async #covers(
    chatId: string,
    { workspaceId, sha }: BotPull,
    before: KnownPull | undefined,
  ): Promise<string | undefined> {
    const ended = () => {
      const turn = this.#store.findChat(chatId)?.lastTurn
      return turn && turn.status !== 'running' ? turn.id : undefined
    }
    const turnId = ended()
    if (!turnId || (before?.covers === turnId && before.sha === sha)) return turnId
    const of = `${turnId} ${sha}`
    if (this.#more.get(workspaceId) === of) return undefined
    const isAll = await this.#isAllIn(workspaceId, sha).catch(() => null)
    if (isAll === false) this.#more.set(workspaceId, of)
    // It may have begun to work again while its files were read.
    return isAll === true && ended() === turnId ? turnId : undefined
  }

  /**
   * The pull requests of a task, which are followed one after the other: the known one until nothing changes in it any
   * more, also when its branch is gone here, then that of the branch that Vecdo made for the task, and then the oldest
   * open one of the branches that the engine saw the task make itself (own-branches.ts). When none is open, it is the
   * newest, so that an older one that was merged is never told once more. The last of these is the one that is meant now.
   * Before it comes the known one when it has just ended, or nobody would hear of its merge. They are only shown and told
   * by this: whether one is the task's own, a merge looks at itself (merging.ts).
   */
  async #find(repository: string, { id, path, branch }: Workspace): Promise<PullRequest[]> {
    const ask = async (which: string | number) => {
      const pull = await this.#github.pullRequestOf(repository, which)
      // One from a fork only has a branch with the same name.
      return pull?.isCrossRepository ? null : pull
    }
    const first = await ask(branch)
    const known = this.#known.get(id)
    // Its number is another one in another repository, like when the project got a new server.
    const isHere = known !== undefined && (known.repo ?? repository) === repository
    const last = !isHere ? null : known.number === first?.number ? first : await ask(known.number)
    if (last?.state === 'OPEN') return [last]
    const all = [first, last]
    if (first?.state !== 'OPEN')
      for (const one of this.#store.ownBranches(id))
        if (one.path === path && one.branch !== branch) all.push(await ask(one.branch))
    const found = all.filter((pull) => pull !== null).toSorted((a, b) => a.number - b.number)
    const meant = found.find(({ state }) => state === 'OPEN') ?? found.at(-1)
    if (!meant) return []
    const hasEnded = known && last && !isOver(known) && last.number !== meant.number
    return hasEnded ? [last, meant] : [meant]
  }

  async #pullsOf(workspace: Workspace, now: number): Promise<Omit<KnownPull, 'since'>[]> {
    const origin = await this.#origin(workspace.id)
    const repository = origin && repositoryOf(origin)
    if (!repository) return []
    const found = await this.#find(repository, workspace)
    return Promise.all(found.map((pull) => this.#one(repository, workspace, pull, now)))
  }

  async #one(
    repository: string,
    { id: workspaceId, projectId }: Workspace,
    found: PullRequest,
    now: number,
  ): Promise<Omit<KnownPull, 'since'>> {
    const state =
      found.state === 'MERGED'
        ? 'merged'
        : found.state === 'CLOSED'
          ? 'closed'
          : stateOf(await this.#github.ci(repository, found.headRefOid))
    const { number, title, url, headRefOid: sha, isDraft: draft, mergeable, baseRefName: base } = found
    // Merged before Vecdo saw its checks: whether they passed is asked once, and not known when GitHub does not say it.
    const checks = state === 'merged' ? await this.#github.ci(repository, sha).catch(() => []) : []
    const passed = state === 'green' || stateOf(checks) === 'green'
    // GitHub finds it out only when somebody asks, and says so meanwhile: until then it is as it was for this commit.
    const before = this.#known.get(workspaceId)
    const conflicts =
      mergeable === 'UNKNOWN' ? before?.sha === sha && before.conflicts === true : mergeable === 'CONFLICTING'
    const { name: project } = this.#store.getProject(projectId)
    const is = isOver({ state }) ? {} : { ...(conflicts ? { conflicts } : {}), ...(draft ? { draft } : {}) }
    const files = isOver({ state }) ? undefined : await this.#files(repository, found, before)
    return {
      ...{ workspaceId, project, number, title, url, state, ...is, sha, at: now, passed },
      ...{ repo: repository, base, branch: found.headRefName, ...(files ? { files } : {}) },
    }
  }

  /** What it changes, asked once for a commit. Without it, only the order in which they go in is not as good. */
  async #files(repo: string, now: PullRequest, before: KnownPull | undefined): Promise<KnownPull['files']> {
    if (before?.files && before.sha === now.headRefOid && before.base === now.baseRefName) return before.files
    return this.#github.filesOf(repo, now.number).catch(() => undefined)
  }
}
