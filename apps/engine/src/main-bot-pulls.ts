import type { BotPull } from '@vecdo/protocol'
import { type CiCheck, type GitHub, repositoryOf } from './github.ts'
import type { Store } from './store.ts'

// The pull requests of the tasks that the Main Bot leads, which the engine looks at itself with the GitHub CLI, every few
// minutes and without a model. The bot is woken only when the checks of one end, for each commit once.

/** A task that nobody used for this long has no pull request that moves, unless one is known to be open. */
const LOOKED_AT_MS = 3 * 24 * 60 * 60_000
/** How many tasks are looked at in a round at most, the newest first, so that GitHub is not asked all the time. */
const MOST = 20
/** After a round that only failed, like without the internet or `gh`, the next ones wait longer, up to this many. */
const MOST_SKIPPED = 6

/** What the checks of a commit come to. */
export function stateOf(checks: CiCheck[]): 'green' | 'red' | 'running' | 'none' {
  if (checks.some(({ state }) => state === 'failed')) return 'red'
  if (checks.some(({ state }) => state === 'running' || state === 'queued')) return 'running'
  // One that GitHub could not run says nothing about the work, so it is neither green nor red.
  if (checks.length === 0 || checks.some(({ state }) => state === 'not-run')) return 'none'
  return 'green'
}

export class BotPulls {
  readonly #store: Store
  readonly #github: Pick<GitHub, 'pullRequestOf' | 'ci'>
  readonly #origin: (workspaceId: string) => Promise<string | null>
  /** The checks of a pull request have ended, or it was merged or closed. */
  readonly #ended: (pull: BotPull, chatId: string) => void
  readonly #known = new Map<string, BotPull>()
  #looking: Promise<void> | null = null
  #failed = 0
  #skip = 0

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
  }

  /** Those that are open, and those that ended since a time, the newest look first. */
  list(since: number): BotPull[] {
    return [...this.#known.values()]
      .filter(({ workspaceId, state, at }) => {
        if (this.#store.findWorkspace(workspaceId)?.archivedAt !== null) return false
        return (state !== 'merged' && state !== 'closed') || at >= since
      })
      .toSorted((a, b) => b.number - a.number)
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
    const tasks = chatIds
      .flatMap((chatId) => {
        const chat = this.#store.findChat(chatId)
        const workspace = chat && this.#store.findWorkspace(chat.workspaceId)
        if (!workspace || workspace.archivedAt !== null || workspace.copy || !chat.lastTurn) return []
        const known = this.#known.get(workspace.id)
        if (known?.state === 'merged' || known?.state === 'closed') return []
        return known || now - chat.updatedAt <= LOOKED_AT_MS ? [{ chat, workspace }] : []
      })
      .toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt)
      .slice(0, MOST)
    let worked = 0
    let failed = 0
    for (const { chat, workspace } of tasks) {
      try {
        const pull = await this.#one(workspace.id, workspace.projectId, workspace.branch, now)
        worked++
        if (!pull) continue
        const before = this.#known.get(workspace.id)
        this.#known.set(workspace.id, pull)
        const same = before?.sha === pull.sha && before.state === pull.state
        if (!same && pull.state !== 'running' && pull.state !== 'none') this.#ended(pull, chat.id)
      } catch {
        // No `gh`, not signed in to it, or no internet: the board shows what was known, and it looks again later.
        failed++
      }
    }
    this.#failed = worked === 0 && failed > 0 ? this.#failed + 1 : 0
    this.#skip = Math.min(this.#failed, MOST_SKIPPED)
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
    const { number, title, url, headRefOid: sha } = found
    return { workspaceId, project: this.#store.getProject(projectId).name, number, title, url, state, sha, at: now }
  }
}
