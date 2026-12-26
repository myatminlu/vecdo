import { accessSync, constants } from 'node:fs'
import type { Socket } from 'node:net'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { RequestError } from '@vecdo/protocol'
import { giveWay, givingWay } from './give-way.ts'
import { withoutSecrets } from './masking.ts'
import { type NotStarted, notStarted } from './not-started.ts'
import {
  cliFolders,
  endsWithItsProgram,
  gitAsksNobody,
  isWindows,
  killTree,
  startsInHelper,
  systemProgram,
} from './platform.ts'
import { type ChildProcessWithoutNullStreams, type ExecFileException, execFile, spawn } from './processes.ts'
import { takeNewFolders } from './registered-path.ts'
import { jobbed, noteStartFailure, programIn } from './windows-helper.ts'

const KILL_AFTER_MS = 3_000
const LOGIN_TIMEOUT_MS = 5 * 60_000
/** Nobody waits any more for a sign-in that was stopped, and what comes back from the browser then must find nothing. */
const KILL_LOGIN_AFTER_MS = 1_000
const STDERR_TAIL = 2_000

/**
 * Starts the CLI only after its watcher, in the same process group. The watcher waits until fd 3 closes, whose other end
 * only the engine holds, and then ends the group: politely first, then for sure, itself last. It ignores the polite end
 * that it sends to its own group, holds none of the pipes of the CLI, and is no child of the CLI, which never has to wait
 * for it. So a CLI never runs without its watcher, also when the engine is killed while it starts one, and agents do not
 * keep working when the engine is gone. It runs outside the guard, so cat and sleep by their whole paths, never by their
 * names, with which it would run what an agent made in a folder of PATH that stays open, like a temporary one; kill and
 * trap are of sh itself.
 */
export const START = [
  `( (trap "" TERM; '${systemProgram('cat')}' <&3 >/dev/null; kill -TERM 0; '${systemProgram('sleep')}' 3; kill -KILL 0) & ) </dev/null >/dev/null 2>&1`,
  'exec 3<&-',
  'exec "$0" "$@"',
].join('\n')

/** Whether a program can be started. A name without a folder is looked up in `PATH` when it starts. */
function runnable(file: string): boolean {
  if (!file.includes('/')) return true
  try {
    accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * The folder that each CLI of now was started in, by the id of its program. Only for the look at the computer on Windows
 * (computer-look.ts), which says no folder of a program itself.
 */
export const agentFolders: Map<number, string> = new Map()

/** A CLI that talks in lines. It and everything it starts share one process group. */
export class AgentProcess {
  /** The end of what the CLI wrote to stderr. */
  stderr = ''
  readonly lines: AsyncIterable<string>
  readonly #program: string
  readonly #child: ChildProcessWithoutNullStreams
  readonly #closed: Promise<void>

  /** `givesWay`: whether it and all it starts leave the processor to the user first (give-way.ts), like every agent. */
  constructor(
    command: string[],
    { cwd, env, givesWay = true }: { cwd: string; env: Record<string, string | undefined>; givesWay?: boolean },
  ) {
    this.#program = programIn(command)
    // On Windows the helper keeps the CLI and what it starts in a job, which ends with the helper: when it is stopped,
    // and when the engine ends, which ends the helper. Windows has no sh for the watcher below.
    const [file = '', ...args] = isWindows ? jobbed(command) : command
    // A program that is not there is started as it is, so that it fails as it always did, with ENOENT.
    const watched = !isWindows && runnable(file)
    const child = (
      watched
        ? spawn('/bin/sh', ['-c', START, ...(givesWay ? givingWay([file, ...args]) : [file, ...args])], {
            cwd,
            env,
            detached: true,
            stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
          })
        : spawn(file, args, { cwd, env, detached: !isWindows, stdio: 'pipe', windowsHide: true })
    ) as ChildProcessWithoutNullStreams
    this.#child = child
    const lines = createInterface({ input: child.stdout })
    this.lines = lines
    // Nothing tells the lines of an output that is closed before its end: they would wait for more for ever.
    child.stdout.on('close', () => lines.close())
    endsWithItsProgram(child)
    this.#closed = new Promise((resolve) => child.on('close', () => resolve()))
    child.on('error', (error) => (this.stderr = error.message))
    child.stderr.on('data', (data) => {
      this.stderr = (this.stderr + data).slice(-STDERR_TAIL)
      noteStartFailure(String(data)) // for the diagnostics, when Windows did not start a program
    })
    child.stdin.on('error', () => {}) // the CLI can end while we write to it, `lines` reports that
    const { pid } = child
    if (pid === undefined) return
    if (givesWay) giveWay(pid)
    agentFolders.set(pid, cwd)

    // The end of fd 3 that keeps the watcher waiting. Closing it, or the end of the engine, ends the group.
    const alive = watched ? (child.stdio[3] as Socket | null) : null
    alive?.on('error', () => {})
    child.on('exit', () => {
      agentFolders.delete(pid)
      alive?.destroy()
      this.kill() // what the CLI started and left behind
    })
  }

  send(message: unknown): void {
    this.#child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  /** How the CLI ended: its exit code, `null` while it runs or when it was stopped. */
  get exitCode(): number | null {
    return this.#child.exitCode
  }

  /** Why Windows did not start the CLI, `null` when nothing says so. */
  get notStarted(): NotStarted | null {
    return notStarted(this.stderr, this.#program)
  }

  /** Why it ended before its work was done: that it never started, else the last that it said, else `otherwise`. */
  ended(otherwise: string): Error {
    return this.notStarted ?? new Error(this.stderr.trim() || otherwise)
  }

  /** Tells the CLI that nothing more will come, and ends it if it does not finish by itself. */
  async finish(graceMs = 10_000): Promise<void> {
    this.#child.stdin.end()
    const timer = setTimeout(() => this.kill(), graceMs)
    await this.#closed
    clearTimeout(timer)
  }

  /** Ends the CLI and everything it started, politely first. */
  kill(graceMs = KILL_AFTER_MS): void {
    this.#signal('SIGTERM')
    setTimeout(() => this.#signal('SIGKILL'), graceMs).unref()
  }

  #signal(signal: NodeJS.Signals): void {
    killTree(this.#child, signal)
  }
}

/** How a sign-in command of a CLI ended, and the last that it said, which says why when it failed. */
export interface LoginEnd {
  /** `null` when it was stopped, like after five minutes or when the user skipped it. */
  code: number | null
  said: string
  /** How long it had waited for the browser when Vecdo ended it because of that, `null` when it ended otherwise. */
  waited: number | null
  /** Windows did not start it: `said` says why, and what the user does about it. */
  notStarted?: boolean
}

/**
 * Runs the sign-in command of a CLI. It opens the browser and ends when the user is done there, or when `signal` stops
 * it, like when the user skips it. A browser that refuses the account says so to the user alone: the CLI goes on waiting
 * then, for `waitMs` at most.
 */
export async function runLogin(
  command: string[],
  env: Record<string, string | undefined>,
  signal?: AbortSignal,
  waitMs = LOGIN_TIMEOUT_MS,
): Promise<LoginEnd> {
  signal?.throwIfAborted()
  // The browser that it may open is the user's, and would keep a lower priority for as long as it runs.
  const login = new AgentProcess(command, { cwd: homedir(), env, givesWay: false })
  const stop = () => login.kill(KILL_LOGIN_AFTER_MS)
  let waited: number | null = null
  const timer = setTimeout(() => {
    waited = waitMs
    stop()
  }, waitMs)
  signal?.addEventListener('abort', stop, { once: true })
  // The address of the page, in case the browser did not open, and why it failed.
  const said: string[] = []
  try {
    for await (const line of login.lines) if (line.trim()) said.push(line.trim())
    await login.finish()
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
  const { exitCode: code, notStarted } = login
  if (notStarted) return { code, said: notStarted.message, waited, notStarted: true }
  return { code, said: [...said.slice(-3), login.stderr.trim()].filter(Boolean).join('\n'), waited }
}

/**
 * Fails in plain words when the sign-in command of `name` did not come to its end by itself. Whether the login is signed
 * in is asked afterwards: a CLI can also end well without it.
 */
export function finishedLogin(name: string, { code, said, waited, notStarted }: LoginEnd): void {
  if (notStarted) throw new RequestError('invalid', said)
  if (waited !== null) throw new RequestError('unauthorized', waitedInVain(name, waited))
  if (code !== 0) throw new RequestError('unauthorized', didNotFinish(name, said))
}

/** What the browser said is not known: only that nothing came back from it. */
export const waitedInVain = (name: string, ms: number, byCode = false): string =>
  byCode
    ? `The sign-in of ${name} waited ${minutes(ms)} for the code, so Vecdo ended it. Try again, and paste the code that the browser shows.`
    : `The sign-in of ${name} waited ${minutes(ms)} for the browser, so Vecdo ended it. Try again, and finish it in the browser.`

/**
 * With the last that the CLI said, without addresses, whose queries may hold what the sign-in sends, and secrets.
 * `opened`: whether its page was opened, because without one there is nothing to finish in the browser. `byCode`: whether
 * the user pasted a code, which counts only once.
 */
export function didNotFinish(name: string, said: string, opened = true, byCode = false): string {
  const words = lastWords(said)
  const next = !opened
    ? ''
    : byCode
      ? ', and paste the new code that the browser shows'
      : ', and finish it in the browser'
  return `The sign-in of ${name} did not finish${words ? `: ${words}` : ''}. Try again${next}.`
}

export const lastWords = (said: string): string =>
  withoutSecrets(withoutAddresses(said).trim().split('\n').at(-1)?.trim() ?? '')

export function minutes(ms: number): string {
  const n = Math.max(1, Math.round(ms / 60_000))
  return `${n} minute${n === 1 ? '' : 's'}`
}

/** Where an address leads, without its user, path and query, which can hold what a sign-in sends. */
export function originOf(url: string): string {
  try {
    const { protocol, host } = new URL(url)
    return `${protocol}//${host}`
  } catch {
    return 'no address of the web'
  }
}

/** Every address in a text as only where it leads, so that no query of a sign-in gets into what Vecdo keeps or shows. */
export const withoutAddresses = (text: string): string =>
  text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, (url) => `${originOf(url)}/…`)

/**
 * The environment without variables that would change the account or the behavior of a CLI. Windows knows a variable by
 * its letters alone, and of two that differ only in capitals a program gets one: that is the one in `extra`.
 */
export function cleanEnv(extra: Record<string, string>, windows = isWindows): Record<string, string | undefined> {
  takeNewFolders()
  const given = new Set(windows ? Object.keys(extra).map((name) => name.toLowerCase()) : [])
  const inherited = Object.entries(process.env).filter(
    ([name]) => !/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|VECDO_)/.test(name) && !given.has(name.toLowerCase()),
  )
  return { ...Object.fromEntries(inherited), ...extra }
}

/**
 * What an agent gets beside: its git asks nobody for a sign-in. That of a reviewer also shows every commit as it is, never
 * what `git replace` puts in its place.
 */
export const envOf = ({ readOnly }: { readOnly: boolean }): Record<string, string> => ({
  ...gitAsksNobody(),
  ...(readOnly ? { GIT_NO_REPLACE_OBJECTS: '1' } : {}),
})

/** Why a program does not start now although it may a moment later: something holds its file, or the computer is full. */
const FOR_A_MOMENT = new Set(['EBUSY', 'ETXTBSY', 'EAGAIN', 'EMFILE', 'ENFILE', 'ENOMEM'])

/** Why a program that was started does not run, `null` when it did or when it may only be slow or held for a moment. */
export function whyItDoesNotRun(error: (Error & Partial<ExecFileException>) | null): string | null {
  if (!error || error.killed || FOR_A_MOMENT.has(String(error.code))) return null
  // Not the words of the program, which are in the message too: nobody knows what is in them.
  if (typeof error.code === 'number') return `it ended with ${error.code}`
  return error.signal ? `it ended with ${error.signal}` : error.message
}

/**
 * Where a CLI is and the version it says, `null` when it is not installed or the chosen program is gone. One that is there
 * but does not run, like the half of a file, throws with why. Of one that may only be slow or held for a moment, like
 * while a virus scanner looks at a new program, nothing is known: it has no version, and nobody hears that it is broken.
 */
export async function detectCli(
  name: string,
  chosen: string | null = null,
  places: string[] = [],
  timeout = 15_000,
): Promise<{ path: string; version: string | null } | null> {
  let path: string
  try {
    path = findCli(name, chosen, places)
  } catch {
    return null
  }
  const { error, stdout } = await new Promise<{ error: ExecFileException | null; stdout: string }>((resolve) => {
    try {
      execFile(path, ['--version'], { timeout, env: cleanEnv({}) }, (error, stdout) => resolve({ error, stdout }))
    } catch (error) {
      resolve({ error: error as ExecFileException, stdout: '' }) // like a file that something holds, or a damaged one
    }
  })
  const version = /\d+\.\d+\.\d+[\w.-]*/.exec(stdout)?.[0] ?? null
  const why = version ? null : whyItDoesNotRun(error)
  if (why) throw new Error(why)
  return { path, version }
}

/**
 * Finds an installed CLI, also when the app was not started from a terminal and `PATH` is short, and in `places`, where
 * the installer of the CLI puts it. A program that the user has chosen is used as it is. When it is gone, nothing else
 * is used in its place. Only whole folders count, so that a program of the same name in the folder of a project never
 * runs instead. On Windows the program is the .exe, because Node.js cannot start the .cmd of npm by itself, and never
 * an App Execution Alias of the Microsoft Store, which cannot start in the data guard (`startsInHelper`).
 */
export function findCli(name: string, chosen: string | null = null, places: string[] = []): string {
  if (chosen) {
    try {
      accessSync(chosen, constants.X_OK)
    } catch {
      throw new RequestError('not_found', `The program chosen for ${name} is not at ${chosen} any more`)
    }
    if (!startsInHelper(chosen)) throw fromTheStore(name, chosen)
    return chosen
  }
  takeNewFolders()
  const folders = [...(process.env.PATH ?? '').split(delimiter), ...cliFolders(), ...places].filter((folder) =>
    isAbsolute(folder),
  )
  let alias: string | null = null
  for (const folder of folders) {
    const file = join(folder, isWindows ? `${name}.exe` : name)
    try {
      accessSync(file, constants.X_OK)
    } catch {
      continue
    }
    if (startsInHelper(file)) return file
    alias ??= file
  }
  throw alias ? fromTheStore(name, alias) : new RequestError('not_found', `${name} is not installed`)
}

/** A CLI that is only an App Execution Alias of the Microsoft Store, which Windows cannot start in the data guard. */
const fromTheStore = (name: string, path: string) =>
  new RequestError(
    'not_found',
    `${name} at ${path} is an app of the Microsoft Store, which Windows cannot start in the data guard. Install ${name} with its own installer.`,
  )
