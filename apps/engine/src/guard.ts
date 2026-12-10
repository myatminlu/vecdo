import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { isInside, realPath } from './platform.ts'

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

/** Places in the home folder of Windows from where a new file would start programs later, like AUTORUN. */
const WINDOWS_AUTORUN = [
  '.ssh',
  '.gitconfig',
  '.config/git',
  '.npmrc',
  'Documents/PowerShell',
  'Documents/WindowsPowerShell',
  'AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup',
]

/** Caches that tools of Windows make again, below the home folder but outside AppData. */
const WINDOWS_CACHES = [
  '.cargo/registry',
  '.cargo/git',
  '.nuget/packages',
  'go/pkg',
  '.gradle/caches',
  '.m2/repository',
]

/**
 * Windows 11 24H2 and later, with vecdo-windows.exe and Microsoft Execution Containers (apps/engine/native/windows), as
 * the owner chose on 2026-12-10: every local drive can be read, only the writable folders and caches can be changed, and
 * the settings and hooks of git and the places that start programs stay closed, also in the writable folders. Unlike on
 * macOS, new files cannot be made anywhere else. The policy goes to the helper in a file of `folder`, which it removes.
 */
export function windowsGuard(helper: string, folder: string): Guard {
  return (command, writable, more = []) => {
    const home = homedir()
    // What is there of them, by their long names, like C:\Users\runneradmin and not C:\Users\RUNNER~1, as programs name
    // them. MXC knows no patterns, so a path with *, like ~\.claude.json* of the default login of Claude Code, opens the
    // files that are there.
    const open = [...writable, tmpdir(), ...WINDOWS_CACHES.map((cache) => join(home, cache))]
      .flatMap(expanded)
      .map(realPath)
    const closed = [...WINDOWS_AUTORUN.map((path) => join(home, path)), ...writable.flatMap(gitSettings), ...more]
      .flatMap(expanded)
      .map(realPath)
      // Only what lies in an open folder: the rest of every drive can only be read anyway.
      .filter((path) => open.some((parent) => isInside(parent, path)))
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const file = join(folder, `${randomUUID()}.json`)
    writeFileSync(file, JSON.stringify({ writable: open, closed }), { mode: 0o600 })
    return [helper, 'run', '--guard', file, '--', ...command]
  }
}

/** A path with `*` in its names as the paths that are there, like the files of all worktrees, one level at a time. */
function expanded(path: string): string[] {
  const [root = '', ...names] = path.split(/[\\/]/)
  let found = [`${root}${sep}`]
  for (const name of names) {
    if (!name.includes('*')) {
      found = found.map((parent) => join(parent, name))
      continue
    }
    const pattern = new RegExp(`^${name.split('*').map(literally).join('.*')}$`)
    found = found.flatMap((parent) =>
      (existsSync(parent) ? readdirSync(parent) : [])
        .filter((entry) => pattern.test(entry))
        .map((entry) => join(parent, entry)),
    )
  }
  return found.filter((place) => existsSync(place))
}

const literally = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether this Windows has the guard, which vecdo-windows.exe tries with a program in a container. */
export function windowsHasGuard(helper: string): Promise<boolean> {
  return new Promise((resolve) =>
    execFile(helper, ['guard-check'], { timeout: 60_000, windowsHide: true }, (error) => resolve(error === null)),
  )
}

/**
 * The guard for this computer. Outside of it an agent can do all that the user can, so only a project that the user gave
 * Full access runs without it. On Windows `windows` is the guard when that Windows has one.
 */
export function hostGuard(windows: Guard | null = null): Guard {
  if (process.platform === 'darwin') return macGuard
  if (windows) return windows
  return () => {
    throw new Error(
      process.platform === 'win32'
        ? 'This Windows has no data guard, which Windows 11 24H2 with the update of October 2026 has. Agents run here only in a project with Full access.'
        : 'Agents and the programs of MCP servers can only run on macOS and Windows 11 for now, because the data guard needs it',
    )
  }
}
