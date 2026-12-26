import type { GitHub, Release } from './github.ts'
import type { KnownPull, Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { stateOf } from './vecdo-bot-pulls.ts'

// What became of a merge and of a release, as the owner asked on 2026-12-27: nobody looks there again once a task is
// done, and a main branch that broke or a release without one of its files is found by whoever comes next. The engine
// looks itself, only by reading, without a model, and says nothing while all is well.
//
// - After pull requests of its tasks went into a branch, until the newest commit of that branch has checks that ended.
//   What counts is how the branch is now, and not the commit of one merge: several that go in together are one look, and
//   what somebody mended meanwhile is no trouble.
// - After a new release of a repository in which its tasks have pull requests: its checks, and its files beside those of
//   the release before.
//
// Each trouble is told once, by the commit or the release that it is about, also after a restart (`WakeAbout.trouble`).

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
/** Checks that did not end by then are no news of the merge any more. */
const LONGEST_MS = 6 * HOUR_MS
/** So long nothing may be there, before it counts as a repository that checks nothing. */
const BEGINS_MS = 30 * MINUTE_MS
/** So long the files of a release may take to come. */
const FILES_MS = 30 * MINUTE_MS
/** A merge that is seen for the first time counts when its task did something so shortly before. */
export const JUST_MERGED_MS = 6 * HOUR_MS
/** How often releases are looked at, and in how many repositories, those with the newest pull requests first. */
const RELEASES_MS = 15 * MINUTE_MS
const MOST_REPOSITORIES = 10
/** A repository counts for so long after a pull request of a task there was last looked at. */
const LIVELY_MS = 14 * 24 * HOUR_MS
/** So many checks or files are named. */
const NAMED = 4

export interface Trouble {
  /** What it is about, the same each time, so that it is told once. */
  id: string
  kind: 'main.red' | 'release.red'
  /** The task whose pull request went in last. */
  chatId: string
  /** In words of the engine, with names of GitHub. */
  what: string
}

/** What the engine still looks at (`Store.getAfter`). */
export interface AfterState {
  merges: { repo: string; base: string; since: number; pulls: { number: number; chatId: string }[] }[]
  /** The newest release of each repository. `done`: there is nothing to look at any more. */
  releases: Record<string, { tag: string | null; at: number; done: boolean }>
}

type Sees = Pick<GitHub, 'commitOf' | 'ci' | 'releases'>

/** The name of a file without the numbers of its version, so that it is the same in each release. */
const sameName = (name: string): string => name.replace(/\d+(\.\d+)+/g, '*')

/** Some names in a line, and how many more there are. */
function named(names: readonly string[]): string {
  const some = [...new Set(names)].map((name) => inLine(name, 60))
  const more = some.length - NAMED
  return `${some.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/** What is wrong with a release beside the one before it, in words. */
export function wrongWith(release: Release, before: Release | undefined): string[] {
  const cut = release.files.filter(({ isUp }) => !isUp).map(({ name }) => name)
  const names = new Set(release.files.map(({ name }) => sameName(name)))
  const gone = (before?.files ?? []).map(({ name }) => sameName(name)).filter((name) => !names.has(name))
  return [
    ...(cut.length > 0 ? [`not there to the end: ${named(cut)}`] : []),
    ...(gone.length > 0 ? [`without ${named(gone)}, which ${inLine(before?.tag ?? '', 40)} had`] : []),
  ]
}

export class BotAfter {
  readonly #store: Store
  readonly #github: Sees
  /** Tells a trouble. The same one twice is told once. */
  readonly #tells: (trouble: Trouble) => void
  #releasesAt = 0
  #looking: Promise<void> | null = null
  #closed = false

  constructor(parts: { store: Store; github: Sees; tells: (trouble: Trouble) => void }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#tells = parts.tells
  }

  close(): void {
    this.#closed = true
  }

  /** A pull request of a task went into its branch. */
  merged(repo: string, base: string, pull: { number: number; chatId: string }, now: number): void {
    const state = this.#store.getAfter()
    const same = state.merges.find((one) => one.repo === repo && one.base === base)
    const others = state.merges.filter((one) => one !== same)
    const pulls = [...(same?.pulls ?? []).filter(({ number }) => number !== pull.number), pull]
    this.#store.setAfter({ ...state, merges: [...others, { repo, base, since: now, pulls }] })
  }

  /** Looks at all that is still open. `pulls`: what is known of the pull requests of its tasks, by their repositories. */
  look(pulls: readonly KnownPull[], now: number): Promise<void> {
    this.#looking ??= this.#look(pulls, now).finally(() => {
      this.#looking = null
    })
    return this.#looking
  }

  async #look(pulls: readonly KnownPull[], now: number): Promise<void> {
    for (const merge of this.#store.getAfter().merges) {
      const isOver = await this.#afterMerge(merge, now).catch(() => now - merge.since > LONGEST_MS)
      if (this.#closed) return
      if (!isOver) continue
      // Another one may have gone in while GitHub was asked, and its checks begin only now.
      const state = this.#store.getAfter()
      const merges = state.merges.filter((one) => !isSame(one, merge))
      if (merges.length < state.merges.length) this.#store.setAfter({ ...state, merges })
    }
    if (now - this.#releasesAt < RELEASES_MS) return
    this.#releasesAt = now
    for (const [repo, chatId] of this.#lively(pulls, now)) {
      await this.#releaseOf(repo, chatId, now).catch(() => {}) // asked again at the next look
      if (this.#closed) return
    }
  }

  /** Whether nothing more is to be seen of a merge. */
  async #afterMerge({ repo, base, since, pulls }: AfterState['merges'][number], now: number): Promise<boolean> {
    const commit = await this.#github.commitOf(repo, base)
    const checks = await this.#github.ci(repo, commit)
    const state = stateOf(checks)
    const chatId = pulls.at(-1)?.chatId
    if (state === 'red' && chatId && !this.#closed) {
      const failed = checks.filter((check) => check.state === 'failed').map(({ name }) => name)
      const went = pulls.map(({ number }) => `#${number}`).join(', ')
      this.#tells({
        ...{ id: `after:${repo}:${commit}`, kind: 'main.red', chatId },
        what: `${inLine(repo, 80)}: after ${went} went into ${inLine(base, 60)}, its newest commit ${commit.slice(0, 8)} has checks that failed: ${named(failed)}`,
      })
      return true
    }
    if (state === 'green') return true
    return now - since > (state === 'none' ? BEGINS_MS : LONGEST_MS)
  }

  async #releaseOf(repo: string, chatId: string, now: number): Promise<void> {
    const releases = await this.#github.releases(repo)
    if (this.#closed) return
    const [newest] = releases
    const known = this.#store.getAfter().releases[repo]
    const keep = (done: boolean) => {
      const state = this.#store.getAfter()
      const release = { tag: newest?.tag ?? null, at: newest?.at ?? now, done }
      this.#store.setAfter({ ...state, releases: { ...state.releases, [repo]: release } })
    }
    // What was there before Vecdo looked for the first time is no news.
    if (!known) return keep(true)
    if (!newest || (known.done && known.tag === newest.tag)) return
    if (known.tag !== newest.tag) keep(false)
    const checks = await this.#github.ci(repo, await this.#github.commitOf(repo, newest.tag))
    if (this.#closed) return
    const state = stateOf(checks)
    const age = now - newest.at
    if (age < LONGEST_MS && (state === 'running' || age < FILES_MS)) return
    const before = releases.find((one) => one !== newest && one.early === newest.early)
    const failed = checks.filter((check) => check.state === 'failed').map(({ name }) => name)
    const wrong = [
      ...(state === 'red' ? [`its checks failed: ${named(failed)}`] : []),
      ...wrongWith(newest, before),
    ]
    if (wrong.length > 0)
      this.#tells({
        ...{ id: `after:${repo}:release:${newest.tag}`, kind: 'release.red', chatId },
        what: `${inLine(repo, 80)}: the release ${inLine(newest.tag, 40)} is out, but ${wrong.join('; ')}`,
      })
    keep(true)
  }

  /** The repositories in which its tasks had pull requests lately, each with the task that had the newest one. */
  #lively(pulls: readonly KnownPull[], now: number): Map<string, string> {
    const found = new Map<string, string>()
    for (const { repo, workspaceId, at } of pulls.toSorted((a, b) => b.at - a.at)) {
      if (!repo || found.has(repo) || now - at > LIVELY_MS) continue
      const chat = this.#store.listChats(workspaceId).at(-1)
      if (chat) found.set(repo, chat.id)
      if (found.size === MOST_REPOSITORIES) break
    }
    return found
  }
}

const isSame = (one: AfterState['merges'][number], other: AfterState['merges'][number]) =>
  one.repo === other.repo && one.base === other.base && one.since === other.since
