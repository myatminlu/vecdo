// What the engine keeps of git around a turn in the data guard, itself and outside the guard: the guard keeps the history
// of a project (`keptHistory` in guard.ts), but leaves open what git needs in a task. The stash, which all worktrees of a
// repository share with the user's own checkout, so that `git stash` works: entries that were there before a turn are
// there after it. The refs that are not the task's own, of which the guard names only the first ones: those that a turn
// changed or deleted are as they were after it, but those that a checkout has, which their own work moves meanwhile and
// which the guard always names, and those that Vecdo itself changed meanwhile (`vecdoChanges`). The task's own branch, which a task could make name another branch, like main, which the
// engine would then move on undo: it is a branch again after the turn. And the branches that the task makes itself,
// which the next guard leaves open like its own: only new ones, never the default branch, nor one that another worktree
// has.

import { lstatSync, readFileSync, realpathSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { execFile, execFileSync } from './processes.ts'

/** A folder of a task before a turn: its branch, the refs there and the entries of the stash. */
export interface GitAtStart {
  folder: string
  /** The git folder that the worktrees of its repository share, and when the turn started. */
  common: string
  at: number
  /** The branches that the other checkouts of the repository had. */
  checkedOut: string[]
  /** The task's own branches there: its branch and those it made in earlier turns. */
  own: string[]
  /** Every ref but those of remotes and the stash, by its full name. */
  refs: Map<string, Ref>
  stash: StashEntry[]
}

/** What a ref names: its commit, and the ref it names itself, if it is a symbolic one. */
interface Ref {
  commit: string
  symref: string
}

interface StashEntry {
  commit: string
  subject: string
}

/** What the engine did after a turn, for the chat, and the branches the task made. */
export interface AfterTurn {
  made: string[]
  /** The refs that it put back as they were, by their full names, and those that it could not. */
  putBack: string[]
  notPutBack: string[]
  /** The subjects of the entries of the stash that it put back. */
  stash: string[]
}

/** Each a line of what git said, without the empty ones. */
const lines = (text: string) => text.split('\n').filter(Boolean)

const REFS = ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)']
const STASH = ['stash', 'list', '--format=%H%x00%gs']

/** The entries of the stash, newest first, as git lists them. */
const stashOf = (text: string): StashEntry[] =>
  lines(text).map((line) => {
    const [commit = '', subject = ''] = line.split('\0')
    return { commit, subject }
  })

/**
 * The refs but those of remotes, which fetches move, the stash, which is kept by its entries, those that each worktree
 * has for itself, like those of a bisect or a rebase, and Vecdo's own, like those of its backups.
 */
const refsOf = (text: string) =>
  new Map(
    lines(text).flatMap((line) => {
      const [name = '', commit = '', symref = ''] = line.split('\0')
      return name === 'refs/stash' || /^refs\/(remotes|bisect|worktree|rewritten|vecdo)\//.test(name)
        ? []
        : [[name, { commit, symref }] as const]
    }),
  )

const COMMON = ['rev-parse', '--path-format=absolute', '--git-common-dir']
const WORKTREES = ['worktree', 'list', '--porcelain']

/** Before a turn, at once, so that the agent has not started yet. `null` for a folder that git cannot read. */
export function gitAtStart(folder: string, own: string[]): GitAtStart | null {
  const run = (args: string[]) =>
    execFileSync(gitProgram(), [...unguardedGit(folder), ...args], {
      encoding: 'utf8',
      env: gitEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  try {
    const common = realOrSelf(run(COMMON).trim())
    const checkedOut = checkedOutOf(run(WORKTREES), folder)
    return { folder, common, at: Date.now(), checkedOut, own, refs: refsOf(run(REFS)), stash: stashOf(run(STASH)) }
  } catch {
    return null
  }
}

/**
 * When Vecdo itself last changed a ref, by the git folder and the name of the ref: like a sync, the branch of a task
 * that was deleted, or what it put back after another turn. No turn that ran meanwhile puts it back.
 */
const byVecdo = new Map<string, number>()
const DAY = 24 * 60 * 60 * 1000

const changing = (common: string, ref: string) => {
  const now = Date.now()
  for (const [key, at] of byVecdo) if (at < now - DAY) byVecdo.delete(key)
  byVecdo.set(`${common}\0${ref}`, now)
}

/** Said by Vecdo before it changes or deletes `ref` of the repository of `folder` itself, outside the turns. */
export async function vecdoChanges(folder: string, ref: string): Promise<void> {
  const { ok, out } = await git(folder, COMMON)
  if (ok && out.trim()) changing(realOrSelf(out.trim()), ref)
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
 * After a turn: the task's own branches branches again, the entries of the stash that went back, the refs that are not
 * the task's own as they were, and the branches that the task made, with those of earlier turns that are still there:
 * the task's own from now on.
 */
export async function afterTurn(start: GitAtStart): Promise<AfterTurn> {
  const { folder, own } = start
  const done: AfterTurn = { made: own.slice(1), putBack: [], notPutBack: [], stash: [] }
  for (const branch of own) {
    const ref = `refs/heads/${branch}`
    if (!(await git(folder, ['symbolic-ref', '--quiet', ref])).ok) continue
    // It names another branch now: as a branch of its own again, on the commit it had, or on the one it names.
    const commit =
      start.refs.get(ref)?.commit ?? (await git(folder, ['rev-parse', '--verify', '--quiet', ref])).out.trim()
    if (commit) await git(folder, ['update-ref', '--no-deref', ref, commit])
  }
  const stash = await git(folder, STASH)
  if (stash.ok) {
    const there = new Set(stashOf(stash.out).map(({ commit }) => commit))
    // The oldest first, as each goes on top. Their commits are still there: the guard keeps the objects.
    for (const { commit, subject } of [...start.stash].reverse()) {
      if (there.has(commit)) continue
      if ((await git(folder, ['stash', 'store', '--quiet', '--message', subject, commit])).ok) done.stash.push(subject)
    }
  }
  const now = await git(folder, REFS)
  if (!now.ok) return done
  const refs = refsOf(now.out)
  const others = await checkedOut(folder)
  const mine = new Set(own.map((branch) => `refs/heads/${branch}`))
  // Those that a checkout had, before or after, which their own work moves meanwhile, and which the guard always names.
  const kept = new Set([...start.checkedOut, ...others].map((branch) => `refs/heads/${branch}`))
  const changedByVecdo = (ref: string) => (byVecdo.get(`${start.common}\0${ref}`) ?? -1) >= start.at
  for (const [ref, before] of start.refs) {
    const after = refs.get(ref)
    // One that names another ref is the same while it names that one, wherever that is now.
    if (before.symref ? after?.symref === before.symref : after?.commit === before.commit && !after.symref) continue
    if (mine.has(ref) || kept.has(ref) || changedByVecdo(ref)) continue
    // Its commit is still there: the guard keeps the objects.
    changing(start.common, ref)
    const put = () =>
      before.symref
        ? git(folder, ['symbolic-ref', ref, before.symref])
        : git(folder, ['update-ref', '--no-deref', ref, before.commit])
    const back = (await put()).ok || (clearRef(start.common, ref) && (await put()).ok)
    done[back ? 'putBack' : 'notPutBack'].push(ref)
  }
  const taken = new Set([...others, ...(await defaultBranch(folder))])
  done.made = [...refs.keys()]
    .filter((ref) => ref.startsWith('refs/heads/'))
    .map((ref) => ref.slice('refs/heads/'.length))
    .filter((branch) => !start.refs.has(`refs/heads/${branch}`) || own.slice(1).includes(branch))
    .filter((branch) => branch !== own[0] && !taken.has(branch))
  return done
}

/**
 * Takes away what keeps git from setting a ref again, which a task could leave in its place: a file that is no ref, and a
 * lock that no git holds any more. Only in folders themselves, never behind a link. Whether it took something away.
 */
function clearRef(common: string, ref: string): boolean {
  try {
    const parts = ref.split('/')
    let folder = common
    for (const part of parts.slice(0, -1)) {
      folder = join(folder, part)
      if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return false
    }
    const file = join(folder, parts.at(-1) ?? '')
    let cleared = false
    const lock = lstatSync(`${file}.lock`, { throwIfNoEntry: false })
    if (lock && !lock.isDirectory() && Date.now() - lock.mtimeMs > STALE_LOCK_MS) {
      unlinkSync(`${file}.lock`)
      cleared = true
    }
    const there = lstatSync(file, { throwIfNoEntry: false })
    const isRef = (text: string) => /^([0-9a-f]{40}|[0-9a-f]{64}|ref: refs\/\S+)\s*$/.test(text)
    if (there?.isSymbolicLink() || (there?.isFile() && (there.size > 4096 || !isRef(readFileSync(file, 'latin1'))))) {
      unlinkSync(file)
      cleared = true
    }
    return cleared
  } catch {
    return false
  }
}

/** How old a lock of a ref is when no git holds it any more: git holds one only while it writes the ref. */
const STALE_LOCK_MS = 10_000

/** What the chat says of what the engine put back after a turn, or nothing. */
export function toldAfterTurn({ putBack, notPutBack, stash }: AfterTurn): { text: string; needsYou: boolean } | null {
  const named = (ref: string) =>
    ref.startsWith('refs/heads/')
      ? `the branch ${ref.slice('refs/heads/'.length)}`
      : ref.startsWith('refs/tags/')
        ? `the tag ${ref.slice('refs/tags/'.length)}`
        : ref
  const back = [...putBack.map(named), ...stash.map((subject) => `the stash entry "${subject}"`)]
  const parts = [
    ...(back.length ? [`Put back what this task changed in git that is not its own:\n- ${back.join('\n- ')}`] : []),
    ...(notPutBack.length
      ? [
          `This task changed in git what is not its own, and Vecdo could not put it back:\n- ${notPutBack.map(named).join('\n- ')}`,
        ]
      : []),
  ]
  return parts.length ? { text: parts.join('\n\n'), needsYou: notPutBack.length > 0 } : null
}

/** The branches that the other worktrees of the repository have, the user's own checkout too. */
async function checkedOut(folder: string): Promise<string[]> {
  const { ok, out } = await git(folder, WORKTREES)
  return ok ? checkedOutOf(out, folder) : []
}

const checkedOutOf = (list: string, folder: string) => {
  const here = realOrSelf(folder)
  return list.split('\n\n').flatMap((block) => {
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
