import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EngineClient } from '@vecdo/client'
import type { ChatEvent, DeviceSigner, EngineInfo, Family } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { appSigner, makeKey } from '../src/device-key.ts'
import { renameOver } from '../src/own-files.ts'
import { realPath } from '../src/platform.ts'
import type { Secrets } from '../src/secrets.ts'

/**
 * A test of something that does not work on Windows yet. Vecdo for Windows is built step by step: each such test runs
 * there again once its part works, so that the job on Windows checks everything else meanwhile.
 */
export const notOnWindowsYet = test.skipIf(process.platform === 'win32')

/**
 * How long a stop of an agent that listens may take: less than the five seconds after which the engine kills it. The
 * runners of GitHub start and end processes on Windows so slowly at times that only macOS and Linux can tell the two
 * apart; on Windows a stop only has to end.
 */
export const STOPS_WITHIN_MS = process.platform === 'win32' ? 15_000 : 4_500

/**
 * For the waits of a test file: how long the test that runs may still take, less a second. A wait for what a process or
 * a turn brings gets all the time of its test, which is the time of the project for a slow computer (vitest.config.ts),
 * and still says what was not there. Less is a guess of how fast the computer is: a Mac of GitHub started an engine
 * later than 10 s (run 50753826780), and a Mac with the tests of several tasks at once needed more than 4 s for a turn
 * and what the Decider thinks of it, which start git about 30 times.
 */
export function timeLeft(): () => number {
  let ends = 0
  beforeEach(({ task }) => {
    ends = realNow() + task.timeout - 1_000
  })
  return () => Math.max(0, ends - realNow())
}

/** The clock of the computer itself, which no test moves or stops, unlike that of the engine. */
const realNow = performance.now.bind(performance)

export function temporaryFolder(): string {
  const folder = realPath(mkdtempSync(join(tmpdir(), 'vecdo-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
  return folder
}

/**
 * Writes a file that another program may read at any moment, like the plan of a pretended GitHub: it finds all of what
 * was there or all of this. Written in its place, the file is empty for a moment, and who reads it then fails.
 */
export function writeWhole(file: string, text: string): void {
  writeFileSync(`${file}.new`, text)
  renameOver(`${file}.new`, file)
}

/**
 * Waits until a new file in `folder` gets a time of change after `than`, so that what a test writes there next is newer.
 * That time comes from a clock of the system which may stand behind Date.now(): on Linux it moves only with the ticks of
 * the kernel, which come late on a busy machine, and a file written 3 ms after a moment had a time that was not after it
 * (run 52940050065). So the time of a file tells when it is so, and no number of milliseconds.
 */
export function untilFilesAreNewer(than: number, folder: string): void {
  const ends = realNow() + 5_000
  for (;;) {
    // Looked at before the file is written, so that a machine that stood still for a while gets one more try.
    const isLast = realNow() > ends
    const file = join(folder, `.time-${randomUUID()}`)
    writeFileSync(file, '')
    const { ctimeMs } = statSync(file)
    // Node tries again, where Windows still holds a new file for a moment, only with `recursive`.
    rmSync(file, { recursive: true, force: true, maxRetries: 5 })
    if (ctimeMs > than) return
    if (isLast) throw new Error(`A new file in ${folder} still has the time ${ctimeMs}, which is not after ${than}`)
  }
}

/** A git repository with one commit. `folder`: where, like outside the temporary folders, in which deleting is free. */
export function temporaryRepository(folder = temporaryFolder()): string {
  writeFileSync(join(folder, 'README.md'), '# Test\n')
  const git = (...args: string[]) => execFileSync('git', ['-C', folder, ...args], { stdio: 'pipe' })
  git('init', '--quiet', '--initial-branch=main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  // The files as written, also where git is set to change line ends, like Git for Windows by default.
  git('config', 'core.autocrlf', 'false')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'First')
  return folder
}

/** Whether git knows hooks that its settings define by a name, like [hook "lint"], which came with 2.54. */
export const knowsNamedHooks = (() => {
  const said = /(\d+)\.(\d+)/.exec(execFileSync('git', ['version'], { encoding: 'utf8' }))
  const [major, minor] = [Number(said?.[1]), Number(said?.[2])]
  return major > 2 || (major === 2 && minor >= 54)
})()

/** Whether git also runs one without a name, like [hook], as 2.54 does and later versions do not: git itself says it. */
export const knowsHooksWithoutName =
  knowsNamedHooks &&
  spawnSync(
    'git',
    [
      ...['-C', import.meta.dirname, '-c', 'hook.event=reference-transaction', '-c', 'hook.command=x'],
      ...['hook', 'list', 'reference-transaction'],
    ],
    { stdio: 'ignore' },
  ).status === 0

/** A repository that knows a server, `origin`: another folder on this disk, to which nothing is pushed. */
export function withServer(repository = temporaryRepository()): string {
  const server = join(temporaryFolder(), 'server.git')
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', server], { stdio: 'pipe' })
  execFileSync('git', ['-C', repository, 'remote', 'add', 'origin', server], { stdio: 'pipe' })
  return repository
}

/** Secrets in the memory of the test, never in the keychain of this computer. */
export function memorySecrets(): Secrets & { kept: Map<string, string> } {
  const kept = new Map<string, string>()
  return {
    kept,
    save: async (id, secret) => void kept.set(id, secret),
    remove: async (id) => void kept.delete(id),
    command: (id) => `echo ${kept.get(id)}`,
    saveText: async (id, text) => void (text === null ? kept.delete(id) : kept.set(id, text)),
    readText: async (id) => kept.get(id) ?? null,
  }
}

/** The app of the user of each engine of a test, by its folder: the first app, whose word counts. */
const apps = new Map<string, DeviceSigner>()

/** A device like the app of the user, with a key of its own, which the key of the terminal of this engine brings in. */
export function appOf(dataDir: string, name = 'Test app'): DeviceSigner {
  return appSigner(dataDir, { id: randomUUID(), name, tied: false, privateKey: makeKey().privateKey })
}

/**
 * Connects like the app of the user does, with its device, so that what it grants counts. `device`: another device, or
 * `null` for a connection with the key of the engine alone, which only reads.
 */
export async function connect(
  engine: Pick<EngineInfo, 'url' | 'token'> & { dataDir?: string },
  device?: DeviceSigner | null,
): Promise<EngineClient> {
  const { url, token, dataDir } = engine
  let signer = device ?? null
  if (device === undefined && dataDir) {
    signer = apps.get(dataDir) ?? appOf(dataDir)
    apps.set(dataDir, signer)
  }
  const client = await EngineClient.connect({ url, token, device: signer })
  onTestFinished(() => client.close())
  return client
}

export async function addAccount(
  client: EngineClient,
  family: Family,
  label: string = family,
  home: string | null = null,
) {
  return (await client.request('account.add', { id: randomUUID(), family, label, home })).id
}

/** A chat in a new workspace of a new repository. `others`: repositories that its task may change too. */
export async function newChat(client: EngineClient, repository = temporaryRepository(), others: string[] = []) {
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  if (others.length > 0) await client.request('project.repositories', { projectId: project.id, paths: others })
  const workspace = await client.request('workspace.create', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Test' },
    ...(others.length > 0 ? { repositories: others } : {}),
  })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Test' })
  return { project, workspace, chat }
}

export async function collect(client: EngineClient, chatId: string, afterSeq = 0): Promise<ChatEvent[]> {
  const events: ChatEvent[] = []
  await client.watch(chatId, afterSeq, (event) => events.push(event))
  return events
}

export const isEnd = (e: ChatEvent) =>
  ['turn.finished', 'turn.failed', 'turn.stopped', 'turn.paused'].includes(e.event.type)

export const ended = (events: ChatEvent[], turns = 1, timeout = 20_000) =>
  vi.waitFor(() => expect(events.filter(isEnd)).toHaveLength(turns), { timeout })

export const textOf = (events: ChatEvent[]) =>
  events.map(({ event }) => (event.type === 'text.delta' ? event.text : '')).join('')

/**
 * Whether a process still runs. One that has ended but whose new parent has not collected it yet, a zombie, counts as
 * ended: it runs nothing, though `kill(pid, 0)` still finds it. Busy machines like those of CI can keep one for a while.
 */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  // Windows keeps no zombies.
  if (process.platform === 'win32') return true
  try {
    if (process.platform === 'linux') {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      // The state comes after the name, which is in brackets and may contain anything.
      return stat.slice(stat.lastIndexOf(')') + 2).charAt(0) !== 'Z'
    }
    return !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })
      .trim()
      .startsWith('Z')
  } catch {
    return false // it ended in between
  }
}

/** Changes the database file directly, like a program that got around the guard, while no engine has it open. */
export function writeDatabase(dataDir: string, change: (db: Database.Database) => void): void {
  const db = new Database(join(dataDir, 'data.db'))
  try {
    change(db)
  } finally {
    db.close()
  }
}

/** Leaves the API keys without a budget for a month, which only an older Vecdo could have made. While no engine runs. */
export const withoutBudget = (dataDir: string): void =>
  writeDatabase(dataDir, (db) => void db.prepare('update account set budget = null').run())
