import { readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Turn, Workspace } from '@vecdo/protocol'
import { type BranchMade, repositoryOf } from './github.ts'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { readItself } from './own-files.ts'
import { samePath } from './platform.ts'
import { pushesIn, SHARED } from './policy.ts'
import { execFile } from './processes.ts'
import { isShared } from './pushes.ts'
import type { GitFolders } from './refs.ts'
import { repositoryNamed } from './remotes.ts'
import type { Store } from './store.ts'

// Which branches a task made itself beside the one that Vecdo made for it, for the pull request that it opens after its
// first one is merged. The engine sees it itself, by git before and after a turn, and never by what an agent says: a
// branch that was not there when the turn began, neither here nor on a server as this repository knew it, on which the
// folder of the task stands, and no other folder of the repository ever did. Or the folder stands elsewhere, because the
// task only pushed the new one, or went on to the next: a command of it ran when that was made on the server, and ended
// well, whose words push exactly this name from its folder to this repository, or the branch on which the folder stood just
// then, and GitHub says that it began with a commit that was made in this folder. That proves it, because a line that ended
// well does not say that its push did, or that it pushed at all.
// What the engine cannot tell is not the task's own.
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
const HEADS = 'refs/heads/'
const HEAD = ['symbolic-ref', '--short', '--quiet', 'HEAD']
/** The start of what the log of a folder says where it went onto another branch, and where its branch got another name. */
const MOVES = ['checkout: moving from ', 'Branch: renamed ']
/** The git folder of a folder itself, and the one that all folders of its repository share. */
const FOLDERS = ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']
/** So far the clock of this computer and that of GitHub, which leaves out parts of a second, may be from each other. */
const CLOCKS_MS = 10_000
/** The log of where a folder stood is read to its end, but no file that grew without one. */
const MOST_OF_LOG = 32 * 1024 * 1024

/** A branch of a repository on the server, by what GitHub says of how it was made. */
export type MadeThere = { repo: string; branch: string } & Pick<BranchMade, 'at' | 'commit'>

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
   * Whether the task of a turn made a branch of this repository on the server itself, without going onto it, by what GitHub
   * says of how that was made.
   */
  hasPushed({ chatId }: Pick<Turn, 'chatId'>, made: MadeThere): Promise<boolean> {
    return this.#hasMade(this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId), made)
  }

  /** Which of some tasks made a branch on the server so, or `null`. Only one that worked then can have. */
  async whoPushed(tasks: readonly Workspace[], made: MadeThere): Promise<Workspace | null> {
    const worked = this.#store.workedBetween(made.at - CLOCKS_MS, made.at + CLOCKS_MS)
    for (const task of tasks) if (worked.has(task.id) && (await this.#hasMade(task, made))) return task
    return null
  }

  async #hasMade(
    { id, path }: Pick<Workspace, 'id' | 'path'>,
    { repo, branch, at, commit }: MadeThere,
  ): Promise<boolean> {
    if (isShared(branch) || this.#isOfAnother(id, branch)) return false
    const ran = this.#store.ranBetween(id, at - CLOCKS_MS, at + CLOCKS_MS)
    if (ran.length === 0 || !(await isMadeIn(path, commit))) return false
    const stoodThere = await stoodThen(path, branch, at)
    return ran.some((line) => pushes(line, path, repo, { branch, stoodThere }))
  }

  /** Whether the folder of the task of a turn ever stood on this commit, so that all up to it was there. */
  async hadAll({ chatId }: Pick<Turn, 'chatId'>, commit: string): Promise<boolean> {
    const { path } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    return (await wentOnto(path, commit)).length > 0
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

/**
 * Whether a line pushes exactly this branch from the checkout of a task to this repository, as Vecdo reads each push: it
 * says so itself, or it leaves the branch to git, like with HEAD, and the folder stood on this one then (`stoodThere`).
 * With one in it of which nobody can tell where it goes, or what it writes, the line says nothing.
 */
function pushes(
  line: string,
  folder: string,
  repo: string,
  { branch, stoodThere }: { branch: string; stoodThere: boolean },
): boolean {
  const all = pushesIn(line, folder)
  const isHere = (address: string) => repositoryNamed(repositoryOf(address) ?? '') === repositoryNamed(repo)
  return (
    all.every(({ to, writes }) => to !== null && (writes !== null || stoodThere)) &&
    all.some(({ isOfTask, isUnsaid, to, writes }) => {
      if (!isOfTask || !to?.some(isHere)) return false
      // Where the folder stands now says nothing of what was pushed from it then.
      if (isUnsaid || writes === null) return stoodThere
      return writes.some(({ name, isTag }) => name === branch && !isTag)
    })
  )
}

/**
 * Whether a commit was made in a folder: the log of where that stood says that it went onto it in the very second that the
 * commit has. Onto one that was made elsewhere, by another task or on a server, it went later.
 */
export async function isMadeIn(folder: string, commit: string): Promise<boolean> {
  const went = await wentOnto(folder, commit)
  if (went.length === 0) return false
  const [made] = (await git(folder, ['rev-list', '--max-count=1', '--timestamp', commit]))?.split(' ') ?? []
  return made !== undefined && went.includes(made)
}

/** When a folder went onto a commit, in seconds as its log has them. */
const wentOnto = async (folder: string, commit: string): Promise<string[]> =>
  (await stepsIn(folder)).flatMap((step) => (step.to === commit ? [step.at] : []))

/** Whether a folder stood on a branch at a time, as far as the clocks agree, by its log of where it went. */
async function stoodThen(folder: string, branch: string, at: number): Promise<boolean> {
  const went = (await stepsIn(folder)).flatMap(({ at: seconds, did }) => {
    if (!MOVES.some((start) => did.startsWith(start))) return []
    const name = did.slice(did.lastIndexOf(' to ') + ' to '.length)
    return [{ onto: name.startsWith(HEADS) ? name.slice(HEADS.length) : name, at: Number(seconds) * 1_000 }]
  })
  return went.some(({ onto, at: from }, index) => {
    const until = went[index + 1]?.at ?? Number.POSITIVE_INFINITY
    return onto === branch && from <= at + CLOCKS_MS && until >= at - CLOCKS_MS
  })
}

/** The steps of a folder from commit to commit and from branch to branch, the oldest first, by its log. */
async function stepsIn(folder: string): Promise<{ to: string; at: string; did: string }[]> {
  const [own] = (await git(folder, FOLDERS))?.split('\n') ?? []
  return ((own ? logOf(own) : null) ?? []).flatMap((line) => {
    // The commit before, the one after, by whom and when, and behind a tab what was done.
    const [who = '', did = ''] = line.split('\t', 2)
    const words = who.split(' ')
    const [to, at] = [words[1], words.at(-2)]
    return to && at ? [{ to, at, did }] : []
  })
}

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
const stoodOn = (gitFolder: string, branch: string): boolean | null =>
  logOf(gitFolder)?.some((line) => line.endsWith(` to ${branch}`) || line.endsWith(` to refs/heads/${branch}`)) ?? null

/** The lines of the log of where the folder of this git folder stood. `null`: it has none that can be read. */
export const logOf = (gitFolder: string): string[] | null =>
  readItself(join(gitFolder, 'logs', 'HEAD'), { limit: MOST_OF_LOG })
    ?.toString('utf8')
    .split('\n') ?? null

/** Where the git of a folder is, its own and what all folders of its repository share. `null`: it has none. */
export async function gitFoldersOf(folder: string): Promise<GitFolders | null> {
  const [gitDir, common] = (await git(folder, FOLDERS))?.trim().split('\n') ?? []
  return gitDir && common ? { gitDir, common } : null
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
