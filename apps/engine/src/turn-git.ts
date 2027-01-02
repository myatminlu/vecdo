// What the engine keeps of git around a turn in the data guard, itself and outside the guard: the guard keeps the history
// of a project (`keptHistory` in guard.ts), but leaves open what git needs in a task. The stash, which all worktrees of a
// repository share with the user's own checkout, so that `git stash` works: entries that were there before a turn are
// there after it. The refs that are not the task's own, of which the guard names only the first ones: those that a turn
// changed or deleted are as they were after it, but those that a checkout has, which their own work moves meanwhile and
// which the guard always names, and those that Vecdo itself changed meanwhile, or let a command change after it kept
// them (`vecdoChanges`). The task's own branch, which a task could make name another branch, like main, which the engine
// would then move on undo: it is a branch again after the turn. And the branches that the task makes itself, which the
// next guard leaves open like its own: only new ones, never the default branch, nor one that another worktree has.
// Every ref that the engine writes in a folder of a task goes only where git keeps it (`writeRefs`).

import { lstatSync, readFileSync, realpathSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { execFile } from './processes.ts'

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
  /** The subjects of the entries of the stash that it put back, and of those that it could not. */
  stash: string[]
  stashNotBack: string[]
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

/**
 * Before the agent of a turn starts, which waits for it, while the engine goes on with everything else. `null` for a
 * folder that git cannot read.
 */
export async function gitAtStart(folder: string, own: string[]): Promise<GitAtStart | null> {
  // What Vecdo itself changes from here on, also while git reads, is no work of the turn (`vecdoChanges`).
  const at = Date.now()
  try {
    // Four that begin in the same moment, by the settings that git has then.
    const start = unguardedGit(folder)
    const said = await Promise.all([COMMON, WORKTREES, REFS, STASH].map((args) => git(folder, args, [], start)))
    if (said.some(({ ok }) => !ok)) return null
    const [common = '', worktrees = '', refs = '', stash = ''] = said.map(({ out }) => out)
    const checkedOut = checkedOutOf(worktrees, folder)
    return { folder, common: realOrSelf(common.trim()), at, checkedOut, own, refs: refsOf(refs), stash: stashOf(stash) }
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

/**
 * Said by Vecdo before it changes or deletes refs of the repository of `folder` itself, or lets a command do it that it
 * kept first (backups.ts): `stashEntry` for an entry of the stash.
 */
export async function vecdoChanges(folder: string, ...refs: string[]): Promise<void> {
  const { ok, out } = await git(folder, COMMON)
  if (ok && out.trim()) for (const ref of refs) changing(realOrSelf(out.trim()), ref)
}

/** An entry of the stash, by its commit, for `vecdoChanges`. */
export const stashEntry = (commit: string) => `stash ${commit}`

/**
 * Runs what the user let run outside the guard in a turn, like `git branch -D old`: what it changes in git in `folders`
 * is the user's, so `afterTurn` leaves it as it is.
 */
export async function asTheUserLet<T>(folders: string[], run: () => Promise<T>): Promise<T> {
  const before = await Promise.all(folders.map(gitNow))
  try {
    return await run()
  } finally {
    for (const [n, folder] of folders.entries()) {
      const was = before[n]
      const now = was ? await gitNow(folder) : null
      if (!was || !now) continue
      const same = (a?: Ref, b?: Ref) => a?.commit === b?.commit && a?.symref === b?.symref
      const names = new Set([...was.refs.keys(), ...now.refs.keys()])
      const refs = [...names].filter((ref) => !same(was.refs.get(ref), now.refs.get(ref)))
      const there = new Set(now.stash.map(({ commit }) => commit))
      const gone = was.stash.filter(({ commit }) => !there.has(commit)).map(({ commit }) => stashEntry(commit))
      await vecdoChanges(folder, ...refs, ...gone)
    }
  }
}

/** The refs and the entries of the stash of the repository of `folder` now, `null` where git cannot read them. */
async function gitNow(folder: string): Promise<{ refs: Map<string, Ref>; stash: StashEntry[] } | null> {
  try {
    const [refs, stash] = await Promise.all([git(folder, REFS), git(folder, STASH)])
    return refs.ok ? { refs: refsOf(refs.out), stash: stash.ok ? stashOf(stash.out) : [] } : null
  } catch {
    return null
  }
}

/** Git of the engine in `folder`, in the box of `onlyThere` when it gives one. `start`: `unguardedGit` of this moment. */
function git(
  folder: string,
  args: string[],
  box: string[] = [],
  start = unguardedGit(folder),
): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const command = [...start, ...args]
    const options = { encoding: 'utf8' as const, env: gitEnv(), maxBuffer: 64 * 1024 * 1024 }
    const done = (error: Error | null, stdout: string) => resolve({ ok: !error, out: String(stdout ?? '') })
    if (box.length > 0) execFile(SANDBOX_EXEC, [...box, gitProgram(), ...command], options, done)
    else execFile(gitProgram(), command, options, done)
  })
}

const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

/** The git folder that the worktrees of the repository of `folder` share, as the system finds it. */
async function commonOf(folder: string): Promise<string | null> {
  const { ok, out } = await git(folder, COMMON)
  return ok && out.trim() ? realOrSelf(out.trim()) : null
}

/**
 * Whether git writes `ref` of the git folder `common` there itself, and its log: every folder on the way to them is a
 * folder and no link, and the ref, its log and packed-refs are no links either. Past the refs that the guard names,
 * something in it can put a folder with a link in it where a folder of refs was, and git, which follows links, would
 * then write a ref that the engine sets elsewhere, like on main, or in a file outside the repository (the review of
 * #265).
 */
export function wayIsOwn(common: string, ref: string): boolean {
  const parts = ref.split('/')
  if (parts[0] !== 'refs' || parts.some((part) => part === '' || part === '.' || part === '..')) return false
  return plainWay(common, ['packed-refs']) && plainWay(common, parts) && plainWay(common, ['logs', ...parts])
}

/**
 * Whether `parts` below the folder `top` are folders and at the end a file, as far as they are there, and none of them
 * a link. Git makes what is not there.
 */
function plainWay(top: string, parts: string[]): boolean {
  try {
    const way = [top, ...parts.map((_, n) => join(top, ...parts.slice(0, n + 1)))]
    for (const [n, path] of way.entries()) {
      const found = lstatSync(path, { throwIfNoEntry: false })
      if (!found) return n > 0
      if (n < way.length - 1 ? !found.isDirectory() : !found.isFile()) return false
    }
    return true
  } catch {
    return false
  }
}

/**
 * On macOS, the profile of `sandbox-exec` for a command that may write only `refs` of the git folder `common`, their locks and logs and the
 * folders on the way to them: the system refuses it every other write, also one that a link put on the way after
 * `wayIsOwn` looked would lead elsewhere. A program of a turn can still run after it on macOS: until its group is ended,
 * a few seconds after the CLI, and one that left its group (agent-process.ts). On Windows nothing of a turn runs after
 * it, because the job of its helper ends all of it.
 */
export function onlyThere(common: string, refs: string[], admin = common): string[] {
  if (process.platform !== 'darwin') return []
  // And the log of the HEAD of the worktree, which git writes too when HEAD names the ref.
  const places = new Set([
    '/dev/null',
    join(common, 'logs'),
    ...['HEAD.lock', 'logs', 'logs/HEAD'].map((name) => join(admin, name)),
  ])
  for (const ref of refs) {
    const parts = ref.split('/')
    for (const top of [common, join(common, 'logs')]) {
      for (let n = 1; n <= parts.length; n++) places.add(join(top, ...parts.slice(0, n)))
      places.add(join(top, `${ref}.lock`))
    }
  }
  const allowed = [...places].map((path) => `(literal ${JSON.stringify(path)})`).join(' ')
  return ['-p', `(version 1)\n(allow default)\n(deny file-write*)\n(allow file-write* ${allowed})`]
}

/**
 * Runs `args`, a git command of the engine in `folder` that writes the refs `refs` of its repository and nothing else:
 * only when `wayIsOwn` finds the way to each of them clean, and in the box of `onlyThere`. Whether it ran, and the way is
 * still clean after it, with each ref where the engine wrote it. Never through a link: a way that is not clean is told
 * to the user.
 */
export async function writeRefs(folder: string, refs: string[], args: string[], common?: string): Promise<boolean> {
  const where = common ?? (await commonOf(folder))
  const head = await git(folder, ['rev-parse', '--absolute-git-dir'])
  const admin = head.ok && head.out.trim() ? realOrSelf(head.out.trim()) : null
  if (!where || !admin || !plainWay(admin, ['logs', 'HEAD']) || !refs.every((ref) => wayIsOwn(where, ref))) return false
  if (!(await git(folder, args, onlyThere(where, refs, admin))).ok) return false
  return plainWay(admin, ['logs', 'HEAD']) && refsAreWhereTheyBelong(where, refs)
}

/** Whether `refs` of the git folder of `folder` are only where git keeps them, for a command that `writeRefs` cannot box. */
export async function refsWayIsOwn(folder: string, refs: string[]): Promise<boolean> {
  const common = await commonOf(folder)
  return common !== null && refsAreWhereTheyBelong(common, refs)
}

const refsAreWhereTheyBelong = (common: string, refs: string[]) =>
  refs.every((ref) => wayIsOwn(common, ref) && realOrSelf(join(common, ref)) === join(common, ref))

/**
 * After a turn: the task's own branches branches again, the entries of the stash that went back, the refs that are not
 * the task's own as they were, and the branches that the task made, with those of earlier turns that are still there:
 * the task's own from now on.
 */
export async function afterTurn(start: GitAtStart): Promise<AfterTurn> {
  const { folder, own } = start
  const done: AfterTurn = { made: own.slice(1), putBack: [], notPutBack: [], stash: [], stashNotBack: [] }
  const { common } = start
  const changedByVecdo = (ref: string) => (byVecdo.get(`${common}\0${ref}`) ?? -1) >= start.at
  for (const branch of own) {
    const ref = `refs/heads/${branch}`
    if (!(await git(folder, ['symbolic-ref', '--quiet', ref])).ok) continue
    // It names another branch now: as a branch of its own again, on the commit it had, or on the one it names.
    const commit =
      start.refs.get(ref)?.commit ?? (await git(folder, ['rev-parse', '--verify', '--quiet', ref])).out.trim()
    if (commit && !(await writeRefs(folder, [ref], ['update-ref', '--no-deref', ref, commit], common))) {
      done.notPutBack.push(ref)
    }
  }
  const stash = await git(folder, STASH)
  if (stash.ok) {
    const there = new Set(stashOf(stash.out).map(({ commit }) => commit))
    // The oldest first, as each goes on top. Their commits are still there: the guard keeps the objects.
    for (const { commit, subject } of [...start.stash].reverse()) {
      if (there.has(commit) || changedByVecdo(stashEntry(commit))) continue
      const store = ['stash', 'store', '--quiet', '--message', subject, commit]
      done[(await writeRefs(folder, ['refs/stash'], store, common)) ? 'stash' : 'stashNotBack'].push(subject)
    }
  }
  const now = await git(folder, REFS)
  if (!now.ok) return done
  const refs = refsOf(now.out)
  const others = await checkedOut(folder)
  const mine = new Set(own.map((branch) => `refs/heads/${branch}`))
  // Those that a checkout had, before or after, which their own work moves meanwhile, and which the guard always names.
  const kept = new Set([...start.checkedOut, ...others].map((branch) => `refs/heads/${branch}`))
  for (const [ref, before] of start.refs) {
    const after = refs.get(ref)
    // One that names another ref is the same while it names that one, wherever that is now.
    if (before.symref ? after?.symref === before.symref : after?.commit === before.commit && !after.symref) continue
    if (mine.has(ref) || kept.has(ref) || changedByVecdo(ref)) continue
    // Its commit is still there: the guard keeps the objects.
    changing(common, ref)
    const put = () =>
      writeRefs(
        folder,
        [ref],
        before.symref ? ['symbolic-ref', ref, before.symref] : ['update-ref', '--no-deref', ref, before.commit],
        common,
      )
    const back = (await put()) || (clearRef(common, ref) && (await put()))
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
 * lock that no git holds any more. Only in folders themselves, never behind a link, and never a link itself, which
 * `writeRefs` leaves to the user. Whether it took something away.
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
    if (there?.isFile() && (there.size > 4096 || !isRef(readFileSync(file, 'latin1')))) {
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
export function toldAfterTurn(done: AfterTurn): { text: string; needsYou: boolean } | null {
  const { putBack, notPutBack, stash, stashNotBack } = done
  const named = (ref: string) =>
    ref.startsWith('refs/heads/')
      ? `the branch ${ref.slice('refs/heads/'.length)}`
      : ref.startsWith('refs/tags/')
        ? `the tag ${ref.slice('refs/tags/'.length)}`
        : ref
  const entry = (subject: string) => `the stash entry "${subject}"`
  const back = [...putBack.map(named), ...stash.map(entry)]
  const notBack = [...notPutBack.map(named), ...stashNotBack.map(entry)]
  const parts = [
    ...(back.length ? [`Put back what this task changed in git that is not its own:\n- ${back.join('\n- ')}`] : []),
    ...(notBack.length
      ? [`This task changed in git what is not its own, and Vecdo could not put it back:\n- ${notBack.join('\n- ')}`]
      : []),
  ]
  return parts.length ? { text: parts.join('\n\n'), needsYou: notBack.length > 0 } : null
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
