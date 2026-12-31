import type { TaskPull, Workspace } from '@vecdo/protocol'
import { type GitHub, type PullRequest, repositoryOf } from './github.ts'
import type { KnownPull, Store } from './store.ts'
import { type BotPulls, isOver } from './vecdo-bot-pulls.ts'

// What became of the pull requests that ended, kept for good, as the owner asked on 2026-12-30: whatever links to one shows
// how it is now, also in a chat from long ago. What the engine knows of each while its task goes on (vecdo-bot-pulls.ts)
// is much more, is forgotten two weeks after it ended, and is not looked at any more once the task was put away.
//
// It is only shown: nobody is told of it, and nothing goes by it.

/** So many tasks that were put away are asked for in a round. */
const MOST = 10
/** One that was still open is asked for again after this long, and so is one for which nobody gave an answer. */
const AGAIN_MS = 6 * 60 * 60_000

/** One that was merged or closed: nothing changes in it any more. */
export type EndedPull = Pick<TaskPull, 'number' | 'url' | 'title' | 'at'> & {
  is: 'merged' | 'closed'
  /** When GitHub said so, by the clock of this computer, as in `KnownPull.at`. */
  heard: number
}

export interface EndedPullsParts {
  store: Pick<Store, 'getEndedPulls' | 'setEndedPulls' | 'listWorkspaces'>
  github: Pick<GitHub, 'pullRequestOf'>
  pulls: Pick<BotPulls, 'known' | 'of'>
  /** The address of the repository of a project, because a task that was put away has no folder. `null`: not known now. */
  origin: (projectId: string) => Promise<string | null>
}

export class EndedPulls {
  readonly #parts: EndedPullsParts
  /** By the task that made them. One without any was asked for, and has none. */
  readonly #kept: Map<string, readonly EndedPull[]>
  /** When GitHub was asked last for those of a task, since the engine runs. */
  readonly #asked = new Map<string, number>()
  #isNew = false
  #looking: Promise<void> | null = null
  #closed = false

  constructor(parts: EndedPullsParts) {
    this.#parts = parts
    this.#kept = new Map(Object.entries(parts.store.getEndedPulls()))
  }

  /** The engine ends: what GitHub still says is not written any more, and is asked again after the start. */
  close(): void {
    this.#closed = true
  }

  /** Those of a task that ended, but for what `known` has heard since, like that one was opened again. */
  of(workspaceId: string, known: readonly KnownPull[]): TaskPull[] {
    const kept = this.#kept.get(workspaceId) ?? []
    const isLast = (one: EndedPull) => !known.some(({ url, at }) => url === one.url && at >= one.heard)
    return kept.filter(isLast).map(({ heard: _heard, ...one }) => one)
  }

  /**
   * Keeps what ended since the last look, and asks what became of a few of those whose task was put away before that was
   * known. After each round of `BotPulls`. A look that still runs is the one that is meant.
   */
  look(now: number): Promise<void> {
    this.#looking ??= this.#look(now).finally(() => {
      this.#looking = null
    })
    return this.#looking
  }

  async #look(now: number): Promise<void> {
    const { store, pulls } = this.#parts
    const tasks = store.listWorkspaces()
    for (const { id } of tasks) {
      const over = pulls.of(id).filter(isOver)
      if (over.length > 0) this.#keep(id, over.map(kept))
    }
    if (pulls.known().silent === null) await this.#lookBack(tasks, now)
    if (!this.#isNew || this.#closed) return
    this.#isNew = false
    const there = new Set(store.listWorkspaces().map(({ id }) => id))
    for (const id of this.#kept.keys()) if (!there.has(id)) this.#kept.delete(id)
    store.setEndedPulls(Object.fromEntries(this.#kept))
  }

  /** What became of those of tasks that were put away, the last ones first, a few in each round. */
  async #lookBack(tasks: readonly Workspace[], now: number): Promise<void> {
    const asked = ({ id }: Workspace) => this.#asked.get(id) ?? 0
    const left = tasks
      .filter((task) => task.archivedAt !== null && !task.copy && this.#isLeft(task.id))
      .filter((task) => asked(task) === 0 || now - asked(task) >= AGAIN_MS)
      .toSorted((a, b) => asked(a) - asked(b) || (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
    const silent = new Set<string>()
    let asks = 0
    for (const task of left) {
      // A repository that gives no answer, like one that is gone, gives none for the other tasks of its project either.
      const isSilent = silent.has(task.projectId)
      if (!isSilent && asks === MOST) continue
      this.#asked.set(task.id, now)
      if (isSilent) continue
      asks++
      const found = await this.#find(task).catch(() => null)
      if (this.#closed) return
      if (found === null) silent.add(task.projectId)
      else if (found.every(({ state }) => state !== 'OPEN'))
        this.#keep(
          task.id,
          found.map((pull) => asEnded(pull, now)),
        )
    }
  }

  /** Whether it is not known how those of a task that was put away ended. */
  #isLeft(id: string): boolean {
    const known = this.#parts.pulls.of(id)
    return known.length === 0 ? !this.#kept.has(id) : this.#openOf(id).length > 0
  }

  /** Those of a task that were open at the last look, and of which nothing was heard since. */
  #openOf(id: string): readonly KnownPull[] {
    const known = this.#parts.pulls.of(id)
    const ended = this.of(id, known)
    return known.filter((pull) => !isOver(pull) && !ended.some(({ url }) => url === pull.url))
  }

  /**
   * Those that were open, each by its number in its own repository, because a task can have folders of several and two of
   * these can have the same number, or the one of the branch that Vecdo made for the task. `null`: no answer.
   */
  async #find({ id, projectId, branch }: Workspace): Promise<PullRequest[] | null> {
    const { github, origin } = this.#parts
    const open = this.#openOf(id)
    // The folder of its project may be on a disk that is not there now.
    const isKnown = open.length > 0 && open.every(({ repo }) => repo)
    const address = isKnown ? null : await origin(projectId)
    const own = address && repositoryOf(address)
    if (!isKnown && !own) return address ? [] : null
    const found: PullRequest[] = []
    for (const { repo, which } of open.length > 0
      ? open.map(({ repo, number }) => ({ repo, which: number }))
      : [{ repo: own, which: branch }]) {
      const repository = repo ?? own
      if (!repository) continue
      const pull = await github.pullRequestOf(repository, which)
      // One from a fork only has a branch with the same name, and a name like "12" is a number to gh.
      if (pull && !pull.isCrossRepository && (which !== branch || pull.headRefName === branch)) found.push(pull)
    }
    return found
  }

  #keep(id: string, ended: readonly EndedPull[]): void {
    const before = this.#kept.get(id)
    const isKnown = ({ url, is, at }: EndedPull) =>
      before?.some((one) => one.url === url && one.is === is && one.at === at)
    if (before && ended.every(isKnown)) return
    const others = (before ?? []).filter(({ url }) => !ended.some((one) => one.url === url))
    this.#kept.set(id, [...others, ...ended])
    this.#isNew = true
  }
}

const kept = ({ number, url, title, state, endedAt, since, at: heard }: KnownPull): EndedPull => ({
  ...{ number, url, title, is: state === 'merged' ? 'merged' : 'closed', at: endedAt ?? since, heard },
})

const asEnded = ({ number, url, title, state, endedAt }: PullRequest, heard: number): EndedPull => ({
  ...{ number, url, title, is: state === 'MERGED' ? 'merged' : 'closed', at: endedAt ?? heard, heard },
})
