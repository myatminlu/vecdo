import { createHash, randomUUID } from 'node:crypto'
import {
  type Dirent,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hooksInSettings, settingsFrom } from './git-settings.ts'
import { readItself, wayIsClear } from './own-files.ts'
import { cliFolders, gitProgram, inAnyCapitals, isInside, realPath, samePath, systemProgram } from './platform.ts'
import { execFile, execFileSync } from './processes.ts'
import type { HeldKeys } from './ssh-keys.ts'
import { cachesIn, cachesOf } from './task-caches.ts'
import { sealClosed } from './windows-helper.ts'

/**
 * Wraps a command so that it cannot destroy files outside the `writable` folders, nor change or make anything in the
 * `closed` ones, also inside `writable`. In an entry, `*` stands for any part of a name, and at the end for every path
 * that starts like it.
 *
 * `logins`: the files of the agent's own default login of `keepLogins`, which it may read, like ~/.codex/auth.json for
 * the first login of Codex. All others stay closed.
 *
 * `looked`: the folders that the command works in without writing them, like the worktree of a task for its reviewer.
 * On macOS, where a new file may be made outside the open folders, none is made in their git folders (`gitElsewhere`).
 *
 * `docker`: the socket of Vecdo's filter of Docker for the task (`withDocker`).
 *
 * `readable`: folders inside those of `keepPrivate` that it may read but not change: the secrets of its own task
 * (`withReadable`).
 */
export type Guard = ((
  command: string[],
  writable: string[],
  closed?: string[],
  logins?: string[],
  looked?: string[],
  docker?: string | null,
  readable?: string[],
) => string[]) & {
  /**
   * The same guard, whose programs reach the network through `proxy`, the proxy of the engine for one task, which keeps
   * the list of the hosts that it reached (network.ts). Only the guard of Windows has one.
   */
  through?: (proxy: string) => Guard
  /**
   * The same guard for what works in the folder `task`, with a folder of its own for the caches of npm and the like
   * (task-caches.ts). Only the guard of Windows has one: elsewhere the caches of the user are open.
   */
  caching?: (task: string) => Guard
}

/**
 * `guard`, through the proxy of a task when it has one, and with the caches of what works in the folder `task` where it
 * needs its own.
 */
export const throughProxy = (guard: Guard, proxy: string | null | undefined, task?: string): Guard => {
  const through = proxy && guard.through ? guard.through(proxy) : guard
  return (task && through.caching?.(task)) || through
}

/**
 * `guard`, in which a command also reaches `socket`, the one of Vecdo's filter of Docker for its task
 * (`docker-filter.ts`). Only the data guard of macOS opens it, and only to connect to: every other socket of the filter
 * stays closed, because a container of another task sees the folders of that one, and nothing in the guard removes or
 * replaces one, since they are in the data folder (`closedData`). The minimum guard takes no notice of it: there every
 * container engine stays closed.
 */
export const withDocker = (guard: Guard, socket: string | null | undefined): Guard =>
  socket
    ? (command, writable, closed, logins, looked, _docker, readable) =>
        guard(command, writable, closed, logins, looked, socket, readable)
    : guard

/**
 * `guard`, in which a command also reads `folders`, which are closed to everything else in it, and changes nothing in
 * them: the secrets of its own task (`task-secrets.ts`). In the data guard and in the minimum guard.
 */
export const withReadable = (guard: Guard, folders: string[] | undefined): Guard =>
  folders?.length
    ? (command, writable, closed, logins, looked, docker, readable = [], ...later) =>
        (guard as (...args: unknown[]) => string[])(
          ...[command, writable, closed, logins, looked, docker, [...folders, ...readable]],
          ...(later as unknown[]),
        )
    : guard

/**
 * What the engine adds to every git command that it runs itself, outside the guard, so that nothing an agent has put in
 * a worktree runs there: no hooks, which can be in the worktree, and no fsmonitor. Nor does git go into a submodule,
 * which an agent can make in its workspace with a `.git` file that names a git folder of its own: git would take the
 * settings of that folder there, like a filter, whose program would run outside the guard, as `git status` did at the
 * end of a turn (the review of 2026-12-11). These settings alone do not hold it back: a `.gitmodules` with
 * `ignore = none` counts more than `diff.ignoreSubmodules` (2026-12-25), and only an option of the command counts more
 * than that. So every `git status` takes `NO_SUBMODULES` too (`notCommitted`), `git switch` is quiet, which else shows
 * what is not committed, the engine compares only commits and trees and merges only what is a fast-forward, because git
 * puts the rest aside first (`Workspaces.update`), and nothing aside for that either (`goForward`), and it adds without
 * submodules (`addAll`). What a diff says of a submodule is only its commit: more it would ask a git that it starts there.
 * Nor does git tidy up after a fetch: that is the work of the user's own git, and it runs `gc.recentObjectsHook`.
 * Nor does a repository that it makes, with `init` or `clone`, get the files of git's template folder: Homebrew's git
 * keeps it in a folder of the user, where an agent could add settings with a filter, which the engine's git would then
 * run in the new repository (C8, the review of 2026-12-11).
 *
 * Never alone: the hooks that settings define have to be turned off besides (`engineGit`, `unguardedGit`).
 */
export const UNGUARDED_GIT = [
  ...['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'init.templateDir='],
  ...['-c', 'diff.ignoreSubmodules=dirty', '-c', 'submodule.recurse=false', '-c', 'fetch.recurseSubmodules=false'],
  ...['-c', 'diff.submodule=short', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0'],
]

/**
 * What turns off the hooks that the settings of git define, like [hook "lint"], for a git that works in `folder`, or
 * that has no repository yet: git runs them besides those of `core.hooksPath`, and each is turned off only by itself.
 * Read anew for every git, right before it starts.
 */
export function hooksOff(folder: string | null): string[] {
  const hooks = hooksInSettings(folder)
  // Such a setting ends at the first "=", so git would turn off another one.
  const unclear = hooks.find((hook) => hook.includes('='))
  if (unclear !== undefined)
    throw new Error(`Vecdo cannot turn off ${unclear} of the settings of git, because of the = in its name`)
  return hooks.flatMap((hook) => ['-c', `${hook}.enabled=false`])
}

/** The start of a git command of the engine that works in `folder`, or that makes a repository: nothing of others runs. */
export const engineGit = (folder: string | null): string[] => [...UNGUARDED_GIT, ...hooksOff(folder)]

/**
 * The environment of a line of an agent that runs outside the data guard because nothing in it starts another program
 * (`onlyTakes`): its git, which works in `folder`, has the settings of `engineGit`, so that a hook which comes there
 * meanwhile does not run.
 */
export function withoutHooks(folder: string, env: NodeJS.ProcessEnv = gitEnv()): NodeJS.ProcessEnv {
  const settings = [
    ...UNGUARDED_GIT.filter((word) => word !== '-c').map((setting) => setting.split(/=(.*)/s)),
    ...hooksInSettings(folder).map((hook) => [`${hook}.enabled`, 'false']),
  ]
  const first = Number(env.GIT_CONFIG_COUNT) || 0
  const added = settings.flatMap(([key = '', value = ''], n) => [
    [`GIT_CONFIG_KEY_${first + n}`, key],
    [`GIT_CONFIG_VALUE_${first + n}`, value],
  ])
  return { ...env, ...Object.fromEntries(added), GIT_CONFIG_COUNT: String(first + settings.length) }
}

/** For `git status`, beside `UNGUARDED_GIT`: whether a submodule is at another commit, and never what is in it. */
export const NO_SUBMODULES = '--ignore-submodules=dirty'

/**
 * The environment of the git of the engine in a folder that an agent writes in, like `git status` at the end of every
 * turn: on macOS without the settings and attributes of the system. A git like Homebrew's keeps them in a folder of the
 * user, where an agent could have made them with a filter that this git would run (C6, the review of 2026-12-11); the
 * guard closes Homebrew's folder too. Fetches and clones keep them, for the credential helper that the system's git has
 * there, like osxkeychain. Only on macOS: elsewhere agents run in the guard of Windows or with Full access, and there the
 * system keeps what git needs to work, like the line ends and the credential manager of Git for Windows, or the filter
 * of git-lfs that its packages for Linux put there.
 *
 * Everywhere without the replacements of `git replace`, which every task of a repository may make, and by which an agent
 * could show the engine other files than a commit has, like to the review before a merge, or another commit in the place
 * of one: a branch that is merged nowhere would look as if the main branch had all of it.
 */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const ofSystem = process.platform === 'darwin' ? { GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' } : {}
  return { ...env, ...ofSystem, GIT_NO_REPLACE_OBJECTS: '1' }
}

// The programs that the engine runs itself, outside the guard, by their whole paths: see there.
export { findPrograms, gitProgram, program } from './platform.ts'

/**
 * Every way of writing, for the rules that close a place also where an open folder allows writing: the operations that
 * the open folders allow have to be named, because "file-write*" alone would not win against them.
 */
const WRITES = 'file-write* file-write-data file-write-unlink file-write-create file-write-mode'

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
 * every new terminal, or with git, ssh and npm. And the instructions and servers that the user's own agents take from
 * the home folder in every folder below it, like the sessions of Claude Code in the user's projects, which may run
 * without asking (O1, the review of the hotfix 0.1.1). Nothing in the guard may change or make them.
 */
const AUTORUN = [
  ...['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.override.md', 'GEMINI.md', '.mcp.json'],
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
  // Its aliases, editor and pager are commands, and by its `http_unix_socket` whatever listens there would answer the gh
  // of the engine as GitHub, by which it tells whether a pull request is green (own-merges.ts).
  '.config/gh',
  '.npmrc',
]

/**
 * The folders of the home folder above places that the guard closes, like ~/.config of ~/.config/git and ~/.local of
 * ~/.local/bin, which the engine makes when they are missing, before it makes a guard. Missing, one could be made in the
 * guard as a link to a folder of the agent, or be its folder moved there, with the settings of git in it, which the git
 * of the engine would read outside the guard, like `git status` at the end of every turn (C7, the review of 2026-12-11).
 * There, the guard keeps them where they are, and tools in the guard can make their own settings and data in them.
 */
const HOME_FOLDERS = ['.config', '.local']

/** Makes the `HOME_FOLDERS` that are missing, like XDG says, for the user only. */
function makeHomeFolders(home: string): void {
  for (const name of HOME_FOLDERS) {
    try {
      mkdirSync(join(home, name), { mode: 0o700 })
    } catch {} // there already, or it cannot be made: then the guard keeps it from being made (`aboveAutorun`)
  }
}

/**
 * The rule of a profile that keeps the folders above the places of AUTORUN where they are, like ~/.config and
 * ~/.oh-my-zsh, by their names and as the system finds them, with the folders above those: none may be made, moved away
 * or replaced, as a link to a folder of the agent either, also where the user keeps one as a link into an open folder.
 * The guard closes the places themselves, which a folder above them would otherwise bring along (C7).
 */
function aboveAutorun(home: string): string {
  const above = new Set<string>()
  for (const place of AUTORUN) {
    for (let up = dirname(join(home, place)); up !== home && up !== dirname(up); up = dirname(up)) {
      above.add(up)
      for (let found = real(up); found !== dirname(found); found = dirname(found)) above.add(found)
    }
  }
  const entries = [...above].map((folder) => `(literal ${JSON.stringify(folder)})`)
  return entries.length === 0 ? '' : `(deny file-write-unlink file-write-create ${entries.join(' ')})`
}

/**
 * The same for the folders above the places that the guard keeps closed for the CLIs, up to the home folder, like
 * ~/.codex of the settings of Codex and ~/.claude/projects of the memories of Claude Code (B2, the review of 2026-12-11).
 * Outside the open folders none may be made, as a link to a folder of the agent either, or as a folder of the agent moved
 * there with the settings already in it, and none moved away. In an open folder, like the folder of the first login of
 * Claude Code in a turn of its own, the CLI makes some itself, like the folder of a new project, so there one may still
 * be made, but never as a link. A folder with `*`, like that of each project above its memory, by its pattern.
 */
function aboveClosed(places: string[], open: string[], home: string): string {
  const outside = new Set<string>()
  const inside = new Set<string>()
  const isOpen = (path: string) => {
    const star = path.indexOf('*')
    const fixed = star === -1 ? path : dirname(path.slice(0, star + 1))
    return open.some((folder) => isInside(folder, fixed))
  }
  for (const place of places) {
    for (let up = dirname(place); up !== home && up !== dirname(up); up = dirname(up)) {
      const forms = [up, real(up)]
      // And the folders above where the system finds it, like those of a folder of the user that is a link.
      if (!up.includes('*'))
        for (let found = dirname(real(up)); found !== dirname(found); found = dirname(found)) forms.push(found)
      for (const form of forms) (isOpen(form) ? inside : outside).add(form)
    }
  }
  const entries = (paths: string[]) =>
    paths
      .map((path) =>
        path.includes('*')
          ? `(regex ${JSON.stringify(`^${path.split('*').map(escaped).join('[^/]*')}$`)})`
          : `(literal ${JSON.stringify(path)})`,
      )
      .join(' ')
  const kept = [...inside].filter((path) => !path.includes('*'))
  return [
    ...(outside.size > 0 ? [`(deny file-write-unlink file-write-create ${entries([...outside])})`] : []),
    ...(kept.length > 0 ? [`(deny file-write-unlink ${entries(kept)})`] : []),
    // Only together: links elsewhere, like those of node_modules, are made all the time.
    ...(inside.size > 0
      ? [`(deny file-write-create (require-all (vnode-type SYMLINK) (require-any ${entries([...inside])})))`]
      : []),
  ].join('\n')
}

/**
 * The same outside the home folder: the jobs of cron and at, and the settings of Homebrew's programs, which are the
 * user's and so open to new files: the system settings and attributes of its git, with which the git of the engine and
 * of the user would run a filter of an agent (C6, the review of 2026-12-11), and those of its npm and shells. And where
 * docker finds its plugins, which it runs by their names, like `docker compose`.
 */
const SYSTEM_AUTORUN = [
  ...['/private/var/at', '/opt/homebrew/etc', '/usr/local/etc'],
  ...['/opt/homebrew/lib/docker', '/usr/local/lib/docker'],
]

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
 * Folders that nothing in the guard may read but the folders of them that it may change or read: those of the accounts
 * of Vecdo, with their logins, like the auth.json of Codex, and the secrets of the tasks. An agent reads only the folder
 * of its own account, which its adapter opens, and the secrets of its own task (`readable`). The engine names them when
 * it starts (`keepPrivate`).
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

/**
 * The rule of a profile that keeps the logins of others from being read. A path with `*` also as the file that each link
 * of it that is there now leads to, like settings kept in a folder of dotfiles: the system checks the file that a link
 * leads to, which the pattern does not name (the review of #266). Only the links, so that thousands of files of a name,
 * like old copies, do not make the profile too big for the system, and only to a file. A profile is made for each
 * command, so a link made later is closed from the next one on.
 */
function closedLogins(own: string[]): string {
  const linked = (path: string) => {
    if (!path.includes('*')) return []
    try {
      return expanded(path).flatMap(linkedFile)
    } catch {
      return [] // its folder went away or cannot be read
    }
  }
  const paths = [...new Set(otherLogins(own).flatMap((path) => [path, real(path), ...linked(path)]))]
  return paths.length === 0 ? '' : `(deny file-read-data ${paths.map(filter).join(' ')})`
}

/**
 * The file that a link leads to, as the system sees it. Nothing for what is no link itself, also in a folder that is
 * one, which `real` already names, for a link to a folder, and for one that went away meanwhile, like a temporary file.
 */
function linkedFile(path: string): string[] {
  try {
    if (!lstatSync(path).isSymbolicLink()) return []
    const target = realpathSync(path)
    return statSync(target).isFile() ? [target] : []
  } catch {
    return []
  }
}

/**
 * Places in which nothing in the guard may change or make anything, like the settings of the user's own CLIs, which
 * would start programs or give instructions later, outside the guard, also when a turn of another account made them
 * (H2, the review of 2026-12-11), and on macOS the folders above them too (`aboveClosed`). And the folders of the
 * engine's own that only the engine writes, like the secrets of the tasks: no new file, folder or link there either,
 * which the engine would find in the place of its own later and follow outside the guard, also when they are in an open
 * folder, like a data folder in /tmp. The engine names them when it starts (`keepClosed`).
 */
const CLOSED = new Set<string>()

/** Keeps everything in the guard from changing or making these places, or anything in them, from now on. */
export function keepClosed(...places: string[]): void {
  for (const place of places) CLOSED.add(place)
}

/**
 * Places through which programs of the user take orders, which would then do work outside the guard, as the user: the
 * sockets of the user's own sessions of Claude Code, which take messages, of its daemon, of the host of its app and of
 * its bridge to Chrome, the server of the Codex app, and what holds the keys for them, like the lock files with the keys
 * of the servers of the editors (#207b). Nothing in the guard may connect to a socket there, make one there or one in its
 * place, read what is there or change anything there, also before they are there, in turns of every account: the CLIs
 * of Vecdo's turns need none of them. A path may have `*` as in `Guard`. The engine names them when it starts
 * (`keepOut`), from the adapters.
 */
const OUT = new Set<string>()

/** Keeps everything in the guard out of these places, from now on. */
export function keepOut(...places: string[]): void {
  for (const place of places) OUT.add(place)
}

/**
 * The same for the apps that the guard knows itself: Conductor, whose runner, host and control sockets in the temporary
 * folder of the user start sessions of agents that ask nothing (the owner's decision of 2026-12-11). Vecdo itself never
 * uses them.
 */
const APP_SOCKETS = ['conductor-runner-*', 'conductor-host-*', 'conductor-cp-*']

/**
 * `names` in the temporary folders where programs of the user keep their sockets: /tmp, the one of the engine and on
 * macOS those of the users in /var/folders, which is where an app finds its own when it was started elsewhere.
 */
export function inTemporary(...names: string[]): string[] {
  const roots = ['/tmp', tmpdir(), ...(process.platform === 'darwin' ? ['/var/folders/*/*/T'] : [])]
  return [...new Set(roots.flatMap((root) => names.map((name) => join(root, name))))]
}

/**
 * The rules of a profile that keep everything in the guard out of the places of `keepOut` and APP_SOCKETS, by their
 * paths and as the system finds them. Each place has an address of its own: in one `(remote unix-socket …)` or
 * `(local unix-socket …)` with more than one, macOS takes only the first and lets the others through without a word (the
 * probe of damascus, 2026-12-11). The ways of writing are named, so that this wins in the open folders too, like /tmp.
 */
function keptOut(): string {
  const temporary = [tmpdir(), real(tmpdir())]
  const places = [...new Set([...OUT, ...inTemporary(...APP_SOCKETS)].flatMap((place) => [place, real(place)]))]
    // Never the temporary folder that the guard opens for every command, nor one that it is in, like the one of Claude
    // Code when an engine was started from one of its sessions.
    .filter((place) => place.includes('*') || !temporary.some((folder) => isInside(place, folder)))
  const filters = places.map(filter)
  return [
    `(deny network-outbound ${filters.map((place) => `(remote unix-socket ${place})`).join(' ')})`,
    `(deny network-bind ${filters.map((place) => `(local unix-socket ${place})`).join(' ')})`,
    `(deny file-read-data ${filters.join(' ')})`,
    `(deny ${WRITES} ${filters.join(' ')})`,
  ].join('\n')
}

/**
 * Folders of the user's own CLIs with the user's own data, like the conversations of the user's own Claude Code in
 * ~/.claude/projects, which a turn of the login that shares the folder may write beside them: nothing in the guard
 * deletes, moves or replaces a file or folder in them, while new ones are still made and written (#258b). The engine
 * names them when it starts (`keepUndeleted`), from the adapters.
 */
const UNDELETED = new Set<string>()

/** Keeps everything in the guard from deleting, moving or replacing what is in these folders, from now on. */
export function keepUndeleted(...folders: string[]): void {
  for (const folder of folders) UNDELETED.add(folder)
}

/**
 * The rule of a profile for `keepUndeleted`: what is in the folders, by their paths and as the system finds them, may
 * not be unlinked, which also keeps it from being renamed or replaced. A path that leads through a link out of them, like
 * the folder of a task's own conversations in Vecdo's data folder, is the path that it leads to.
 */
function undeleted(): string {
  const folders = [...new Set([...UNDELETED].flatMap((folder) => [folder, real(folder)]))]
  const inside = (folder: string) => `(regex ${JSON.stringify(`^${escaped(folder)}/[^/]+(/|$)`)})`
  return folders.length === 0 ? '' : `(deny file-write-unlink ${folders.map(inside).join(' ')})`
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
 * The rule of a profile that keeps the places of `keepClosed` as they are, by their path and their real path, in every
 * way of writing: also their flags and attributes, with which a file would stay when the engine removes it.
 */
function closedPlaces(): string {
  const paths = [...new Set([...CLOSED].flatMap((path) => [path, real(path)]))]
  // The operations that the open folders allow are named too (WRITES): "file-write*" alone would not win against them.
  return paths.length === 0 ? '' : `(deny ${WRITES} ${paths.map(filter).join(' ')})`
}

/**
 * Files in the home folder with passwords, keys and tokens that nothing in the guard may read, as the review of #167
 * asked: the agents' own tools use what they need through the keychain, like git, gh and their own logins.
 */
const SECRET_READS = [
  '.aws/credentials',
  // What the command line of AWS and its libraries got for a role or a sign-in, which works by itself until it ends.
  '.aws/sso/cache',
  '.aws/cli/cache',
  '.aws/login/cache',
  '.aws/boto/cache',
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

/**
 * The files in which Chromium keeps passwords, cookies and cards, with what it writes beside them, like a journal. Also
 * those of the account that is signed in to the browser, like `Login Data For Account`, by how their names begin.
 */
const CHROMIUM_STORES = '(Login Data|(Account )?Web Data|Cookies)([ -][^/]*)?$'

/** The passwords and cookies of browsers, also of Vecdo's own, by a pattern in the home folder. */
const SECRET_READ_PATTERNS = [
  `^Library/Application Support/(Google/Chrome[^/]*|Chromium|BraveSoftware/[^/]+|Microsoft Edge[^/]*|Arc/User Data|Vivaldi|com\\.operasoftware\\.Opera[^/]*|Vecdo)/(.*/)?${CHROMIUM_STORES}`,
  '^Library/Application Support/Firefox/Profiles/[^/]+/(logins\\.json|logins-backup\\.json|key4\\.db|cookies\\.sqlite)(-wal|-shm)?$',
]

/** The ssh-add of the system, on Windows the one of its OpenSSH, which talks to the ssh-agent of Windows. */
const SSH_ADD = process.platform === 'win32' ? 'OpenSSH/ssh-add.exe' : 'ssh-add'

/**
 * The public halves of the keys that ssh-agent holds, like "ssh-ed25519 AAAA…", asked again after a minute. Replaceable
 * in tests.
 */
export const sshAgent = {
  keys(): string[] {
    try {
      // By its whole path, never one that an agent put first on PATH (platform.ts).
      const listed = execFileSync(systemProgram(SSH_ADD), ['-L'], {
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
  /** The keys without a passphrase that an agent of Vecdo holds for the guard of macOS (ssh-keys.ts), `null` for none. */
  own: (): HeldKeys | null => null,
}
let held: { at: number; keys: Set<string>; from: () => string[] } | null = null

/**
 * The files of the keys of ssh in the home folder that ssh-agent holds, found by their public halves next to them: git
 * and ssh sign with the agent and never read them. Any other key stays open, or git over ssh would break with it, like
 * one with a passphrase that is in no agent yet. Those without a passphrase an agent of Vecdo holds (`sshAgent.own`).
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
      // Opened once, so that a pipe put in its place never keeps the engine waiting.
      const text = readItself(join(folder, name), { limit: 64 * 1024, follow: true })?.toString('utf8') ?? ''
      const [kind, half] = text.trim().split(/\s+/)
      return keys.has(`${kind} ${half}`) && existsSync(key) ? [key] : []
    } catch {
      return []
    }
  })
}

/**
 * The rules of a profile that keep files with secrets from being read. The keys of ssh only those that an agent holds,
 * the user's or that of Vecdo, since git and ssh would read the others; their public halves stay open. Of such a key only
 * what is in the file is closed, and not that it is there: ssh passes over a key that is named to it, as with `-i`, when
 * it cannot look at its file, and then asks no agent for it either.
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
  const held = [...keysInAgent(home), ...(sshAgent.own()?.files ?? [])]
  const keys = [...new Set(held.flatMap((key) => [key, real(key)]))]
  if (keys.length > 0)
    rules.push(
      `(deny file-read-data file-read-xattr ${keys.map((key) => `(literal ${JSON.stringify(key)})`).join(' ')})`,
    )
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
  // The passwords and cookies of the browsers, and Local State with the key of their cookies. The cookies by their folder
  // Network, as a browser that runs shares their file with nobody: a folder stays closed with all in it, whatever has a
  // file in it open, also once the browser ended (`named` in `windowsGuardThrough`).
  ...WINDOWS_CHROMIUM.flatMap((data) => [
    `${data}/Local State`,
    ...['Login Data*', 'Web Data*', 'Account Web Data*', 'Cookies*', 'Network'].flatMap((file) => [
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
      // By its whole path, never one that an agent put first on PATH (platform.ts).
      const setting = execFileSync(gitProgram(), ['config', '--global', 'core.sshCommand'], {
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
      const [file = '', ...args] = guard([systemProgram(SSH_ADD), '-l'], [])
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

/**
 * The rule of a profile that keeps the files of `keepUnreadable` from being read, by their path and their real path. One
 * with `*` by its pattern, like the copies of the database that are kept beside it.
 */
function unreadable(): string {
  const paths = [...new Set([...UNREADABLE].flatMap((path) => [path, real(path)]))]
  return paths.length === 0 ? '' : `(deny file-read* ${paths.map(exactly).join(' ')})`
}

/** A path for the sandbox that names only itself, not what is in it, with `*` for any part of a name. */
function exactly(path: string): string {
  if (!path.includes('*')) return `(literal ${JSON.stringify(path)})`
  return `(regex ${JSON.stringify(`^${path.split('*').map(escaped).join('[^/]*')}$`)})`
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
        // Never waiting for a pipe that something in the guard put there, which would stop the engine (the review of
        // 2026-12-11).
        const text = readItself(join(meta, context, 'meta.json'), { limit: 1024 * 1024, follow: true })
        const host = JSON.parse(text?.toString('utf8') ?? 'null')?.Endpoints?.docker?.Host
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
function closedEngines({ sockets, ports }: ReturnType<typeof containerEngines>): string {
  const paths = [...new Set(sockets.flatMap((path) => [path, real(path)]))]
  const remote = [
    ...paths.map((path) => `(remote unix-socket (subpath ${JSON.stringify(path)}))`),
    ...ports.map((port) => `(remote tcp "localhost:${port}")`),
  ]
  return `(deny network-outbound ${remote.join(' ')})`
}

/** A folder of git on the way of a path: `.git`, or a name that ends with it, like the `shop.git` of a bare one. */
const IN_GIT = '/[^/]*\\.[gG][iI][tT]'

/**
 * The rules of a macOS profile for the git folders that the guard does not open, like the one of a task for its
 * reviewer, who only looks, or of another repository of the user: nothing is made in them. Elsewhere a new file may be
 * made, and never removed or renamed again, which is what git does with its locks: `git status` of a reviewer made
 * `index.lock` to refresh the index and could not take it away, and from then on every `git add`, `commit` and `merge`
 * of the task stopped with "Unable to create …/index.lock: File exists" (2026-12-17). And a new hook there, which no rule
 * closed as it does in the open folders, would run outside the guard at the next commit of the user. Now git cannot make
 * the lock, and reads without it, as it does in a repository that it may not write.
 *
 * But in `objects`, what is no lock: there git keeps what it works out while it only reads, like the trees of
 * `git merge-tree` and `git show --remerge-diff`, by names that nothing else has, and removes it with the next `gc`.
 *
 * A git folder is known by its name, `.git` or one that ends with it, and those of `looked`, the folders that the
 * command works in without writing them, like the worktree of a task for its reviewer, whatever they are called, like
 * the `.bare` beside its worktrees, as git finds them from there. In a git folder of another name anywhere else, only
 * `index.lock` is kept from being made, by its name: a hook or another lock can still be made there.
 */
function gitElsewhere(looked: string[]): string {
  const regex = (pattern: string) => `(regex ${JSON.stringify(pattern)})`
  const inGit = (git: string, objects: string) =>
    `(deny file-write-create (require-all ${git} (require-not ${objects})))`
  const path = (folder: string) => `(subpath ${JSON.stringify(folder)})`
  return [
    inGit(regex(`${IN_GIT}(/|$)`), regex(`${IN_GIT}/objects/`)),
    `(deny file-write-create ${regex(`${IN_GIT}/.*\\.lock$`)} ${regex('/index\\.lock$')})`,
    ...gitFolders(looked).flatMap((git) => [
      inGit(path(git), path(join(git, 'objects'))),
      `(deny file-write-create ${regex(`^${escaped(git)}/.*\\.lock$`)})`,
    ]),
  ].join('\n')
}

/**
 * The names of what git and the CLIs run or follow later where they find them: a folder with everything below it when
 * the name ends with `/`, else a file. Like a hook of husky in `.husky`, the settings of a project in `.claude`, the
 * instructions in `AGENTS.md`, or a `HEAD` beside the user's files, which git takes for a repository without the name
 * `.git` (the folders named `.git` are those of `gitElsewhere`). Outside the open folders nothing in the guard may make
 * one (`unmade`): the git of the user, an editor or the next agent there would run or follow it, outside the guard (L1,
 * 2026-12-11). Those of git are here, those of each CLI come from its adapter when the engine starts (`keepUnmade`).
 */
const UNMADE = new Set(['HEAD', '.husky/', '.githooks/'])

/** Keeps everything in the guard from making these names outside its folders, from now on. See `UNMADE`. */
export function keepUnmade(...names: string[]): void {
  for (const name of names) UNMADE.add(name)
}

/**
 * The folders of the user's own projects that Vecdo knows, with their other repositories, which the engine names when it
 * starts (`keepKnown`). Its tasks work in worktrees and copies of their own, so nothing new is made in these outside the
 * open folders: also no folder with a `.git` in it moved there, which the sandbox cannot tell from a folder that is made,
 * and which an editor of the user that has the project open would take for a repository and run its settings.
 */
let known: () => string[] = () => []

/** Where the folders of `known` come from, asked each time a guard is made, so that a project added later counts. */
export function keepKnown(folders: () => string[]): void {
  known = folders
}

/**
 * Why nothing in the data guard writes at a path also when one line has it open, like a copy that the user asked for
 * (copies.ts), so that Vecdo can say it before it is tried: `vecdo` for Vecdo's own files, `starts` for a place from
 * where something would be run or followed later, and what git and the CLIs take for theirs (`UNMADE`). `null`: it may.
 * The profile of `macGuard` closes nearly all of it by itself, and this only says why.
 */
export function closedAnyway(home = homedir()): (path: string) => 'vecdo' | 'starts' | null {
  const at = (places: Iterable<string>, below = '(/|$)') =>
    [...new Set([...places].flatMap((place) => [place, real(place)]))].map(
      (place) => new RegExp(`^${place.split('*').map(escaped).join('[^/]*')}${below}`, 'i'),
    )
  const own = at([...DATA, ...PROGRAMS, join(home, APP_DATA)])
  const starts = at([
    ...AUTORUN.map((place) => join(home, place)),
    ...[...SYSTEM_AUTORUN, ...CLOSED, ...OUT, ...LOGINS, ...containerEngines().sockets],
  ])
  const programs = new Set([...programFolders()].map((folder) => folder.toLowerCase()))
  const names = [new RegExp(unmadePattern(), 'i'), new RegExp(`${IN_GIT}(/|$)`), /^\/[^/]*$/]
  // What starts with a dot there is of a program, which often reads it when it starts.
  const dots = at([home], '/\\.[^/]+(/|$)')
  return (path) => {
    if (own.some((place) => place.test(path))) return 'vecdo'
    const isProgram = programs.has(dirname(path).toLowerCase()) || programs.has(path.toLowerCase())
    return isProgram || [...starts, ...names, ...dots].some((place) => place.test(path)) ? 'starts' : null
  }
}

/** The pattern of a profile for a path that is, or lies below, a name of `UNMADE` right after `start`. */
function unmadePattern(start = ''): string {
  const folders = [...UNMADE].filter((name) => name.endsWith('/')).map((name) => escaped(name.slice(0, -1)))
  const files = [...UNMADE].filter((name) => !name.endsWith('/')).map(escaped)
  return [
    ...(folders.length > 0 ? [`${start}/(${folders.join('|')})(/|$)`] : []),
    ...(files.length > 0 ? [`${start}/(${files.join('|')})$`] : []),
  ].join('|')
}

/**
 * The rules of a profile that go before the open folders, which win over them, so that only outside those nothing in the
 * guard makes a name of `UNMADE`, a file or a link directly in the home folder, nor anything in the projects of `known`.
 * Directly in the home folder, a missing file is often one that the user's startup files or tools would read, like the
 * `~/.fzf.zsh` that `.zshrc` runs when it is there or a `~/.yarnrc.yml` that names a program for yarn; a folder may still
 * be made, like the `~/.tool` of the first run of a tool, and the login of the turn's own CLI there is an open folder.
 * Always three lines, so that a profile has as many lines on every computer.
 */
function unmade(home: string): string {
  const homes = [...new Set([home, real(home)])]
  const inHome = homes.map((folder) => `(regex ${JSON.stringify(`^${escaped(folder)}/[^/]+$`)})`).join(' ')
  // Never the home folder itself or one above it, in which nothing new could be made at all.
  let folders: string[] = []
  try {
    folders = known()
  } catch {} // an engine that has closed its database, in the tests
  const projects = [...new Set(folders.flatMap((folder) => [folder, real(folder)]))].filter(
    (folder) => !homes.some((home) => home === folder || isInside(folder, home)),
  )
  return [
    `(deny file-write-create (regex ${JSON.stringify(unmadePattern())}))`,
    `(deny file-write-create (require-all (require-any ${inHome}) (require-not (vnode-type DIRECTORY))))`,
    projects.length > 0 ? `(deny file-write-create ${projects.map(filter).join(' ')})` : '',
  ].join('\n')
}

/**
 * The rule of a profile for the temporary folders, which are open: no `.git` and no name of `UNMADE` directly in them,
 * from where git would take them for every folder below, and a CLI for every project there.
 */
function unmadeInTemporary(): string {
  const roots = [...new Set([tmpdir(), '/tmp', '/var/tmp'].map(real))].map((root) => `^${escaped(root)}`)
  const pattern = roots.flatMap((root) => [unmadePattern(root), `${root}/\\.git(/|$)`]).join('|')
  return `(deny file-write-create (regex ${JSON.stringify(pattern)}))`
}

/**
 * The startup files of the user's shells, of `AUTORUN`, that name what they run. Those of zsh in `ZDOTDIR` when it is
 * set, also `.zshenv` there: set in `.zshenv` of the home folder, every zsh started below reads that one too.
 */
const STARTUP = [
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
  '.config/fish/config.fish',
]

/** What is read of them: the startup files themselves, and smaller files that they name, a level or two down. */
const READ = { most: 256 * 1024, named: 32 * 1024, files: 24, levels: 2 }

/** A character of a glob, after which a path is a pattern. */
const GLOB = /[*?[]/

/**
 * Whether a file is one that the guard keeps from being read, which the engine then does not read for it either: what is
 * in ~/.ssh, the secrets of tools and browsers, the files of `keepUnreadable`, the folders of the accounts, the logins of
 * the CLIs and the places of `keepOut`. Also through a link.
 */
function keptSecret(home: string): (file: string) => boolean {
  const pattern = (path: string) => `^${path.split('*').map(escaped).join('[^/]*')}(/|$)`
  const places = [
    join(home, '.ssh'),
    ...SECRET_READS.map((path) => join(home, path)),
    ...UNREADABLE,
    ...PRIVATE,
    ...LOGINS,
    ...OUT,
  ]
  const rules = [
    ...[...new Set(places.flatMap((path) => [path, real(path)]))].map((path) => new RegExp(pattern(path))),
    ...[home, real(home)].flatMap((base) =>
      SECRET_READ_PATTERNS.map((found) => new RegExp(`^${escaped(base)}/${found.slice(1)}`)),
    ),
  ]
  return (file) => {
    let found = file
    try {
      found = realpathSync(file)
    } catch {} // not there
    return rules.some((rule) => rule.test(file) || rule.test(found))
  }
}

/**
 * The paths below `home` that the user's startup files name, and the settings of git that the user's settings of git
 * include, which nothing in the guard may make (L-4, the review of #180). A line like `[ -f ~/.fzf.zsh ] && source
 * ~/.fzf.zsh`, for a tool that is gone or never came, runs at the next terminal what something in the guard would put
 * there, outside the guard. Every missing path that is named is given, with the missing folders above it: a folder could
 * be made as a link, or moved there with the file in it. And a folder of a glob, like `~/.zsh` of `~/.zsh/*.zsh`, with
 * all that is in it.
 *
 * Only paths are taken: `~/…`, `$HOME/…`, `${HOME}/…`, the home folder written out, and a variable set to one in the same
 * files, like `NVM_DIR="$HOME/.nvm"` of `$NVM_DIR/nvm.sh`. Nothing of the files is kept or written anywhere, as a startup
 * file may hold a key. Not the caches and the folders that the engine makes, nor the folders above them, which tools make
 * at their first run, like ~/.cargo of ~/.cargo/registry: there a file that is named stays closed by itself.
 */
export function namedByStartup(home: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const fishes: string[] = []
  const fish = join(home, '.config', 'fish', 'conf.d')
  try {
    for (const name of readdirSync(fish).sort()) if (name.endsWith('.fish')) fishes.push(join(fish, name))
  } catch {} // none
  const secret = keptSecret(home)
  const named = new Set<string>()
  const globbed = new Set<string>()
  const read = new Set<string>()
  const variables = new Map<string, string>()
  const visit = (file: string, level: number, most: number) => {
    // Never what the guard keeps from being read, like a key that `ssh-add ~/.ssh/id_ed25519` names.
    if (read.has(file) || read.size >= READ.files || secret(file)) return
    let text: string
    try {
      const stat = statSync(file)
      if (!stat.isFile() || stat.size > most) return
      read.add(file)
      text = readFileSync(file, 'utf8')
    } catch {
      return
    }
    const found: string[] = []
    for (const line of text.split('\n')) {
      if (line.trimStart().startsWith('#')) continue
      const plain = writtenOut(line, home, variables)
      remember(plain, home, variables)
      for (const path of pathsIn(plain, home)) {
        const glob = path.search(GLOB)
        if (glob !== -1) globbed.add(dirname(path.slice(0, glob + 1)))
        else if (!named.has(path)) {
          named.add(path)
          found.push(path)
        }
      }
    }
    if (level < READ.levels) for (const path of found) visit(path, level + 1, READ.named)
  }
  // ZDOTDIR as zsh finds it: from the environment of a terminal, or else as .zshenv in the home folder sets it, which an
  // app started from the Dock never has in its own.
  const given = env.ZDOTDIR && isAbsolute(env.ZDOTDIR) ? env.ZDOTDIR : null
  visit(join(given ?? home, '.zshenv'), 0, READ.most)
  const zsh = given ?? variables.get('ZDOTDIR') ?? home
  // Like a pane of tmux, a script of zsh or `zsh -c`, which have ZDOTDIR from the terminal.
  if (zsh !== home) named.add(join(zsh, '.zshenv'))
  for (const name of STARTUP) {
    if (name === '.zshenv') continue
    const file = join(name.startsWith('.z') ? zsh : home, name)
    // A missing one in the home folder is closed already (`unmade`), but not one in ZDOTDIR.
    if (zsh !== home && name.startsWith('.z')) named.add(file)
    visit(file, 0, READ.most)
  }
  for (const file of fishes) visit(file, 0, READ.most)
  for (const path of gitIncludes(home, secret)) named.add(path)
  // A cache and what is in it (the caches are open, and their hooks are a finding of their own, L5), and the folders that
  // tools or the engine make above one, but what is in the folders of the engine, like ~/.config/zsh.
  const caches = CACHES.map((name) => join(home, name))
  const above = [...caches, ...HOME_FOLDERS.map((name) => join(home, name))]
  const near = (path: string) =>
    caches.some((cache) => cache === path || isInside(cache, path)) ||
    above.some((folder) => folder === path || isInside(path, folder))
  const there = (path: string) => {
    try {
      lstatSync(path)
      return true
    } catch {
      return false
    }
  }
  const closed = new Set<string>()
  for (const path of [...named, ...globbed]) {
    if (path === home || !isInside(home, path)) continue
    // A folder of a glob that is there: nothing new in it.
    if (globbed.has(path) && there(path) && !near(path)) closed.add(path)
    for (let up = path; up !== home && !there(up); up = dirname(up)) if (!near(up)) closed.add(up)
  }
  return [...closed]
}

/**
 * `line` with the home folder and the variables set to a place in it written out, also with a default, like
 * `${ZDOTDIR:-$HOME}`, and without the quotes around a variable that a path goes on after, like `"$ZSH"/lib/*.zsh`.
 */
function writtenOut(line: string, home: string, variables: Map<string, string>): string {
  return line
    .replace(/\$\{([A-Za-z_]\w*):?[-=]((?:[^{}]|\$\{[^{}]*\})*)\}/g, (_, name: string, fallback: string) => {
      return variables.get(name) ?? (name === 'HOME' ? home : fallback)
    })
    .replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, () => home)
    .replace(/(^|[\s"'=:(])~(?=\/)/g, (_, before: string) => `${before}${home}`)
    .replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (all, braced?: string, bare?: string) => {
      return variables.get(braced ?? bare ?? '') ?? all
    })
    .replace(/["'](?=\/)/g, '')
}

/** Remembers the variables that `line` sets to a place in the home folder, as sh and fish set them. */
function remember(line: string, home: string, variables: Map<string, string>): void {
  const sets = [
    ...line.matchAll(
      /(?:^|[\s;&|])(?:export\s+|typeset\s+(?:-\w+\s+)*|declare\s+(?:-\w+\s+)*|local\s+|readonly\s+)?([A-Za-z_]\w*)=(["']?)([^\s"';|&]*)/g,
    ),
    ...line.matchAll(/(?:^|[\s;])set\s+(?:-\w+\s+)*([A-Za-z_]\w*)\s+(["']?)([^\s"';|&]+)/g),
  ]
  for (const [, name = '', , value = ''] of sets) {
    const path = value.replace(/\/+$/, '')
    if (path === home || isInside(home, path)) variables.set(name, path)
  }
}

/** The paths below `home` written out in `line`. */
function pathsIn(line: string, home: string): string[] {
  const paths: string[] = []
  for (const match of line.matchAll(new RegExp(`${escaped(home)}(/[^\\s"'\`;|&<>(){}$:\\\\]*)`, 'g'))) {
    // Only where the path starts, not in the middle of another one.
    const before = line[(match.index ?? 0) - 1] ?? ''
    if (/[\w./-]/.test(before)) continue
    const path = resolve(home + (match[1] ?? '')).replace(/\/+$/, '')
    if (path !== home && isInside(home, path)) paths.push(path)
  }
  return paths
}

/**
 * The files that the user's settings of git include, also under a condition, and those that these include: a missing one
 * would be read by every git of the user, outside the guard.
 */
function gitIncludes(home: string, isSecret: (file: string) => boolean): string[] {
  const own = [join(home, '.config', 'git', 'config'), join(home, '.gitconfig')]
  const named: string[] = []
  const read = (file: string) => {
    named.push(file)
    const text = isSecret(file) ? null : readItself(file, { limit: READ.most, follow: true })
    return text?.toString('utf8') ?? null
  }
  settingsFrom(own, read, home)
  return named.filter((file) => !own.includes(file)).map((file) => resolve(file))
}

/** The rule of a profile that keeps the paths of `namedByStartup` from being made, but in the turn's own folders. */
function unmadeByStartup(home: string, own: string[]): string {
  // Also as the system finds them: dotfiles are often kept as links into a folder of their own, like with stow.
  const paths = [...new Set(namedByStartup(home).flatMap((path) => [path, real(path)]))].filter(
    (path) => !own.some((folder) => folder === path || isInside(folder, path)),
  )
  return paths.length > 0 ? `(deny file-write-create ${paths.map(filter).join(' ')})` : ''
}

/**
 * macOS: what a command asks the system to do for it runs outside the guard: an app that the system opens for it, like
 * with `open`, an app that it sends an event to, like with `osascript`, a job that launchd starts, and a login item or
 * a background item, which the system starts at the next login (its services, as the lists of the system name them).
 * So the guard refuses the requests themselves, and a command that needs one runs outside the guard, when the user
 * says yes. A program that a command starts itself, like the Electron of a project or the browser of a test, stays in
 * the guard and needs none of them. The jobs of cron and at are files, closed with `SYSTEM_AUTORUN`.
 *
 * Two services of the system run something for a command outside the guard as well, by their own commands and with no
 * app opened (`SERVICES_OUTSIDE`): the Simulator, where `xcrun simctl spawn` runs a program of the simulator, which
 * reads the files of the computer as the user, and which a command also starts itself, and Shortcuts, where
 * `shortcuts run` runs a shortcut of the user. Measured on 2026-12-20: in both guards a fake `engine.json` was read
 * through a simulator, and the shortcuts were listed. So the services themselves are not found, by every name that
 * begins like theirs, also of a simulator that runs: `simctl` and a test on a simulator then say that the service of
 * CoreSimulator is not there, and `shortcuts` that it cannot reach its helper. Building for macOS and for a simulator,
 * the tests of a Mac, `swift build`, `swiftc` and `clang` need none of them (measured there too).
 *
 * Nor the microphone and the camera. macOS asks the user once for each app, and counts every program that an app started
 * as that app: once Vecdo may listen, for the voice of the user (voice.ts), so could each command of an agent.
 */
const SERVICES_OUTSIDE = ['CoreSimulator\\.', 'shortcuts', 'WorkflowKit', 'siri\\.VoiceShortcuts']

const ASKED_OUTSIDE = [
  '(deny lsopen)',
  '(deny appleevent-send)',
  '(deny job-creation)',
  '(deny device-microphone device-camera)',
  `(deny mach-lookup ${[
    'com.apple.xpc.smd',
    'com.apple.backgroundtaskmanagement',
    'com.apple.backgroundtaskmanagement.registrar',
    'com.apple.backgroundtaskmanagement.responses',
    'com.apple.backgroundtaskmanagement.sfl',
  ]
    .map((name) => `(global-name ${JSON.stringify(name)})`)
    .join(' ')})`,
  // Both by the name that launchd knows and by the name of a service that comes with a framework.
  `(deny mach-lookup ${['global-name-regex', 'xpc-service-name-regex']
    .map((by) => `(${by} #"^com\\.apple\\.(${SERVICES_OUTSIDE.join('|')})")`)
    .join(' ')})`,
].join('\n')

/**
 * macOS: the sockets of databases where their servers keep them by default, in /tmp. Their data is on this computer
 * (`databases.ts`), so a command may connect to them, start such a server itself and take the place of a socket that a
 * stopped one left.
 */
const DATABASE_SOCKETS = `^/private/tmp/(\\.s\\.PGSQL\\.[0-9]+|mysql[^/]*\\.sock|mongodb-[0-9]+\\.sock|redis[^/]*\\.sock)$`

/**
 * The agents of ssh keys of apps, where they keep their socket, which `IdentityAgent` in ~/.ssh/config names: 1Password,
 * Secretive and Bitwarden, from its site and from the App Store. Never looked at, because they are in the folders of
 * other apps, where macOS may ask the user whether Vecdo may see their data. Where the settings of ssh name one, the
 * files of the keys stay open as they are (ssh-keys.ts).
 */
const AGENTS_OF_APPS = [
  'Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock',
  'Library/Containers/com.maxgoedjen.Secretive.SecretAgent/Data/socket.ssh',
  '.bitwarden-ssh-agent.sock',
  'Library/Containers/com.bitwarden.desktop/Data/.bitwarden-ssh-agent.sock',
]

/**
 * macOS: the sockets that hold the keys with which git, ssh and gpg sign in and sign, by the places where their agents
 * keep them: ssh-agent of the system and the agent that `SSH_AUTH_SOCK` names when the engine starts, gpg-agent and the
 * keyboxd of gpg 2.4, also in `GNUPGHOME`, the agents of apps (`AGENTS_OF_APPS`), yubikey-agent of Homebrew and the cache
 * of git's logins. A command only connects to them. Never in a way that stops git over ssh, as AGENTS.md says.
 */
function keySockets(home: string): string[] {
  const gnupg = process.env.GNUPGHOME
  const named = [
    process.env.SSH_AUTH_SOCK ?? '',
    // Behind it are the user's own agent and that of Vecdo, and nothing but signing (ssh-keys.ts).
    sshAgent.own()?.socket ?? '',
    ...[...new Set([join(home, '.gnupg'), gnupg ?? ''])].flatMap((folder) =>
      ['S.gpg-agent', 'S.gpg-agent.ssh', 'S.keyboxd'].map((name) => (isAbsolute(folder) ? join(folder, name) : '')),
    ),
    ...['/opt/homebrew', '/usr/local'].map((prefix) => join(prefix, 'var/run/yubikey-agent.sock')),
    join(home, '.cache/git/credential/socket'),
    join(home, '.git-credential-cache/socket'),
  ].filter((path) => isAbsolute(path))
  const ofApps = [...new Set([home, real(home)])].flatMap((folder) => AGENTS_OF_APPS.map((path) => join(folder, path)))
  const paths = [...new Set([...named.flatMap((path) => [path, real(path)]), ...ofApps])]
  return [
    ...paths.map((path) => `(literal ${JSON.stringify(path)})`),
    `(regex ${JSON.stringify('^/private/(tmp|var/run)/com\\.apple\\.launchd\\.[^/]+/Listeners$')})`,
  ]
}

/**
 * macOS: the socket with which Chrome, Chromium and the apps of Electron make sure that only one of them runs with a
 * profile, which they put in a folder of their own in the temporary folder of the system for the user, whatever
 * `TMPDIR` says. A browser of a test listens there; only listening, because the user's own browser keeps its socket in
 * the same place and takes orders through it.
 */
const SINGLETON_SOCKET = '^/private/var/folders/[^/]+/[^/]+/T/[^/]+/SingletonSocket$'

/**
 * The temporary folder of a command of its own, for its `TMPDIR`: the one of the system is shared with the user's apps,
 * whose sockets are there. One for each set of open folders, so that a task finds again what it left there, with a
 * short name, because the path of a socket has at most 104 bytes. `null` when it has no open folder or when another
 * program of the user has the name.
 */
export function ownTemporary(writable: string[]): string | null {
  return temporaryOf(writable)?.named ?? null
}

/** The folders of `ownTemporary` that this process made, which the tests remove again (`removeTemporariesMade`). */
const temporariesMade = new Set<string>()

/**
 * `ownTemporary` as `TMPDIR` names it, which keeps the paths of sockets in it short, and as the system finds it, for the
 * rules: from the real temporary folder of the system, and only when the folder itself is there, so that the rules never
 * take a link that something put there for where it leads.
 */
function temporaryOf(writable: string[]): { named: string; real: string } | null {
  if (process.platform !== 'darwin' || writable.length === 0) return null
  const hash = createHash('sha256')
    .update([...writable].sort().join('\0'))
    .digest('hex')
  const name = `vecdo-${hash.slice(0, 8)}`
  const named = join(tmpdir(), name)
  try {
    mkdirSync(named, { mode: 0o700 })
    temporariesMade.add(named)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null
  }
  try {
    const found = lstatSync(named)
    const folder = join(real(tmpdir()), name)
    return found.isDirectory() && found.uid === process.getuid?.() && realpathSync(named) === folder
      ? { named, real: folder }
      : null
  } catch {
    return null
  }
}

/** For the tests, which make one for each set of folders: the folders of `ownTemporary` that this process made, removed. */
export function removeTemporariesMade(): void {
  for (const folder of temporariesMade) rmSync(folder, { recursive: true, force: true })
  temporariesMade.clear()
}

/**
 * macOS: through the socket of another app, a command could make that app do work outside the guard, as the user: the
 * user's browser opens a page with its sign-ins, an editor or tmux runs a command, a daemon starts one (L7). So a
 * command in the guard connects to a socket only in its own folders and temporary folder, to the services of the system
 * in /private/var/run, and to the databases and agents of keys by their names; it listens only there and under the
 * names of the databases and of the singleton of a browser. Each place has a filter of its own: with several in one,
 * macOS takes only the first. Ports are not places: a server of the task listens on one like any other.
 */
function socketsByPlace(own: string[], home: string): string {
  const places = own.map(filter)
  const database = `(regex ${JSON.stringify(DATABASE_SOCKETS)})`
  const connect = [...places, filter('/private/var/run'), database, ...keySockets(home)]
  const listen = [...places, database, `(regex ${JSON.stringify(SINGLETON_SOCKET)})`]
  return [
    '(deny network-outbound (remote unix-socket))',
    `(allow network-outbound ${connect.map((place) => `(remote unix-socket ${place})`).join(' ')})`,
    '(deny network-bind (local unix-socket))',
    `(allow network-bind ${listen.map((place) => `(local unix-socket ${place})`).join(' ')})`,
  ].join('\n')
}

/**
 * Folders of apps directly in the temporary folders, which hold their sockets: those with the names of apps, like
 * com.google.Chrome.… or .org.chromium.Chromium.…, whose first two parts begin with a letter, those of tmux, Neovim,
 * Emacs, zellij and screen, which run commands as the user, those of Chromium's scoped_dir, and those of other tasks
 * (`ownTemporary`). Not those of `mktemp -d`, like tmp.… or name.…, nor of a release, like node-v20.11.0-darwin-arm64 or
 * Python-3.12.1, which a task unpacks there and removes again. The profile takes no count like {8}: such a part never
 * matches.
 */
const APP_FOLDERS = [
  '\\.?[A-Za-z][A-Za-z0-9_-]*\\.[A-Za-z][A-Za-z0-9_-]*\\.[^/]+',
  'tmux-[^/]+',
  `vecdo-${'[0-9a-f]'.repeat(8)}`,
  'nvim\\.[^/]+',
  'emacs[0-9]+',
  'zellij-[^/]+',
  '\\.screen',
  'scoped_dir[^/]*',
]

/**
 * macOS: nor may it take the socket of another app away, or put its own in that place, also in the temporary folders,
 * which are open: only its own and those of the databases. Plain files there stay free. Nor may it move the folder of
 * an app there, with its sockets, into a place of its own, where it would reach them: those of `APP_FOLDERS` and of the
 * container engines (`containerEngines`), with the folders in them, but its own. The system cannot tell moving a folder
 * from deleting it, so these stay where they are; `rm -rf` of the folders of `mktemp -d` still works. A list of names,
 * as `keptOut` is.
 */
function socketsKept(own: string[], engines: string[]): string {
  const theirs = [...own.map(filter), `(regex ${JSON.stringify(DATABASE_SOCKETS)})`]
  const roots = [...new Set([tmpdir(), '/tmp', '/var/tmp'].map(real))]
  const ofEngines = engines.map(real).flatMap((path) => {
    const root = roots.find((folder) => path.startsWith(`${folder}/`))
    return root === undefined ? [] : [escaped(path.slice(root.length + 1).split('/')[0] ?? '')]
  })
  const folders = `^(${roots.map(escaped).join('|')})/(${[...APP_FOLDERS, ...new Set(ofEngines)].join('|')})(/|$)`
  return [
    `(deny file-write-unlink (require-all (vnode-type SOCKET) (require-not (require-any ${theirs.join(' ')}))))`,
    `(deny file-write-unlink (require-all (vnode-type DIRECTORY) (regex ${JSON.stringify(folders)})${own.length === 0 ? '' : ` (require-not (require-any ${own.map(filter).join(' ')}))`}))`,
  ].join('\n')
}

/**
 * macOS, in the minimum guard, where every folder is open: a program of the user is reached in two more ways there
 * (measured on 2026-12-20). Through a named pipe, like the one on which `screen` takes its commands, which is no
 * socket: so a command writes to a pipe, and takes one away, only in its own places; a hard link to one elsewhere is not
 * made either, for which the system asks the same as for writing to it (measured). And by moving the folder of such a
 * program into a place of its own, where its socket or pipe is then the command's: so no folder is moved or removed but
 * in the open places, the folders of the task, the caches and the temporary folders, where `socketsKept` keeps those of
 * apps. The system cannot tell moving a folder from removing it. Files are made, moved and removed everywhere, as
 * before, and folders are made everywhere.
 */
function reachKept(own: string[], open: string[]): string {
  const pipe =
    own.length === 0
      ? '(vnode-type FIFO)'
      : `(require-all (vnode-type FIFO) (require-not (require-any ${own.map(filter).join(' ')})))`
  return [
    `(deny file-write-data file-write-unlink ${pipe})`,
    `(deny file-write-unlink (require-all (vnode-type DIRECTORY) (require-not (require-any ${open.map(filter).join(' ')}))))`,
  ].join('\n')
}

/**
 * macOS: the cache in which xcrun keeps where each tool of Xcode is. /usr/bin/git, python3, make and the like are only
 * names there, which run what it says, also for the engine and in the user's own terminal, and it is in the temporary
 * folder of the system for the user, which the guards leave open. A cache with another path in it ran that program
 * (measured on 2026-12-30). So nothing in a guard writes it or puts one in its place, and a command has a cache of its
 * own in its temporary folder (`withTemporary`): what it writes there, only its own guard runs.
 */
const XCRUN_CACHE = `(deny ${WRITES} (regex ${JSON.stringify('^/private/var/folders/[^/]+/[^/]+/T/xcrun_db')}))`

/**
 * A command with its own temporary folder, with Docker through the filter of its task, where it has one, and with `more`
 * variables: env takes a first word with `=` for a variable, so then it is run by sh.
 */
function withTemporary(
  command: string[],
  folder: string | null,
  docker: string | null = null,
  more: Record<string, string> = {},
): string[] {
  const variables = [
    ...(folder === null ? [] : [`TMPDIR=${folder}/`, `xcrun_db=${folder}/xcrun_db`]),
    ...(docker === null ? [] : dockerVariables(docker, folder)),
    ...Object.entries(more).map(([name, value]) => `${name}=${value}`),
  ]
  if (variables.length === 0) return command
  const program = (command[0] ?? '').includes('=') ? ['/bin/sh', '-c', 'exec "$0" "$@"'] : []
  return ['/usr/bin/env', ...variables, ...program, ...command]
}

/**
 * No upkeep of git by itself in a guard that keeps the packs of the repositories (`keptHistory`, `windowsHistory`). After
 * a commit, a merge, a rebase or a fetch, git starts `git maintenance run --auto`, which writes the packs together into a
 * new one and then takes the old ones away. There it may not, so that nothing was freed, and it began anew after the
 * next commit: in a folder without git with 6 GB of videos each commit of one line took another 6 GB of the disk, until
 * its history had 54 GB (measured on 2026-12-26). Outside the guard git goes on with it, like the user's own and the
 * fetches of the engine, and there it takes the old packs away.
 *
 * With `gc.auto` too, for a git before 2.29, which starts `git gc --auto`, and for that command itself. In the variable of
 * `git -c`, after what the user's own has, which every version of git reads, in the form that all of them know. Not as
 * GIT_CONFIG_KEY_0 and the like: a CLI that leaves variables with KEY in their names out of its commands, as Codex can,
 * would leave only their number, and then no git command works.
 */
export function withoutUpkeep(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const own = variable(env, 'GIT_CONFIG_PARAMETERS')
  return { GIT_CONFIG_PARAMETERS: `${own && `${own} `}'maintenance.auto=false' 'gc.auto=0'` }
}

/**
 * What sends docker, docker compose and the libraries of tests to the filter of Docker of the task. buildx writes a file
 * at every build, in ~/.docker by default, where the guard lets nothing write. Ryuk, with which Testcontainers cleans
 * up, needs the socket of Docker in a container, which the filter refuses: the containers of the tests are removed by
 * the tests.
 */
function dockerVariables(socket: string, temporary: string | null): string[] {
  return [
    `DOCKER_HOST=unix://${socket}`,
    ...(temporary === null ? [] : [`BUILDX_CONFIG=${temporary}/buildx`]),
    'TESTCONTAINERS_RYUK_DISABLED=true',
  ]
}

/**
 * macOS: new files may be created anywhere but in a git folder (`gitElsewhere`), but existing files outside the list
 * cannot be changed, replaced or deleted. The settings and hooks of git and the places that start programs stay closed,
 * also in the open folders, and so do the container engines, through which a container could change every file, and
 * the key of the engine. Nothing in it can ask the system to open an app, send an event to one or start a job, nor
 * reach another app through its socket (`socketsByPlace`), and it has a temporary folder of its own (`ownTemporary`).
 * The system enforces it for every process the command starts, also one that leaves it.
 */
export const macGuard: Guard = (
  command,
  writable,
  more = [],
  logins = [],
  looked = [],
  docker = null,
  readable = [],
) => {
  const home = homedir()
  makeHomeFolders(home)
  // As the system finds them, but never through a link that something in the guard put there (`asFound`). A cache only
  // with no link on the way from the home folder: something in the guard may have made it, or a missing folder above it,
  // like ~/go of go/pkg, as a link to a folder of the user. The temporary folders are the system's.
  const caches = CACHES.map((cache) => join(home, cache))
  // The task's own branches only by their names, which `keptHistory` leaves open: never resolved or opened themselves.
  const given = writable.filter((path) => !isOwnBranch(writable, path))
  const own = given.flatMap((path) => asFound(path))
  const opened = [...own, ...caches.flatMap((path) => asFound(path, home))]
  const gits = gitFolders(opened)
  const branches = ownBranches(writable)
  const open = [...opened, ...[tmpdir(), '/tmp', '/var/tmp', '/dev'].map(real)]
  // Its own temporary folder, where its sockets may be, but not those of the user's apps in the shared one.
  const temporary = temporaryOf(writable)
  const sockets = [...own, ...(temporary === null ? [] : [temporary.real])]
  const engines = containerEngines()
  const closed = [
    ...AUTORUN.map((path) => join(home, path)),
    ...SYSTEM_AUTORUN,
    ...opened.flatMap(worktreeFiles),
    ...gits.flatMap(settingsOf),
    // The settings of the container engines as well, with their contexts and the plugins that docker runs.
    ...engines.sockets,
    ...CLOSED,
    ...more,
  ]
  const profile = [
    '(version 1)',
    '(allow default)',
    '(deny file-write-data file-write-unlink (subpath "/"))',
    // The sockets of other apps, before the container engines, whose own rule closes theirs also in /private/var/run.
    socketsByPlace(sockets, home),
    gitElsewhere(looked),
    // Nor what git or a CLI would run or follow later, directly in the home folder, or in the user's own projects.
    unmade(home),
    // The operations have to be named again. "file-write*" would not win against the lines above.
    `(allow file-write-data file-write-unlink file-write-create ${open.map(filter).join(' ')})`,
    // The data folder of the engine, but its own folders there: after the open folders, so that it wins also when the
    // data folder is in one, like /tmp.
    closedData(opened),
    // The open folders themselves stay where they are, after the lines that open them.
    pinned(open, gits),
    XCRUN_CACHE,
    // What the open git folders keep of the history of their repositories.
    ...keptHistory(gits, opened, branches),
    // Nor a socket of another app taken away, nor the folder of an app with its sockets, also in the temporary folders.
    socketsKept(sockets, engines.sockets),
    // Nothing that git or a CLI would take for every folder below, directly in the temporary folders.
    unmadeInTemporary(),
    // Nor what the user's startup files would run if it were there, but in a cache, which is open.
    unmadeByStartup(home, own),
    // Last, so that it wins in the open folders too.
    `(deny file-write-data file-write-unlink file-write-create file-write-mode ${closed.map(real).map(filter).join(' ')})`,
    // And the folders above those of the home folder, like ~/.config, and above the closed places, like ~/.codex.
    aboveAutorun(home),
    aboveClosed([...CLOSED, ...more], open, home),
    // The folders of the programs that the engine and the user run by their names.
    closedPrograms(),
    // The places of `keepClosed` in every way of writing, like the secrets of the tasks, which only the engine writes:
    // nothing new there either, wherever the folder is.
    closedPlaces(),
    // Docker and the like, through which a container could change every file of this computer.
    closedEngines(engines),
    // But the filter of Vecdo for this task, which lets a container see only the folders of the task.
    ...(docker === null
      ? []
      : [`(allow network-outbound (remote unix-socket (literal ${JSON.stringify(real(docker))})))`]),
    // Nor an app or a job that the system would start for it, outside the guard.
    ASKED_OUTSIDE,
    // The key of the engine, with which a task could do what only the user may.
    unreadable(),
    // Passwords, keys and tokens of tools, browsers and the keychain.
    closedSecrets(),
    // The default logins of the CLIs, but the agent's own.
    closedLogins(logins),
    // The logins of the other accounts and the secrets of other tasks, so that the folder of the agent's own account and
    // the secrets of its own task stay open, as the guard found them: never through a link either.
    privateFolders([...open, ...readable.flatMap((path) => asFound(path))]),
    // The user's own conversations and the like, which a turn may add to but not take from.
    undeleted(),
    // The places through which programs of the user take orders: last, so that no open folder lets anything through.
    keptOut(),
  ].join('\n')
  const agent = sshAgent.own()
  const run = withTemporary(command, temporary?.named ?? null, docker, {
    ...withoutUpkeep(),
    ...(agent === null ? {} : { SSH_AUTH_SOCK: agent.socket }),
  })
  return ['/usr/bin/sandbox-exec', '-p', profile, ...run]
}

/**
 * A folder that the guard opens, as the system finds it. Something in the guard may have moved an open folder away in
 * an earlier turn, and put a link or another folder in its place, or have made a missing one as a link: then the next
 * guard would open what that leads to, like the data folder of the engine, and so would the engine when it runs git
 * there (the reviews of 2026-12-10). So in a data folder of the engine, only the links of the data folder itself are
 * resolved, and a folder with a link or a file on the way stays closed, as does the data folder itself. Elsewhere, where
 * the user may keep a folder as a link, like the settings of a CLI with their other settings, it is never a data folder,
 * one above it or in it, and with `clearFrom` there is no link on the way from that folder either.
 */
function asFound(path: string, clearFrom?: string): string[] {
  const star = path.indexOf('*')
  const fixed = star === -1 ? path : dirname(path.slice(0, star + 1))
  const data = dataFolderOf(fixed)
  let found: string | null = null
  if (data !== null) {
    // The way from a folder to itself is always clear.
    if (fixed !== data && wayIsClear(fixed, data)) found = join(real(data), relative(data, path))
  } else if (clearFrom === undefined || wayIsClear(fixed, clearFrom)) {
    found = real(path)
    const reached = star === -1 ? found : dirname(found.slice(0, found.indexOf('*') + 1))
    if ([...DATA].map(real).some((folder) => isInside(folder, reached) || isInside(reached, folder))) found = null
  }
  if (found === null && !toldClosed.has(path)) {
    toldClosed.add(path)
    console.error(`${path} is not where it should be, so the guard keeps it closed`)
  }
  return found === null ? [] : [found]
}

/** The folders that the log said `asFound` keeps closed: once each, not at every command. */
const toldClosed = new Set<string>()

/**
 * The rule of a profile that keeps the open folders where they are: nothing in the guard may move one away, or put a
 * link or another folder in its place, nor so the admin folders of the worktrees in an open git folder, which say where
 * git finds the settings of a worktree (the reviews of 2026-12-10). What is in them stays open. Only those that are
 * there, so that a tool can still make its cache the first time: one made as a link is never opened (`asFound`). Not
 * those of a pattern either, like the temporary files of pnpm, which come and go, nor those that builds make (`isBuilt`).
 */
function pinned(open: string[], gits: string[]): string {
  const folders = open.filter((path) => !path.includes('*') && kindOf(path, false) && !isBuilt(path, gits))
  const worktrees = gits.map((git) => join(git, 'worktrees'))
  // And those of the submodules, with the folders on the way to them, whose settings are closed by their paths.
  const modules = gits.flatMap((git) => submodulesOf(git).folders)
  const entries = [...new Set([...folders, ...gits, ...worktrees, ...modules])].map(
    (path) => `(literal ${JSON.stringify(path)})`,
  )
  const admins = worktrees.map((path) => `(regex ${JSON.stringify(`^${escaped(path)}/[^/]+$`)})`)
  return `(deny file-write-unlink file-write-create ${[...entries, ...admins].join(' ')})`
}

/**
 * Whether `folder` is one that tools make in a folder of a task, like node_modules or dist, which a reviewer may write:
 * in a data folder of the engine, below a worktree or a repository, and no worktree, repository or git folder itself.
 * Where it is matters to nothing that the engine reads, so it is not pinned, and a reviewer may remove it and make it
 * again, as `npm ci` and `rm -rf dist` do (the review of 2026-12-11). A link that something in the guard put in its place
 * keeps it closed at the next build (`asFound`).
 */
function isBuilt(folder: string, gits: string[]): boolean {
  const data = dataFolderOf(folder)
  if (data === null || kindOf(join(folder, '.git'), false)) return false
  if (gits.includes(folder) || gits.includes(real(folder))) return false
  for (let up = dirname(folder); isInside(data, up) && up !== data; up = dirname(up)) {
    if (kindOf(join(up, '.git'), false)) return true
  }
  return false
}

/**
 * The rule of a profile that keeps the folders of PATH as they are, and the folders above them: no program may be made,
 * changed or removed in one, and no folder of them made or moved, as a link to a folder of the agent either. The engine
 * runs programs by their names outside the guard, like git at the end of every turn, the CLIs and docker, and so does
 * the user in a terminal: one that an agent made in a folder that comes before the real one would run as the user (the
 * review of 2026-12-11). So an install for the whole computer, like `npm i -g`, `brew install` or `cargo install`, runs
 * outside the guard, when the user says yes. The same for the folders where the engine looks for the CLIs of the agents
 * after PATH, also when they are not on PATH (`cliFolders`). The temporary folders stay open, also on PATH.
 */
function closedPrograms(): string {
  const folders = programFolders()
  if (folders.size === 0) return ''
  const above = new Set<string>()
  for (const folder of folders) for (let up = dirname(folder); up !== dirname(up); up = dirname(up)) above.add(up)
  const programs = [...folders].flatMap((folder) => [
    `(literal ${JSON.stringify(folder)})`,
    `(regex ${JSON.stringify(`^${escaped(folder === '/' ? '' : folder)}/[^/]+$`)})`,
  ])
  return [
    `(deny file-write-unlink file-write-create ${[...above].map((up) => `(literal ${JSON.stringify(up)})`).join(' ')})`,
    `(deny ${WRITES} ${programs.join(' ')})`,
  ].join('\n')
}

/** The folders that `closedPrograms` keeps as they are: any other may have a program that an agent put there. */
export function programFolders(): Set<string> {
  const temporary = new Set([tmpdir(), '/tmp', '/var/tmp'].flatMap((path) => [path, real(path)]))
  const folders = new Set<string>()
  for (const folder of [...(process.env.PATH ?? '').split(delimiter), ...cliFolders()]) {
    if (!isAbsolute(folder) || temporary.has(folder)) continue
    for (const form of [resolve(folder), real(resolve(folder))]) if (!temporary.has(form)) folders.add(form)
  }
  return folders
}

/**
 * What makes git start programs later, also outside the guard, like when the user commits or an editor looks at the
 * repository: the settings and hooks of the git folders of `folder` and of their submodules, and the file of a
 * worktree that says where its git folder is. For both guards.
 */
function gitSettings(folder: string): string[] {
  return [...worktreeFiles(folder), ...gitFoldersOf(folder).flatMap(settingsOf)]
}

/**
 * The `.git` file of a worktree, which says where its git folder is, and a `.git` that cannot even be looked at, like a
 * link that leads to itself, which an agent can make in the git folder of its project: it stays closed as it is, and
 * the guard is still made.
 */
function worktreeFiles(folder: string): string[] {
  const dotGit = join(folder, '.git')
  const kind = kindOf(dotGit)
  return kind === 'file' || kind === 'unknown' ? [dotGit] : []
}

/** The git folders of the folders that a guard opens, each once, as the system finds them (`gitFoldersOf`). */
function gitFolders(opened: string[]): string[] {
  return [...new Set(opened.flatMap(gitFoldersOf).map(real))]
}

/**
 * The git folders of a folder that the guard opens, as git finds them from there: the `.git` folder of a repository,
 * and the git folder that a worktree shares, from its `.git` file and the `commondir` of its admin folder. The guard
 * keeps these closed and where they are (`pinned`), so what they say stays as the engine made it. Not only from what a
 * git folder has in it, like `HEAD` and `objects`: an agent can move them away for a turn, after which the next guard
 * would no longer see a git folder there, and leave its settings open (the review of 2026-12-11). A folder that has
 * them, like the git folder that the runner opens next to its worktree, counts as well, which only closes more.
 */
function gitFoldersOf(folder: string): string[] {
  const dotGit = join(folder, '.git')
  const kind = kindOf(dotGit)
  const own = existsSync(join(folder, 'HEAD')) && existsSync(join(folder, 'objects')) ? [folder] : []
  if (kind === 'folder') return [dotGit, ...own]
  if (kind === 'file') return [...sharedOf(folder), ...own]
  return own
}

/** The git folder of a worktree: what the `commondir` of the folder that its `.git` file names says, or that folder. */
function sharedOf(worktree: string): string[] {
  const admin = named(join(worktree, '.git'), /^gitdir: (.+)$/m)
  if (admin === null) return []
  return [named(join(admin, 'commondir'), /^(.+)$/m) ?? admin]
}

/** The path that a small file of git names, relative to the folder of the file. `null` when it cannot be read. */
function named(file: string, form: RegExp): string | null {
  const text = readItself(file, { limit: 64 * 1024, follow: true })?.toString('utf8')
  const name = text === undefined ? undefined : form.exec(text)?.[1]?.trim()
  return name ? resolve(dirname(file), name) : null
}

/**
 * The settings and hooks of a git folder and those of its worktrees, with the file in which git has where each worktree
 * is: with another place in it, git would take the worktree of another task for this one. Its `modules` as a whole, also when it is not there
 * yet: git keeps the submodules of the user's own checkout there, at every depth, and makes one there when the user
 * fetches it, also through a link that something in the guard put in its place or in that of one of them (the reviews
 * of 2026-12-11). No task needs it: git keeps the submodules of a worktree in its admin folder, where an agent may still
 * fetch them, and those that are there stay closed (`submodulesOf`).
 */
function settingsOf(git: string): string[] {
  const { gits, unread } = submodulesOf(git)
  return [
    join(git, 'config'),
    join(git, 'hooks'),
    join(git, 'modules'),
    join(git, 'worktrees/*/commondir'),
    join(git, 'worktrees/*/gitdir'),
    join(git, 'worktrees/*/config.worktree'),
    ...unread,
    ...gits.flatMap((module) => [join(module, 'config'), join(module, 'hooks')]),
  ]
}

/** How far `submodulesOf` looks, so that a folder an agent fills never keeps the guard from being made. */
const SUBMODULE_DEPTH = 16
const SUBMODULE_FOLDERS = 4096

/**
 * The git folders of the submodules of the worktrees of a git folder, at every depth: git keeps them in the `modules` of
 * the admin folder of a worktree, by names that may have `/` in them, and those of a submodule in the `modules` of its
 * own git folder. With every folder on the way, which `pinned` keeps where it is, so that nothing in the guard can move
 * one out, change the settings in it and move it back (the review of 2026-12-11). Only what is there: an agent may fetch
 * more in its own worktree. A folder that cannot be read stays closed as a whole, and the guard is still made.
 */
function submodulesOf(git: string): { gits: string[]; folders: string[]; unread: string[] } {
  const found = { gits: [] as string[], folders: [] as string[], unread: [] as string[] }
  const visit = (folder: string, depth: number): void => {
    if (depth > SUBMODULE_DEPTH || found.folders.length >= SUBMODULE_FOLDERS) return
    let entries: Dirent[]
    try {
      entries = readdirSync(folder, { withFileTypes: true })
    } catch {
      found.unread.push(folder)
      return
    }
    found.folders.push(folder)
    // The git folder of a submodule; what else is in it, like its objects, is no business of the guard.
    if (entries.some((entry) => entry.name === 'config' && entry.isFile())) {
      found.gits.push(folder)
      if (entries.some((entry) => entry.name === 'modules' && entry.isDirectory()))
        visit(join(folder, 'modules'), depth + 1)
      return
    }
    for (const entry of entries) if (entry.isDirectory()) visit(join(folder, entry.name), depth + 1)
  }
  for (const top of worktreeAdmins(git).map((folder) => join(folder, 'modules'))) {
    if (kindOf(top, false) === 'folder') visit(top, 0)
  }
  return found
}

/** The admin folders of the worktrees of a git folder. */
function worktreeAdmins(git: string): string[] {
  try {
    return readdirSync(join(git, 'worktrees'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(git, 'worktrees', entry.name))
  } catch {
    return [] // none, or one that cannot be read, whose admin folders `pinned` keeps where they are all the same
  }
}

/**
 * The branch of a task in a git folder, as a writable path of a guard: the one ref of the history of a repository that
 * its task may change and delete (`keptHistory`). From the engine, which made it, never from what the worktree says.
 */
export function ownBranch(git: string, branch: string): string {
  return join(git, 'refs', 'heads', ...branch.split('/'))
}

/** Whether a writable path is a branch in the refs of another writable path, a git folder, like `ownBranch` makes it. */
function isOwnBranch(writable: string[], path: string): boolean {
  return writable.some((other) => other !== path && isInside(join(other, 'refs', 'heads'), path))
}

/**
 * The task's own branches among the writable paths, by their names in the git folders as the guard finds those, like
 * `refs/heads/vecdo/task`. Never as paths that it resolves or opens: a task could put a link on the way in one turn, and
 * the next guard would open what it names. A branch with a link or anything but a folder on its way, or that is no file,
 * is no branch of the task, so that git in the guard cannot change it. The folders on its way are made, without links,
 * as the user's `git gc` removes them when it packs the refs in them.
 */
function ownBranches(writable: string[]): Map<string, string[]> {
  const branches = new Map<string, string[]>()
  for (const path of writable.filter((path) => isOwnBranch(writable, path))) {
    for (const given of writable.filter((other) => other !== path && isInside(join(other, 'refs', 'heads'), path))) {
      const name = relative(given, path).split(sep).join('/')
      for (const git of asFound(given)) {
        if (!clearWay(git, name, 'file')) continue
        branches.set(git, [...(branches.get(git) ?? []), name])
      }
    }
  }
  return branches
}

/**
 * Whether the way to `name` in a git folder has only folders, made where they are missing, and no link: the folders
 * of a ref, or with `last` "file", the ref too, which may be missing. `false` without making anything else when not.
 */
function clearWay(git: string, name: string, last: 'file' | 'folder'): boolean {
  const parts = name.split('/')
  let path = git
  for (const [index, part] of parts.entries()) {
    path = join(path, part)
    const leaf = index === parts.length - 1 && last === 'file'
    const found = lstatSync(path, { throwIfNoEntry: false })
    if (found === undefined) {
      if (leaf) return true
      try {
        mkdirSync(path)
      } catch {
        return false
      }
      continue
    }
    if (leaf ? !found.isFile() : !found.isDirectory()) return false
  }
  return true
}

/** How many entries `refsOf` reads in the refs of a git folder, and how many refs a profile names one by one. */
const REF_ENTRIES = 8192
const NAMED_REFS = 100

/**
 * What git keeps of a merge, rebase, cherry-pick, revert or bisect that the user's own checkout is in, in its git folder
 * as in that of every worktree: that of a task's worktree is in its own admin folder, so these are the user's.
 */
const CHECKOUT_STATE = [
  'ORIG_HEAD',
  'FETCH_HEAD',
  'AUTO_MERGE',
  'REBASE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'MERGE_HEAD',
  'MERGE_MSG',
  'MERGE_MODE',
  'MERGE_AUTOSTASH',
  'MERGE_RR',
  ...['LOG', 'START', 'TERMS', 'NAMES', 'EXPECTED_REV', 'ANCESTORS_OK', 'HEAD', 'FIRST_PARENT', 'RUN'].map(
    (name) => `BISECT_${name}`,
  ),
]
const CHECKOUT_STATE_FOLDERS = ['rebase-merge', 'rebase-apply', 'sequencer']

/** Ways of changing a folder or a file that is there, but not of making one: for the places where git makes new ones. */
const CHANGES = 'file-write-unlink file-write-mode file-write-acl file-write-owner file-write-flags'

/**
 * macOS: the history of the repositories of the open folders, as the owner decided on 2026-12-19. The worktrees of a
 * repository share its git folder, which a task and its checks write: they may add to it, but never take away what was
 * there when the guard was made, nor change it, also not in a way after which the user's own `git gc` would delete it:
 *
 * - objects and packs, also those of Git LFS: new ones may be made, as git does with temporary files that it renames,
 *   but none that is there deleted, renamed or changed. Nor the alternates, the commit-graph or the multi-pack-index, by which git would take
 *   commits for gone that are still there;
 * - refs and their logs: only the task's own branch (`ownBranch`), the remote-tracking branches, which the next fetch
 *   makes again, the stash, which `git stash` itself needs, and the refs made since. Not those of packed-refs, nor
 *   packed-refs itself;
 * - the HEAD, index, shallow and grafts of the repository's own checkout, what git keeps there of a merge, rebase or
 *   bisect that it is in (`CHECKOUT_STATE`), and the admin folders of the other worktrees.
 *
 * Nothing in the git folder is made a link, through which git would read a place outside it. Where the repository's own
 * checkout is open itself, like a folder of an MCP server, its history stays as open as the checkout.
 */
function keptHistory(gits: string[], opened: string[], branches: Map<string, string[]>): string[] {
  return gits
    .filter((git) => !(basename(git) === '.git' && opened.includes(dirname(git))))
    .map((git) => historyRules(git, opened, branches.get(git) ?? []))
}

function historyRules(git: string, opened: string[], own: string[]): string {
  const at = escaped(git)
  const regex = (pattern: string) => `(regex ${JSON.stringify(pattern)})`
  const { loose, names } = refsOf(git)
  // Refs one by one up to NAMED_REFS, in an order that no ref of a task changes. More would make every start slow, and
  // thousands are more than the system takes. What a task changes of the others, the engine puts back after the turn
  // (turn-git.ts).
  const others = names.filter((name) => !own.includes(name) && name !== 'refs/stash' && !isRemote(name))
  const named = inKeptOrder(git, others, loose).slice(0, NAMED_REFS)
  // And the folders on the way to them, made where the user's `git gc` removed them, so that a new ref can still be
  // made beside one only in packed-refs.
  const above = new Set([
    'refs',
    'info',
    'objects/info',
    ...['lfs', 'lfs/objects'].filter((path) => existsSync(join(git, path))),
  ])
  for (const name of named) {
    const parts = name.split('/')
    if (!clearWay(git, parts.slice(0, -1).join('/'), 'folder')) continue
    for (let end = 1; end < parts.length; end++) above.add(parts.slice(0, end).join('/'))
  }
  const admins = ownAdmins(git, opened).map((admin) => ` (require-not (subpath ${JSON.stringify(admin)}))`)
  const fixed = ['HEAD(\\.lock)?', 'index(\\.lock)?', 'shallow(\\.lock)?', 'commondir', 'packed-refs']
  const state = [
    ...CHECKOUT_STATE.map((name) => `${anyCase(name)}(\\.lock)?`),
    ...CHECKOUT_STATE_FOLDERS.map((name) => `${anyCase(name)}(/.*)?`),
  ]
  return [
    // Objects and packs, also those of Git LFS: new ones, but not those that are there, but for the temporary ones of
    // git, like those of a repack and of `update-server-info`, its locks, and the .keep that a fetch makes and removes.
    `(deny file-write-data file-write-unlink (require-all ${regex(`^${at}/(lfs/)?objects(/|$)`)} (require-not ${regex(`^${at}/(lfs/)?objects/([^/]+/)*(tmp_|\\.tmp-|packs_)`)}) (require-not ${regex('\\.(keep|lock)$')})))`,
    `(deny ${WRITES} ${regex(`^${at}/(${[...fixed.map(anyCase), anyCase('info/grafts'), `${anyCase('logs/HEAD')}(\\.lock)?`].join('|')})$`)} ${regex(`^${at}/objects/info/(${['alternates', 'http-alternates', 'commit-graph'].map(anyCase).join('|')})`)} ${regex(`^${at}/objects/pack/${anyCase('multi-pack-index')}`)})`,
    ...inParts(state).map((part) => `(deny ${WRITES} ${regex(`^${at}/(${part})$`)})`),
    `(deny ${WRITES} (require-all ${regex(`^${at}/worktrees/[^/]+/`)}${admins.join('')}))`,
    ...inParts(named.flatMap(spellings).map(anyCase)).map(
      (part) => `(deny ${WRITES} ${regex(`^${at}/(logs/)?(${part})(\\.lock)?$`)})`,
    ),
    // The folders on the way to them, which would take them along: as no link or other folder either, where one is
    // missing. Those of their logs only where they are, so that the log of a new branch can be made beside them.
    ...inParts([...above].flatMap(spellings).map(anyCase)).map(
      (part) => `(deny file-write-create ${CHANGES} ${regex(`^${at}/(${part})$`)})`,
    ),
    ...inParts(
      ['logs', 'logs/refs', ...[...above].filter((path) => path.startsWith('refs/')).map((path) => `logs/${path}`)].map(
        escaped,
      ),
    ).map((part) => `(deny ${CHANGES} ${regex(`^${at}/(${part})$`)})`),
    `(deny file-write-create (require-all (vnode-type SYMLINK) (subpath ${JSON.stringify(git)})))`,
  ].join('\n')
}

const isRemote = (name: string) => name.startsWith('refs/remotes/')

/**
 * Refs in the order in which the guard keeps them by name, which no ref that a task makes can change: the branches that
 * a checkout has first, the user's own and those of the other tasks, which are written while a task works, then the
 * other branches, then the rest, like tags, and of each those that are files, which could be deleted, before those only
 * in packed-refs, which stays itself. The branches that a task makes are its own from the next turn on, and so not here.
 */
function inKeptOrder(git: string, names: string[], loose: Set<string>): string[] {
  const checkedOut = checkedOutIn(git)
  const rank = (name: string) =>
    (checkedOut.has(name) ? 0 : name.startsWith('refs/heads/') ? 2 : 4) + (loose.has(name) ? 0 : 1)
  return [...names].sort((a, b) => rank(a) - rank(b))
}

/** The refs that the checkouts of a git folder have: the user's own checkout and its worktrees, as their HEAD names. */
function checkedOutIn(git: string): Set<string> {
  const headOf = (folder: string) =>
    /^ref: (refs\/\S+)/m.exec(readItself(join(folder, 'HEAD'), { limit: 4096 })?.toString('utf8') ?? '')?.[1] ?? []
  const admins = (() => {
    try {
      return readdirSync(join(git, 'worktrees')).map((name) => join(git, 'worktrees', name))
    } catch {
      return []
    }
  })()
  return new Set([git, ...admins].flatMap(headOf))
}

/**
 * The refs of a git folder but the remote-tracking ones, those that are files and those only in packed-refs, within
 * REF_ENTRIES, so that refs that an agent made in an earlier turn never keep the guard from being made.
 */
function refsOf(git: string): { names: string[]; loose: Set<string> } {
  const loose = new Set<string>()
  const names = new Set<string>()
  let seen = 0
  const visit = (folder: string, name: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const child = `${name}/${entry.name}`
      if (child === 'refs/remotes') continue
      if (++seen > REF_ENTRIES) return
      if (entry.isDirectory()) visit(join(folder, entry.name), child)
      else loose.add(child)
    }
  }
  visit(join(git, 'refs'), 'refs')
  for (const name of loose) names.add(name)
  const packed = join(git, 'packed-refs')
  if (kindOf(packed, false) !== null) {
    const text = readItself(packed, { limit: 16 * 1024 * 1024 })?.toString('utf8')
    for (const line of text?.split('\n') ?? []) {
      const name = /^[0-9a-f]+ (refs\/.+)$/.exec(line.trimEnd())?.[1]
      if (name && !isRemote(name)) names.add(name)
    }
  }
  return { names: [...names], loose }
}

/** The admin folders of the worktrees of `git` that are open. */
function ownAdmins(git: string, opened: string[]): string[] {
  return opened.flatMap((folder) => {
    const admin = adminOf(folder)
    return admin !== null && isInside(join(git, 'worktrees'), real(admin)) ? [real(admin)] : []
  })
}

/**
 * The admin folder of a worktree, as its `.git` file names it, when that one names the worktree too: a task can write a
 * `.git` file in every open folder that has none yet, like in a cache or beside its notes, and name the admin folder of
 * another task in it. In that one nothing but the engine says where its worktree is (`settingsOf`).
 */
function adminOf(folder: string): string | null {
  const admin = named(join(folder, '.git'), /^gitdir: (.+)$/m)
  const back = admin === null ? null : named(join(admin, 'gitdir'), /^(.+)$/m)
  return back !== null && basename(back) === '.git' && samePath(real(dirname(back)), real(folder)) ? admin : null
}

/** A name as a pattern that finds it in every case of its letters, which a folder of macOS does not tell apart. */
const anyCase = (pattern: string) =>
  pattern.replace(/[a-zA-Z]/g, (letter) => `[${letter.toLowerCase()}${letter.toUpperCase()}]`)

/** A name as escaped patterns, in both forms of Unicode, which a folder of macOS does not tell apart either. */
const spellings = (name: string) => [...new Set([name.normalize('NFC'), name.normalize('NFD')])].map(escaped)

/** Patterns joined by `|` in parts that a profile takes: it reads no string longer than about 1000 characters. */
function inParts(patterns: string[]): string[] {
  const parts: string[] = []
  let part: string[] = []
  let length = 0
  for (const pattern of patterns) {
    if (part.length > 0 && length + pattern.length > 700) {
      parts.push(part.join('|'))
      part = []
      length = 0
    }
    part.push(pattern)
    length += pattern.length + 1
  }
  if (part.length > 0) parts.push(part.join('|'))
  return parts
}

/**
 * What is at `path`: a file, a folder, something else, nothing (`null`), or `unknown` when it cannot even be looked
 * at, like a link that leads to itself. Through a link at its end, unless `follow` is false.
 */
function kindOf(path: string, follow = true): 'file' | 'folder' | 'other' | 'unknown' | null {
  try {
    const found = follow ? statSync(path, { throwIfNoEntry: false }) : lstatSync(path, { throwIfNoEntry: false })
    if (!found) return null
    return found.isFile() ? 'file' : found.isDirectory() ? 'folder' : 'other'
  } catch {
    return 'unknown'
  }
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
  'AppData/Roaming/GitHub CLI',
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
 * How programs in the guard of Windows reach the network, which they have none of their own: through `proxy`, the proxy
 * of the engine for what runs for no task, and ssh through the ssh of the guard in `bin` (`guardBin`).
 */
export interface GuardNetwork {
  proxy: string
  bin: string | null
  /** More variables for its programs, like the folders of the caches of a task. */
  more?: Record<string, string>
}

/**
 * Windows 11 24H2 and later, with vecdo-windows.exe and Microsoft Execution Containers (apps/engine/native/windows), as
 * the owner chose on 2026-12-10: every local drive can be read, only the writable folders and caches can be changed, and
 * the settings and hooks of git and the places that start programs stay closed, also in the writable folders. Unlike on
 * macOS, new files cannot be made anywhere else. The policy goes to the helper in a file of `folder`, which it removes.
 * Its programs reach the network only through the proxy of the engine in `network`, and without one not at all.
 */
export function windowsGuard(
  helper: string,
  folder: string,
  home = homedir(),
  network: GuardNetwork | null = null,
): Guard {
  const sealed = { done: false }
  const guard: Guard = windowsGuardThrough(helper, folder, home, network, sealed)
  return guard
}

function windowsGuardThrough(
  helper: string,
  folder: string,
  home: string,
  network: GuardNetwork | null,
  sealed: { done: boolean },
): Guard {
  // It has no filter of Docker, but the secrets of the command's own task are read. What is looked at only is read as
  // everything is; the git there is told of it (`safeTasks`).
  const guard: Guard = (command, writable, more = [], logins = [], looked = [], _docker, readable = []) => {
    // What is there of them, by their long names, like C:\Users\runneradmin and not C:\Users\RUNNER~1, as programs name
    // them. MXC knows no patterns, so a path with *, like ~\.claude.json* of the default login of Claude Code, opens the
    // files that are there.
    // The task's own branch is no path of its own here either: it is open in its git folder, as far as not kept.
    const given = writable.filter((path) => !isOwnBranch(writable, path))
    const open = [...given, tmpdir(), ...WINDOWS_CACHES.map((cache) => join(home, cache))]
      .flatMap(expanded)
      .map(realPath)
    // The data folders of the engine too, which matters only where they are in an open folder, like TEMP: its own folders
    // there are more specific, and stay open.
    const closed = [
      ...[
        ...WINDOWS_AUTORUN.map((path) => join(home, path)),
        ...writable.flatMap(gitSettings),
        ...DATA,
        // But those that cannot be read either (`keepPrivate`), like the secrets of the tasks: here they would be named
        // as folders that can be read, next to the same folders that cannot.
        ...[...CLOSED].filter((place) => !PRIVATE.has(place)),
        ...more,
      ]
        .flatMap(expanded)
        .map(realPath),
      // Also what is not there yet, like the shallow file or a loose ref over one in packed-refs: MXC keeps closed a path
      // that is not there.
      ...windowsHistory(writable).map(realAsFar),
    ]
      // Only what lies in an open folder: the rest of every drive can only be read anyway.
      .filter((path) => open.some((parent) => isInside(parent, path)))
      // And the secrets of its own task, inside a folder that cannot be read, which MXC reads only: the more specific
      // path wins. Only a folder that is there itself, where it should be: never what a link in its place leads to, like
      // the secrets of another task.
      .concat(readable.filter((path) => kindOf(path, false) === 'folder' && isWhereItShouldBe(path)).map(realPath))
    // The key of the engine, the folders of the accounts, of which the open folder of its own account wins, as the more
    // specific path does in MXC, the default logins of the CLIs but the agent's own, and the files with passwords, keys
    // and tokens, as the files that are there of a path with *. A file that is not there yet is named in its folder
    // that is.
    const realEntry = (path: string) => {
      try {
        return realPath(path)
      } catch {
        return join(realPath(dirname(path)), basename(path))
      }
    }
    const secrets = [...WINDOWS_SECRET_READS.map((path) => join(home, path)), ...otherLogins(logins)]
    const own = [...UNREADABLE].flatMap((path) => (path.includes('*') ? expanded(path) : [path]))
    // And the places through which programs of the user take orders (`keepOut`), also those that are not there yet.
    const out = [...OUT].flatMap((path) => (path.includes('*') ? expanded(path) : [path]))
    const unreadable = [...own, ...PRIVATE, ...secrets.flatMap(expanded), ...windowsKeysInAgent(home), ...out]
      .filter((path) => existsSync(dirname(path)))
      .map((path) => (existsSync(path) ? realEntry(path) : join(realPath(dirname(path)), basename(path))))
    // Nothing in a folder that is closed already, unless something between them is open again: Windows opens every place
    // that the policy names, and starts nothing while a program shares one with nobody (0x80070020), as Vecdo itself and
    // the browsers do with their cookies.
    const named = unreadable.filter(
      (path) =>
        !unreadable.some(
          (above) =>
            isInside(above, dirname(path)) &&
            ![...open, ...closed].some((between) => isInside(above, between) && isInside(between, path)),
        ),
    )
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    if (!sealed.done) {
      sealClosed([folder], helper)
      sealed.done = true
    }
    const file = join(folder, `${randomUUID()}.json`)
    // Both tell git in the same variable, so the folders come after the upkeep there, which comes after what the user has.
    const upkeep = withoutUpkeep()
    const told = { ...upkeep, ...safeTasks([...writable, ...looked], upkeep) }
    const environment = { ...told, ...(network ? networkEnvironment(network, helper) : {}) }
    const path = network?.bin ? [network.bin] : []
    const policy = { writable: open, closed, unreadable: named, environment, path }
    writeFileSync(file, JSON.stringify(policy), { mode: 0o600 })
    return [helper, 'run', '--guard', file, '--', ...command]
  }
  if (network) {
    guard.through = (proxy) => windowsGuardThrough(helper, folder, home, { ...network, proxy }, sealed)
    guard.caching = (task) => {
      const caches = cachesOf(join(dirname(folder), 'caches'), task)
      if (!caches) return guard
      const own = windowsGuardThrough(helper, folder, home, { ...network, more: cachesIn(caches) }, sealed)
      return (command, writable, ...rest) => own(command, [...writable, caches], ...rest)
    }
  }
  return guard
}

/**
 * What tells git in the guard of Windows that the folders of the task are the user's own (`safe.directory`). Where Vecdo
 * runs as an administrator, like without UAC, what it makes belongs to the group of the administrators. git takes that
 * for its user's own, but in the guard nobody is in that group, and git refused every command in the folder of the task
 * ("detected dubious ownership").
 *
 * Never `*` alone, nor any folder but those of tasks among `folders`: everywhere else git asks whose a folder is as before, so
 * the settings of a repository of someone else start no program. The engine's own git, outside the guard, gets none of
 * this: it still refuses a project that belongs to someone else, before a task of it can begin.
 *
 * In the variable of `git -c`, which every git reads, after what `env` has in it: what the user has (`withLongPaths`),
 * and that git does no upkeep there (`withoutUpkeep`). Nothing where no folder is one of a task.
 */
export function safeTasks(folders: string[], env: NodeJS.ProcessEnv): Record<string, string> {
  const tasks = [...new Set(folders.filter(isTaskFolder).map(realPath))]
  if (tasks.length === 0) return {}
  // Each with what is in it, like a repository that the agent makes there, which git takes since 2.46. As git names a
  // folder on Windows, and in the quotes of a shell, which git takes off.
  const quoted = tasks
    .map((path) => path.split(sep).join('/').replaceAll("'", "'\\''"))
    .flatMap((path) => [`'safe.directory=${path}'`, `'safe.directory=${path}/*'`])
  return { GIT_CONFIG_PARAMETERS: [variable(env, 'GIT_CONFIG_PARAMETERS'), ...quoted].filter(Boolean).join(' ') }
}

/**
 * Whether the engine made this folder for a task: a worktree among those of the tasks in its data folder, with no link on
 * the way, of which the admin folder in the git folder of the project says that it is there. A `.git` file that something
 * in the guard made or changed, so that it names the git folder of someone else, makes no such folder, nor does one in
 * another folder that an agent writes there, like that of its account, which other tasks have too, or of its caches.
 */
function isTaskFolder(folder: string): boolean {
  try {
    const data = dataFolderOf(folder)
    if (data === null || !isInside(join(data, 'workspaces'), folder) || !isWhereItShouldBe(folder)) return false
    const admin = named(join(folder, '.git'), /^gitdir: (.+)$/m)
    const back = admin === null ? null : named(join(admin, 'gitdir'), /^(.+)$/m)
    return back !== null && basename(back) === '.git' && samePath(real(dirname(back)), real(folder))
  } catch {
    return false // gone, or nothing that can be looked at
  }
}

/** Where the programs of this computer itself are, which the proxy of Vecdo leaves to the programs. */
const HERE = 'localhost,127.0.0.1,::1'

/**
 * The variables with which programs in the guard of Windows reach the network through the proxy of the engine: those
 * that most programs read, HTTPS_PROXY and the like, those of Node.js, yarn and Java, which read no other, and for git
 * the ssh of the guard, which the guard puts first on PATH as well. It runs the user's own ssh command for git, with
 * the proxy added.
 */
export function networkEnvironment(
  { proxy, bin, more = {} }: GuardNetwork,
  helper: string,
  env = process.env,
): Record<string, string> {
  const url = `http://${proxy}`
  const [host = '', port = ''] = proxy.split(':')
  const java = [
    ...[
      `-Dhttp.proxyHost=${host}`,
      `-Dhttp.proxyPort=${port}`,
      `-Dhttps.proxyHost=${host}`,
      `-Dhttps.proxyPort=${port}`,
    ],
    '-Dhttp.nonProxyHosts=localhost|127.*|[::1]',
  ]
  const variables: Record<string, string> = {
    ...more,
    ...{ HTTPS_PROXY: url, HTTP_PROXY: url, NO_PROXY: HERE },
    // The tools of Git for Windows, like its curl, look only for these.
    ...{ https_proxy: url, http_proxy: url, no_proxy: HERE },
    ...{ ALL_PROXY: '', all_proxy: '' },
    ...{ NODE_USE_ENV_PROXY: '1', YARN_HTTPS_PROXY: url, YARN_HTTP_PROXY: url },
    JAVA_TOOL_OPTIONS: [variable(env, 'JAVA_TOOL_OPTIONS'), ...java].filter(Boolean).join(' '),
    ...{ VECDO_PROXY: proxy, VECDO_HELPER: helper },
  }
  if (!bin) return variables
  // Windows' own curl asks the servers of the certificates whether one was revoked, which it cannot reach in the guard:
  // the settings of curl in `bin` let it go on then. Not where the user has settings of their own, which curl reads
  // instead.
  if (!hasCurlSettings(env)) variables.CURL_HOME = bin
  // git over ssh: the ssh of the guard, which runs the user's own ssh for git (VECDO_SSH) with the proxy. git starts it
  // by itself, never through sh, which does not start in the guard before Git for Windows 2.98: by GIT_SSH_COMMAND,
  // which goes before core.sshCommand of all settings, where its path has nothing for which git would take sh, else by
  // GIT_SSH, which core.sshCommand goes before. Another program of the user's, like plink, knows no ProxyCommand: that
  // one stays as it is.
  const theirs = gitSshCommand(env)
  if (theirs && !isOpenSsh(theirs)) return variables
  if (theirs) variables.VECDO_SSH = theirs
  const ssh = join(longPath(bin), 'ssh.exe')
  const direct = ssh.replaceAll('\\', '/')
  if (!SHELL_LETTERS.test(direct)) variables.GIT_SSH_COMMAND = direct
  else Object.assign(variables, { GIT_SSH: ssh, GIT_SSH_COMMAND: '' })
  return variables
}

/** What makes git run an ssh command through sh, as `prepare_shell_cmd` of git looks at it. */
const SHELL_LETTERS = /[|&;<>()$`\\"' \t\n*?[#~=%]/

/** A folder by its long names, like C:\Users\runneradmin and not C:\Users\RUNNER~1, whose ~ git would take sh for. */
function longPath(folder: string): string {
  try {
    return realPath(folder)
  } catch {
    return folder
  }
}

/** Whether an ssh command for git starts an ssh of OpenSSH, by the name of its program, which takes a ProxyCommand. */
function isOpenSsh(command: string): boolean {
  const first = /^\s*(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(command)
  return /(^|[\\/])ssh(\.exe)?$/i.test(first?.[1] ?? first?.[2] ?? first?.[3] ?? '')
}

/** Whether the user has settings of their own for curl, in a folder where curl on Windows looks for them. */
function hasCurlSettings(env: NodeJS.ProcessEnv): boolean {
  return ['CURL_HOME', 'XDG_CONFIG_HOME', 'HOME', 'USERPROFILE', 'APPDATA']
    .map((name) => variable(env, name))
    .filter(Boolean)
    .some((folder) => ['.curlrc', '_curlrc'].some((name) => existsSync(join(folder, name))))
}

/** A variable of the environment, whatever its letters, as on Windows. */
function variable(env: NodeJS.ProcessEnv, name: string): string {
  const key = Object.keys(env).find((key) => key.toUpperCase() === name)
  return key ? (env[key] ?? '') : ''
}

let gitSsh: { at: number; from: string; command: string | null } | null = null

/**
 * The user's own ssh command for git, as git takes it: GIT_SSH_COMMAND, else core.sshCommand of the settings of git
 * that are not those of one repository, else the program of GIT_SSH, in quotes where it has spaces. `null` for none.
 * Asked again after a minute, or at once for other settings.
 */
function gitSshCommand(env: NodeJS.ProcessEnv): string | null {
  const command = variable(env, 'GIT_SSH_COMMAND')
  if (command) return command
  const from = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'HOME', 'USERPROFILE']
    .map((name) => variable(env, name))
    .join('|')
  if (!gitSsh || gitSsh.from !== from || Date.now() - gitSsh.at > 60_000) {
    gitSsh = { at: Date.now(), from, command: configuredSshCommand(env) }
  }
  if (gitSsh.command) return gitSsh.command
  const program = variable(env, 'GIT_SSH')
  return program && /\s/.test(program) ? `"${program}"` : program || null
}

/** core.sshCommand of the settings of git of the system and the user, with what they include. */
function configuredSshCommand(env: NodeJS.ProcessEnv): string | null {
  try {
    // By its whole path, never one that an agent put first on PATH (platform.ts), and in a folder of no repository.
    const setting = execFileSync(gitProgram(), ['config', '--get', 'core.sshCommand'], {
      encoding: 'utf8',
      timeout: 3_000,
      cwd: tmpdir(),
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    return setting.trim() || null
  } catch {
    return null // not set, or no git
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
    // Only in folders: a * also names the files beside them, like Last Version of Edge beside the profiles of a browser,
    // or the .git file of a worktree for the temporary files of pnpm in `*/_tmp_*`, which are no folder to look into.
    found = found.flatMap((parent) =>
      (isFolder(parent) ? readdirSync(parent) : [])
        .filter((entry) => pattern.test(entry))
        .map((entry) => join(parent, entry)),
    )
  }
  return found.filter((place) => existsSync(place))
}

const literally = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * How many loose objects and refs of a git folder the guard of Windows keeps, the first of them, refs in the order of
 * `inKeptOrder`: a long policy slows every start.
 */
const WINDOWS_LOOSE_OBJECTS = 2048
const WINDOWS_REFS = 1024

/** A path by the long names of the folders of it that are there, for a file that is not there yet. */
function realAsFar(path: string): string {
  try {
    return realPath(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(realAsFar(parent), basename(path))
  }
}

/**
 * Windows: what `keptHistory` keeps on macOS, as far as MXC can, which only knows paths that may be read and not
 * changed: the objects and packs that are there when the guard is made, also those of Git LFS, the refs but the task's
 * own branch, the stash and the remote-tracking branches, with their logs, also as a loose ref over one in packed-refs,
 * packed-refs, the HEAD, index, shallow, grafts and `CHECKOUT_STATE` of the repository's own checkout, the alternates,
 * commit-graph and the like in `objects/info`, and the admin folders of the other worktrees. New objects, refs and packs
 * can still be made.
 */
function windowsHistory(writable: string[]): string[] {
  const same = (a: string, b: string) => isInside(a, b) && isInside(b, a)
  const gits = [...new Set(writable.flatMap(gitFoldersOf))]
  const branches = writable.filter((path) => gits.some((git) => isInside(join(git, 'refs', 'heads'), path)))
  const found = (path: string) => {
    try {
      return realPath(path)
    } catch {
      return path
    }
  }
  const admins = writable.flatMap((folder) => {
    const admin = adminOf(folder)
    return admin === null ? [] : [found(admin)]
  })
  const entries = (folder: string) => {
    try {
      return readdirSync(folder, { withFileTypes: true })
    } catch {
      return []
    }
  }
  return gits
    .filter((git) => !(basename(git) === '.git' && writable.some((path) => same(path, dirname(git)))))
    .flatMap((git) => {
      const own = branches
        .filter((path) => isInside(join(git, 'refs', 'heads'), path))
        .map((path) => relative(git, path).split(sep).join('/').toLowerCase())
      const { names, loose: files } = refsOf(git)
      const others = names.filter(
        (name) => !own.includes(name.toLowerCase()) && name !== 'refs/stash' && !isRemote(name),
      )
      const kept = inKeptOrder(git, others, files).slice(0, WINDOWS_REFS)
      const loose = entries(join(git, 'objects'))
        .filter((entry) => entry.isDirectory() && /^[0-9a-f]{2}$/.test(entry.name))
        .flatMap((entry) =>
          entries(join(git, 'objects', entry.name))
            .filter((object) => object.isFile() && /^[0-9a-f]+$/.test(object.name))
            .map((object) => join(git, 'objects', entry.name, object.name)),
        )
        .slice(0, WINDOWS_LOOSE_OBJECTS)
      // Those of Git LFS, in lfs/objects/<2>/<2>/<name>.
      const large = entries(join(git, 'lfs', 'objects'))
        .filter((entry) => entry.isDirectory())
        .flatMap((first) =>
          entries(join(git, 'lfs', 'objects', first.name))
            .filter((entry) => entry.isDirectory())
            .flatMap((second) =>
              entries(join(git, 'lfs', 'objects', first.name, second.name))
                .filter((object) => object.isFile())
                .map((object) => join(git, 'lfs', 'objects', first.name, second.name, object.name)),
            ),
        )
        .slice(0, WINDOWS_LOOSE_OBJECTS)
      return [
        ...[
          'HEAD',
          'index',
          'shallow',
          'commondir',
          'packed-refs',
          'info',
          join('logs', 'HEAD'),
          join('objects', 'info'),
          ...CHECKOUT_STATE,
          ...CHECKOUT_STATE_FOLDERS,
        ].map((name) => join(git, name)),
        ...entries(join(git, 'objects', 'pack'))
          .filter(({ name }) => !/^(tmp_|\.tmp-)|\.keep$/.test(name))
          .map(({ name }) => join(git, 'objects', 'pack', name)),
        ...loose,
        ...large,
        ...entries(join(git, 'worktrees'))
          .map(({ name }) => join(git, 'worktrees', name))
          .filter((admin) => !admins.some((own) => same(own, found(admin)))),
        ...kept.flatMap((name) => [join(git, ...name.split('/')), join(git, 'logs', ...name.split('/'))]),
      ]
    })
}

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
        ? 'This Windows has no data guard, which Windows 11 24H2 with the update of October 2026 has. Update Windows to get it, or turn on Full access in the settings of the project: its agents then work without a guard, as in your own terminal.'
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
  // With every way of writing named (WRITES), so that in a data folder in /tmp a command can neither change engine.json
  // nor move it into its own folder, where it reads it.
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
 * Where a real path is beside the data folders of the engine: `in` one, or `above` what is in one, as such a folder is
 * itself. In any capitals, which a disk of macOS does not tell apart.
 */
export function besideData(path: string): 'in' | 'above' | null {
  const at = inAnyCapitals(path)
  const folders = [...DATA].flatMap((folder) => [folder, real(folder)]).map(inAnyCapitals)
  if (folders.some((folder) => isInside(at, folder))) return 'above'
  return folders.some((folder) => isInside(folder, at)) ? 'in' : null
}

/**
 * The start of a git command that the engine runs itself, outside the guard, in `cwd`: `engineGit`, and in a data
 * folder of the engine only in a folder of its own, with no link on the way, nor in the place of the admin folder of a
 * worktree. Through a link that something in the guard put there, git would take the settings of a repository of the
 * agent, like a filter, and start its program outside the guard (the reviews of 2026-12-10).
 */
export function unguardedGit(cwd: string): string[] {
  if (!isWhereItShouldBe(cwd)) throw new Error(`${cwd} is not where it should be, so Vecdo does not run git there`)
  return [...engineGit(cwd), '-C', cwd]
}

/**
 * Whether the engine may take `folder` as it is: in a data folder of the engine, only a folder with no link on the way,
 * nor in the place of the admin folder of a worktree, which something in the guard could have put there; elsewhere
 * always, where links are the user's.
 */
export function isWhereItShouldBe(folder: string): boolean {
  const data = dataFolderOf(folder)
  return data === null || (wayIsClear(folder, data) && adminIsOwn(folder))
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

// The minimum guard. A section of its own, apart from the rules above, which other changes touch too.

/**
 * A program that macOS starts with rights of its own, which it refuses in every sandbox, and that agents use all the
 * time: it starts outside this one. It reads no file that it is told, and shows of the processes of the user what every
 * program of the user can ask the system itself.
 */
const WITH_OWN_RIGHTS = ['/bin/ps']

/** Where the app of Vecdo keeps its own data on macOS, like its settings and what Chromium keeps to start faster. */
const APP_DATA = 'Library/Application Support/Vecdo*'

/**
 * The folders with the programs of Vecdo itself, which the engine and the app run outside every guard: nothing in the
 * minimum guard changes or makes anything in them. The data guard changes nothing outside its open folders anyway. The
 * engine names them when it starts (`keepPrograms`).
 */
const PROGRAMS = new Set<string>()

/** Keeps everything in the minimum guard from changing or making anything in these folders, from now on. */
export function keepPrograms(...folders: string[]): void {
  for (const folder of folders) PROGRAMS.add(folder)
}

/**
 * Where the programs of Vecdo itself are: the app with its Node.js, or the folder of the source that a developer runs
 * it from, and the folder of the Node.js that runs this.
 */
export function ownPrograms(): string[] {
  const engine = dirname(dirname(fileURLToPath(import.meta.url)))
  let root = engine
  for (let up = engine; up !== dirname(up); up = dirname(up)) {
    if (up.endsWith('.app')) root = up
    else if (root === engine && existsSync(join(up, 'pnpm-workspace.yaml'))) root = up
  }
  return [root, dirname(process.execPath)]
}

/**
 * The rules of a profile for the git folders that the minimum guard does not open, known by their names like in
 * `gitElsewhere`: the engine runs git in the folders of the user's projects outside every guard, and so does the user,
 * and git starts what their settings and hooks name, like the program of `core.sshCommand` at the next fetch. So these
 * stay as they are, and no `.git` is made, moved or removed, which would put another git folder in the place of one:
 * a commit, a fetch or a checkout elsewhere still works, a clone or a new worktree only in the open folders.
 *
 * But what a branch or a tag is called, like `refs/heads/config`.
 */
function gitsElsewhere(): string {
  const regex = (pattern: string) => `(regex ${JSON.stringify(pattern)})`
  const settings = [
    `${IN_GIT}/config(\\.worktree)?$`,
    `${IN_GIT}/hooks(/|$)`,
    `${IN_GIT}/worktrees/[^/]+/(commondir|gitdir|config\\.worktree)$`,
    `${IN_GIT}/modules/(.*/)?(config(\\.worktree)?|hooks(/.*)?)$`,
  ]
  const names = regex(`${IN_GIT}/(.*/)?(refs/(heads|remotes|tags)|logs/refs)/`)
  return [
    `(deny ${WRITES} (require-all (require-any ${settings.map(regex).join(' ')}) (require-not ${names})))`,
    `(deny file-write-unlink file-write-create ${regex(`${IN_GIT}$`)})`,
  ].join('\n')
}

/**
 * The rules of a profile that keep Vecdo's own files, those of `keepUnreadable` and the logins of others, as they are
 * and where they are: none is changed, removed or made, and none moved to where another name would read it, nor a
 * folder above one, up to the top. A plain rename takes a file out of a rule that only closes reading, as measured on
 * 2026-12-19, so the data guard, which lets nothing move, needs none of this.
 */
function ownFilesKept(logins: string[]): string {
  const files = [...new Set([...UNREADABLE, ...otherLogins(logins)].flatMap((path) => [path, real(path)]))]
  if (files.length === 0) return ''
  const above = new Set<string>()
  for (const file of files) for (let up = dirname(file); up !== dirname(up); up = dirname(up)) above.add(up)
  return [
    `(deny ${WRITES} ${files.map(filter).join(' ')})`,
    `(deny file-write-unlink ${[...above].map(exactly).join(' ')})`,
  ].join('\n')
}

/**
 * Throws when one of Vecdo's own files has another name on this computer, a hard link that something outside every
 * guard made before: through it the file is read whatever the guard closes, as measured on 2026-12-19. The engine
 * writes `engine.json` as a new file at every start, so this is about what stays, like the database.
 */
function notLinked(): void {
  for (const path of UNREADABLE) {
    if (path.includes('*')) continue
    let found: ReturnType<typeof lstatSync>
    try {
      found = lstatSync(path, { throwIfNoEntry: false })
    } catch {
      continue // it cannot even be looked at
    }
    if (found?.isFile() && found.nlink > 1) {
      throw new Error(
        `${path} has another name on this computer, a hard link, through which it is read outside the data guard. Nothing runs in the minimum guard until that name is removed.`,
      )
    }
  }
}

/**
 * What the minimum guard throws on a computer that cannot make it. Never `NoGuard`, which says that a computer has no
 * guard at all and so runs agents as the user: what should run in the minimum guard never runs without one.
 */
export class NoMinimumGuard extends Error {}

/** Whether this computer can make the minimum guard, see `minimumGuard`. */
export const hasMinimumGuard = (): boolean => process.platform === 'darwin'

/**
 * The minimum guard, as the owner decided on 2026-12-19: for what Vecdo Bot lets run outside the data guard, and for
 * the agents and checks of a task that it leads in a project with Full access. The rest of the computer is open as in
 * the user's own terminal, so a build, an install in the project or a commit in another repository works: files are
 * made, changed, moved and removed everywhere. But:
 *
 * - Vecdo's own files cannot be read, changed, moved or linked by any name: `engine.json`, the database and what else
 *   `keepUnreadable` names, the folders of the other accounts, the secrets of the other tasks and the logs of the turns
 *   (`keepPrivate`) and the default logins of the other CLIs (`keepLogins`). Nor is anything written in the data folder
 *   but the command's own folders there (`keepData`): also not in the secrets of its own task, which it reads.
 * - Nothing is made or changed that starts a program later outside a guard, as far as the data guard knows such places:
 *   those of AUTORUN, the folders of PATH, the settings of the CLIs (`keepClosed`), the settings and hooks of git, the
 *   programs of Vecdo itself (`keepPrograms`) and the data of its app, and the settings of the container engines, whose
 *   plugins the engine's own docker would run.
 * - The container engines stay closed, because a container reads those files through a mount, and the system is not
 *   asked to run something outside the guard (`ASKED_OUTSIDE`), which would read them as the user: an app through
 *   LaunchServices, an Apple event to one, a job of launchd or a login item. Nor does anything reach the places
 *   through which programs of the user take orders, as far as the data guard knows them (`keepOut`).
 *   Nor is the memory of another process looked into, where the engine has its key, so no debugger attaches in it.
 * - Nor does it reach another program of the user through its socket or its named pipe, like a tmux, a screen, an
 *   editor or a daemon that runs, which would read those files for it: as in the data guard, it connects, listens and
 *   writes to a pipe only in the folders of the task and its own temporary folder (`socketsByPlace`, `ownTemporary`),
 *   with the sockets of the system, the databases in /tmp and the agents of keys as there. And it moves or removes no
 *   folder but in the folders of the task, the caches and the temporary folders (`reachKept`), so that no folder of
 *   another program comes into a place of its own. So a server on a socket elsewhere does not start in it, and a
 *   folder of a build in another project is not removed.
 * - Nor does it reach the services of the Simulator and of Shortcuts, as in the data guard (`SERVICES_OUTSIDE`): a
 *   program of a simulator and a shortcut run outside every guard, as the user.
 *
 * A program that brings a sandbox of its own, like Chrome, Electron or `swift build`, does not start in it, as in the
 * data guard, and neither does one that macOS starts with rights of its own, like sudo. What it cannot close: a file of
 * another project that the user runs later themselves, like a script, a program of the user that takes orders on a
 * port of this computer, which is no place, or through another service of the system, a socket or pipe in a cache or
 * in a folder of the temporary folders that `socketsKept` does not know, and a file descriptor that was open before.
 * So an answer as the user needs more than the key in `engine.json` (`devices.ts`).
 *
 * Only macOS can make it for now. Bubblewrap on Linux hides a file only until the engine writes it again, when a
 * process that still runs reads the new one, and closes a place that is not there by making it on the disk (measured
 * on 2026-12-19); Linux has no data guard either. On Windows nothing is measured yet. There it throws
 * `NoMinimumGuard`, and what would run in it does not run.
 */
export const minimumGuard: Guard = (command, writable, more = [], logins = [], _looked, _docker, readable = []) => {
  if (!hasMinimumGuard()) {
    throw new NoMinimumGuard(
      "This computer cannot keep Vecdo's own files closed outside the data guard, which only macOS can for now. So nothing runs outside the data guard here unless the user allows it themselves.",
    )
  }
  notLinked()
  const home = homedir()
  makeHomeFolders(home)
  // The open folders as in the data guard (`macGuard`): here they only say which folders in the data folder are the
  // command's own, which account is its own, and where a new git folder may be made. Not the task's own branches, which
  // are open in their git folder: as paths of their own, `pinned` would keep git from moving them at a commit, and a
  // link that the task put in the place of one would open what it names, like the hooks of another repository.
  const caches = CACHES.map((cache) => join(home, cache))
  const given = writable.filter((path) => !isOwnBranch(writable, path))
  const own = given.flatMap((path) => asFound(path))
  const opened = [...own, ...caches.flatMap((path) => asFound(path, home))]
  const open = [...opened, ...[tmpdir(), '/tmp', '/var/tmp', '/dev'].map(real)]
  const gits = gitFolders(opened)
  // Its own places for sockets, as in the data guard: the folders of the task and a temporary folder of its own.
  const temporary = temporaryOf(writable)
  const sockets = [...own, ...(temporary === null ? [] : [temporary.real])]
  // Not where the command works on Vecdo itself, in the folder that the engine runs from, as a developer may: then its
  // task is to change that code.
  const programs = [...PROGRAMS].filter((folder) => !opened.some((path) => isInside(folder, path)))
  const engines = containerEngines(home)
  const places = [...CLOSED, ...more, ...programs, ...engines.sockets, join(home, APP_DATA)]
  const closed = [
    ...AUTORUN.map((path) => join(home, path)),
    ...SYSTEM_AUTORUN,
    ...opened.flatMap(worktreeFiles),
    ...gits.flatMap(settingsOf),
    ...places,
  ]
  const profile = [
    '(version 1)',
    '(allow default)',
    `(allow process-exec (with no-sandbox) ${WITH_OWN_RIGHTS.map((path) => `(literal ${JSON.stringify(path)})`).join(' ')})`,
    // Nothing asks the system to run something outside the guard, which would read what it closes, as in the data
    // guard: an app through LaunchServices, like with `open`, an Apple event to one that runs, a job of launchd or a
    // login item (measured on 2026-12-19).
    ASKED_OUTSIDE,
    // Nor does it reach another program of the user through its socket, as in the data guard (`socketsByPlace`): one
    // that takes orders there, like tmux, an editor or a daemon, would read for the command, outside the guard.
    socketsByPlace(sockets, home),
    // Nor is the memory of another process looked into, like that of the engine, where its key is: the tools of
    // macOS for that, like leaks and vmmap, get it of a process of the user also from a sandbox (measured on 2026-12-19).
    '(deny mach-priv-task-port)',
    // The git folders of the user elsewhere, before the open folders, in which a new one may be made.
    gitsElsewhere(),
    `(allow ${WRITES} ${open.map(filter).join(' ')})`,
    // From here on as in the data guard, in the same order, so that each rule wins over the open folders as it does there.
    closedData(opened),
    pinned(open, gits),
    XCRUN_CACHE,
    // Nor a socket of another app taken away, nor the folder of an app with its sockets, in the temporary folders.
    socketsKept(sockets, engines.sockets),
    // Nor its named pipe, nor a folder elsewhere moved into a place of the command's own, with what is in it.
    reachKept(sockets, open),
    `(deny ${WRITES} ${closed.map(real).map(filter).join(' ')})`,
    aboveAutorun(home),
    aboveClosed([...CLOSED, ...more, ...programs], open, home),
    closedPrograms(),
    closedEngines(engines),
    unreadable(),
    ownFilesKept(logins),
    // The cookies of the app's own browser, with the sign-ins of the user: the other secrets of tools stay open, as in
    // the user's own terminal, where reading them is asked in commands.
    `(deny file-read* (regex ${JSON.stringify(`^${escaped(real(home))}/Library/Application Support/Vecdo[^/]*/(.*/)?${CHROMIUM_STORES}`)}))`,
    closedLogins(logins),
    // Nor the folders of the other accounts and the secrets of other tasks, as in the data guard.
    privateFolders([...open, ...readable.flatMap((path) => asFound(path))]),
    // The places through which programs of the user take orders, as in the data guard: such a program would read for
    // the command, outside the guard. Last, so that no open folder lets anything through.
    keptOut(),
  ]
    .filter((rule) => rule !== '')
    .join('\n')
  return ['/usr/bin/sandbox-exec', '-p', profile, ...withTemporary(command, temporary?.named ?? null)]
}

/**
 * The guard for what runs in a project with Full access: none, as in the user's own terminal, but the minimum guard
 * where Vecdo Bot decides in the user's place (`led`), which never lets anything run without a guard.
 */
export function fullAccessGuard(led: boolean): Guard {
  return led ? minimumGuard : (command) => command
}
