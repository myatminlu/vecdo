import { accessSync, constants, existsSync, readlinkSync, realpathSync, symlinkSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep, win32 } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { RequestError } from '@vecdo/protocol'
import { type ChildProcess, execFileSync, spawn } from './processes.ts'
import { askJobToStop, isAppExecutionAlias, JOB_STOP_MS, SHELL_OPTIONS } from './windows-helper.ts'

// What differs between the systems the engine runs on, in one place, so that the rest of the engine reads the same on
// macOS, Linux and Windows.

export const isWindows = process.platform === 'win32'

/**
 * The path with its links resolved, as the system names it. On Windows also with the long names of folders, like
 * `C:\Users\runneradmin` for `C:\Users\RUNNER~1`, and with the capitals it has on the disk, the way git names them.
 */
export function realPath(path: string): string {
  return isWindows ? realpathSync.native(path) : realpathSync(path)
}

/**
 * The same path, as the file system of this computer sees it: Windows does not tell capitals from small letters, and
 * writes the drive letter either way.
 */
export function samePath(a: string, b: string): boolean {
  return isWindows ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : a === b
}

/** The one of some folders that is the same as `path`, in the letters that it has there. */
export const sameIn = (folders: readonly string[], path: string): string | undefined =>
  folders.find((folder) => samePath(folder, resolve(path)))

/** Whether `path` is `folder` or lies in it, as the file system of this computer compares names. */
export function isInside(folder: string, path: string): boolean {
  const [inFolder, inPath] = isWindows ? [folder.toLowerCase(), path.toLowerCase()] : [folder, path]
  const parent = inFolder.endsWith(sep) ? inFolder : `${inFolder}${sep}`
  return inPath === inFolder || inPath.startsWith(parent)
}

/** A path of Git Bash on Windows with its drive as a folder, like /c/work, as Windows names it, like C:/work. */
export const withDrive = (path: string): string =>
  isWindows ? path.replace(/^\/([a-z])(?:\/|$)/i, (_, drive: string) => `${drive.toUpperCase()}:/`) : path

/** A path to compare where a disk may not tell capitals and the forms of a letter apart, like those of macOS. */
export const inAnyCapitals = (path: string): string => path.normalize('NFC').toLowerCase()

/** How much room the user has on the disk of `folder`, in bytes, `null` when the system does not say. */
export async function freeOn(folder: string): Promise<number | null> {
  const space = await statfs(folder).catch(() => null)
  return space ? space.bavail * space.bsize : null
}

/**
 * A link to a folder. On Windows a junction, which needs neither the rights of an administrator nor the developer mode
 * that a symbolic link needs there.
 */
export function linkFolder(target: string, path: string): void {
  if (isWindows) symlinkSync(resolve(target), path, 'junction')
  else symlinkSync(target, path)
}

/** Where a link made by `linkFolder` points, written as it was made. */
export function linkTargetOf(path: string): string {
  const target = readlinkSync(path)
  // Windows gives the target of a junction with the prefix of its long paths.
  return isWindows ? target.replace(/^\\\\\?\\/, '').replace(/\\$/, '') : target
}

/**
 * The whole path of a program in a folder of `PATH`, `null` when none has it. `usable`: whether a program found can be
 * taken, or else the next folder is looked at.
 */
export function findOnPath(
  name: string,
  usable: (file: string) => boolean = () => true,
  folders = (process.env.PATH ?? '').split(delimiter),
): string | null {
  for (const folder of folders) {
    if (!folder) continue
    const file = join(folder, name)
    try {
      accessSync(file, constants.X_OK)
      if (usable(file)) return file
    } catch {}
  }
  return null
}

/**
 * GIT_CONFIG_PARAMETERS, the variable of `git -c`, with which git takes paths of more than 260 characters on Windows
 * (`core.longpaths`), after what the user has in it. The folder of a task is deeper than their own checkout, so a
 * repository that works there could not be checked out here at all ("Filename too long"), and no task began.
 */
export const withLongPaths = (own = process.env.GIT_CONFIG_PARAMETERS) =>
  own?.includes('core.longpaths') ? own : [own, "'core.longpaths=true'"].filter(Boolean).join(' ')

/** What `cmd.exe` reads itself in the line with which it starts a .cmd, also between quotes. */
const READ_BY_CMD = /[&|<>^"%!\r\n]/

/**
 * The command of a program as the helper can start it on Windows, where only an .exe starts by its name: what npm
 * installs is a .cmd there, npx itself too, and a server that every guide starts with "npx" never ran. npm and npx are
 * started as their own .cmd does it, by Node.js, so that every argument stays as it is, like an address with a "&". Any
 * other .cmd runs in `cmd.exe`, which would read some characters itself, so a command with one of those is refused.
 * What is not found stays as it is, and Windows says so. `path`: the folders to look in, as in `PATH`.
 */
export function startable(command: string[], path = process.env.PATH ?? ''): string[] {
  const [name = '', ...args] = command
  const named = /[\\/]/.test(name)
  if (named && !isAbsolute(name)) return command
  const find = (file: string) =>
    named ? (existsSync(file) ? file : null) : findOnPath(file, startsInHelper, path.split(delimiter))
  const ending = /\.(exe|com|cmd|bat)$/i.exec(name)?.[1]?.toLowerCase()
  const program = ending ? null : find(`${name}.exe`)
  if (program) return [program, ...args]
  const batch =
    ending === 'cmd' || ending === 'bat' ? find(name) : ending ? null : (find(`${name}.cmd`) ?? find(`${name}.bat`))
  if (!batch) return command
  const tool = /^(npm|npx)\.cmd$/i.exec(basename(batch))?.[1]?.toLowerCase()
  const script = join(dirname(batch), 'node_modules', 'npm', 'bin', `${tool}-cli.js`)
  if (tool && existsSync(script)) {
    const beside = join(dirname(batch), 'node.exe')
    const node = existsSync(beside) ? beside : findOnPath('node.exe', startsInHelper, path.split(delimiter))
    if (node) return [node, script, ...args]
  }
  if ([batch, ...args].some((part) => READ_BY_CMD.test(part)))
    throw new RequestError(
      'invalid',
      `Windows cannot start ${name} with these arguments: it is a .cmd file, for which cmd.exe reads & | < > ^ " % and ! itself. Start its program directly instead, like "node" with the path of its script.`,
    )
  // With "call", as cmd.exe takes the quotes of a path away that comes first in its line.
  return [systemProgram('cmd.exe'), '/d', '/c', 'call', batch, ...args]
}

/**
 * Whether a program can be started by the helper, in the data guard or in a job (`jobbed`): not an App Execution Alias
 * of the Microsoft Store, like the pwsh.exe of PowerShell from the Store, which fails there with Windows error 1920.
 */
export const startsInHelper = (file: string): boolean => !isAppExecutionAlias(file)

/**
 * The folders where the CLIs of the agents are looked for after PATH (`findCli`), because an app started from the Dock
 * has a short PATH. The guard closes them like those of PATH (`closedPrograms`): when one is not on PATH, an agent could
 * otherwise put a CLI there that the engine runs outside the guard, like for the list of the agents (F1, the review of
 * 2026-12-11).
 */
export function cliFolders(): string[] {
  return [join(homedir(), '.local', 'bin'), ...(isWindows ? [] : ['/opt/homebrew/bin', '/usr/local/bin'])]
}

/**
 * The programs of the user that the engine runs itself, outside the guard, by their whole paths as `findPrograms`
 * found them. PowerShell 7 and winget are used only on Windows, ssh only elsewhere (`sshCommand`).
 */
const PROGRAMS = ['git', 'gh', 'docker', 'pwsh', 'winget', 'ssh'] as const
const found = new Map<(typeof PROGRAMS)[number], string | null>()

/** The git that every Mac has, also one without git, where it is only an offer, see `isOffer`. */
const GIT_OF_MACOS = '/usr/bin/git'

/** The folder with the developer tools of Apple, as `xcode-select` says it, which opens nothing. `null` without any. */
function developerTools(): string | null {
  try {
    const stdio: ('ignore' | 'pipe')[] = ['ignore', 'pipe', 'ignore']
    return execFileSync(systemProgram('xcode-select'), ['-p'], { encoding: 'utf8', timeout: 5_000, stdio }).trim()
  } catch {
    return null
  }
}

/** Whether the developer tools were there once: they are asked for only until then. */
let hasTools = false

/**
 * Whether a git is none, but the offer of macOS to install one: without the developer tools, whatever starts it opens a
 * window of Apple in front of the user, who asked for nothing. So it is never started to find out. `tools`: other ones
 * in tests.
 */
export function isOffer(git: string, tools: (() => string | null) | null = null): boolean {
  if (process.platform !== 'darwin' || git !== GIT_OF_MACOS || (hasTools && !tools)) return false
  const folder = (tools ?? developerTools)()
  const isThere = folder !== null && existsSync(join(folder, 'usr', 'bin', 'git'))
  if (!tools) hasTools = isThere
  return !isThere
}

/** The git that is first on PATH, but for the offer of macOS. */
export const gitOnPath = (): string | null => findOnPath(isWindows ? 'git.exe' : 'git', (file) => !isOffer(file))

/**
 * Finds the programs that the engine runs itself, outside the guard: when it starts, before any agent runs, and again
 * after git or the program of GitHub was installed. PATH keeps only whole paths: a folder like `.` would name the folder
 * that a program runs in, like a workspace, where an agent can make one (the review of 2026-12-11).
 */
export function findPrograms(): void {
  process.env.PATH = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter)
  // One that the helper can start before an App Execution Alias of the Microsoft Store, which is taken only when there is
  // nothing else, like winget, which runs only outside of it (install.ts). PowerShell never takes one (`powerShell`).
  for (const name of PROGRAMS) {
    const file = isWindows ? `${name}.exe` : name
    const isOne = (path: string) => name !== 'git' || !isOffer(path)
    found.set(name, findOnPath(file, (path) => startsInHelper(path) && isOne(path)) ?? findOnPath(file, isOne))
  }
}

/**
 * A program that Vecdo got itself after the engine had started, which everything finds from now on. At the end of PATH, so
 * that one of the user always counts more, and the others stay as they were found before any agent ran.
 */
export function takeProgram(name: (typeof PROGRAMS)[number], path: string): void {
  if (!isAbsolute(path)) throw new Error(`${path} is no whole path`)
  process.env.PATH = [process.env.PATH, dirname(path)].filter(Boolean).join(delimiter)
  found.set(name, path)
}

/** What `findPrograms` found for each program, for the diagnostics: its whole path, `null` when it was not there. */
export const foundPrograms = (): [name: string, path: string | null][] =>
  PROGRAMS.map((name) => [name, foundProgram(name)])

/** The whole path of a program as `findPrograms` found it, `null` when it was not there then. */
export function foundProgram(name: (typeof PROGRAMS)[number]): string | null {
  if (!found.has(name)) findPrograms()
  return found.get(name) ?? null
}

/**
 * The git of a Mac that has none, which fails as a missing program does: by its name it would be the offer of macOS,
 * which opens a window. It is in a folder of macOS in which nobody can make anything, so that no git is there that
 * `findPrograms` did not find, like that of Homebrew on a Mac with an Intel chip, or one that an agent made.
 */
const GIT_TO_COME = '/usr/bin/none/git'

/**
 * A program that the engine runs itself, outside the guard: by the whole path that `findPrograms` found, never by its
 * name, which an agent could give a program in a folder that comes earlier on PATH, or on Windows in the folder that it
 * runs in, which is looked at first there. By its name only when it was not there then, like a CLI installed later; the
 * guard keeps the folders of PATH closed too (`closedPrograms`).
 */
export function program(name: 'git' | 'gh' | 'docker' | 'ssh'): string {
  return foundProgram(name) ?? (name === 'git' && process.platform === 'darwin' ? GIT_TO_COME : name)
}

/** The git that the engine runs itself, see `program`. */
export const gitProgram = () => program('git')

/**
 * The ssh with which the git of the engine fetches and clones, never asking for anything (`BatchMode`), so that it never
 * waits for a password or a host key: a line that git runs in a shell, with ssh by its whole path, see `program`. On
 * Windows by its name, so that Git for Windows takes its own, as it always did: there nothing in the guard can make a
 * program in a folder of PATH.
 */
export function sshCommand(): string {
  const ssh = isWindows ? 'ssh' : `'${program('ssh').replaceAll("'", `'\\''`)}'`
  return `${ssh} -o BatchMode=yes`
}

/**
 * With these git asks nobody for a sign-in, neither in a terminal that nobody sees nor in a window. Without the second,
 * the Git Credential Manager, which comes with Git for Windows, opens "Connect to GitHub" in front of the user, whatever
 * they do then, and git waits for it. What it keeps of an earlier sign-in still counts. For all that Vecdo starts by
 * itself, also agents and their commands, but not for the terminal of the user, where they sign in.
 */
export function gitAsksNobody(windows = isWindows): Record<string, string> {
  const quiet = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
  // Git Bash, as a login shell, names a program with a window here, unless one is named already, and git asks that one
  // when its credential manager may not. One of the user stays: it may know the password without asking.
  return windows && !process.env.SSH_ASKPASS ? { ...quiet, SSH_ASKPASS: 'false' } : quiet
}

/**
 * The same for the git of the engine that talks to a server, which waits for no host key of ssh either. `userAsked`: the
 * user just asked for exactly this themselves, and the window is how they sign in for it.
 */
export function serverEnv({ userAsked = false } = {}): Record<string, string> {
  const quiet = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: sshCommand() }
  return userAsked ? quiet : { ...gitAsksNobody(), ...quiet }
}

/** What git said, without the line of its credential manager that it may not ask: the next one says what is missing. */
export const whatGitSaid = (said: string): string =>
  said.replace(/^.*user interactivity has been disabled.*(?:\r?\n|$)/gim, '').trim()

/**
 * The folders of the programs of the system, which only an administrator can change: never a folder of PATH that the
 * user may write in, and so an agent outside the guard, like ~/.local/bin or /opt/homebrew/bin. NixOS has its own.
 */
export const SYSTEM_FOLDERS = isWindows
  ? [join(process.env.SystemRoot || 'C:\\Windows', 'System32')]
  : ['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/run/current-system/sw/bin']

/**
 * A program of the system that the engine runs itself, outside the guard, like du, ps, launchctl or taskkill.exe: by
 * its whole path in a folder of the system, never by its name, with which it would run one that an agent made in a
 * folder that comes earlier on PATH (the review of 2026-12-11). One that is not there is named in the first of them, so
 * that it fails as a missing one does. On Windows the name may have folders in it, like that of Windows PowerShell.
 */
export function systemProgram(name: string): string {
  const places = SYSTEM_FOLDERS.map((folder) => join(folder, name))
  return (
    places.find((place) => {
      try {
        accessSync(place, constants.X_OK)
        return true
      } catch {
        return false
      }
    }) ?? (places[0] as string)
  )
}

/**
 * PSModulePath without the folders of modules that a PowerShell 7 puts first for itself, as it takes them out itself for
 * a Windows PowerShell that it starts: its own modules, beside its pwsh.dll wherever it is installed, also from the
 * Microsoft Store, which Windows PowerShell cannot load, and its folders for all users and for the user,
 * `%ProgramFiles%\PowerShell\Modules` and `…\Documents\PowerShell\Modules`. A PowerShell 7 that Vecdo was started from,
 * like a terminal of it, leaves them first, and a Windows PowerShell started with them has no Get-FileHash. The rest
 * stays, in its order, like `…\Microsoft SQL Server\150\Tools\PowerShell\Modules`, and a PowerShell 7 puts its own first
 * again when it starts. `undefined` when nothing is left. A folder on another computer is never looked at, so that one
 * that does not answer cannot hold up the engine.
 */
export function withoutModulesOfPowerShell7(
  value: string | undefined,
  {
    programFiles = process.env.ProgramFiles,
    profile = process.env.USERPROFILE,
    isItsHome = (folder: string) => existsSync(win32.join(folder, 'pwsh.dll')),
  }: { programFiles?: string; profile?: string; isItsHome?: (folder: string) => boolean } = {},
): string | undefined {
  const trimmed = (path: string) =>
    path
      .trim()
      .replace(/[\\/]+$/, '')
      .toLowerCase()
  const forAll = programFiles ? trimmed(win32.join(programFiles, 'PowerShell', 'Modules')) : null
  const user = profile ? `${trimmed(profile)}\\` : null
  const kept = (value ?? '').split(';').filter((entry) => {
    const folder = trimmed(entry).replaceAll('/', '\\')
    if (folder === forAll) return false
    if (user && folder.startsWith(user) && folder.endsWith('\\powershell\\modules')) return false
    return !(/^[a-z]:\\.*\\modules$/.test(folder) && isItsHome(win32.dirname(entry.trim().replace(/[\\/]+$/, ''))))
  })
  return kept.some((entry) => entry.trim()) ? kept.join(';') : undefined
}

/** Windows PowerShell, which every Windows has, by its whole path. */
export const windowsPowerShell = () => systemProgram(join('WindowsPowerShell', 'v1.0', 'powershell.exe'))

/**
 * PowerShell of this Windows: the newer one when it was there when the engine started (`findPrograms`), the one of
 * Windows otherwise, also when the newer one is only the App Execution Alias of the Microsoft Store.
 */
export function powerShell(): string {
  // The commands of agents run in it through the helper (`jobbed`), which cannot start an alias.
  const found = foundProgram('pwsh')
  return found && startsInHelper(found) ? found : windowsPowerShell()
}

/**
 * A command line of an agent in PowerShell, which agents write on Windows, ending with the exit code of what failed or
 * ran last. Encoded, so that no quotes are in the way.
 */
export function inPowerShell(command: string): string[] {
  const script = [
    command,
    'if (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }',
    'exit $LASTEXITCODE',
  ].join('\n')
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return [powerShell(), '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]
}

/**
 * A command line in the shell of this computer: `sh` on macOS and Linux, and on Windows `cmd.exe`, which npm and pnpm use
 * for their scripts too. Spawn it with `SHELL_OPTIONS`.
 */
export function inShell(command: string): string[] {
  return isWindows ? [systemProgram('cmd.exe'), '/d', '/s', '/c', `"${command}"`] : ['/bin/sh', '-c', command]
}

export { SHELL_OPTIONS }

/** How long what a program left running may still write into its output, once the program itself has ended. */
const LEFT_OUTPUT_MS = 6_000

/**
 * Closes the output of a program a moment after the program has ended, so that its `close` always comes. A program that it
 * started in a session of its own, like a server with `setsid`, is not in its group: `killTree` does not reach it, and
 * it holds that output for as long as it runs. Whoever waits for the end of the output would wait for ever, like a
 * task, its Stop and the end of the engine.
 */
export function endsWithItsProgram(child: ChildProcess): void {
  child.once('exit', () => {
    setTimeout(() => {
      child.stdout?.destroy()
      child.stderr?.destroy()
    }, LEFT_OUTPUT_MS).unref()
  })
}

/** How long after the helper should have ended its job `killTree` ends it itself. */
const FOR_SURE_MS = 1_000

/**
 * Ends a process and everything it started. On macOS and Linux the process leads a group of its own, started with
 * `detached`, which gets the signal, also after the process itself has ended. Windows has neither groups nor signals:
 * `taskkill` ends the process and its children, found by their parents, at once, and only while the process runs,
 * because Windows soon gives its number to another one. So a polite end, every signal but `SIGKILL`, first asks the
 * helper that runs the process in its job (`askJobToStop` of windows-helper.ts), which sends Ctrl+C to the job and ends
 * it for sure soon after: a git that is ended at once leaves its `index.lock`. What cannot be asked is ended at once, as
 * ever, and what was asked is ended here too a moment after the helper should have, so that nothing runs on after a
 * stop whatever the helper does.
 */
export function killTree(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (child.pid === undefined) return
  if (isWindows) {
    const running = () => child.exitCode === null && child.signalCode === null
    const atOnce = () => {
      if (!running()) return
      const taskkill = spawn(systemProgram('taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      taskkill.on('error', () => {}) // it has ended meanwhile
    }
    if (!running()) return
    if (signal === 'SIGKILL') {
      atOnce()
      return
    }
    void askJobToStop(child).then((asked) => {
      if (asked) setTimeout(atOnce, JOB_STOP_MS + FOR_SURE_MS).unref()
      else atOnce()
    })
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {} // the whole group has ended
}

/** How long a program has to end by itself after a polite end, and how long the system has after that to end it. */
const END_GRACE_MS = 3_000
/** How often `endTree` looks whether all of it has ended. */
const END_LOOK_MS = 50

/**
 * Ends a process and everything it started as `killTree` does, politely first, and waits until nothing of it runs any
 * more, so that whoever waits can change what it worked on: a program that has a lock of its own gives it back then. What
 * does not listen is ended for sure after a moment, and this never waits longer than twice that. On Windows, which has
 * no groups, only the process itself can be looked at.
 */
export async function endTree(child: ChildProcess, graceMs = END_GRACE_MS): Promise<void> {
  const { pid } = child
  if (pid === undefined) return
  const runs = () => {
    if (isWindows) return child.exitCode === null && child.signalCode === null
    try {
      return process.kill(-pid, 0)
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ESRCH' // also one of its programs that runs as another user
    }
  }
  if (!runs()) return
  killTree(child)
  const started = Date.now()
  let forSure = false
  while (runs() && Date.now() - started < 2 * graceMs) {
    if (!forSure && Date.now() - started >= graceMs) {
      forSure = true
      killTree(child, 'SIGKILL')
      if (isWindows) child.kill('SIGKILL') // where taskkill did not work
    }
    await sleep(END_LOOK_MS)
  }
}
