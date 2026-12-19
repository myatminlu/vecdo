// What the engine keeps of git around a turn in the data guard, itself and outside the guard: the guard keeps the history
// of a project (`keptHistory` in guard.ts), but leaves open what git needs in a task. The stash, which all worktrees of a
// repository share with the user's own checkout, so that `git stash` works: entries that were there before a turn are
// there after it. The task's own branch, which a task could make name another branch, like main, which the engine would
// then move on undo: it is a branch again after the turn. And the branches that the task makes itself, which the next
// guard leaves open like its own: never the default branch, nor one that another worktree has.

import { realpathSync } from 'node:fs'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { execFile, execFileSync } from './processes.ts'

/** A folder of a task before a turn: its branch, the branches there and the entries of the stash. */
export interface GitAtStart {
  folder: string
  /** The task's own branches there: its branch and those it made in earlier turns. */
  own: string[]
  /** Every branch, by its full name, with its commit. */
  branches: Map<string, string>
  stash: StashEntry[]
}

interface StashEntry {
  commit: string
  subject: string
}

/** Each a line of what git said, without the empty ones. */
const lines = (text: string) => text.split('\n').filter(Boolean)

const BRANCHES = ['for-each-ref', '--format=%(refname)%00%(objectname)', 'refs/heads']
const STASH = ['stash', 'list', '--format=%H%x00%gs']

/** The entries of the stash, newest first, as git lists them. */
const stashOf = (text: string): StashEntry[] =>
  lines(text).map((line) => {
    const [commit = '', subject = ''] = line.split('\0')
    return { commit, subject }
  })

const branchesOf = (text: string) =>
  new Map(
    lines(text).map((line) => {
      const [name = '', commit = ''] = line.split('\0')
      return [name, commit] as const
    }),
  )

/** Before a turn, at once, so that the agent has not started yet. `null` for a folder that git cannot read. */
export function gitAtStart(folder: string, own: string[]): GitAtStart | null {
  const run = (args: string[]) =>
    execFileSync(gitProgram(), [...unguardedGit(folder), ...args], {
      encoding: 'utf8',
      env: gitEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  try {
    return { folder, own, branches: branchesOf(run(BRANCHES)), stash: stashOf(run(STASH)) }
  } catch {
    return null
  }
}

function git(folder: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(
      gitProgram(),
      [...unguardedGit(folder), ...args],
      { encoding: 'utf8', env: gitEnv(), maxBuffer: 64 * 1024 * 1024 },
      (error, stdout) => resolve({ ok: !error, out: String(stdout ?? '') }),
    )
  })
}

/**
 * After a turn: the task's own branches branches again, the entries of the stash that went back, and the branches that
 * the task made, with those of earlier turns that are still there: the task's own from now on.
 */
export async function afterTurn(start: GitAtStart): Promise<string[]> {
  const { folder, own } = start
  for (const branch of own) {
    const ref = `refs/heads/${branch}`
    if (!(await git(folder, ['symbolic-ref', '--quiet', ref])).ok) continue
    // It names another branch now: as a branch of its own again, on the commit it had, or on the one it names.
    const commit = start.branches.get(ref) ?? (await git(folder, ['rev-parse', '--verify', '--quiet', ref])).out.trim()
    if (commit) await git(folder, ['update-ref', '--no-deref', ref, commit])
  }
  const stash = await git(folder, STASH)
  if (stash.ok) {
    const there = new Set(stashOf(stash.out).map(({ commit }) => commit))
    // The oldest first, as each goes on top. Their commits are still there: the guard keeps the objects.
    for (const { commit, subject } of [...start.stash].reverse()) {
      if (!there.has(commit)) await git(folder, ['stash', 'store', '--quiet', '--message', subject, commit])
    }
  }
  const now = await git(folder, BRANCHES)
  if (!now.ok) return own.filter((branch) => branch !== own[0])
  const branches = branchesOf(now.out)
  const taken = new Set([...(await checkedOut(folder)), ...(await defaultBranch(folder))])
  const made = [...branches.keys()]
    .filter((ref) => ref.startsWith('refs/heads/'))
    .map((ref) => ref.slice('refs/heads/'.length))
    .filter((branch) => !start.branches.has(`refs/heads/${branch}`) || own.slice(1).includes(branch))
  return made.filter((branch) => branch !== own[0] && !taken.has(branch))
}

/** The branches that the other worktrees of the repository have, the user's own checkout too. */
async function checkedOut(folder: string): Promise<string[]> {
  const { ok, out } = await git(folder, ['worktree', 'list', '--porcelain'])
  if (!ok) return []
  const here = realOrSelf(folder)
  return out.split('\n\n').flatMap((block) => {
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]
    const path = /^worktree (.+)$/m.exec(block)?.[1]
    return branch && path && realOrSelf(path) !== here ? [branch] : []
  })
}

const realOrSelf = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** The branch that the remote's HEAD names, like main. */
async function defaultBranch(folder: string): Promise<string[]> {
  const { ok, out } = await git(folder, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  return ok && out.trim() ? [out.trim().replace(/^origin\//, '')] : []
}
