import { execFile } from 'node:child_process'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { type Project, RequestError, type Workspace } from '@vecdo/protocol'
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
 * Copies of the git history and of the files before every turn. They are kept outside the project, in a folder that the
 * data guard closes for agents, so an agent that breaks the repository cannot break them as well.
 */
export class Backups {
  readonly #root: string

  constructor(root: string) {
    this.#root = root
  }

  /**
   * Keeps all branches, and the files of the workspace as they are now, also the ones that were never committed. Returns
   * the tree of the files. `source` is the repository with the commits, for a folder without git the one Vecdo keeps.
   */
  async save(project: Project, source: string, workspace: Workspace, name: string): Promise<string> {
    const backup = await this.#repository(project, source)
    const { path } = workspace
    const tree = await currentTree(path, join(this.#root, `${workspace.id}.index`))
    const commit = await git(path, ['commit-tree', tree, '-p', 'HEAD', '-m', `Before ${name}`], US)
    // The hooks of the project are for real pushes.
    const branches = '+refs/heads/*:refs/heads/*'
    await git(path, ['push', '--quiet', '--no-verify', backup, `+${commit}:${refOf(workspace, name)}`, branches])
    return tree
  }

  /** Puts the branch and the files of the workspace back to what `save` has kept under this name. */
  async restore(project: Project, source: string, workspace: Workspace, name: string): Promise<void> {
    const { path } = workspace
    const backup = await this.#repository(project, source)
    try {
      await git(path, ['fetch', '--quiet', '--no-tags', backup, refOf(workspace, name)])
    } catch {
      throw new RequestError('not_found', 'Nothing was kept for this turn')
    }
    const commit = await git(path, ['rev-parse', 'FETCH_HEAD'])
    await git(path, ['checkout', '--quiet', '--force', workspace.branch])
    await git(path, ['reset', '--quiet', '--hard', commit])
    await git(path, ['clean', '--quiet', '-d', '--force'])
    await git(path, ['reset', '--quiet', '--mixed', `${commit}^`]) // what was not committed then is not committed now
  }

  async #repository(project: Project, source: string): Promise<string> {
    const backup = join(this.#root, `${project.id}.git`)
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

const refOf = (workspace: Workspace, name: string) => `refs/vecdo/${workspace.id}/${name}`
