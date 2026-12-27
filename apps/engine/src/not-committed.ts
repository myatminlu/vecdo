import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { RequestError } from '@vecdo/protocol'
import { gitEnv, gitProgram, NO_SUBMODULES, unguardedGit } from './guard.ts'
import { execFile } from './processes.ts'

// What is not committed in a folder of a project or a task, as `git status` tells it, for everything in the engine that
// asks for it: before main comes in, before a branch changes, at the end of a turn and before a task is cleaned up.

const exec = promisify(execFile)
/** A folder where an agent unpacked something lists very many files: the 1 MB that Node allows at first is too little. */
const LISTS = 512 * 1024 * 1024

/** A file, or a submodule, that is not committed as it is in the folder. */
export interface NotCommitted {
  /** The two letters of `git status --porcelain`: what the index has, and what the folder has. */
  state: string
  path: string
  /** Its name before, when it was renamed or copied. */
  from: string | null
}

async function ask(folder: string, args: string[], mustSeeAll = false): Promise<string> {
  const command = [...unguardedGit(folder), ...args]
  // In English, because what git may not read it only says beside its list.
  return exec(gitProgram(), command, { maxBuffer: LISTS, env: { ...gitEnv(), LC_ALL: 'C' } }).then(
    ({ stdout, stderr }) => {
      if (mustSeeAll && /could not open directory/.test(stderr))
        throw new RequestError('invalid', `Git may not read all of ${folder}`)
      return stdout
    },
    (error: { stderr?: string }) => {
      throw new RequestError('invalid', error.stderr?.trim() || String(error))
    },
  )
}

/**
 * The submodules that their repository wants git to say nothing of, by their paths: `ignore = all` in its `.gitmodules`,
 * or in the settings, which count more. `NO_SUBMODULES` counts more than both, so what git would leave out is left out
 * here. Reading them starts nothing. Only what is a submodule in the index, as git does it: a `.gitmodules` can name any
 * other file too, whose changes would then go unseen with the folder of the task.
 */
async function leftOut(folder: string): Promise<Set<string>> {
  if (!lstatSync(join(folder, '.gitmodules'), { throwIfNoEntry: false })?.isFile()) return new Set()
  const read = async (from: string[], names: string) => {
    const listed = await ask(folder, ['config', ...from, '-z', '--get-regexp', `^submodule\\..*\\.${names}$`]).catch(
      () => '',
    )
    return listed.split('\0').flatMap((setting) => {
      const end = setting.indexOf('\n')
      const key = setting.slice(0, end)
      const name = key.slice('submodule.'.length, key.lastIndexOf('.'))
      return end < 0 ? [] : [{ name, what: key.slice(key.lastIndexOf('.') + 1), value: setting.slice(end + 1) }]
    })
  }
  const file = join(folder, '.gitmodules')
  const [said, own] = await Promise.all([read(['--file', file], '(path|ignore)'), read([], 'ignore')])
  const ignore = new Map(
    [...said, ...own].flatMap(({ name, what, value }) => (what === 'ignore' ? [[name, value]] : [])),
  )
  const paths = new Set(
    said.flatMap(({ name, what, value }) => (what === 'path' && ignore.get(name) === 'all' ? [value] : [])),
  )
  if (paths.size === 0) return paths
  // Each entry is its mode, its commit and its stage, a tab, and its path.
  const entries = (await ask(folder, ['ls-files', '--stage', '-z'])).split('\0')
  const submodules = entries.filter((entry) => entry.startsWith('160000 '))
  return new Set(submodules.map((entry) => entry.slice(entry.indexOf('\t') + 1)).filter((path) => paths.has(path)))
}

/**
 * What is not committed in a folder, without the lock that git takes to write down what it found while it looked: the
 * agent's or the user's own git may need the index at that moment, and would stop with "index.lock: File exists", and an
 * engine that is killed while it looks would leave the lock there. Of what git does not know, it has every file (`all`) or
 * none (`no`), and else what the settings of the user say, like each folder as one. `mustSeeAll`: it throws where git may
 * not read a folder in it, for what goes away when nothing is told here.
 */
export async function notCommitted(
  folder: string,
  untracked?: 'all' | 'no',
  mustSeeAll = false,
): Promise<NotCommitted[]> {
  const status = ['--no-optional-locks', 'status', '--porcelain', '-z', NO_SUBMODULES]
  if (untracked) status.push(`--untracked-files=${untracked}`)
  const entries = (await ask(folder, status, mustSeeAll)).split('\0')
  const found: NotCommitted[] = []
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index] ?? ''
    if (entry.length < 4) continue
    const state = entry.slice(0, 2)
    found.push({ state, path: entry.slice(3), from: /[RC]/.test(state) ? (entries[++index] ?? null) : null })
  }
  if (!found.some(({ state }) => /[MDT]$/.test(state))) return found
  const ignored = await leftOut(folder)
  // What is in the index is told, like git does it: a commit would take it along.
  const told = found.map((one) => (ignored.has(one.path) ? { ...one, state: `${one.state[0]} ` } : one))
  return told.filter(({ state }) => state !== '  ')
}
