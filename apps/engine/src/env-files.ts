import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { execFile } from './processes.ts'

const exec = promisify(execFile)

// The env files of a project, like `.env` and `.env.local`: written by hand, left out by git, and gone for good when
// something writes over them. Vecdo keeps them before a turn (`Backups.keepEnv`). Only their names are read here.

/** `.env` and `.env.local`, not the examples that go with the code. */
const ENV_NAME = /^\.env(?!.*\.(example|sample|template|dist)$)(\.[\w.-]+)?$/i
export const isEnvFile = (path: string): boolean => ENV_NAME.test(basename(path))

/** So many are kept of one folder at most: more are no settings that somebody wrote. */
const MOST = 30

/** Where git puts what it lists, which can be long in a folder with many files. */
const LISTS = 256 * 1024 * 1024

/**
 * The env files in these folders that git does not track, each once, where it really is: a link, like from a worktree
 * to the `.env` of the user's checkout, is the file that it leads to. `below`: its folder, seen from the one it is in.
 */
export async function envFilesIn(folders: readonly string[]): Promise<{ path: string; below: string }[]> {
  const found = new Map<string, string>()
  for (const folder of folders) {
    for (const file of await untracked(folder)) {
      if (!isEnvFile(file)) continue
      try {
        const path = realpathSync(join(folder, file))
        if (!lstatSync(path).isFile() || found.has(path)) continue
        found.set(path, dirname(file) === '.' ? '' : dirname(file))
      } catch {
        // A link that leads nowhere, or gone meanwhile.
      }
      if (found.size >= MOST) break
    }
  }
  return [...found].map(([path, below]) => ({ path, below }))
}

/** What git does not track in a folder. It looks into no folder that it leaves out as a whole, like node_modules. */
async function untracked(folder: string): Promise<string[]> {
  const list = async (...args: string[]) => {
    const { stdout } = await exec(
      gitProgram(),
      [...unguardedGit(folder), 'ls-files', '-z', '--others', '--exclude-standard', ...args],
      { env: gitEnv(), maxBuffer: LISTS },
    )
    return stdout.split('\0').filter((file) => file && !file.endsWith('/'))
  }
  try {
    return (await Promise.all([list('--ignored', '--directory'), list()])).flat()
  } catch {
    // Without git only what is in the folder itself.
    try {
      return readdirSync(folder)
    } catch {
      return []
    }
  }
}

/** How a file is now, by its size and when it changed, without reading it. */
export function stampOf(path: string): string {
  const seen = lstatSync(path, { throwIfNoEntry: false })
  return seen ? `${seen.size}:${seen.mtimeMs}:${seen.ino}` : ''
}
