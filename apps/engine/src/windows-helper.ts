import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { type ChildProcess, execFile, execFileSync, type SpawnOptions, spawn } from './processes.ts'

const exec = promisify(execFile)

// vecdo-windows.exe (apps/engine/native/windows) does on Windows what Node.js cannot do alone: it runs a program in a
// job that ends all of it with the helper, asks such a job to stop before it is ended, keeps secrets in the Credential
// Manager, keeps Windows awake, and names the programs that hold a folder.

const NAME = 'vecdo-windows.exe'

/**
 * What a program started by `inShell` of platform.ts needs: `cmd.exe` reads its line as it is, so Node must not quote it
 * again, and no window of a console opens for it on Windows. Here, as platform.ts uses this module.
 */
export const SHELL_OPTIONS = process.platform === 'win32' ? { windowsVerbatimArguments: true, windowsHide: true } : {}

/** IO_REPARSE_TAG_APPEXECLINK, the reparse tag of an App Execution Alias of the Microsoft Store. */
const APPEXECLINK = 0x8000001b
const aliases = new Map<string, boolean>()

/**
 * Whether a program is an App Execution Alias of the Microsoft Store, like pwsh.exe of PowerShell from the Store or
 * winget.exe in %LOCALAPPDATA%\Microsoft\WindowsApps: by its reparse tag, which the helper reads without following
 * it, not by its folder. Only CreateProcess of a normal process starts one; in the data guard it fails with Windows
 * error 1920 (ERROR_CANT_ACCESS_FILE). Never off Windows and without the helper, as then nothing guards a program.
 */
export function isAppExecutionAlias(path: string, helper = windowsHelper()): boolean {
  if (process.platform !== 'win32' || !helper) return false
  let alias = aliases.get(path)
  if (alias === undefined) {
    try {
      const tag = execFileSync(helper, ['reparse-tag', path], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 10_000,
        windowsHide: true,
      })
      alias = Number.parseInt(tag.trim(), 16) === APPEXECLINK
    } catch {
      alias = false // like a program that is not there, which then fails as it always did
    }
    aliases.set(path, alias)
  }
  return alias
}

/**
 * Where the helper is: `VECDO_WINDOWS_HELPER`, next to the Node.js of the app, or built in this repository by cargo.
 * `null` off Windows and when it is not there, like before `cargo build` in a checkout.
 */
export function windowsHelper(): string | null {
  if (process.platform !== 'win32') return null
  const built = join(dirname(fileURLToPath(import.meta.url)), '..', 'native', 'windows', 'target')
  const places = [
    process.env.VECDO_WINDOWS_HELPER,
    join(dirname(process.execPath), NAME),
    join(built, 'release', NAME),
    join(built, 'debug', NAME),
  ]
  return places.find((place): place is string => !!place && existsSync(place)) ?? null
}

/** A program that holds a folder, which Windows then neither moves nor removes. */
export interface Holder {
  pid: number
  /** The file name of its program, like node.exe. */
  name: string
  /** The whole path of its program, when Windows says it. */
  path: string | null
}

/**
 * The programs that hold a folder on Windows, by the helper (`holders`): those that work in it, whose program is in it,
 * or that have a file of it open. The helper only reads; it ends nothing. Empty off Windows, without the helper, and
 * when it cannot tell within ten seconds.
 */
export async function holdersOf(folder: string, helper = windowsHelper()): Promise<Holder[]> {
  if (process.platform !== 'win32' || !helper) return []
  try {
    const { stdout } = await exec(helper, ['holders', folder], {
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
    })
    return stdout
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as Holder)
  } catch {
    return []
  }
}

/** How many of the programs that Windows did not start the diagnostics keep, the newest. */
const START_FAILURES_KEPT = 10
const failedStarts: string[] = []

/**
 * Notes what a program that the engine started said, when it says that Windows did not start a program: the helper with
 * "Could not start <command line>: Windows error N", of which only the program is kept, never its arguments, and a CLI
 * with Windows error 1920, like the pwsh.exe of the Microsoft Store that the friend's Codex could not start in the guard,
 * which no runner of GitHub showed (the probes of 2026-12-12). For the diagnostics (`startFailures`), only on Windows.
 */
export function noteStartFailure(said: string): void {
  if (process.platform !== 'win32') return
  for (const line of said.split(/\r?\n/)) {
    const helper = /Could not start ("[^"]*"|\S+).*?: Windows error (\d+)/.exec(line)
    const cli = helper ? null : /\b(os )?error 1920\b/i.test(line) ? line.trim().slice(0, 300) : null
    const what = helper ? `${helper[1]?.replace(/^"|"$/g, '')}: Windows error ${helper[2]}` : cli
    if (!what) continue
    failedStarts.push(`${new Date().toISOString()} ${what}`)
    failedStarts.splice(0, failedStarts.length - START_FAILURES_KEPT)
  }
}

/**
 * Whether a CLI ended because Windows started nothing in the guard, as the helper says it (`guarded` in main.rs). It has
 * tried for a moment by itself then, so what is in the way stays there until the user does something about it.
 */
export const isGuardFailure = (said: string): boolean => /^Could not start the program in the guard: /m.test(said)

/** What `noteStartFailure` noted since the engine started, the newest last. */
export const startFailures = (): string[] => [...failedStarts]

/**
 * A program and its arguments in a job of the helper, which ends everything the program starts when the helper ends:
 * when it is stopped, and when the engine ends, because Node.js ends the processes it started.
 */
export const inJob = (helper: string, command: string[]): string[] => [helper, 'run', '--', ...command]

/** The program that a command starts in the end, also in a job of the helper and in its guard. */
export function programIn(command: string[]): string {
  const [file = '', verb] = command
  const from = win32.basename(file).toLowerCase() === NAME && verb === 'run' ? command.indexOf('--') : -1
  return from < 0 ? file : programIn(command.slice(from + 1))
}

/** A whole command line in a job of the helper, for cmd.exe, which reads its line in its own way. */
export const lineInJob = (helper: string, line: string): string[] => [helper, 'run', '--line', line]

/**
 * A program in a job of the helper on Windows, when both are there. Elsewhere, and for a program that is not there,
 * which then fails as it always did, the command as it is.
 */
export function jobbed(command: string[], helper = windowsHelper()): string[] {
  const [file = ''] = command
  return helper && isAbsolute(file) && existsSync(file) ? inJob(helper, command) : command
}

/**
 * How a command line of `inShell` starts: on Windows in a job of the helper when it is there, so that a stop or the end
 * of the engine ends all that it started.
 */
export function shellStart(
  command: string[],
  helper = windowsHelper(),
): { command: string[]; options: Pick<SpawnOptions, 'windowsHide' | 'windowsVerbatimArguments'> } {
  if (!helper) return { command, options: SHELL_OPTIONS }
  return { command: lineInJob(helper, command.join(' ')), options: { windowsHide: true } }
}

/**
 * How long the helper gives its job to end by itself after it was asked to stop, before it ends it for sure: `GRACE_MS`
 * in stop.rs of the helper.
 */
export const JOB_STOP_MS = 2_000

/**
 * Asks the helper that runs a program in its job (`jobbed`, `shellStart`) to stop it politely: it sends Ctrl+C to the
 * consoles of the job, so that a git takes its `index.lock` away, and ends the job for sure after `JOB_STOP_MS`. Whether
 * it was asked: not a process that is no such helper, one that has ended, or a helper that cannot be asked, all of which
 * are then ended at once (`killTree` of platform.ts). By the helper that runs it, which knows how it listens.
 */
export function askJobToStop(child: ChildProcess): Promise<boolean> {
  const [helper = '', run] = child.spawnargs
  const isJob = helper === child.spawnfile && run === 'run' && win32.basename(helper).toLowerCase() === NAME
  if (process.platform !== 'win32' || !isJob || child.pid === undefined) return Promise.resolve(false)
  return new Promise((resolve) => {
    const asking = spawn(helper, ['stop', String(child.pid)], { stdio: 'ignore', windowsHide: true, timeout: 5_000 })
    asking.on('error', () => resolve(false))
    asking.on('exit', (code) => resolve(code === 0))
  })
}

function seal(mode: 'closed' | 'private', paths: string[], helper: string | null): void {
  if (process.platform !== 'win32' || !helper || !isAbsolute(helper) || !existsSync(helper) || paths.length === 0)
    return
  execFileSync(helper, ['seal', mode, ...paths], { windowsHide: true, stdio: 'pipe' })
}

/**
 * Marks secret files and folders on Windows with a `Medium` + `NO_READ_UP` + `NO_WRITE_UP` integrity label so
 * Low-integrity guard containers and Windows services like BITS cannot read or modify them.
 */
export function sealClosed(paths: string[], helper = windowsHelper()): void {
  seal('closed', paths, helper)
}

/**
 * Marks the accounts directory tree on Windows with a `Medium` + `NO_READ_UP` integrity label so BITS cannot read
 * logins while an agent's own account folder stays writable when opened by MXC.
 */
export function sealPrivate(paths: string[], helper = windowsHelper()): void {
  seal('private', paths, helper)
}

/**
 * The programs of the guard of Windows and their settings in `bin`, which the guard puts first on PATH: the helper as
 * ssh.exe, which git gets too (net.rs), copied again when the helper has changed, like after an update, and the settings
 * of curl, with which Windows' own curl goes on where it cannot ask whether a certificate was revoked (`CURL_HOME` of
 * `networkEnvironment`). `null` when they cannot be there.
 */
export function guardBin(helper: string, bin: string): string | null {
  const ssh = join(bin, 'ssh.exe')
  try {
    mkdirSync(bin, { recursive: true })
    const source = statSync(helper)
    const copy = statSync(ssh, { throwIfNoEntry: false })
    if (!copy || copy.size !== source.size || copy.mtimeMs < source.mtimeMs)
      replace(ssh, (part) => copyFileSync(helper, part))
    const curl = join(bin, '_curlrc')
    if (!existsSync(curl) || readFileSync(curl, 'utf8') !== CURL_SETTINGS) {
      replace(curl, (part) => writeFileSync(part, CURL_SETTINGS))
    }
    return bin
  } catch (error) {
    console.error('Vecdo could not make the programs of the guard', error)
    return existsSync(ssh) ? bin : null
  }
}

/** The settings of curl in the guard of Windows. */
const CURL_SETTINGS = 'ssl-revoke-best-effort\n'

/** Makes `file` anew with `make`, which writes the file it is given, so that no program finds half of it. */
function replace(file: string, make: (part: string) => void): void {
  const part = `${file}.${process.pid}.new`
  make(part)
  renameSync(part, file)
}
