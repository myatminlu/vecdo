import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { readItself, wayIsClear } from './own-files.ts'
import { isInside, realPath } from './platform.ts'

/**
 * Wraps a command so that it cannot destroy files outside the `writable` folders, nor change or make anything in the
 * `closed` ones, also inside `writable`. In an entry, `*` stands for any part of a name, and at the end for every path
 * that starts like it. `readable`: paths inside the folders of `keepPrivate` that it may read but not change, like the
 * file with the key of its own turn.
 */
export type Guard = (command: string[], writable: string[], closed?: string[], readable?: string[]) => string[]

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
 * Where container engines listen, in the home folder: Docker Desktop with its contexts and raw sockets, OrbStack, colima
 * and the Lima under it and under Rancher Desktop, Rancher Desktop, and the machines of Podman. A container that one of
 * them starts can mount any folder of the computer and change or delete its files, so nothing in the guard may talk to
 * them: every socket in these folders is closed.
 */
const CONTAINER_SOCKETS = [
  '.docker',
  'Library/Containers/com.docker.docker',
  '.orbstack',
  '.colima',
  '.config/colima',
  '.lima',
  '.rd',
  'Library/Application Support/rancher-desktop',
  '.local/share/containers',
  '.config/containers',
]

/** The same outside the home folder, like the usual link to the socket of Docker, and those of Linux. */
const SYSTEM_CONTAINER_SOCKETS = [
  '/var/run/docker.sock',
  '/var/run/docker',
  '/var/run/podman',
  '/var/run/containerd',
  '/run/docker.sock',
  '/run/podman',
  '/run/containerd',
]

/**
 * Files that nothing in the guard may read, like the address and the key of the engine in engine.json: with them, a
 * process of a task could talk to the engine as the user, and give its project Full access or answer its own questions.
 * The engine names them when it starts (`keepUnreadable`).
 */
const UNREADABLE = new Set<string>()

/** Keeps these files from everything in the guard, from now on. */
export function keepUnreadable(...paths: string[]): void {
  for (const path of paths) UNREADABLE.add(path)
}

/**
 * Folders that nothing in the guard may read but the folders of them that it may change: those of the accounts of Vecdo,
 * with their logins, like the auth.json of Codex. An agent reads only the folder of its own account, which its adapter
 * opens. The engine names them when it starts (`keepPrivate`).
 */
const PRIVATE = new Set<string>()

/** Keeps these folders from everything in the guard but the folders inside them that it may change, from now on. */
export function keepPrivate(...folders: string[]): void {
  for (const folder of folders) PRIVATE.add(folder)
}

/**
 * Folders in which nothing in the guard may change or make anything, like the one with the keys of the turns, which a
 * file or link planted there could catch. The engine names them when it starts (`keepClosed`).
 */
const CLOSED = new Set<string>()

/** Keeps everything in the guard from changing or making anything in these folders, from now on. */
export function keepClosed(...folders: string[]): void {
  for (const folder of folders) CLOSED.add(folder)
}

/**
 * The rules of a profile that keep the folders of `keepPrivate` from being read, but those inside them that are `open`.
 * Their names and sizes stay visible, so that a path through them still resolves.
 */
function privateFolders(open: string[]): string {
  const folders = [...new Set([...PRIVATE].flatMap((folder) => [folder, real(folder)]))]
  // As the guard found them, never through a link again.
  const own = open.filter((path) => folders.some((folder) => isInside(folder, path)))
  const paths = (list: string[]) => list.map((path) => `(subpath ${JSON.stringify(path)})`).join(' ')
  return [
    ...(folders.length > 0 ? [`(deny file-read-data ${paths(folders)})`] : []),
    ...(folders.length > 0 && own.length > 0 ? [`(allow file-read-data ${paths(own)})`] : []),
  ].join('\n')
}

/**
 * The operations of writing, named: "file-write*" alone does not win against a rule that names one, like the one that
 * opens the open folders, whatever comes later in the profile.
 */
const WRITES = 'file-write* file-write-data file-write-unlink file-write-create file-write-mode'

/**
 * The rules of a profile that keep the files of `keepUnreadable` from being read, by their path and their real path, and
 * from being made, changed or moved away: a file planted there before the engine makes it, like a key of its own or a
 * link, would be used by the engine. The operations are named, also where the data folder is in an open folder, like
 * /tmp (review round 4, F1).
 */
function unreadable(): string {
  const paths = [...new Set([...UNREADABLE].flatMap((path) => [path, real(path)]))]
  if (paths.length === 0) return ''
  const literals = paths.map((path) => `(literal ${JSON.stringify(path)})`).join(' ')
  return `(deny file-read* file-read-data ${literals})\n(deny ${WRITES} ${literals})`
}

/** The API of Docker over TCP on this computer, without and with TLS. */
const CONTAINER_PORTS = [2375, 2376]

/**
 * Where the container engines of this computer listen: the usual places, the sockets of Podman machines in the temporary
 * folder, and what DOCKER_HOST, CONTAINER_HOST and the contexts of Docker name, with a socket or a port on this computer.
 */
export function containerEngines(
  home = homedir(),
  env: Record<string, string | undefined> = process.env,
): { sockets: string[]; ports: number[] } {
  const config = env.DOCKER_CONFIG || join(home, '.docker')
  const sockets = [
    ...CONTAINER_SOCKETS.map((path) => join(home, path)),
    config,
    ...SYSTEM_CONTAINER_SOCKETS,
    join(tmpdir(), 'podman'),
  ]
  const ports = [...CONTAINER_PORTS]
  for (const host of [env.DOCKER_HOST, env.CONTAINER_HOST, ...contextHosts(config)]) {
    if (host?.startsWith('unix://')) sockets.push(host.slice('unix://'.length))
    const tcp = host && /^tcp:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):(\d+)/.exec(host)
    if (tcp?.[1]) ports.push(Number(tcp[1]))
  }
  return { sockets: [...new Set(sockets)], ports: [...new Set(ports)] }
}

/** The addresses of the contexts of Docker, like unix:///Users/me/.orbstack/run/docker.sock. */
function contextHosts(config: string): string[] {
  const meta = join(config, 'contexts', 'meta')
  try {
    return readdirSync(meta).flatMap((context) => {
      try {
        const host = JSON.parse(readFileSync(join(meta, context, 'meta.json'), 'utf8'))?.Endpoints?.docker?.Host
        return typeof host === 'string' ? [host] : []
      } catch {
        return []
      }
    })
  } catch {
    return [] // no contexts
  }
}

/**
 * The rule of a profile that closes the container engines of `containerEngines`: their sockets, by the path as it is
 * named and as the system finds it, also through a link, and their ports on this computer.
 */
function closedEngines(): string {
  const { sockets, ports } = containerEngines()
  const paths = [...new Set(sockets.flatMap((path) => [path, real(path)]))]
  const remote = [
    ...paths.map((path) => `(remote unix-socket (subpath ${JSON.stringify(path)}))`),
    ...ports.map((port) => `(remote tcp "localhost:${port}")`),
  ]
  return `(deny network-outbound ${remote.join(' ')})`
}

/**
 * macOS: new files may be created anywhere, but existing files outside the list cannot be changed, replaced or
 * deleted. The settings and hooks of git and the places that start programs stay closed, also in the open folders, and
 * so do the container engines, through which a container could change every file, and the key of the engine. The system
 * enforces it for every process the command starts, also one that leaves it.
 */
export const macGuard: Guard = (command, writable, more = [], readable = []) => {
  const home = homedir()
  // As the system finds them, but never through a link that something in the guard put there (`asFound`). A cache that
  // is a link is not opened: something in the guard may have made it where none was. The temporary folders are the
  // system's.
  const caches = CACHES.map((cache) => join(home, cache))
  const opened = [...writable.flatMap((path) => asFound(path)), ...caches.flatMap((path) => asFound(path, false))]
  const open = [...opened, ...[tmpdir(), '/tmp', '/var/tmp', '/dev'].map(real)]
  const closed = [
    ...AUTORUN.map((path) => join(home, path)),
    ...SYSTEM_AUTORUN,
    ...opened.flatMap(gitSettings),
    ...CLOSED,
    ...more,
  ]
  const profile = [
    '(version 1)',
    '(allow default)',
    '(deny file-write-data file-write-unlink (subpath "/"))',
    // The operations have to be named again. "file-write*" would not win against the line above.
    `(allow file-write-data file-write-unlink ${open.map(filter).join(' ')})`,
    // The data folder of the engine, but its own folders there: after the open folders, so that it wins also when the
    // data folder is in one, like /tmp.
    closedData(opened),
    // The open folders themselves stay where they are, after the lines that open them.
    pinned(open),
    // Last, so that it wins in the open folders too.
    `(deny file-write-data file-write-unlink file-write-create file-write-mode ${closed.map(real).map(filter).join(' ')})`,
    // Docker and the like: only the engine starts a container, for the CI of a project, with no folder of this computer.
    closedEngines(),
    // The logins of the other accounts and the keys of other turns: after the rule that closes them, so that the folder
    // of the agent's own account and the key of its own turn stay open.
    privateFolders([...open, ...readable.flatMap(fileAsFound)]),
    // The key of the engine and the key that seals the secrets, with which a task could do what only the user may: last
    // of all, so that no rule before opens them.
    unreadable(),
  ].join('\n')
  return ['/usr/bin/sandbox-exec', '-p', profile, ...command]
}

/**
 * A folder that the guard opens, as the system finds it. Something in the guard may have moved an open folder away in
 * an earlier turn, and put a link or another folder in its place, or have made a missing one as a link: then the next
 * guard would open what that leads to, like the data folder of the engine, and so would the engine when it runs git
 * there (the reviews of 2026-12-10). So in a data folder of the engine, only the links of the data folder itself are
 * resolved, and a folder with a link or a file on the way stays closed. Elsewhere, where the user may keep a folder
 * as a link, like the settings of a CLI with their other settings, it is never a data folder, one above it or in it,
 * and without `links` never a link either.
 */
function asFound(path: string, links = true): string[] {
  const star = path.indexOf('*')
  const fixed = star === -1 ? path : dirname(path.slice(0, star + 1))
  const data = dataFolderOf(fixed)
  let found: string | null
  if (data !== null) {
    found = wayIsClear(fixed, data) ? join(real(data), relative(data, path)) : null
  } else {
    const kind = lstatSync(fixed, { throwIfNoEntry: false })
    found = kind?.isSymbolicLink() && !links ? null : real(path)
    const reached = found === null ? '' : star === -1 ? found : dirname(found.slice(0, found.indexOf('*') + 1))
    if (
      found !== null &&
      [...DATA].map(real).some((folder) => isInside(folder, reached) || isInside(reached, folder))
    ) {
      found = null
    }
  }
  if (found === null) console.error(`${path} is not where it should be, so the guard keeps it closed`)
  return found === null ? [] : [found]
}

/**
 * A file in a private folder that a command may read, like the key of its own turn, as the system finds it: only a file
 * itself, and in a data folder with no link on the way from there (`asFound`). Through a link that something put there,
 * the guard would let read what it leads to, like the login of another account.
 */
function fileAsFound(path: string): string[] {
  const data = dataFolderOf(path)
  const isFile = lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false
  let found: string | null = null
  if (isFile && data === null) found = real(path)
  if (isFile && data !== null && wayIsClear(dirname(path), data)) found = join(real(data), relative(data, path))
  if (found === null) console.error(`${path} is not where it should be, so the guard keeps it closed`)
  return found === null ? [] : [found]
}

/**
 * The rule of a profile that keeps the open folders where they are: nothing in the guard may move one away, or put a
 * link or another folder in its place, nor so the admin folders of the worktrees in an open git folder, which say where
 * git finds the settings of a worktree (the reviews of 2026-12-10). What is in them stays open. Only those that are
 * there, so that a tool can still make its cache the first time: one made as a link is never opened (`asFound`). Not
 * those of a pattern either, like the temporary folders of pnpm, which come and go.
 */
function pinned(open: string[]): string {
  const folders = open.filter((path) => !path.includes('*') && lstatSync(path, { throwIfNoEntry: false }))
  const gits = [...new Set(folders.flatMap(gitFolderOf).flatMap((path) => [path, real(path)]))]
  const worktrees = gits.map((git) => join(git, 'worktrees'))
  const entries = [...new Set([...folders, ...gits, ...worktrees])].map((path) => `(literal ${JSON.stringify(path)})`)
  const admins = worktrees.map((path) => `(regex ${JSON.stringify(`^${escaped(path)}/[^/]+$`)})`)
  return `(deny file-write-unlink file-write-create ${[...entries, ...admins].join(' ')})`
}

/**
 * What makes git start programs later, also outside the guard, like when the user commits or an editor looks at the
 * repository: the settings and hooks of a git folder, and the file of a worktree that says where its git folder is.
 */
function gitSettings(folder: string): string[] {
  const dotGit = join(folder, '.git')
  if (statSync(dotGit, { throwIfNoEntry: false })?.isFile()) return [dotGit]
  const [root] = gitFolderOf(folder)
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

/** The git folder of a repository, or of a git folder itself, like the one with the commits of a worktree. */
function gitFolderOf(folder: string): string[] {
  const dotGit = join(folder, '.git')
  if (statSync(dotGit, { throwIfNoEntry: false })?.isDirectory()) return [dotGit]
  return existsSync(join(folder, 'HEAD')) && existsSync(join(folder, 'objects')) ? [folder] : []
}

/** `text` for a regular expression of a profile, which finds it as it is. */
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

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
  const pattern = path.split('*').map(escaped).join('[^/]*')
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
  return (command, writable, more = [], readable = []) => {
    const home = homedir()
    // What is there of them, by their long names, like C:\Users\runneradmin and not C:\Users\RUNNER~1, as programs name
    // them. MXC knows no patterns, so a path with *, like ~\.claude.json* of the default login of Claude Code, opens the
    // files that are there.
    const open = [...writable, tmpdir(), ...WINDOWS_CACHES.map((cache) => join(home, cache))]
      .flatMap(expanded)
      .map(realPath)
    // The data folders of the engine too, which matters only where they are in an open folder, like TEMP: its own folders
    // there are more specific, and stay open.
    const closed = [
      ...WINDOWS_AUTORUN.map((path) => join(home, path)),
      ...writable.flatMap(gitSettings),
      ...DATA,
      ...more,
    ]
      .flatMap(expanded)
      .map(realPath)
      // Only what lies in an open folder: the rest of every drive can only be read anyway.
      .filter((path) => open.some((parent) => isInside(parent, path)))
      // And what it may read inside a folder that cannot be read, which MXC reads only: the more specific path wins.
      .concat(readable.filter((path) => existsSync(path)).map(realPath))
    // The key of the engine and the folders of the accounts, of which the open folder of its own account wins, as the
    // more specific path does in MXC. A file that is not there yet is named in its folder that is.
    const unreadable = [...UNREADABLE, ...PRIVATE]
      .filter((path) => existsSync(dirname(path)))
      .map((path) => (existsSync(path) ? realPath(path) : join(realPath(dirname(path)), basename(path))))
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const file = join(folder, `${randomUUID()}.json`)
    writeFileSync(file, JSON.stringify({ writable: open, closed, unreadable }), { mode: 0o600 })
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
export async function windowsHasGuard(helper: string): Promise<boolean> {
  return (await windowsGuardState(helper)).ok
}

/** The same with what vecdo-windows.exe said, like why this Windows has no guard. */
export function windowsGuardState(helper: string): Promise<{ ok: boolean; said: string }> {
  return new Promise((resolve) =>
    execFile(helper, ['guard-check'], { timeout: 60_000, windowsHide: true }, (error, stdout, stderr) =>
      resolve({ ok: error === null, said: `${stdout}${stderr}`.trim() }),
    ),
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

// The data folder of the engine. A section of its own, apart from the rules above, which other changes touch too.

/**
 * The data folders of the engine, like ~/vecdo, in which nothing in the guard may write but its own folders there, like
 * the workspace and the notes of its task: no new file, folder or link either, which the engine could follow later, as
 * the reviews of 2026-12-10 showed with links to engine.json. Nor may it move a data folder, or a folder above one,
 * which would take engine.json along to where it can read it: also when the data folder is in an open folder, like /tmp.
 * The engine names them when it starts (`keepData`).
 */
const DATA = new Set<string>()

/** Keeps everything in the guard from writing in these folders but its own folders there, from now on. */
export function keepData(...folders: string[]): void {
  for (const folder of folders) DATA.add(folder)
}

/**
 * The rules of a macOS profile for the data folders: closed for writing, but the folders of `opened` in them, as
 * `asFound` found them.
 */
function closedData(opened: string[]): string {
  if (DATA.size === 0) return ''
  const data = [...new Set([...DATA].flatMap((folder) => [folder, real(folder)]))]
  const inside = opened.filter((path) => data.some((folder) => isInside(folder, path)))
  const above = new Set<string>()
  for (const folder of data) for (let up = dirname(folder); up !== dirname(up); up = dirname(up)) above.add(up)
  // The operations that the open folders allow have to be named (`WRITES`), so that in a data folder in /tmp no command
  // can change engine.json or move it into its own folder, where it reads it.
  return [
    `(deny ${WRITES} ${data.map((folder) => `(subpath ${JSON.stringify(folder)})`).join(' ')})`,
    ...(inside.length > 0 ? [`(allow ${WRITES} ${inside.map(filter).join(' ')})`] : []),
    `(deny file-write-unlink ${[...data, ...above].map((folder) => `(literal ${JSON.stringify(folder)})`).join(' ')})`,
  ].join('\n')
}

/** The data folder that `path` is in, in the form in which `path` names it, `null` when it is in none. */
function dataFolderOf(path: string): string | null {
  for (const folder of DATA) for (const form of new Set([folder, real(folder)])) if (isInside(form, path)) return form
  return null
}

/**
 * The start of a git command that the engine runs itself, outside the guard, in `cwd`: UNGUARDED_GIT, and in a data
 * folder of the engine only in a folder of its own, with no link on the way, nor in the place of the admin folder of a
 * worktree. Through a link that something in the guard put there, git would take the settings of a repository of the
 * agent, like a filter, and start its program outside the guard (the reviews of 2026-12-10).
 */
export function unguardedGit(cwd: string): string[] {
  const data = dataFolderOf(cwd)
  if (data !== null && (!wayIsClear(cwd, data) || !adminIsOwn(cwd))) {
    throw new Error(`${cwd} is not where it should be, so Vecdo does not run git there`)
  }
  return [...UNGUARDED_GIT, '-C', cwd]
}

/** Whether the .git of `folder`, when it is a file that names the admin folder of a worktree, and that folder are no links. */
function adminIsOwn(folder: string): boolean {
  const dotGit = join(folder, '.git')
  const kind = lstatSync(dotGit, { throwIfNoEntry: false })
  if (!kind || kind.isDirectory()) return true // no git, or a repository itself
  const text = readItself(dotGit, { limit: 64 * 1024 })
  if (!text) return false // a link
  const admin = resolve(
    folder,
    text
      .toString('utf8')
      .replace(/^gitdir: /, '')
      .trim(),
  )
  const found = lstatSync(admin, { throwIfNoEntry: false })
  return !found || found.isDirectory() // git says itself when it is gone
}
