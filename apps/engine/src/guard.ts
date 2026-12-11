import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { isInside, realPath } from './platform.ts'

/**
 * Wraps a command so that it cannot destroy files outside the `writable` folders, nor change or make anything in the
 * `closed` ones, also inside `writable`. In an entry, `*` stands for any part of a name, and at the end for every path
 * that starts like it.
 */
/**
 * `logins`: the files of the agent's own default login of `keepLogins`, which it may read, like ~/.codex/auth.json for
 * the first login of Codex. All others stay closed.
 */
export type Guard = (command: string[], writable: string[], closed?: string[], logins?: string[]) => string[]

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
 * Whether a socket is one of a container engine of this computer, by where those keep theirs, as the re-review of the
 * freedom fixes asked: not one that DOCKER_HOST names elsewhere, which ssh may forward from another computer.
 */
export function isEngineSocket(path: string, home = homedir()): boolean {
  const folders = [
    ...CONTAINER_SOCKETS.map((folder) => join(home, folder)),
    ...SYSTEM_CONTAINER_SOCKETS,
    join(tmpdir(), 'podman'),
  ]
  const paths = new Set([path, real(path)])
  return [...paths].some((candidate) =>
    folders.some((folder) => candidate === folder || isInside(folder, candidate) || isInside(real(folder), candidate)),
  )
}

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
 * The default logins of the CLIs outside the data of Vecdo, like ~/.codex/auth.json of the first login of Codex or the
 * token of Antigravity: nothing in the guard reads them but an agent of that login, whose adapter names them as its own,
 * so that agents of other accounts and families cannot. The engine names them when it starts (`keepLogins`), from the
 * adapters. A path may have `*` as in `Guard`.
 */
const LOGINS = new Set<string>()

/** Keeps these files and folders from everything in the guard but the agents of their login, from now on. */
export function keepLogins(...paths: string[]): void {
  for (const path of paths) LOGINS.add(path)
}

/** The logins of `keepLogins` that a command may not read: all but its own. */
function otherLogins(own: string[]): string[] {
  const mine = new Set(own.flatMap((path) => [path, real(path)]))
  return [...LOGINS].filter((path) => !mine.has(path) && !mine.has(real(path)))
}

/** The rule of a profile that keeps the logins of others from being read. */
function closedLogins(own: string[]): string {
  const paths = [...new Set(otherLogins(own).flatMap((path) => [path, real(path)]))]
  return paths.length === 0 ? '' : `(deny file-read-data ${paths.map(filter).join(' ')})`
}

/**
 * The rules of a profile that keep the folders of `keepPrivate` from being read, but those inside them that are `open`.
 * Their names and sizes stay visible, so that a path through them still resolves.
 */
function privateFolders(open: string[]): string {
  const folders = [...PRIVATE]
  const own = open.filter((path) => folders.some((folder) => isInside(folder, path) || isInside(real(folder), path)))
  const paths = (list: string[]) =>
    [...new Set(list.flatMap((path) => [path, real(path)]))]
      .map((path) => `(subpath ${JSON.stringify(path)})`)
      .join(' ')
  return [
    ...(folders.length > 0 ? [`(deny file-read-data ${paths(folders)})`] : []),
    ...(folders.length > 0 && own.length > 0 ? [`(allow file-read-data ${paths(own)})`] : []),
  ].join('\n')
}

/**
 * Files in the home folder with passwords, keys and tokens that nothing in the guard may read, as the review of #167
 * asked: the agents' own tools use what they need through the keychain, like git, gh and their own logins.
 */
const SECRET_READS = [
  '.aws/credentials',
  '.aws/sso/cache',
  '.config/gcloud/credentials.db',
  '.config/gcloud/access_tokens.db',
  '.config/gcloud/application_default_credentials.json',
  '.config/gcloud/legacy_credentials',
  '.azure/accessTokens.json',
  '.azure/msal_token_cache.json',
  '.azure/msal_token_cache.bin',
  '.netrc',
  '.git-credentials',
  '.pypirc',
  '.vault-token',
  '.cargo/credentials',
  '.cargo/credentials.toml',
  '.gem/credentials',
  '.terraform.d/credentials.tfrc.json',
  '.password-store',
  '.gnupg/private-keys-v1.d',
  // Not the keychains: the Security framework reads their files in the process that asks, like Claude Code, gh and git
  // over https do, as the re-review of the freedom fixes found. Reading them is asked in commands instead.
  'Library/Cookies',
  'Library/Containers/com.apple.Safari/Data/Library/Cookies',
]

/** The passwords and cookies of browsers, also of Vecdo's own, by a pattern in the home folder. */
const SECRET_READ_PATTERNS = [
  '^Library/Application Support/(Google/Chrome[^/]*|Chromium|BraveSoftware/[^/]+|Microsoft Edge[^/]*|Arc/User Data|Vivaldi|com\\.operasoftware\\.Opera[^/]*|Vecdo)/(.*/)?(Login Data|Cookies|Web Data)(-journal)?$',
  '^Library/Application Support/Firefox/Profiles/[^/]+/(logins\\.json|key4\\.db|cookies\\.sqlite)(-wal|-shm)?$',
]

/**
 * The public halves of the keys that ssh-agent holds, like "ssh-ed25519 AAAA…", asked again after a minute. Replaceable
 * in tests.
 */
export const sshAgent = {
  keys(): string[] {
    try {
      const listed = execFileSync('ssh-add', ['-L'], {
        encoding: 'utf8',
        timeout: 3_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      return listed.split('\n').flatMap((line) => {
        const [kind, key] = line.trim().split(/\s+/)
        return kind && key ? [`${kind} ${key}`] : []
      })
    } catch {
      return [] // no agent, or no keys in it
    }
  },
}
let held: { at: number; keys: Set<string>; from: () => string[] } | null = null

/**
 * The files of the keys of ssh in the home folder that ssh-agent holds, found by their public halves next to them: git
 * and ssh sign with the agent and never read them. Any other key stays open, or git over ssh would break with it.
 */
function keysInAgent(home: string): string[] {
  if (!held || held.from !== sshAgent.keys || Date.now() - held.at > 60_000) {
    held = { at: Date.now(), keys: new Set(sshAgent.keys()), from: sshAgent.keys }
  }
  const { keys } = held
  if (keys.size === 0) return []
  const folder = join(home, '.ssh')
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  return names.flatMap((name) => {
    if (!name.endsWith('.pub')) return []
    const key = join(folder, name.slice(0, -'.pub'.length))
    try {
      const [kind, half] = readFileSync(join(folder, name), 'utf8').trim().split(/\s+/)
      return keys.has(`${kind} ${half}`) && existsSync(key) ? [key] : []
    } catch {
      return []
    }
  })
}

/**
 * The rules of a profile that keep files with secrets from being read. The keys of ssh only those that ssh-agent holds,
 * since git and ssh would read the others; their public halves stay open.
 */
function closedSecrets(home = homedir()): string {
  // Not the real path of what lies in the container of another app, like Safari's: looking there may ask the user.
  const paths = [
    ...new Set(
      SECRET_READS.flatMap((path) =>
        path.startsWith('Library/Containers/') ? [join(home, path)] : [join(home, path), real(join(home, path))],
      ),
    ),
  ]
  const patterns = [home, real(home)].flatMap((base) =>
    SECRET_READ_PATTERNS.map((pattern) => `^${literally(base)}/${pattern.slice(1)}`),
  )
  const rules = [
    `(deny file-read* ${[
      ...paths.map((path) => `(subpath ${JSON.stringify(path)})`),
      ...patterns.map((pattern) => `(regex ${JSON.stringify(pattern)})`),
    ].join(' ')})`,
  ]
  const keys = [...new Set(keysInAgent(home).flatMap((key) => [key, real(key)]))]
  if (keys.length > 0)
    rules.push(`(deny file-read* ${keys.map((key) => `(literal ${JSON.stringify(key)})`).join(' ')})`)
  return rules.join('\n')
}

/**
 * Where browsers of Chromium keep their profiles on Windows, in the home folder: Chrome and its other channels, Chromium,
 * Edge, Brave, Vivaldi, Opera, Arc and the browser of Vecdo itself. The profiles lie in them, like Default or Profile 1,
 * but Opera keeps its one profile in the folder itself, and Vecdo in Partitions.
 */
const WINDOWS_CHROMIUM = [
  'AppData/Local/Google/Chrome*/User Data',
  'AppData/Local/Chromium/User Data',
  'AppData/Local/Microsoft/Edge*/User Data',
  'AppData/Local/BraveSoftware/Brave-Browser*/User Data',
  'AppData/Local/Vivaldi/User Data',
  'AppData/Roaming/Opera Software/Opera*',
  'AppData/Local/Packages/TheBrowserCompany.Arc_*/LocalCache/Local/Arc/User Data',
  'AppData/Roaming/Vecdo',
]

/**
 * The files of SECRET_READS where the tools keep them on Windows, and the stores of the browsers, in the home folder.
 * Not the Credential Manager, the keychain of Windows, which the CLIs and git sign in with, as the keychain stays open
 * on macOS. MXC knows no patterns: a name with * stands for what is there, like the profiles of a browser, each time
 * the guard starts a command.
 */
const WINDOWS_SECRET_READS = [
  ...SECRET_READS.filter((path) => !path.startsWith('Library/')),
  // gcloud, Terraform and GnuPG keep them in the roaming folder of the user; curl and git also read _netrc.
  'AppData/Roaming/gcloud/credentials.db',
  'AppData/Roaming/gcloud/access_tokens.db',
  'AppData/Roaming/gcloud/application_default_credentials.json',
  'AppData/Roaming/gcloud/legacy_credentials',
  'AppData/Roaming/terraform.d/credentials.tfrc.json',
  'AppData/Roaming/gnupg/private-keys-v1.d',
  '_netrc',
  // The passwords and cookies of the browsers, and Local State with the key of their cookies.
  ...WINDOWS_CHROMIUM.flatMap((data) => [
    `${data}/Local State`,
    ...['Login Data*', 'Web Data*', 'Cookies*', 'Network/Cookies*'].flatMap((file) => [
      `${data}/${file}`,
      `${data}/*/${file}`,
      `${data}/Partitions/*/${file}`,
    ]),
  ]),
  ...['logins.json', 'logins-backup.json', 'key4.db', 'cookies.sqlite*'].map(
    (file) => `AppData/Roaming/Mozilla/Firefox/Profiles/*/${file}`,
  ),
]

/**
 * Whether git and ssh in the guard of Windows sign with ssh-agent instead of reading the keys: only the OpenSSH of
 * Windows talks to its agent, and git uses it only when its settings say so, as Git for Windows brings its own ssh. The
 * engine asks the agent from within the guard when it starts (`windowsSshAgentInGuard`).
 */
export const windowsSsh = {
  /** Whether ssh-add reached the agent from within the guard, the last time the engine asked. */
  agentInGuard: false,
  /** Whether git uses the OpenSSH of Windows, by its variables and its global settings. Replaceable in tests. */
  gitUsesIt(): boolean {
    const named = (command: string | undefined) => /system32[\\/]openssh[\\/]ssh(\.exe)?/i.test(command ?? '')
    if (named(process.env.GIT_SSH_COMMAND) || named(process.env.GIT_SSH)) return true
    try {
      const setting = execFileSync('git', ['config', '--global', 'core.sshCommand'], {
        encoding: 'utf8',
        timeout: 3_000,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      })
      return named(setting)
    } catch {
      return false // not set, or no git
    }
  },
}

let gitSigns: { at: number; uses: boolean; from: () => boolean } | null = null

/**
 * The keys of ssh that nothing in the guard of Windows reads, as git signs with the agent there: else none, as git would
 * read them. Asked again after a minute, like the keys of the agent.
 */
function windowsKeysInAgent(home: string): string[] {
  if (!windowsSsh.agentInGuard) return []
  if (!gitSigns || gitSigns.from !== windowsSsh.gitUsesIt || Date.now() - gitSigns.at > 60_000) {
    gitSigns = { at: Date.now(), uses: windowsSsh.gitUsesIt(), from: windowsSsh.gitUsesIt }
  }
  return gitSigns.uses ? keysInAgent(home) : []
}

/** Whether ssh-add reaches ssh-agent from within the guard of Windows, which the engine asks when it starts. */
export function windowsSshAgentInGuard(guard: Guard): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const [file = '', ...args] = guard(['ssh-add', '-l'], [])
      // 0: it holds keys; 1: none; 2: it cannot be reached.
      execFile(file, args, { timeout: 30_000, windowsHide: true }, (error) => {
        windowsSsh.agentInGuard = error === null
        resolve(windowsSsh.agentInGuard)
      })
    } catch {
      resolve(false)
    }
  })
}

/** The rule of a profile that keeps the files of `keepUnreadable` from being read, by their path and their real path. */
function unreadable(): string {
  const paths = [...new Set([...UNREADABLE].flatMap((path) => [path, real(path)]))]
  return paths.length === 0
    ? ''
    : `(deny file-read* ${paths.map((path) => `(literal ${JSON.stringify(path)})`).join(' ')})`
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
export const macGuard: Guard = (command, writable, more = [], logins = []) => {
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
    // Docker and the like: only the engine starts a container, for the CI of a project, with no folder of this computer.
    closedEngines(),
    // The key of the engine, with which a task could do what only the user may.
    unreadable(),
    // Passwords, keys and tokens of tools, browsers and the keychain.
    closedSecrets(),
    // The default logins of the CLIs, but the agent's own.
    closedLogins(logins),
    // The logins of the other accounts: last, so that the folder of the agent's own account stays open.
    privateFolders(open.map(real)),
  ].join('\n')
  return ['/usr/bin/sandbox-exec', '-p', profile, ...command]
}

/**
 * What makes git start programs later, also outside the guard, like when the user commits or an editor looks at the
 * repository: the settings and hooks of a git folder, and the file of a worktree that says where its git folder is.
 */
function gitSettings(folder: string): string[] {
  const dotGit = join(folder, '.git')
  let kind: ReturnType<typeof statSync> | undefined
  let unread: string[] = []
  try {
    kind = statSync(dotGit, { throwIfNoEntry: false })
  } catch {
    // What cannot even be looked at, like a link that leads to itself, which an agent can make in the git folder of its
    // project: it stays closed as it is, the guard is made, and the folder itself is still looked at below.
    unread = [dotGit]
  }
  if (kind?.isFile()) return [dotGit]
  // A repository, or a git folder itself, like the one with the commits of a worktree.
  const isGit = (path: string) => existsSync(join(path, 'HEAD')) && existsSync(join(path, 'objects'))
  const root = kind?.isDirectory() ? dotGit : isGit(folder) ? folder : null
  if (!root) return unread
  const modules = join(root, 'modules')
  // Those of the submodules that are there. An agent may still get one that is missing. A file of that name, or a folder
  // that cannot be read, both of which an agent could make, must not keep the guard from being made: then the whole
  // folder stays closed.
  let submodules: string[] = []
  try {
    if (statSync(modules, { throwIfNoEntry: false })?.isDirectory()) submodules = readdirSync(modules)
  } catch {
    unread.push(modules)
  }
  return [
    join(root, 'config'),
    join(root, 'hooks'),
    join(root, 'worktrees/*/commondir'),
    join(root, 'worktrees/*/config.worktree'),
    ...unread,
    ...submodules.flatMap((name) => [join(modules, name, 'config'), join(modules, name, 'hooks')]),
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
export function windowsGuard(helper: string, folder: string, home = homedir()): Guard {
  return (command, writable, more = [], logins = []) => {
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
    // The key of the engine, the folders of the accounts, of which the open folder of its own account wins, as the more
    // specific path does in MXC, the default logins of the CLIs but the agent's own, and the files with passwords, keys
    // and tokens, as the files that are there of a path with *. A file that is not there yet is named in its folder
    // that is.
    const secrets = [...WINDOWS_SECRET_READS.map((path) => join(home, path)), ...otherLogins(logins)]
    const unreadable = [...UNREADABLE, ...PRIVATE, ...secrets.flatMap(expanded), ...windowsKeysInAgent(home)]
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
    // Only in folders: a * of a profile also names files there, like Last Version of Edge.
    found = found.flatMap((parent) =>
      (isFolder(parent) ? readdirSync(parent) : [])
        .filter((entry) => pattern.test(entry))
        .map((entry) => join(parent, entry)),
    )
  }
  return found.filter((place) => existsSync(place))
}

const literally = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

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
 * What the guard of a computer without one throws. Only this says that there is none: anything else that goes wrong
 * while a guard is made, which an agent may have caused, never means that something may run or be copied without it.
 */
export class NoGuard extends Error {}

/**
 * The guard for this computer. Outside of it an agent can do all that the user can, so only a project that the user gave
 * Full access runs without it. On Windows `windows` is the guard when that Windows has one.
 */
export function hostGuard(windows: Guard | null = null): Guard {
  if (process.platform === 'darwin') return macGuard
  if (windows) return windows
  return () => {
    throw new NoGuard(
      process.platform === 'win32'
        ? 'This Windows has no data guard, which Windows 11 24H2 with the update of October 2026 has. Agents run here only in a project with Full access.'
        : 'Agents and the programs of MCP servers can only run on macOS and Windows 11 for now, because the data guard needs it',
    )
  }
}
