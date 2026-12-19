import { createHash } from 'node:crypto'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { RequestError } from '@vecdo/protocol'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { copyOwn, readOwn, writeOwn } from './own-files.ts'
import { execFile } from './processes.ts'

const exec = promisify(execFile)

/** Commits that Vecdo makes for itself, never in a repository of the user. */
export const US = {
  GIT_AUTHOR_NAME: 'Vecdo',
  GIT_AUTHOR_EMAIL: 'vecdo@localhost',
  GIT_COMMITTER_NAME: 'Vecdo',
  GIT_COMMITTER_EMAIL: 'vecdo@localhost',
}

async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const { stdout } = await exec(gitProgram(), [...unguardedGit(cwd), ...args], {
    env: gitEnv({ ...process.env, ...env }),
  })
  return stdout.trim()
}

/** Lists of a folder with many files are longer than the 1 MB that `git` takes. */
const LISTS = 256 * 1024 * 1024

/**
 * `git add --all` of the engine, outside the guard, without the submodules of the index: git looks into each one that it
 * adds, with the settings of the git folder that its `.git` file names, which an agent can make in its workspace, like
 * a filter, whose program would run here (the review of 2026-12-11). No setting keeps `add` out of them, unlike the
 * other commands (`UNGUARDED_GIT`). A submodule whose commit a task changed is added by the agent itself.
 */
export async function addAll(cwd: string, env: Record<string, string>): Promise<void> {
  const submodules = (await gitWith(cwd, ['ls-files', '--stage', '-z'], '', env))
    .split('\0')
    .filter((entry) => entry.startsWith('160000 '))
    .map((entry) => entry.slice(entry.indexOf('\t') + 1))
  const paths = ['.', ...submodules.map((path) => `:(exclude,literal)${path}`)].map((path) => `${path}\0`).join('')
  await gitWith(cwd, ['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'], paths, env)
}

/** Git with `input` on its standard input and room for long lists, which it answers as it is. */
function gitWith(cwd: string, args: string[], input: string, env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const command = [...unguardedGit(cwd), ...args]
    const options = { env: gitEnv({ ...process.env, ...env }), maxBuffer: LISTS }
    const child = execFile(gitProgram(), command, options, (error, stdout) => (error ? reject(error) : resolve(stdout)))
    // Git may end before it reads, like when it needs nothing: what it answers says how it went.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

/**
 * What Vecdo's own repositories of a folder without git are set to: to keep their files without compressing them. Such
 * folders often hold large media, like videos and 3D models, that do not get smaller, and compressing a video of 200 MB
 * that an agent had made kept the next message waiting 18 s instead of 4.5 s. As the owner chose on 2026-12-10. The
 * repositories of the user keep the compression of git.
 */
const PLAIN: [string, string][] = [
  ['core.compression', '0'],
  ['pack.compression', '0'],
  // A file above this, like a video, is kept whole: git does not look for what it shares with the others, which took
  // longer with each new video. Its changes are not shown line by line, which it has none of anyway.
  ['core.bigFileThreshold', '10m'],
]

/** The repositories that this engine has set to `PLAIN` already. */
const plainOnes = new Set<string>()

/**
 * Sets a repository of Vecdo's own to `PLAIN`, also one made before, once per engine. A copy that cannot be set now still
 * works, and is set the next time.
 */
export async function keepPlain(repository: string): Promise<void> {
  if (plainOnes.has(repository)) return
  try {
    for (const [key, value] of PLAIN) await git(repository, ['config', key, value])
    plainOnes.add(repository)
  } catch (error) {
    console.error(`${repository} still compresses what it keeps: ${(error as Error).message}`)
  }
}

/**
 * The files of a worktree as they are now, also those that were never committed, as a git tree. `index` is a place for
 * a file of its own, so that the index of the worktree stays as it is.
 *
 * `keep`: a copy of a folder without git, whose own index stays for the next time. Its large files that git does not
 * track, like the videos an agent made, are then not read again before every message, only those that changed: git read
 * about 1.6 s per GB of them each time. It starts again from the index of the worktree when what that tracks has
 * changed, and leaves out again what git leaves out now, so that the tree is the same as one made afresh.
 */
export async function currentTree(path: string, index: string, keep = false): Promise<string> {
  try {
    return await treeOf(path, index, keep)
  } catch (error) {
    if (!keep) throw error
    forgetTree(index) // made afresh, as the next copy would be
    return treeOf(path, index, keep)
  }
}

/**
 * The biggest index of a worktree that is copied, a part at a time: one of a huge repository has some ten megabytes. A
 * bigger one is made again by git from the files, rather than copied at every turn, like a sparse file of an agent.
 */
const INDEX_LIMIT = 256 * 1024 * 1024

async function treeOf(path: string, index: string, keep: boolean): Promise<string> {
  const current = resolve(path, await git(path, ['rev-parse', '--git-path', 'index']))
  const tracked = keep ? await gitWith(path, ['ls-files', '--stage', '-z'], '') : ''
  const seed = `${index}.tracked`
  const same =
    keep &&
    existsSync(index) &&
    existsSync(seed) &&
    readOwn(seed) === digest(tracked) &&
    (await stillThere(path, index, tracked))
  if (!same) {
    rmSync(index, { force: true })
    // Only the changed files have to be read again. Only from the file itself and as a new file, never through a link
    // put in the place of either, and never waiting for a pipe: the agent may write the folder of its worktree.
    copyOwn(current, index, { limit: INDEX_LIMIT })
  }
  const own = { ...US, GIT_INDEX_FILE: index }
  try {
    await addAll(path, own)
    if (keep) await leaveOutIgnored(path, index, tracked)
    const tree = await git(path, ['write-tree'], own)
    // Git builds the tree of a kept index from what it remembers of the last one, which may be cleaned up meanwhile.
    if (same) await gitWith(path, ['ls-tree', '-r', '-t', '--name-only', tree], '')
    if (keep) writeOwn(seed, digest(tracked))
    return tree
  } finally {
    if (!keep) rmSync(index, { force: true })
  }
}

/** Forgets the index that `currentTree` kept, like for a folder that is removed. */
export function forgetTree(index: string): void {
  for (const file of [index, `${index}.tracked`]) rmSync(file, { force: true })
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * Takes out of a kept index what git leaves out now, like files of a folder that .gitignore names since, unless the
 * worktree tracks them. `tracked`: what the index of the worktree has, from `git ls-files --stage -z`.
 */
async function leaveOutIgnored(path: string, index: string, tracked: string): Promise<void> {
  const own = { ...US, GIT_INDEX_FILE: index }
  const ignored = await gitWith(path, ['ls-files', '-z', '--cached', '--ignored', '--exclude-standard'], '', own)
  const worktree = new Set(pathsOf(tracked))
  const out = ignored.split('\0').filter((file) => file && !worktree.has(file))
  if (out.length === 0) return
  const remove = ['rm', '--cached', '--force', '--quiet', '--ignore-unmatch', '--pathspec-from-file=-']
  await gitWith(path, [...remove, '--pathspec-file-nul'], out.join('\0'), { ...own, GIT_LITERAL_PATHSPECS: '1' })
}

/** The paths of a list of `git ls-files --stage -z`. */
const pathsOf = (staged: string) =>
  staged
    .split('\0')
    .filter(Boolean)
    .map((line) => line.slice(line.indexOf('\t') + 1))

/**
 * Whether git still has the files that a kept index names and the worktree does not track. Git cleans up what no commit
 * names, like after Storage cleaned the backups, and the tree of such an index would name files that are gone: git
 * builds it from what the index remembers of the last one, without looking.
 */
async function stillThere(path: string, index: string, tracked: string): Promise<boolean> {
  const own = { ...US, GIT_INDEX_FILE: index }
  const worktree = new Set(tracked.split('\0').filter(Boolean))
  const others = (await gitWith(path, ['ls-files', '--stage', '-z'], '', own))
    .split('\0')
    .filter((line) => line && !worktree.has(line))
    .map((line) => line.split(' ')[1] ?? '')
  if (others.length === 0) return true
  const answers = await gitWith(path, ['cat-file', '--batch-check=%(objectname)'], `${others.join('\n')}\n`)
  return !/ missing$/m.test(answers)
}

/**
 * A folder of a task whose copies are kept: its own, or its folder of another repository of its project.
 */
export interface Kept {
  /** The name of the copy of the repository: one for each project, and one for each other repository that tasks change. */
  backup: string
  /** The repository with the commits, for a folder without git the one Vecdo keeps. */
  source: string
  path: string
  branch: string
  /** The task. Its copies are kept under its id. */
  workspaceId: string
  /** A name for a file that is only there while the folder is read, a different one for each folder of the task. */
  scratch: string
  /** A copy of a folder without git, whose repository and backups keep their files without compression. */
  plain: boolean
}

/**
 * Copies of the git history and of the files before every turn. They are kept outside the project, in a folder that the
 * data guard closes for agents, so an agent that breaks the repository cannot break them as well.
 */
export class Backups {
  readonly #root: string

  constructor(root: string) {
    this.#root = root
  }

  /**
   * Keeps all branches, and the files of the folder as they are now, also the ones that were never committed. Returns
   * the tree of the files.
   */
  async save(kept: Kept, name: string): Promise<string> {
    const backup = await this.#repository(kept)
    const { path } = kept
    const tree = await currentTree(path, this.#indexOf(kept), kept.plain)
    // The copy before, as a second parent: git then sends the backup only what is new. Else it sent every file that the
    // worktree does not track again each time, like all the videos an agent had made. Undo goes by the first parent.
    const before = await this.#latest(kept, backup, path)
    const parents = ['-p', 'HEAD', ...(before ? ['-p', before] : [])]
    const commit = await git(path, ['commit-tree', tree, ...parents, '-m', `Before ${name}`], US)
    // The hooks of the project are for real pushes.
    const branches = '+refs/heads/*:refs/heads/*'
    await git(path, ['push', '--quiet', '--no-verify', backup, `+${commit}:${refOf(kept, name)}`, branches])
    return tree
  }

  /** The newest copy of this folder in the backup, when the repository of the folder still has it. */
  async #latest(kept: Kept, backup: string, path: string): Promise<string | null> {
    const newest = await git(backup, [
      ...['for-each-ref', '--count=1', '--sort=-committerdate', '--format=%(objectname)'],
      `refs/vecdo/${kept.workspaceId}/`,
    ]).catch(() => '')
    if (!newest) return null
    return git(path, ['cat-file', '-e', `${newest}^{commit}`]).then(
      () => newest,
      () => null, // git has cleaned it up there
    )
  }

  /** Whether `save` has kept something under this name. */
  async has(kept: Kept, name: string): Promise<boolean> {
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return false
    return git(backup, ['rev-parse', '--verify', '--quiet', refOf(kept, name)]).then(
      () => true,
      () => false,
    )
  }

  /** Puts the branch and the files of the folder back to what `save` has kept under this name. */
  async restore(kept: Kept, name: string): Promise<void> {
    const { path } = kept
    const backup = await this.#repository(kept)
    try {
      await git(path, ['fetch', '--quiet', '--no-tags', backup, refOf(kept, name)])
    } catch {
      throw new RequestError('not_found', 'Nothing was kept for this turn')
    }
    const commit = await git(path, ['rev-parse', 'FETCH_HEAD'])
    await git(path, ['checkout', '--quiet', '--force', kept.branch])
    await git(path, ['reset', '--quiet', '--hard', commit])
    await git(path, ['clean', '--quiet', '-d', '--force'])
    await git(path, ['reset', '--quiet', '--mixed', `${commit}^`]) // what was not committed then is not committed now
  }

  /** The commit the folder was on when `save` kept this name, `null` when nothing was kept under it. */
  async headOf(kept: Kept, name: string): Promise<string | null> {
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return null
    return git(backup, ['rev-parse', '--verify', '--quiet', `${refOf(kept, name)}^`]).catch(() => null)
  }

  /**
   * The files of the folder as `save` kept them under this name, as a tree that the folder itself can compare with,
   * `null` when nothing was kept or git has cleaned it up there.
   */
  async treeOf(kept: Kept, name: string): Promise<string | null> {
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return null
    const tree = await git(backup, ['rev-parse', '--verify', '--quiet', `${refOf(kept, name)}^{tree}`]).catch(
      () => null,
    )
    if (!tree) return null
    const { path } = kept
    const there = () =>
      git(path, ['cat-file', '-e', `${tree}^{tree}`]).then(
        () => true,
        () => false,
      )
    if (await there()) return tree
    // The folder has cleaned it up: it comes back from the backup, without changing a branch or a file.
    await git(path, ['fetch', '--quiet', '--no-tags', backup, refOf(kept, name)]).catch(() => null)
    return (await there()) ? tree : null
  }

  /** Forgets what was kept of a task that is deleted. Its commits go when git cleans up. */
  async forget(kept: Kept): Promise<void> {
    forgetTree(this.#indexOf(kept))
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return
    const refs = await git(backup, ['for-each-ref', '--format=%(refname)', `refs/vecdo/${kept.workspaceId}/`])
    for (const ref of refs.split('\n').filter(Boolean)) await git(backup, ['update-ref', '-d', ref])
  }

  /** Where all that was kept of a project is, which goes as a whole when Vecdo forgets the project. */
  folderOf(backup: string): string {
    return join(this.#root, `${backup}.git`)
  }

  /** The folder of all backups. */
  get folder(): string {
    return this.#root
  }

  /** The index of `currentTree` for a folder of a task, which stays for a copy of a folder without git. */
  #indexOf(kept: Kept): string {
    return join(this.#root, `${kept.scratch}.index`)
  }

  async #repository({ backup: name, source, plain }: Kept): Promise<string> {
    const backup = join(this.#root, `${name}.git`)
    if (plain) await keepPlain(source)
    if (existsSync(backup)) {
      if (plain) await keepPlain(backup)
      return backup
    }
    await mkdir(this.#root, { recursive: true, mode: 0o700 })
    const unfinished = `${backup}.new`
    rmSync(unfinished, { recursive: true, force: true })
    // On the same disk this makes links to the existing files, which takes no space and little time.
    await git(source, ['clone', '--quiet', '--bare', '--local', source, unfinished])
    // A branch that is moved or rewritten keeps its old commits.
    await git(unfinished, ['config', 'core.logAllRefUpdates', 'always'])
    await git(unfinished, ['config', 'gc.reflogExpire', 'never'])
    await git(unfinished, ['config', 'gc.reflogExpireUnreachable', 'never'])
    if (plain) for (const [key, value] of PLAIN) await git(unfinished, ['config', key, value])
    renameSync(unfinished, backup)
    return backup
  }
}

const refOf = (kept: Kept, name: string) => `refs/vecdo/${kept.workspaceId}/${name}`
