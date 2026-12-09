import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Wraps a command so that it cannot destroy files outside the `writable` folders, nor change or make anything in the
 * `closed` ones, also inside `writable`. In an entry, `*` stands for any part of a name, and at the end for every path
 * that starts like it.
 */
export type Guard = (command: string[], writable: string[], closed?: string[]) => string[]

/**
 * What the engine adds to every git command that it runs itself, outside the guard, so that nothing an agent has put in
 * a worktree runs there: no hooks, which can be in the worktree, and no fsmonitor.
 */
export const UNGUARDED_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']

/** Things that tools create again when they are missing. */
const CACHES = [
  '.npm',
  '.cache',
  '.cargo/registry',
  '.cargo/git',
  '.gradle/caches',
  '.m2/repository',
  '.pub-cache',
  '.bun/install/cache',
  '.yarn',
  '.nuget/packages',
  'go/pkg',
  '.expo',
  '.cocoapods',
  'Library/Caches',
  'Library/pnpm',
  'Library/Developer/Xcode/DerivedData',
]

/**
 * Places in the home folder from where a new file would start programs later, outside the guard: at the next login, in
 * every new terminal, or with git, ssh and npm. Nothing in the guard may change or make them.
 */
const AUTORUN = [
  'Library/LaunchAgents',
  '.ssh',
  '.zshenv',
  '.zprofile',
  '.zshrc',
  '.zlogin',
  '.zlogout',
  '.bash_profile',
  '.bash_login',
  '.bashrc',
  '.bash_logout',
  '.profile',
  '.config/fish',
  '.oh-my-zsh/custom',
  '.gitconfig',
  '.config/git',
  '.npmrc',
]

/** The same outside the home folder: the jobs of cron and at. */
const SYSTEM_AUTORUN = ['/private/var/at']

/**
 * macOS: new files may be created anywhere, but existing files outside the list cannot be changed, replaced or
 * deleted. The settings and hooks of git and the places that start programs stay closed, also in the open folders. The
 * system enforces it for every process the command starts.
 */
export const macGuard: Guard = (command, writable, more = []) => {
  const home = homedir()
  const open = [...writable, tmpdir(), '/tmp', '/var/tmp', '/dev', ...CACHES.map((cache) => join(home, cache))]
  const closed = [
    ...AUTORUN.map((path) => join(home, path)),
    ...SYSTEM_AUTORUN,
    ...writable.flatMap(gitSettings),
    ...more,
  ]
  const profile = [
    '(version 1)',
    '(allow default)',
    '(deny file-write-data file-write-unlink (subpath "/"))',
    // The operations have to be named again. "file-write*" would not win against the line above.
    `(allow file-write-data file-write-unlink ${open.map(real).map(filter).join(' ')})`,
    // Last, so that it wins in the open folders too.
    `(deny file-write-data file-write-unlink file-write-create file-write-mode ${closed.map(real).map(filter).join(' ')})`,
  ].join('\n')
  return ['/usr/bin/sandbox-exec', '-p', profile, ...command]
}

/**
 * What makes git start programs later, also outside the guard, like when the user commits or an editor looks at the
 * repository: the settings and hooks of a git folder, and the file of a worktree that says where its git folder is.
 */
function gitSettings(folder: string): string[] {
  const dotGit = join(folder, '.git')
  const kind = statSync(dotGit, { throwIfNoEntry: false })
  if (kind?.isFile()) return [dotGit]
  // A repository, or a git folder itself, like the one with the commits of a worktree.
  const isGit = (path: string) => existsSync(join(path, 'HEAD')) && existsSync(join(path, 'objects'))
  const root = kind?.isDirectory() ? dotGit : isGit(folder) ? folder : null
  if (!root) return []
  const modules = join(root, 'modules')
  return [
    join(root, 'config'),
    join(root, 'hooks'),
    join(root, 'worktrees/*/commondir'),
    join(root, 'worktrees/*/config.worktree'),
    // Those of the submodules that are there. An agent may still get one that is missing.
    ...(existsSync(modules) ? readdirSync(modules) : []).flatMap((name) => [
      join(modules, name, 'config'),
      join(modules, name, 'hooks'),
    ]),
  ]
}

/** The path as the system sees it: links are resolved in the part that exists. */
function real(path: string): string {
  const star = path.indexOf('*')
  let existing = star === -1 ? path : dirname(path.slice(0, star + 1))
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing)
  return realpathSync(existing) + path.slice(existing.length)
}

/** A path for the sandbox, with `*` as in `Guard`. A string, not a #"…" literal, because names may have quotes. */
function filter(path: string): string {
  if (!path.includes('*')) return `(subpath ${JSON.stringify(path)})`
  const pattern = path
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]*')
  return `(regex ${JSON.stringify(`^${pattern}`)})`
}

/**
 * The guard for this computer. Outside of it an agent can do all that the user can, so only a project that the user gave
 * Full access runs without it.
 */
export function hostGuard(): Guard {
  if (process.platform === 'darwin') return macGuard
  return () => {
    throw new Error(
      'Agents and the programs of MCP servers can only run on macOS for now, because the data guard needs it',
    )
  }
}
