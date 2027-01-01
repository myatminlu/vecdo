import { type Dirent, existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Project } from '@vecdo/protocol'
import { repositoryOf } from './github.ts'
import { isInside } from './platform.ts'

// Which repositories on a server belong to a folder, from the settings of its git. They are only read, no git starts for
// it, and what cannot be read has none.

/** A remote with the repository on a server that it has, in small letters as `repositoryOf` gives it. */
export interface Remote {
  name: string
  repository: string
  /** Only what is pushed goes there. */
  isPush: boolean
}

/**
 * GitHub as people with more than one account call it in the settings of ssh, like git@github-work:me/shop.git, and its
 * own other names. No server on the web has such a name, but that of a company may be github.example.com.
 */
const GITHUB = /^(?:github\.com|github(?:\.com)?[-_][\w-]+|[\w-]+[-_]github|[\w-]+\.github\.com)\/(?=[^/]+\/[^/]+$)/

/** A repository with its host, or without one where that is GitHub, as Vecdo has them: one name for each. */
export const repositoryNamed = (name: string): string =>
  name
    .toLowerCase()
    .replace(/(?<!\/)\/+$/, '')
    .replace(/\.git$/, '')
    .replace(GITHUB, '')

/** The folder of the repository, or of the worktree, in which a path is, `null` for none. */
export function rootOf(path: string): string | null {
  for (let at = path; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at
    if (dirname(at) === at) return null
  }
}

/** The remotes of a folder. */
export function remotesOf(path: string): Remote[] {
  let config: string
  try {
    const git = join(path, '.git')
    // In a worktree it is a file that says where the repository keeps its own.
    const [, own] = statSync(git).isFile()
      ? (/^gitdir:\s*(.+)[\\/]worktrees[\\/]/.exec(readFileSync(git, 'utf8')) ?? [])
      : []
    config = readFileSync(join(own ?? git, 'config'), 'utf8')
  } catch {
    return []
  }
  let name: string | null = null
  return config.split('\n').flatMap((line) => {
    const [section, remote] = /^\s*\[(?:remote "([^"]*)"|[^\]]*)\]/i.exec(line) ?? []
    if (section !== undefined) name = remote ?? null
    const [, push, url = ''] = /^\s*(push)?url\s*=\s*"?([^\s"]+)/i.exec(line.slice(section?.length ?? 0)) ?? []
    const repository = repositoryNamed(repositoryOf(url) ?? '')
    return name !== null && repository ? [{ name, repository, isPush: push !== undefined }] : []
  })
}

/** The repository of a project itself: that of `origin`, or of its only remote. `null` where Vecdo cannot tell. */
export function ownRepository(path: string): string | null {
  const all = remotesOf(path).filter(({ isPush }) => !isPush)
  const one = all.find(({ name }) => name === 'origin') ?? (all.length === 1 ? all[0] : undefined)
  return one?.repository ?? null
}

/** Who has more than this in one folder keeps more there than the parts of one project. */
const MOST_IN_FOLDER = 300

/**
 * The repositories that lie right in the folder of a project without git of its own, like the backend and the app of a
 * product, each with the one on a server that it has. Not one behind a link, nor one whose git lies elsewhere: what is
 * there may be of anybody.
 */
export function repositoriesIn(path: string): { folder: string; repository: string }[] {
  let entries: Dirent[]
  try {
    if (lstatSync(join(path, '.git'), { throwIfNoEntry: false })) return []
    entries = readdirSync(path, { withFileTypes: true })
  } catch {
    return []
  }
  if (entries.length > MOST_IN_FOLDER) return []
  return entries.flatMap((entry) => {
    const folder = join(path, entry.name)
    const repository = entry.isDirectory() && hasOwnGit(folder) ? ownRepository(folder) : null
    return repository === null ? [] : [{ folder, repository }]
  })
}

/**
 * Whether no agent of a project can have written in its own folder, for what a task of it wants: the data guard holds them
 * all (`isHeld`: that of this task too), and the `folders` of the task lie elsewhere.
 */
export function isOnlyTheirs(
  { path, access, computer }: Pick<Project, 'path' | 'access' | 'computer'>,
  folders: readonly string[],
  isHeld: boolean,
): boolean {
  const isApart = !folders.some((folder) => isInside(folder, path) || isInside(path, folder))
  return isHeld && access !== 'full' && !computer && isApart
}

/** The same as repositories of the project itself, for what a task of it wants: only where the user put them there. */
export const repositoriesOf = (
  project: Parameters<typeof isOnlyTheirs>[0],
  folders: readonly string[],
  isHeld: boolean,
): ReturnType<typeof repositoriesIn> => (isOnlyTheirs(project, folders, isHeld) ? repositoriesIn(project.path) : [])

/** Whether the git of a folder, with its settings, lies in it and nowhere else. */
function hasOwnGit(folder: string): boolean {
  try {
    const git = join(folder, '.git')
    return lstatSync(git).isDirectory() && lstatSync(join(git, 'config')).isFile()
  } catch {
    return false
  }
}
