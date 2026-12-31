import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { repositoryOf } from './github.ts'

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
