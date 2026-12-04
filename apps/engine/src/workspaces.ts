import { execFile } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { type Params, type Project, RequestError, type Workspace } from '@vecdo/protocol'
import type { Store } from './store.ts'

const exec = promisify(execFile)

const SLUG_LENGTH = 24

async function git(cwd: string, ...args: string[]): Promise<string> {
  try {
    return (await exec('git', ['-C', cwd, ...args])).stdout.trim()
  } catch (error) {
    throw new RequestError('invalid', (error as { stderr?: string }).stderr?.trim() || String(error))
  }
}

/** Projects and the worktrees made from them. */
export class Workspaces {
  readonly #store: Store
  readonly #root: string
  readonly #queue = new Map<string, Promise<unknown>>()

  constructor(store: Store, root: string) {
    this.#store = store
    this.#root = root
  }

  async addProject({ id, path }: Params<'project.add'>): Promise<Project> {
    if (!existsSync(path)) throw new RequestError('not_found', `No folder ${path}`)
    const top = realpathSync(await git(path, 'rev-parse', '--show-toplevel'))
    await git(top, 'rev-parse', '--verify', 'HEAD') // a branch cannot start from a repository without commits
    return this.#store.addProject({ id, name: basename(top), path: top })
  }

  /** One at a time per project, because git locks the repository. */
  create(params: Params<'workspace.create'>): Promise<Workspace> {
    const before = this.#queue.get(params.projectId) ?? Promise.resolve()
    const made = before.catch(() => {}).then(() => this.#create(params))
    this.#queue.set(params.projectId, made)
    return made
  }

  async #create({ id, projectId, name }: Params<'workspace.create'>): Promise<Workspace> {
    const existing = this.#store.findWorkspace(id)
    if (existing) return existing
    const project = this.#store.getProject(projectId)
    const folder = join(this.#root, slug(project.name, 'project'))
    await mkdir(folder, { recursive: true })
    const taken = new Set((await git(project.path, 'branch', '--format=%(refname:short)')).split('\n'))
    const base = slug(name, 'task')
    for (let n = 1; ; n++) {
      const unique = n === 1 ? base : `${base}-${n}`
      const branch = `vecdo/${unique}`
      const path = join(realpathSync(folder), unique)
      if (taken.has(branch) || existsSync(path)) continue
      await git(project.path, 'worktree', 'add', '--quiet', '-b', branch, path, 'HEAD')
      return this.#store.addWorkspace({ id, projectId, name, branch, path })
    }
  }
}

/** A short name of whole words that is safe in paths and branches. Names in other scripts become the fallback. */
function slug(name: string, fallback: string): string {
  const words = name.toLowerCase().match(/[a-z0-9]+/g) ?? []
  let short = words[0]?.slice(0, SLUG_LENGTH) ?? fallback
  for (const word of words.slice(1)) {
    if (short.length + 1 + word.length > SLUG_LENGTH) break
    short += `-${word}`
  }
  return short
}

/** The repository folder that holds the commits of a worktree. Agents need to write there to commit. */
export function gitCommonDir(worktree: string): string {
  try {
    const gitDir = resolve(
      worktree,
      readFileSync(join(worktree, '.git'), 'utf8')
        .replace(/^gitdir: /, '')
        .trim(),
    )
    return realpathSync(resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim()))
  } catch (error) {
    throw new RequestError('not_found', `The project of ${worktree} was moved or deleted (${(error as Error).message})`)
  }
}
