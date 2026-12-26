import { accessSync, constants } from 'node:fs'
import type { Socket } from 'node:net'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { RequestError } from '@vecdo/protocol'
import { giveWay, givingWay } from './give-way.ts'
import { cliFolders, endsWithItsProgram, isWindows, killTree, startsInHelper, systemProgram } from './platform.ts'
import { type ChildProcessWithoutNullStreams, execFile, spawn } from './processes.ts'
import { jobbed, noteStartFailure } from './windows-helper.ts'

const KILL_AFTER_MS = 3_000
const LOGIN_TIMEOUT_MS = 5 * 60_000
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
  readonly #child: ChildProcessWithoutNullStreams
  readonly #closed: Promise<void>

  /** `givesWay`: whether it and all it starts leave the processor to the user first (give-way.ts), like every agent. */
  constructor(
    command: string[],
    { cwd, env, givesWay = true }: { cwd: string; env: Record<string, string | undefined>; givesWay?: boolean },
  ) {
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

  /** Tells the CLI that nothing more will come, and ends it if it does not finish by itself. */
  async finish(graceMs = 10_000): Promise<void> {
    this.#child.stdin.end()
    const timer = setTimeout(() => this.kill(), graceMs)
    await this.#closed
    clearTimeout(timer)
  }

  /** Ends the CLI and everything it started, politely first. */
  kill(): void {
    this.#signal('SIGTERM')
    setTimeout(() => this.#signal('SIGKILL'), KILL_AFTER_MS).unref()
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
}

/**
 * Runs the sign-in command of a CLI. It opens the browser and ends when the user is done there, or when `signal` stops
 * it, like when the user skips it.
 */
export async function runLogin(
  command: string[],
  env: Record<string, string | undefined>,
  signal?: AbortSignal,
): Promise<LoginEnd> {
  signal?.throwIfAborted()
  // The browser that it may open is the user's, and would keep a lower priority for as long as it runs.
  const login = new AgentProcess(command, { cwd: homedir(), env, givesWay: false })
  const stop = () => login.kill()
  const timer = setTimeout(stop, LOGIN_TIMEOUT_MS)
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
  return { code: login.exitCode, said: [...said.slice(-3), login.stderr.trim()].filter(Boolean).join('\n') }
}

/** The environment without variables that would change the account or the behavior of a CLI. */
export function cleanEnv(extra: Record<string, string>): Record<string, string | undefined> {
  const inherited = Object.entries(process.env).filter(
    ([name]) => !/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|VECDO_)/.test(name),
  )
  return { ...Object.fromEntries(inherited), ...extra }
}

/** What a reviewer gets beside: git shows it every commit as it is, never what `git replace` puts in its place. */
export const envOf = ({ readOnly }: { readOnly: boolean }): Record<string, string> =>
  readOnly ? { GIT_NO_REPLACE_OBJECTS: '1' } : {}

/** Where a CLI is and the version it says, `null` when it is not installed or the chosen program is gone. */
export async function detectCli(
  name: string,
  chosen: string | null = null,
  places: string[] = [],
): Promise<{ path: string; version: string | null } | null> {
  let path: string
  try {
    path = findCli(name, chosen, places)
  } catch {
    return null
  }
  const said = await new Promise<string>((resolve) =>
    execFile(path, ['--version'], { timeout: 15_000, env: cleanEnv({}) }, (_, stdout) => resolve(String(stdout ?? ''))),
  )
  return { path, version: /\d+\.\d+\.\d+[\w.-]*/.exec(said)?.[0] ?? null }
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
