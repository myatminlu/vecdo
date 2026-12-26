import type { BotPull } from '@vecdo/protocol'
import { type CiCheck, type GitHub, repositoryOf } from './github.ts'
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
  readonly #github: Pick<GitHub, 'pullRequestOf' | 'ci'>
  readonly #origin: (workspaceId: string) => Promise<string | null>
  /** The checks of a pull request have ended, or it was merged or closed. */
  readonly #ended: (pull: BotPull, chatId: string) => void
  readonly #known: Map<string, KnownPull>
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
    github: Pick<GitHub, 'pullRequestOf' | 'ci'>
    origin: (workspaceId: string) => Promise<string | null>
    ended: (pull: BotPull, chatId: string) => void
  }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#origin = parts.origin
    this.#ended = parts.ended
    const { list, silent } = this.#store.getPulls()
    this.#known = new Map(list.map((pull) => [pull.workspaceId, pull]))
    this.#silent = silent
  }

  /** The engine ends: what GitHub still says is not written any more, and is asked again after the start. */
  close(): void {
    this.#closed = true
  }

  /** Those that are open, and those that ended since a time, the newest look first. */
  list(from: number): BotPull[] {
    return [...this.#known.values()]
      .filter((pull) => {
        if (this.#store.findWorkspace(pull.workspaceId)?.archivedAt !== null) return false
        return !isOver(pull) || pull.since >= from
      })
      .toSorted((a, b) => b.number - a.number)
      .map(({ since: _, ...pull }) => pull)
  }

  /** All that it knows, also of tasks that were put away since, each with since when it is so. */
  known(): KnownPulls {
    return { list: [...this.#known.values()], silent: this.#silent }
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
        const pull = await this.#one(workspace.id, workspace.projectId, workspace.branch, now)
        worked++
        if (!pull) continue
        const before = this.#known.get(workspace.id)
        const isSame = before?.sha === pull.sha && before.state === pull.state
        const same = isSame && (before.conflicts ?? false) === (pull.conflicts ?? false)
        // One that was not known yet may be so for long: not later than its task last did something.
        const since = same ? before.since : before ? now : Math.min(now, chat.updatedAt)
        this.#known.set(workspace.id, { ...pull, since })
        if (!isSame && pull.state !== 'running' && pull.state !== 'none') this.#ended(pull, chat.id)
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

  async #one(workspaceId: string, projectId: string, branch: string, now: number): Promise<BotPull | null> {
    const origin = await this.#origin(workspaceId)
    const repository = origin && repositoryOf(origin)
    if (!repository) return null
    const found = await this.#github.pullRequestOf(repository, branch)
    if (!found) return null
    const state =
      found.state === 'MERGED'
        ? 'merged'
        : found.state === 'CLOSED'
          ? 'closed'
          : stateOf(await this.#github.ci(repository, found.headRefOid))
    const { number, title, url, headRefOid: sha, isDraft: draft, mergeable } = found
    // GitHub finds it out only when somebody asks, and says so meanwhile: until then it is as it was for this commit.
    const before = this.#known.get(workspaceId)
    const conflicts =
      mergeable === 'UNKNOWN' ? before?.sha === sha && before.conflicts === true : mergeable === 'CONFLICTING'
    const { name: project } = this.#store.getProject(projectId)
    const is = isOver({ state }) ? {} : { ...(conflicts ? { conflicts } : {}), ...(draft ? { draft } : {}) }
    return { workspaceId, project, number, title, url, state, ...is, sha, at: now }
  }
}
