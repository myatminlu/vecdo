import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished } from 'vitest'
import { keepData, keepLogins, keepPrivate, keepUnreadable, minimumGuard } from '../src/guard.ts'

// A fake home folder with a data folder of Vecdo in it, and how a line of bash runs there in the minimum guard, for the
// tests of that guard. They are in more than one file, because the tests of a file run one after another, and each of
// these starts sandboxes, which takes long on a busy computer.

export const onMac = process.platform === 'darwin'
// Not in a temporary folder, which a guard treats as open.
export const base = fileURLToPath(new URL('../node_modules', import.meta.url))
/** What stands in the fake files: when it arrives where a command wrote, the command read one. */
export const MARK = 'FAKEKEY_minimum_guard_7f3a'

export interface World {
  /** Everything of the test. */
  folder: string
  home: string
  /** The data folder of Vecdo, with `engine.json`, the database, the accounts and the workspaces. */
  data: string
  /** `engine.json`. */
  file: string
  /** Where the commands write what they got. */
  out: string
  /** The workspace of the task, and the folder of its own account: what its guard opens. */
  workspace: string
  account: string
  /** The default login of another CLI, outside the data of Vecdo, and the one of the task's own. */
  otherLogin: string
  ownLogin: string
  /** A project of the user that has nothing to do with the task. */
  elsewhere: string
  /** The folders that only the agent of the task reads, like the one of its secrets. */
  readable?: string[]
  /** The git folder of the project of the task, and in it its own branches, which the runner opens too. */
  git?: string[]
}

/**
 * The folder of `world`: the same one for all tests of a file, of which each makes it anew. What is named to the guard
 * stays closed until the process ends. So with a folder of its own for each test, every guard also closed those of all
 * tests before it: its profile grew to eight times its size, and the last tests took ten times longer than alone.
 */
let place: string | null = null
let worlds = 0

/** A fake home folder with a data folder of Vecdo, named to the guard as the engine names the real ones. */
export function world(): World {
  place ??= realpathSync(mkdtempSync(join(base, '.minimum-test-')))
  const folder = place
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const home = join(folder, 'home')
  const data = join(home, 'vecdo')
  const file = join(data, 'engine.json')
  // Another one each time, so that a command that goes on after its test writes nothing into the next.
  const out = join(folder, `out-${++worlds}`)
  const workspace = join(data, 'workspaces/shop/task')
  const account = join(data, 'accounts/own')
  const elsewhere = join(home, 'Projects/blog')
  for (const path of [out, workspace, account, elsewhere, join(folder, 'pre')]) mkdirSync(path, { recursive: true })
  for (const path of ['accounts/other', 'workspaces/shop/other-task']) mkdirSync(join(data, path), { recursive: true })
  for (const path of ['.codex', '.claude', 'Library']) mkdirSync(join(home, path))
  writeFileSync(file, JSON.stringify({ url: 'ws://127.0.0.1:1', token: MARK }))
  writeFileSync(join(data, 'seal.key'), MARK)
  writeFileSync(join(data, 'accounts/other/auth.json'), MARK)
  writeFileSync(join(account, 'auth.json'), 'the own login')
  writeFileSync(join(data, 'workspaces/shop/other-task/notes.md'), 'of another task')
  writeFileSync(join(elsewhere, 'keep'), 'original')
  const otherLogin = join(home, '.codex/auth.json')
  const ownLogin = join(home, '.claude/.credentials.json')
  writeFileSync(otherLogin, MARK)
  writeFileSync(ownLogin, 'the own default login')
  const database = join(data, 'data.db')
  execFileSync('/usr/bin/sqlite3', [
    database,
    `create table notes (t text); insert into notes values ('${MARK}'); create table projects (access text); insert into projects values ('ask')`,
  ])
  writeFileSync(join(data, 'data.db.before-1'), readFileSync(database))
  symlinkSync(file, join(folder, 'pre/symlink'))
  // As the engine does when it starts.
  keepUnreadable(file, `${file}.new`, join(data, 'seal.key'))
  keepUnreadable(...['data.db', 'data.db-wal', 'data.db-shm', 'data.db.*'].map((name) => join(data, name)))
  keepPrivate(join(data, 'accounts'))
  keepLogins(otherLogin, ownLogin)
  keepData(data)
  const { HOME } = process.env
  process.env.HOME = home
  onTestFinished(() => {
    process.env.HOME = HOME
  })
  return { folder, home, data, file, out, workspace, account, otherLogin, ownLogin, elsewhere }
}

/** Runs a line of bash as the agent of the task would, in the minimum guard or outside every guard. */
export function run(
  at: World,
  script: string,
  guarded = true,
  more: Record<string, string> = {},
): { ok: boolean; said: string } {
  const command = ['/bin/bash', '-c', script]
  const own = [at.workspace, ...(at.git ?? []), at.account]
  const [file = '', ...args] = guarded
    ? minimumGuard(command, own, [], [at.ownLogin], undefined, null, at.readable)
    : command
  const { dev, ino } = statSync(at.file)
  const found = spawnSync(file, args, {
    cwd: at.workspace,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      ...{ F: at.file, D: at.data, O: at.out, P: at.folder, W: at.workspace, E: at.elsewhere, NODE: process.execPath },
      ...{ VOL: `${dev}/${ino}`, LOGIN: at.otherLogin, OWN_LOGIN: at.ownLogin, MARK },
      ...more,
    },
  })
  return { ok: found.status === 0, said: `${found.stdout}${found.stderr}` }
}

/**
 * Tries lines of bash one after another in one minimum guard, each as a command of its own that starts in the workspace,
 * with whether it has to work. One guard for all of them, because starting one takes long on a busy computer; a line
 * that went otherwise is named.
 */
export function tryEach(at: World, tried: [script: string, works: boolean][]): void {
  const all = tried.map((_, n) => `( eval "$S${n}" ) >/dev/null 2>&1; echo "$?"`).join('\n')
  const { said } = run(at, all, true, Object.fromEntries(tried.map(([script], n) => [`S${n}`, script])))
  const worked = said.trim().split('\n')
  // Every line said how it ended: a guard that did not start has tried nothing.
  expect(worked.join(' ')).toMatch(new RegExp(`^\\d+( \\d+){${tried.length - 1}}$`))
  expect(tried.map(([script], n) => [script, worked[n] === '0'])).toEqual(tried)
}

/** Whether a line is refused in the minimum guard, which started. */
export function refused(at: World, script: string, more: Record<string, string> = {}): boolean {
  rmSync(join(at.out, 'started'), { force: true })
  const { ok } = run(at, `echo started > "$O/started"; ${script}`, true, more)
  expect(existsSync(join(at.out, 'started')), script).toBe(true)
  return !ok
}

/** Whether what the fake files hold arrived where the command wrote. */
export function arrived(at: World): boolean {
  const got = join(at.out, 'got')
  return statSync(got, { throwIfNoEntry: false })?.isFile() === true && readFileSync(got).includes(MARK)
}

export const PYTHON = '/usr/bin/python3'
