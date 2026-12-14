import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { isInside, realPath } from './platform.ts'
import type { Concern } from './policy.ts'
import { execFile } from './processes.ts'
import { bytesInWords, measure } from './trash.ts'

// What `git worktree remove` of an agent loses, as Vecdo finds it itself before it asks, as the owner decided on
// 2026-12-10 (a temporary worktree of a pull request was asked as if it changed the history of git, while it lost
// nothing): a clean worktree whose commit stays on a branch goes without a question, and the chat tells it; otherwise
// the question says exactly what would be lost.

const exec = promisify(execFile)

/** How long Vecdo waits for git at most, before it asks without knowing. */
const WAIT_MS = 15_000

/** A worktree of a repository as `git worktree list --porcelain` names it. */
interface Listed {
  path: string
  head: string | null
  branch: string | null
}

/**
 * The concern of a `git worktree remove`, as Vecdo finds the worktree: told, without a question, when nothing is lost,
 * asked with exact words when something is, or when Vecdo cannot tell, and `null` when git keeps the worktree itself,
 * like one with changes that are not committed, which git deletes only with --force. `kept`: the folders that are always
 * asked, those of the tasks of Vecdo and of its projects.
 */
export async function worktreeRemoval(concern: Concern, kept: readonly string[]): Promise<Concern | null> {
  const removal = concern.worktree
  if (!removal) return concern
  const asked = (consequence: string): Concern => ({ ...concern, consequence })
  const unknown = asked(
    `Deletes the worktree ${removal.target || 'that it names'}. Vecdo could not look into it, so changes that are not committed may be lost.`,
  )
  const listed = await worktreesOf(removal.folder)
  const found = listed && find(listed, removal.target, removal.folder)
  if (!found) return unknown
  const shown = isAbsolute(removal.target) ? removal.target : found.path
  // The folder of a task or of a project itself, or one that holds it; not a worktree that an agent made inside its own.
  const always = kept.some((folder) => isInside(real(found.path), real(folder)))
  // A folder that is gone loses nothing: git only forgets it, like prune.
  if (!existsSync(found.path)) {
    return always ? asked(`Forgets the worktree ${shown}, whose folder is gone.`) : null
  }
  const facts = await factsOf(found)
  if (!facts) return unknown
  // Without --force git deletes no worktree with changes that are not committed: it keeps it and says why.
  if (facts.changed > 0 && !removal.force && !always) return null
  const [size] = await measure([found.path]).catch(() => [{ bytes: null }])
  const folder = `${shown}${size?.bytes == null ? '' : ` (${bytesInWords(size.bytes)})`}`
  const lost = [
    ...(removal.force && facts.changed > 0 ? [`${count(facts.changed, 'file')} not committed would be lost.`] : []),
    ...(removal.force && facts.submodules ? ['What is not committed in its submodules would be lost.'] : []),
    ...(facts.lost > 0 ? [`${count(facts.lost, 'commit')} on no branch would be lost.`] : []),
  ]
  if (lost.length === 0 && !always) {
    const where = facts.branch ? `stays on the branch ${facts.branch}` : `is on ${facts.ref}`
    return {
      ...concern,
      told: `Deleted the worktree ${folder} without asking: nothing in it was left to commit, and its commit ${facts.commit} ${where}. Only files that git ignores went with it.`,
    }
  }
  const whose = always ? ' It is a folder of a task or a project of Vecdo.' : ''
  return asked(`Deletes the folder ${folder}.${lost.length > 0 ? ` ${lost.join(' ')}` : ''}${whose}`)
}

function count(n: number, what: string): string {
  return `${n} ${what}${n === 1 ? '' : 's'}`
}

function real(path: string): string {
  try {
    return realPath(path)
  } catch {
    return resolve(path)
  }
}

/**
 * Git in a folder that an agent may have made, like a clone in /tmp: by its whole path, with neither hooks nor fsmonitor
 * (`unguardedGit`), no other computer, no question, and no lock, so that it changes nothing there. `undefined` when it
 * fails.
 */
async function git(folder: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await exec(gitProgram(), [...unguardedGit(folder), ...args], {
      env: { ...gitEnv(), GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
      timeout: WAIT_MS,
      maxBuffer: 64 * 1024 * 1024,
      encoding: 'utf8',
    })
    return stdout
  } catch {
    return undefined
  }
}

/** The worktrees of the repository of a folder, its main checkout first. */
async function worktreesOf(folder: string): Promise<Listed[] | undefined> {
  const out = await git(folder, ['worktree', 'list', '--porcelain', '-z'])
  if (out === undefined) return undefined
  const listed: Listed[] = []
  for (const line of out.split('\0')) {
    if (line.startsWith('worktree ')) listed.push({ path: line.slice('worktree '.length), head: null, branch: null })
    const last = listed.at(-1)
    if (!last) continue
    if (line.startsWith('HEAD ')) last.head = line.slice('HEAD '.length)
    if (line.startsWith('branch ')) last.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '')
  }
  return listed
}

/**
 * The worktree that git removes for `target`, as git finds it: by its path from `folder`, or by the last parts of its
 * path when no other worktree ends so, like nanlu-pr9. Never the main checkout, which git does not remove.
 */
function find(listed: Listed[], target: string, folder: string): Listed | undefined {
  const linked = listed.slice(1)
  if (target === '') return undefined
  const path = real(resolve(folder, target))
  const byPath = linked.find((worktree) => real(worktree.path) === path)
  if (byPath) return byPath
  // git writes / also on Windows.
  const slashed = (text: string) => text.replaceAll('\\', '/').replace(/\/+$/, '')
  const suffix = slashed(target)
  const bySuffix = linked.filter((worktree) => slashed(worktree.path).endsWith(`/${suffix}`))
  return bySuffix.length === 1 ? bySuffix[0] : undefined
}

/**
 * What is in a worktree that its removal could lose: files that are not committed, ignored ones aside; submodules; and
 * the commits of a detached HEAD that no branch, tag or branch of a remote has. Read with filters off: the settings of a
 * repository that an agent made could name a program for them, which `git status` would run outside the guard.
 */
async function factsOf(worktree: Listed): Promise<
  | {
      changed: number
      submodules: boolean
      branch: string | null
      commit: string
      ref: string | null
      lost: number
    }
  | undefined
> {
  const { path, head, branch } = worktree
  if (!head) return undefined
  const keys = await git(path, ['config', '--name-only', '--list', '-z'])
  if (keys === undefined) return undefined
  const drivers = new Set(
    keys.split('\0').flatMap((key) => /^filter\.(.+)\.(clean|smudge|process|required)$/i.exec(key)?.[1] ?? []),
  )
  const off = [...drivers].flatMap((name) => [
    ...['clean', 'smudge', 'process'].flatMap((part) => ['-c', `filter.${name}.${part}=`]),
    ...['-c', `filter.${name}.required=false`],
  ])
  const status = await git(path, [
    ...off,
    ...['-c', 'core.untrackedCache=false', 'status', '--porcelain=v1', '-z', '--untracked-files=all'],
    ...['--ignore-submodules=all', '--no-renames'],
  ])
  if (status === undefined) return undefined
  const changed = status.split('\0').filter((entry) => entry !== '').length
  const commit = head.slice(0, 7)
  if (branch) return { changed, submodules: existsSync(join(path, '.gitmodules')), branch, commit, ref: null, lost: 0 }
  const lost = await git(path, ['rev-list', '--count', head, '--not', '--branches', '--tags', '--remotes'])
  if (lost === undefined || !/^\d+\s*$/.test(lost)) return undefined
  const refs =
    Number(lost) > 0
      ? ''
      : await git(path, [
          'for-each-ref',
          '--count=1',
          '--contains',
          head,
          '--format=%(refname:short)',
          'refs/remotes',
          'refs/heads',
          'refs/tags',
        ])
  if (refs === undefined) return undefined
  const ref = refs.trim() || null
  if (Number(lost) === 0 && !ref) return undefined
  return { changed, submodules: existsSync(join(path, '.gitmodules')), branch: null, commit, ref, lost: Number(lost) }
}
