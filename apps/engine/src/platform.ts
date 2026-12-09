import { type ChildProcess, spawn } from 'node:child_process'
import { accessSync, constants, readlinkSync, realpathSync, symlinkSync } from 'node:fs'
import { delimiter, join, resolve, sep } from 'node:path'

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

/** Whether `path` is `folder` or lies in it, as the file system of this computer compares names. */
export function isInside(folder: string, path: string): boolean {
  const [inFolder, inPath] = isWindows ? [folder.toLowerCase(), path.toLowerCase()] : [folder, path]
  const parent = inFolder.endsWith(sep) ? inFolder : `${inFolder}${sep}`
  return inPath === inFolder || inPath.startsWith(parent)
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

/** The whole path of a program in a folder of `PATH`, `null` when none has it. */
export function findOnPath(name: string): string | null {
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (!folder) continue
    const file = join(folder, name)
    try {
      accessSync(file, constants.X_OK)
      return file
    } catch {}
  }
  return null
}

/** PowerShell of this Windows: the newer one when it is installed, the one of Windows otherwise. */
export function powerShell(): string {
  return findOnPath('pwsh.exe') ?? 'powershell.exe'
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
  return isWindows ? [process.env.ComSpec || 'cmd.exe', '/d', '/s', '/c', `"${command}"`] : ['/bin/sh', '-c', command]
}

/**
 * What a program started by `inShell` needs: `cmd.exe` reads its line as it is, so Node must not quote it again, and no
 * window of a console opens for it on Windows.
 */
export const SHELL_OPTIONS = isWindows ? { windowsVerbatimArguments: true, windowsHide: true } : {}

/**
 * Ends a process and everything it started. On macOS and Linux the process leads a group of its own, started with
 * `detached`, which gets the signal, also after the process itself has ended. Windows has neither groups nor signals:
 * `taskkill` ends the process and its children, found by their parents, at once, and only while the process runs,
 * because Windows soon gives its number to another one.
 */
export function killTree(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (child.pid === undefined) return
  if (isWindows) {
    if (child.exitCode !== null || child.signalCode !== null) return
    const taskkill = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    taskkill.on('error', () => {}) // it has ended meanwhile
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {} // the whole group has ended
}
