import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { isInside, realPath } from './platform.ts'
import type { Concern } from './policy.ts'
import { execFile } from './processes.ts'
import { bytesInWords, measure } from './trash.ts'

// What `git worktree remove` of an agent loses, as Vecdo finds it itself before it asks, as the owner decided on
// 2026-12-10 (a temporary worktree of a pull request was asked as if it changed the history of git, while it lost
// nothing but node_modules and the like): a worktree in a temporary folder or in the task's own folder that loses
// nothing, no file that is not committed, of what git ignores only what the project makes again, and no commit, goes
// without a question, and the chat tells it. Otherwise, and always in a chat of This computer, the question says exactly
// what would be lost, as the review of #252 asked.

const exec = promisify(execFile)

/**
 * What git ignores that a project makes again, which a worktree may take away without a question, as the owner decided
 * for the 804 MB of node_modules and build of 2026-12-10: folders by their name, anywhere in it, and files by their
 * name. Anything else that git ignores, like .env, .context/, a key or a database file, is asked about by its name.
 */
const REBUILT = {
  folders: new Set([
    ...['node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache', 'coverage', 'target'],
    ...['__pycache__', '.venv', 'venv', '.pytest_cache', '.gradle', 'Pods', 'DerivedData'],
  ]),
  files: /^(.+\.log|\.DS_Store)$/,
}

/** How long Vecdo waits for git at most, before it asks without knowing. */
const WAIT_MS = 15_000

/** A worktree of a repository as `git worktree list --porcelain` names it. */
interface Listed {
  path: string
  head: string | null
  branch: string | null
}

/** Where a worktree is removed: what is always asked about, the task's own folders, and whether it is This computer. */
export interface Removing {
  /** The folders that are always asked about, those of the tasks of Vecdo and of its projects. */
  kept: readonly string[]
  /** The folders of the task, in which a worktree that the agent made may go without a question. */
  own: readonly string[]
  /** A chat of This computer, where whatever deletes is asked every time. */
  computer: boolean
  /** Whether a folder is a temporary one, like /tmp. */
  temporary?: (path: string) => boolean
}

/**
 * The concern of a `git worktree remove`, as Vecdo finds the worktree: told, without a question, when it is a temporary
 * one or one in the task's own folder that loses nothing, asked with exact words otherwise, or when Vecdo cannot tell,
 * and `null` when git keeps the worktree itself, like one with changes that are not committed, which git deletes only
 * with --force.
 */
export async function worktreeRemoval(
  concern: Concern,
  { kept, own, computer, temporary = isTemporary }: Removing,
): Promise<Concern | null> {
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
  // Where the folder is stands only on the computer: a phone of the user hears its name.
  const named = (consequence: string): Concern => ({
    ...asked(consequence),
    onPhone: consequence.replace(shown, () => basename(found.path)),
  })
  // The folder of a task or of a project itself, or one that holds it; not a worktree that an agent made inside its own.
  const always = kept.some((folder) => isInside(real(found.path), real(folder)))
  // A folder that is gone loses nothing: git only forgets it, like prune.
  if (!existsSync(found.path)) {
    return always ? named(`Forgets the worktree ${shown}, whose folder is gone.`) : null
  }
  const facts = await factsOf(found)
  if (!facts) return unknown
  // Without --force git deletes no worktree with changes that are not committed: it keeps it and says why.
  if (facts.changed > 0 && !removal.force && !always) return null
  const [size] = await measure([found.path]).catch(() => [{ bytes: null }])
  const output = facts.ignored.filter(rebuilt)
  const other = facts.ignored.filter((entry) => !rebuilt(entry))
  const folder = `${shown}${size?.bytes == null ? '' : ` (${bytesInWords(size.bytes)})`}`
  const lost = [
    // Without --force git keeps a worktree with changes or submodules itself.
    ...(removal.force && facts.changed > 0
      ? [`${count(facts.changed, 'file')} not committed would be lost: ${names(facts.files)}.`]
      : []),
    ...(other.length > 0 ? [`What git ignores in it would be lost: ${names(other)}.`] : []),
    ...(removal.force && facts.submodules ? ['What is not committed in its submodules would be lost.'] : []),
    ...(facts.lost > 0 ? [`${count(facts.lost, 'commit')} on no branch would be lost.`] : []),
  ]
  const where = facts.branch ? `stays on the branch ${facts.branch}` : `is on ${facts.ref}`
  const holds =
    output.length > 0
      ? `it holds no file that is not committed, and of what git ignores only what the project makes again: ${names(output)}`
      : 'it holds no file that is not committed and none that git ignores'
  const mine = temporary(real(found.path)) || own.some((folder) => isInside(real(folder), real(found.path)))
  if (lost.length === 0 && !always && !computer && mine) {
    return {
      ...concern,
      told: `Deletes the worktree ${folder} without asking: ${holds}, and its commit ${facts.commit} ${where}.`,
    }
  }
  const whose = always ? ' It is a folder of a task or a project of Vecdo.' : ''
  const nothing =
    lost.length === 0 && facts.changed === 0
      ? ` ${holds[0]?.toUpperCase()}${holds.slice(1)}, and its commit ${facts.commit} ${where}.`
      : ''
  return named(`Deletes the folder ${folder}.${lost.length > 0 ? ` ${lost.join(' ')}` : ''}${nothing}${whose}`)
}

/** Whether what git ignores, as `ls-files --directory` names it, is made again by the project, like node_modules/. */
function rebuilt(entry: string): boolean {
  const parts = entry.replaceAll('\\', '/').split('/')
  const name = parts.at(-1) ?? ''
  // A folder ends with /, so that the last part is empty: every part before the last is a folder.
  const folders = parts.slice(0, -1)
  return folders.some((part) => REBUILT.folders.has(part)) || (name !== '' && REBUILT.files.test(name))
}

/** Whether a folder is in a temporary folder of the computer, like /tmp, with the case of Windows. */
function isTemporary(path: string): boolean {
  return [tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'].some((folder) =>
    [folder, real(folder)].some((parent) => isInside(parent, path)),
  )
}

function count(n: number, what: string): string {
  return `${n} ${what}${n === 1 ? '' : 's'}`
}

/** The first names of a list, and how many more there are. */
function names(list: readonly string[]): string {
  const first = list.slice(0, 5).join(', ')
  return list.length > 5 ? `${first} and ${list.length - 5} more` : first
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
 * What is in a worktree that its removal could lose: files that are not committed, those that git ignores, by their
 * folders, submodules, and the commits of a detached HEAD that no branch, tag or branch of a remote has. Read with filters
 * off: the settings of a repository that an agent made could name a program for them, which `git status` would run
 * outside the guard.
 */
async function factsOf(worktree: Listed): Promise<
  | {
      changed: number
      files: string[]
      ignored: string[]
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
  const files = status
    .split('\0')
    .filter((entry) => entry !== '')
    .map((entry) => entry.slice(3))
  const changed = files.length
  // What git ignores, a whole folder by its name, like node_modules/.
  const others = await git(path, [
    ...off,
    ...['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory'],
  ])
  if (others === undefined) return undefined
  const ignored = others.split('\0').filter((entry) => entry !== '')
  const commit = head.slice(0, 7)
  const submodules = existsSync(join(path, '.gitmodules'))
  if (branch) return { changed, files, ignored, submodules, branch, commit, ref: null, lost: 0 }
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
  return { changed, files, ignored, submodules, branch: null, commit, ref, lost: Number(lost) }
}
