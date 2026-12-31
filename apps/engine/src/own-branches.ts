import { readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Turn } from '@vecdo/protocol'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { readItself } from './own-files.ts'
import { samePath } from './platform.ts'
import { SHARED } from './policy.ts'
import { execFile } from './processes.ts'
import { isShared, pushWords } from './pushes.ts'
import { stepsOf } from './steps.ts'
import type { Store } from './store.ts'

// Which branches a task made itself beside the one that Vecdo made for it, for the pull request that it opens after its
// first one is merged. The engine sees it itself, by git before and after a turn, and never by what an agent says: a
// branch that was not there when the turn began, neither here nor on a server as this repository knew it, on which the
// folder of the task stands, and no other folder of the repository ever did. Or the folder stayed on the branch before, and
// a command of the task pushed the new one in the moment in which GitHub says that it was made. What the engine cannot tell
// is not the task's own.
// It allows nothing: which pull request is the task's own is one thing of all that has to hold for a merge
// (merging.ts, own-merges.ts), and GitHub has to say there too that the branch is not older than that turn.
//
// These are not the branches that the guard leaves open to a task (turn-git.ts), and change nothing of what that does.

/** What stood in the folder of a task when a turn of it began. */
interface Start {
  workspaceId: string
  folder: string
  at: number
  /** The names of all branches, here and on servers. */
  there: ReadonlySet<string>
}

/** Where the folder of a task stands: the branch, and since when it is the task's own, `null` where Vecdo cannot tell. */
export interface Stands {
  branch: string
  since: number | null
}

const NAMES = ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']
const HEAD = ['symbolic-ref', '--short', '--quiet', 'HEAD']
/** The git folder of a folder itself, and the one that all folders of its repository share. */
const FOLDERS = ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']
/** So far the clock of this computer and that of GitHub, which leaves out parts of a second, may be from each other. */
const CLOCKS_MS = 10_000
/** The log of where a folder stood is read to its end, but no file that grew without one. */
const MOST_OF_LOG = 32 * 1024 * 1024

export class OwnBranches {
  readonly #store: Store
  readonly #starts = new Map<string, Start>()

  constructor(store: Store) {
    this.#store = store
  }

  /** Before the agent of a turn starts, which waits for it, so that it has not changed anything yet. */
  async begins({ id, chatId }: Pick<Turn, 'id' | 'chatId'>): Promise<void> {
    const { id: workspaceId, path: folder } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    try {
      const at = Date.now()
      const said = await git(folder, NAMES)
      // No repository, or git cannot read it: then nothing of this turn is told as the task's own.
      if (said === null) return
      const names = said.split('\n')
      const here = new Set(names.flatMap((name) => /^refs\/heads\/(.+)$/.exec(name)?.[1] ?? []))
      const away = names.flatMap((name) => /^refs\/remotes\/[^/]+\/(.+)$/.exec(name)?.[1] ?? [])
      this.#starts.set(id, { workspaceId, folder, at, there: new Set([...here, ...away]) })
      // One that is gone may come back as somebody else's.
      this.#store.keepOwnBranches(workspaceId, [...here])
    } catch (error) {
      console.error(`Which branches there were before turn ${id} could not be told`, error)
    }
  }

  /** After a turn, when nothing of it changes the folder any more. */
  async ended(turnId: string): Promise<void> {
    await this.#look(turnId)
    this.#starts.delete(turnId)
  }

  /** Where the folder of the task of a turn stands now. `null`: on no branch. */
  async standsOn({ id, chatId }: Pick<Turn, 'id' | 'chatId'>): Promise<Stands | null> {
    await this.#look(id)
    const { id: workspaceId, path } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const branch = await branchOf(path)
    if (branch === null) return null
    const own = this.#store.ownBranches(workspaceId).find((one) => one.path === path && one.branch === branch)
    return { branch, since: own?.since ?? null }
  }

  /**
   * Whether the task of a turn made a branch on the server itself, at a time that GitHub says, without going onto it: a
   * command of its agent ran then and ended well, and its words push exactly this name.
   */
  hasPushed({ chatId }: Pick<Turn, 'chatId'>, branch: string, at: number): boolean {
    const { workspaceId } = this.#store.getChat(chatId)
    if (isShared(branch) || this.#isOfAnother(workspaceId, branch)) return false
    const ran = this.#store.ranBetween(workspaceId, at - CLOCKS_MS, at + CLOCKS_MS)
    return ran.some((line) => branchesPushedBy(line).includes(branch))
  }

  /** Writes down the branch on which the folder stands, when the task made it in this turn. */
  async #look(turnId: string): Promise<void> {
    const start = this.#starts.get(turnId)
    if (!start) return
    const { workspaceId, folder: path, at: since, there } = start
    const branch = await branchOf(path)
    const isNew = branch !== null && !there.has(branch) && !SHARED.test(branch)
    if (!isNew || this.#isOfAnother(workspaceId, branch) || !(await stoodOnlyHere(path, branch))) return
    this.#store.addOwnBranch({ workspaceId, path, branch, since })
  }

  /** Whether it is the branch of another task, or one that another task made. */
  #isOfAnother(workspaceId: string, branch: string): boolean {
    return (
      this.#store.listWorkspaces().some((one) => one.id !== workspaceId && one.branch === branch) ||
      this.#store.ownBranches().some((one) => one.workspaceId !== workspaceId && one.branch === branch)
    )
  }
}

/** The branches that the words of a line push. One that names none, or that Vecdo cannot read word by word, has none. */
const branchesPushedBy = (line: string): string[] =>
  stepsOf(line, null).flatMap(({ call }) => {
    const [program, what, ...words] = call.split('\0')
    const pushed = program === 'git' && what === 'push' ? pushWords(words) : null
    return (pushed?.specs ?? []).flatMap(({ to, isTag }) => (to === null || isTag ? [] : [to]))
  })

/** The branch that a folder stands on, `null` for none, and for a name that a program would read as an option. */
export async function branchOf(folder: string): Promise<string | null> {
  const branch = (await git(folder, HEAD))?.trim()
  return branch && !branch.startsWith('-') ? branch : null
}

/**
 * Whether this folder went onto a branch, and no other one of its repository ever did, like the user's own checkout or
 * that of another task, as the logs of git say. Without them, it cannot be told.
 */
async function stoodOnlyHere(folder: string, branch: string): Promise<boolean> {
  const [own = '', common = ''] = (await git(folder, FOLDERS))?.trim().split('\n') ?? []
  if (!own || !common || !stoodOn(own, branch)) return false
  const isWorktree = samePath(dirname(own), join(common, 'worktrees'))
  const beside = samePath(own, common) ? null : isWorktree ? basename(own) : undefined
  if (beside === undefined) return false
  let names: string[] = []
  try {
    names = readdirSync(join(common, 'worktrees'))
  } catch {
    // It has no other folders.
  }
  const others = names.filter((name) => name !== beside).map((name) => join(common, 'worktrees', name))
  return [...(beside === null ? [] : [common]), ...others].every((other) => stoodOn(other, branch) === false)
}

/** Whether the folder of this git folder ever went onto a branch, by its log. `null`: it has none that can be read. */
function stoodOn(gitFolder: string, branch: string): boolean | null {
  const log = readItself(join(gitFolder, 'logs', 'HEAD'), { limit: MOST_OF_LOG })?.toString('utf8')
  if (log === undefined) return null
  return log.split('\n').some((line) => line.endsWith(` to ${branch}`) || line.endsWith(` to refs/heads/${branch}`))
}

/** What git says in a folder, `null` where it says no. */
function git(folder: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const options = { encoding: 'utf8' as const, env: gitEnv() }
    execFile(gitProgram(), [...unguardedGit(folder), ...args], options, (error, stdout) =>
      resolve(error ? null : String(stdout)),
    )
  })
}
