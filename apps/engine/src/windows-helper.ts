import { execFileSync, type SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SHELL_OPTIONS } from './platform.ts'

// vecdo-windows.exe (apps/engine/native/windows) does on Windows what Node.js cannot do alone: it runs a program in a
// job that ends all of it with the helper, keeps secrets in the Credential Manager, and keeps Windows awake.

const NAME = 'vecdo-windows.exe'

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

/**
 * A program and its arguments in a job of the helper, which ends everything the program starts when the helper ends:
 * when it is stopped, and when the engine ends, because Node.js ends the processes it started.
 */
export const inJob = (helper: string, command: string[]): string[] => [helper, 'run', '--', ...command]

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
