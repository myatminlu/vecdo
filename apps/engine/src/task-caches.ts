import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeOwnFolder, removeTree } from './own-files.ts'

// Where npm and the like keep what they download, for what runs in the guard of Windows. By themselves they take AppData,
// which is another folder for every command in the guard and is gone after it. So npm and npx download everything anew
// each time, also a server at each start, corepack fails, and pnpm cannot make its links there. And a folder that the
// user chose for them, like the PNPM_HOME of pnpm's own installer, is closed in the guard. Seen on a Windows 11 of GitHub on 2026-12-26.
//
// The folder of the user is not opened for them. What is in it runs later outside the guard, like the packages in _npx,
// which the user's own `npx` starts as it finds them: an agent could put a program of its own there. Nor do the tasks
// share one, because the next task would run what another one has put there. So each task has a folder of its own in the
// data folder of Vecdo, which only its own agent and its own checks change, and which nothing outside the guard uses.
// The folder goes when the folder of the task is gone.

const PNPM_CACHE = 'pnpm-cache'

/** The variables by which each tool takes another folder, and the name of that folder. */
const TOOLS = {
  npm_config_cache: 'npm',
  // pnpm: its store, and the versions of itself that a package.json asks for. Corepack keeps those that it starts.
  PNPM_HOME: 'pnpm',
  // What pnpm 11 knows of the packages. In that AppData Windows lets it rename no file, and pnpm tries that for a minute
  // after all its work is done, before it ends (seen on the same Windows on 2026-12-27).
  pnpm_config_cache_dir: PNPM_CACHE,
  COREPACK_HOME: 'corepack',
  // Not YARN_CACHE_FOLDER: it goes before the settings of a repository that keeps its packages in itself (`.yarn/cache`),
  // whose new ones would then be missing in its commits. Yarn 1 knows only that one, and downloads anew as before.
  YARN_GLOBAL_FOLDER: 'yarn',
  PIP_CACHE_DIR: 'pip',
  UV_CACHE_DIR: 'uv',
  GOCACHE: 'go-build',
} as const

/** Beside the folder of each task, where nothing in the guard writes: which folder it belongs to. */
const OF = '.of'

/** The variables that send the tools to `folder`. */
export function cachesIn(folder: string): Record<string, string> {
  const variables = Object.entries(TOOLS).map(([variable, name]) => [variable, join(folder, name)])
  // The name for pnpm 10 and before. npm warns about it each time, so only a task that works with pnpm has it.
  if (usesPnpm(folder)) variables.push(['npm_config_cache_dir', join(folder, PNPM_CACHE)])
  return Object.fromEntries(variables)
}

/** Whether the task that the caches in `folder` belong to installs its packages with pnpm. */
function usesPnpm(folder: string): boolean {
  const note = `${folder}${OF}`
  return existsSync(note) && existsSync(join(readFileSync(note, 'utf8'), 'pnpm-lock.yaml'))
}

const SWEEP_MS = 60 * 60_000
const sweptAt = new Map<string, number>()

/**
 * The folder in `root` for the caches of what works in `task`, made when it is not there. `null` when something that is
 * no folder is in its place, like a link: then the tools have none, and nothing is opened for them.
 */
export function cachesOf(root: string, task: string): string | null {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (Date.now() - (sweptAt.get(root) ?? 0) > SWEEP_MS) {
    sweptAt.set(root, Date.now())
    void sweepCaches(root).catch((error) => console.error('Old caches of tasks could not be removed', error))
  }
  const folder = join(root, createHash('sha256').update(task).digest('hex').slice(0, 24))
  if (!makeOwnFolder(folder, root)) return null
  if (!existsSync(`${folder}${OF}`)) writeFileSync(`${folder}${OF}`, task, { mode: 0o600 })
  return folder
}

/** Removes the caches of the tasks whose folder is gone. */
export async function sweepCaches(root: string): Promise<void> {
  for (const name of readdirSync(root).filter((name) => name.endsWith(OF))) {
    const note = join(root, name)
    if (existsSync(readFileSync(note, 'utf8'))) continue
    await removeTree(join(root, name.slice(0, -OF.length)))
    rmSync(note, { force: true })
  }
}
