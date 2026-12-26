import { existsSync } from 'node:fs'
import { delimiter, isAbsolute } from 'node:path'
import { inShell, isWindows, systemProgram } from './platform.ts'
import { spawnSync } from './processes.ts'
import { SHELL_OPTIONS } from './windows-helper.ts'

// PATH on Windows, as it is now and not as it was when the engine started.

/** How often PATH of Windows is looked at again at most, before a program starts. */
const PATH_FRESH_MS = 30_000
/** When it was looked at last, `null` while nothing looks. */
let pathLookedAt: number | null = null

/**
 * From now on `takeNewFolders` looks. Only the engine of the app does it, on Windows: elsewhere PATH comes from the shell
 * of the user, and a test has a PATH of its own.
 */
export function followPath(): void {
  if (isWindows) pathLookedAt = 0
}

/**
 * Takes the folders into PATH that an installer added to it since the engine started. Windows gives a program the PATH
 * of the moment in which it starts, and the engine goes on when the app is closed: who installed Node.js after Vecdo had
 * agents that never found it, also after they had opened Vecdo anew, until the computer started again.
 */
export function takeNewFolders(): void {
  if (pathLookedAt === null || Date.now() - pathLookedAt < PATH_FRESH_MS) return
  pathLookedAt = Date.now()
  process.env.PATH = withNewFolders(process.env.PATH ?? '', registeredPath())
}

/** PATH with those of `folders` that are there and that it does not have, at its end: what it finds now stays first. */
export function withNewFolders(path: string, folders: string[]): string {
  const plain = (folder: string) => folder.replace(/[\\/]+$/, '').toLowerCase()
  const all = path.split(delimiter)
  const known = new Set(all.map(plain))
  for (const folder of folders) {
    if (known.has(plain(folder)) || !isAbsolute(folder) || !existsSync(folder)) continue
    known.add(plain(folder))
    all.push(folder)
  }
  return all.filter(Boolean).join(delimiter)
}

/** The folders of PATH as Windows keeps it for everybody and for this user, `[]` when it does not say. */
export function registeredPath(): string[] {
  const places = ['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment']
  // In UTF-8, as a folder can have the name of the user in it, in any letters. Both by their whole paths: cmd.exe looks
  // for a name in the folder that it runs in first.
  const line = [
    `${systemProgram('chcp.com')} 65001>nul`,
    ...places.map((place) => `${systemProgram('reg.exe')} query "${place}" /v Path`),
  ].join('&')
  const [file = '', ...args] = inShell(line)
  const { stdout } = spawnSync(file, args, { ...SHELL_OPTIONS, encoding: 'utf8', timeout: 5_000 })
  return foldersIn(stdout ?? '')
}

/** The folders in what `reg query` says, with the values of the variables in them, like %USERPROFILE%. */
export function foldersIn(said: string, env = process.env): string[] {
  const value = (name: string) => Object.entries(env).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1]
  return [...said.matchAll(/^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*?)\r?$/gim)]
    .flatMap(([, path = '']) => path.split(';'))
    .map((folder) => folder.trim().replace(/%([^%]+)%/g, (whole, name) => value(name) ?? whole))
    .filter(Boolean)
}
