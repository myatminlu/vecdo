import { statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { isElsewhere } from './as-agent.ts'
import { isWindows, realPath } from './platform.ts'

// Where the files and folders are that a chat names, for its links, as the owner asked on 2026-12-09. A link only shows
// a file or folder in Finder, and Vecdo opens nothing outside the task. Still, the engine names only places that the
// user gave Vecdo or that are theirs on this computer, and never touches a path of another computer, which a click on a
// link must not reach.

/** On Windows `/c/Code` of Git Bash as Windows has it. */
export const ofGitBash = (path: string) =>
  isWindows ? path.replace(/^\/([a-z])(?=\/|$)/i, (_, drive: string) => `${drive.toUpperCase()}:/`) : path

/**
 * The whole path of a path as written in a chat: relative to `from`, the task's own folder, or whole, or in the home
 * folder with `~`. `null` for one of another computer, like `//server/share` or `\\server\share`, which would make the
 * system go to that server and sign in there, and for one that is no path at all. On Windows also as Git Bash writes it,
 * in which agents run commands there, like `/c/Code`.
 */
export function wholePath(written: string, from: string, home = homedir()): string | null {
  const path = ofGitBash(written.trim())
  if (!path || path.includes('\0') || /^[\\/]{2}/.test(path)) return null
  if (path === '~') return home
  if (path.startsWith('~/') || (isWindows && path.startsWith('~\\'))) return join(home, path.slice(2))
  if (path.startsWith('~')) return null // the home folder of another user
  return isAbsolute(path) ? resolve(path) : resolve(from, path)
}

/**
 * The file or folder that an agent names for a tool of the hub, written in any of the ways of `wholePath`, relative to
 * `folder`, its own. `null` for one of another computer, which nothing may even look at: that would sign the user in to
 * that server.
 */
export function namedByAgent(written: string, folder: string): string | null {
  if (isElsewhere(written)) return null
  return wholePath(written, folder) ?? resolve(folder, written)
}

/** The folders of this computer whose files links may always show: the home folder and the temporary folders. */
export function ownFolders(): string[] {
  return [homedir(), tmpdir(), '/tmp', '/var/tmp']
}

/**
 * The folders, each also as the system sees it, like /private/tmp for /tmp on macOS, so that a path written either way
 * is found in it. Not the whole disk.
 */
export function withRealPaths(folders: string[]): string[] {
  const all = new Set<string>()
  for (const folder of folders) {
    if (!folder || !isAbsolute(folder)) continue
    all.add(resolve(folder))
    const real = realOrNull(folder)
    if (real) all.add(real)
  }
  all.delete(resolve('/'))
  return [...all]
}

/** The path with its links resolved, `null` when it is not there. */
export function realOrNull(path: string): string | null {
  try {
    return realPath(path)
  } catch {
    return null
  }
}

/** Whether a file or a folder is there, `null` for nothing or something else, like a socket. */
export function kindOf(path: string): 'file' | 'folder' | null {
  try {
    const found = statSync(path, { throwIfNoEntry: false })
    return found?.isFile() ? 'file' : found?.isDirectory() ? 'folder' : null
  } catch {
    return null // one that cannot be looked at
  }
}
