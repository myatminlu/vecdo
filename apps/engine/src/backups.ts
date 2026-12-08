import { execFile } from 'node:child_process'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { RequestError } from '@vecdo/protocol'
import { UNGUARDED_GIT } from './guard.ts'

const exec = promisify(execFile)

/** Commits that Vecdo makes for itself, never in a repository of the user. */
export const US = {
  GIT_AUTHOR_NAME: 'Vecdo',
  GIT_AUTHOR_EMAIL: 'vecdo@localhost',
  GIT_COMMITTER_NAME: 'Vecdo',
  GIT_COMMITTER_EMAIL: 'vecdo@localhost',
}

async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const { stdout } = await exec('git', [...UNGUARDED_GIT, '-C', cwd, ...args], { env: { ...process.env, ...env } })
  return stdout.trim()
}

/**
 * The files of a worktree as they are now, also those that were never committed, as a git tree. `index` is a place for
 * a file of its own, so that the index of the worktree stays as it is.
 */
export async function currentTree(path: string, index: string): Promise<string> {
  const current = resolve(path, await git(path, ['rev-parse', '--git-path', 'index']))
  if (existsSync(current)) await copyFile(current, index) // only the changed files have to be read again
  try {
    const own = { ...US, GIT_INDEX_FILE: index }
    await git(path, ['add', '--all'], own)
    return await git(path, ['write-tree'], own)
  } finally {
    rmSync(index, { force: true })
  }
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
    const tree = await currentTree(path, join(this.#root, `${kept.scratch}.index`))
    const commit = await git(path, ['commit-tree', tree, '-p', 'HEAD', '-m', `Before ${name}`], US)
    // The hooks of the project are for real pushes.
    const branches = '+refs/heads/*:refs/heads/*'
    await git(path, ['push', '--quiet', '--no-verify', backup, `+${commit}:${refOf(kept, name)}`, branches])
    return tree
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

  /** Forgets what was kept of a task that is deleted. Its commits go when git cleans up. */
  async forget(kept: Kept): Promise<void> {
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return
    const refs = await git(backup, ['for-each-ref', '--format=%(refname)', `refs/vecdo/${kept.workspaceId}/`])
    for (const ref of refs.split('\n').filter(Boolean)) await git(backup, ['update-ref', '-d', ref])
  }

  /** Forgets all that was kept of a project that Vecdo forgets. */
  drop(backup: string): void {
    rmSync(join(this.#root, `${backup}.git`), { recursive: true, force: true })
  }

  async #repository({ backup: name, source }: Kept): Promise<string> {
    const backup = join(this.#root, `${name}.git`)
    if (existsSync(backup)) return backup
    await mkdir(this.#root, { recursive: true, mode: 0o700 })
    const unfinished = `${backup}.new`
    rmSync(unfinished, { recursive: true, force: true })
    // On the same disk this makes links to the existing files, which takes no space and little time.
    await git(source, ['clone', '--quiet', '--bare', '--local', source, unfinished])
    // A branch that is moved or rewritten keeps its old commits.
    await git(unfinished, ['config', 'core.logAllRefUpdates', 'always'])
    await git(unfinished, ['config', 'gc.reflogExpire', 'never'])
    await git(unfinished, ['config', 'gc.reflogExpireUnreachable', 'never'])
    renameSync(unfinished, backup)
    return backup
  }
}

const refOf = (kept: Kept, name: string) => `refs/vecdo/${kept.workspaceId}/${name}`
