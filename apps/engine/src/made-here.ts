import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gitFoldersOf, isMadeIn, logOf } from './own-branches.ts'
import { readItself } from './own-files.ts'
import { samePath } from './platform.ts'
import { SHARED } from './policy.ts'
import { commitOf, filesBelow, type GitFolders } from './refs.ts'

// Which branches the folder of a task made itself, for showing the pull requests that the task opened
// (vecdo-bot-pulls.ts): also several of them in one turn, while that still runs, and from before the engine wrote any
// down. own-branches.ts has only the one on which the folder stands when a turn ends, because a merge rests on it. So of a
// task that opened five pull requests in one answer Vecdo knew one or none, and the task stood under "Done" while another
// one was open.
//
// It goes by what git itself wrote down, in the log of where this folder stood and in that of each branch:
// - a branch that was made on this computer, and not fetched, when this folder went onto it as the first one of its
//   repository, also under the name that it got later;
// - or one that was pushed from here before anybody had fetched it, beginning with a commit that was made in this folder.
// Only those that a server has, as this repository knows it: no other one has a pull request.
//
// An agent can write these logs too, so nothing rests on them but what is shown: whether a task may have a pull request
// merged goes by own-branches.ts and by what GitHub says.

/** A branch on a server that a folder of a task made. */
export interface Made {
  branch: string
  /** When it was made here, or where the folder never stood on it, when it was pushed first. */
  since: number
  /** The commit that the server has of it, as this repository knows it. */
  tip: string
}

/** One line of a log of git: the commit before and after it, when, and what was done. */
interface Entry {
  from: string
  to: string
  /** In seconds, as git has it. */
  at: number
  what: string
}

/** From when this folder stood on a branch. `null`: since it was made, like on the branch that Vecdo made for its task. */
type Went = ReadonlyMap<string, number | null>

/** What the log of a folder says: onto which branches it went, and onto which commits. */
interface Stood {
  branches: Went
  commits: ReadonlySet<string>
}

const WENT = 'checkout: moving from '
const RENAMED = 'Branch: renamed refs/heads/'
const TO = ' to refs/heads/'
const MADE = 'branch: Created from '
const PUSHED = 'update by push'
/** A branch that was fetched without a name here is somebody else's, like with `git switch -c theirs FETCH_HEAD`. */
const FETCHED = 'FETCH_HEAD'
/** So long after a branch was made the folder that made it goes onto it: most in the same second, like `git switch -c`. */
const MOST_BETWEEN_S = 10 * 60
/** Until then no other folder can have been on it before. */
const AT_ONCE_S = 2
/** The first line of a log is never longer. */
const FIRST_BYTES = 4_096

export class MadeHere {
  /** Where the git of each folder is, which stays so as long as the folder does. */
  readonly #folders = new Map<string, GitFolders>()
  /** Where each folder stood, by how its log was when that was read. */
  readonly #stood = new Map<string, { of: string; stood: Stood }>()
  /** The first line of the log of a branch, which never changes, by its file. */
  readonly #begins = new Map<string, Entry | null>()
  /** What was found out once of a folder and a branch: whether it was the first there, or made the commit of a push. */
  readonly #found = new Map<string, boolean>();

  /** The branches that a folder made and that a server has, the newest first. None where git says nothing of it. */
  async in(folder: string): Promise<Made[]> {
    const at = this.#folders.get(folder) ?? (await gitFoldersOf(folder))
    if (!at) return []
    this.#folders.set(folder, at)
    const stood = this.#stoodIn(at.gitDir)
    if (!stood) return []
    const made = new Map<string, Made>()
    for (const [branch, when] of stood.branches) {
      const since = isOfAll(branch) ? null : this.#madeWhen(at, branch, when)
      const tip = since === null ? null : tipOf(at.common, branch)
      if (since !== null && tip !== null) made.set(branch, { branch, since: since * 1000, tip })
    }
    for (const { name, branch, begins } of this.#pushedFrom(at.common)) {
      // Of most the folder never had the commit, which its log says without asking git.
      if (!stood.commits.has(begins.to) || stood.branches.has(branch) || isOfAll(branch)) continue
      const key = JSON.stringify([folder, branch, begins.to])
      const isOwn = this.#found.get(key) ?? (await isMadeIn(folder, begins.to))
      this.#found.set(key, isOwn)
      const tip = isOwn ? commitOf(at.common, `refs/remotes/${name}`) : null
      if (tip !== null) made.set(branch, { branch, since: begins.at * 1000, tip })
    }
    return [...made.values()].toSorted((a, b) => b.since - a.since)
  }

  /** Where the folder of this git folder stood. `null`: nobody can tell. */
  #stoodIn(gitDir: string): Stood | null {
    const log = statSync(join(gitDir, 'logs', 'HEAD'), { throwIfNoEntry: false })
    if (!log) return null
    const of = `${log.size} ${log.mtimeMs}`
    const known = this.#stood.get(gitDir)
    if (known?.of === of) return known.stood
    const entries = entriesOf(logOf(gitDir))
    const stood = { branches: wentOnto(entries), commits: new Set(entries.map(({ to }) => to)) }
    this.#stood.set(gitDir, { of, stood })
    return stood
  }

  /**
   * When a branch was made onto which a folder went at a time, in seconds. `null`: it was not made by this folder, or
   * nobody can tell, like once git has dropped the beginning of its log.
   */
  #madeWhen({ gitDir, common }: GitFolders, branch: string, when: number | null): number | null {
    const first = this.#beginOf(join(common, 'logs', 'refs', 'heads', branch))
    if (!first?.what.startsWith(MADE) || isOfServer(first.what.slice(MADE.length), branch)) return null
    // The branch on which the folder itself began, which has another name now.
    if (when === null) return first.at
    const after = when - first.at
    if (after > MOST_BETWEEN_S || after < -AT_ONCE_S) return null
    if (after <= AT_ONCE_S) return first.at
    const key = JSON.stringify([gitDir, branch, first.at])
    const isFirst = this.#found.get(key) ?? !othersIn(common, gitDir).some((other) => stoodBefore(other, branch, when))
    this.#found.set(key, isFirst)
    return isFirst ? first.at : null
  }

  /** The branches on servers that began with a push from this computer, each with its server before it, and what that wrote. */
  #pushedFrom(common: string): { name: string; branch: string; begins: Entry }[] {
    const logs = join(common, 'logs', 'refs', 'remotes')
    return filesBelow(logs).flatMap((name) => {
      const begins = this.#beginOf(join(logs, name))
      return begins?.what === PUSHED ? [{ name, branch: name.slice(name.indexOf('/') + 1), begins }] : []
    })
  }

  /** With what the log of a branch begins. `null`: with no beginning of it, or it has none that can be read. */
  #beginOf(path: string): Entry | null {
    const known = this.#begins.get(path)
    if (known !== undefined) return known
    const text = readItself(path, { most: FIRST_BYTES })?.toString('utf8')
    const [first] = entriesOf(text === undefined ? null : [text.split('\n', 1)[0] ?? ''])
    // Before a branch there was nothing, which git writes as a commit of zeros.
    const begins = first && [...first.from].every((letter) => letter === '0') ? first : null
    // One that is not there yet may come.
    if (text !== undefined) this.#begins.set(path, begins)
    return begins
  }
}

/** The lines of a log that say when something was done, like "… 1767261600 +0700\tcheckout: moving from a to b". */
function entriesOf(lines: readonly string[] | null): Entry[] {
  return (lines ?? []).flatMap((line) => {
    const tab = line.indexOf('\t')
    const words = line.slice(0, tab).split(' ')
    const [from = '', to = ''] = words
    const at = Number(words.at(-2))
    return tab < 0 || !from || !to || !Number.isInteger(at) ? [] : [{ from, to, at, what: line.slice(tab + 1) }]
  })
}

/** Whether everybody works on a branch of this name, like main or dev: what goes from there is no work of one task. */
const isOfAll = (branch: string): boolean => !branch.includes('/') && SHARED.test(branch)

/** Onto which branches a log of a folder says that it went, and when first, each by the name that it has now. */
function wentOnto(entries: readonly Entry[]): Went {
  const went = new Map<string, number | null>()
  for (const { at, what } of entries) {
    if (what.startsWith(WENT)) {
      const [before = '', , branch = ''] = what.slice(WENT.length).split(' ')
      // Where it stood before it first went anywhere, it began.
      if (went.size === 0) went.set(before, null)
      if (!went.has(branch)) went.set(branch, at)
    } else if (what.startsWith(RENAMED)) {
      const [before = '', now = ''] = what.slice(RENAMED.length).split(TO)
      if (now) went.set(now, went.get(before) ?? null)
      went.delete(before)
    }
  }
  return went
}

/** Whether a branch was made from the one of a server that is called the same, as somebody else made it. */
function isOfServer(from: string, branch: string): boolean {
  const remotes = 'refs/remotes/'
  const name = from.startsWith(remotes) ? from.slice(remotes.length) : from
  return from === FETCHED || name.slice(name.indexOf('/') + 1) === branch
}

/** The commit that a server has of a branch, as the repository knows it: of the first that has one. */
function tipOf(common: string, branch: string): string | null {
  for (const remote of namesIn(join(common, 'logs', 'refs', 'remotes'))) {
    const tip = commitOf(common, `refs/remotes/${remote}/${branch}`)
    if (tip !== null) return tip
  }
  return null
}

/** The git folders of the other checkouts of a repository: the one of the user, and each worktree. */
function othersIn(common: string, gitDir: string): string[] {
  const worktrees = join(common, 'worktrees')
  const all = [common, ...namesIn(worktrees).map((name) => join(worktrees, name))]
  return all.filter((other) => !samePath(other, gitDir))
}

/** Whether the folder of a git folder went onto a branch before this one did, or in the same second. */
function stoodBefore(gitFolder: string, branch: string, when: number): boolean {
  const went = wentOnto(entriesOf(logOf(gitFolder))).get(branch)
  return went !== undefined && (went === null || went <= when)
}

function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}
