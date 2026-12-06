import { existsSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Wraps a command so that it cannot destroy files outside the `writable` folders. An entry that ends with `*` stands
 * for every path that starts like it.
 */
export type Guard = (command: string[], writable: string[]) => string[]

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
 * macOS: new files may be created anywhere, but existing files outside the list cannot be changed, replaced or
 * deleted. The system enforces it for every process the command starts.
 */
export const macGuard: Guard = (command, writable) => {
  const home = homedir()
  const folders = [...writable, tmpdir(), '/tmp', '/var/tmp', '/dev', ...CACHES.map((cache) => join(home, cache))]
    .map((folder) => (existsSync(folder) ? realpathSync(folder) : folder))
    .map((path) => (path.endsWith('*') ? startsWith(path.slice(0, -1)) : `(subpath ${JSON.stringify(path)})`))
  const profile = [
    '(version 1)',
    '(allow default)',
    '(deny file-write-data file-write-unlink (subpath "/"))',
    // The operations have to be named again. "file-write*" would not win against the line above.
    `(allow file-write-data file-write-unlink ${folders.join(' ')})`,
  ].join('\n')
  return ['/usr/bin/sandbox-exec', '-p', profile, ...command]
}

const startsWith = (path: string) => `(regex #"^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}")`

/** The guard for this computer. Agents have full access inside it, so there is no way to run without one. */
export function hostGuard(): Guard {
  if (process.platform === 'darwin') return macGuard
  return () => {
    throw new Error(
      'Agents and the programs of MCP servers can only run on macOS for now, because the data guard needs it',
    )
  }
}
