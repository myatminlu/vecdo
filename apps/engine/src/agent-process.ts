import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { RequestError } from '@vecdo/protocol'

const KILL_AFTER_MS = 3_000
const LOGIN_TIMEOUT_MS = 5 * 60_000
const STDERR_TAIL = 2_000

/**
 * Waits until its input closes, then ends the process group of the CLI. The engine holds the other end of the input,
 * so agents do not keep working when the engine is killed.
 */
const WATCHER = 'cat >/dev/null; kill -TERM "-$1"; sleep 3; kill -KILL "-$1"'

/** A CLI that talks in lines. It and everything it starts share one process group. */
export class AgentProcess {
  /** The end of what the CLI wrote to stderr. */
  stderr = ''
  readonly lines: AsyncIterable<string>
  readonly #child: ChildProcessWithoutNullStreams
  readonly #closed: Promise<void>

  constructor(command: string[], { cwd, env }: { cwd: string; env: Record<string, string | undefined> }) {
    const [file = '', ...args] = command
    const child = spawn(file, args, { cwd, env, detached: true, stdio: 'pipe' })
    this.#child = child
    this.lines = createInterface({ input: child.stdout })
    this.#closed = new Promise((resolve) => child.on('close', () => resolve()))
    child.on('error', (error) => (this.stderr = error.message))
    child.stderr.on('data', (data) => (this.stderr = (this.stderr + data).slice(-STDERR_TAIL)))
    child.stdin.on('error', () => {}) // the CLI can end while we write to it, `lines` reports that
    if (child.pid === undefined) return

    const watcher = spawn('/bin/sh', ['-c', WATCHER, 'watcher', String(child.pid)], {
      detached: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    child.on('exit', () => {
      watcher.kill('SIGKILL')
      watcher.stdin.destroy()
      this.kill() // what the CLI started and left behind
      setTimeout(() => child.stdout.destroy(), 2 * KILL_AFTER_MS).unref()
    })
  }

  send(message: unknown): void {
    this.#child.stdin.write(`${JSON.stringify(message)}\n`)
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
    if (this.#child.pid === undefined) return
    try {
      process.kill(-this.#child.pid, signal)
    } catch {} // the whole group has ended
  }
}

/** Runs the sign-in command of a CLI. It opens the browser and ends when the user is done there. */
export async function runLogin(command: string[], env: Record<string, string | undefined>): Promise<void> {
  const login = new AgentProcess(command, { cwd: homedir(), env })
  const timer = setTimeout(() => login.kill(), LOGIN_TIMEOUT_MS)
  for await (const _ of login.lines); // the address of the page, in case the browser did not open
  await login.finish()
  clearTimeout(timer)
}

/** The environment without variables that would change the account or the behavior of a CLI. */
export function cleanEnv(extra: Record<string, string>): Record<string, string | undefined> {
  const inherited = Object.entries(process.env).filter(
    ([name]) => !/^(CLAUDE|ANTHROPIC|CODEX|OPENAI|VECDO_)/.test(name),
  )
  return { ...Object.fromEntries(inherited), ...extra }
}

/** Where a CLI is and the version it says, `null` when it is not installed or the chosen program is gone. */
export async function detectCli(
  name: string,
  chosen: string | null = null,
): Promise<{ path: string; version: string | null } | null> {
  let path: string
  try {
    path = findCli(name, chosen)
  } catch {
    return null
  }
  const said = await new Promise<string>((resolve) =>
    execFile(path, ['--version'], { timeout: 15_000, env: cleanEnv({}) }, (_, stdout) => resolve(String(stdout ?? ''))),
  )
  return { path, version: /\d+\.\d+\.\d+[\w.-]*/.exec(said)?.[0] ?? null }
}

/**
 * Finds an installed CLI, also when the app was not started from a terminal and `PATH` is short. A program that the user
 * has chosen is used as it is. When it is gone, nothing else is used in its place.
 */
export function findCli(name: string, chosen: string | null = null): string {
  if (chosen) {
    try {
      accessSync(chosen, constants.X_OK)
      return chosen
    } catch {
      throw new RequestError('not_found', `The program chosen for ${name} is not at ${chosen} any more`)
    }
  }
  const folders = [
    ...(process.env.PATH ?? '').split(delimiter),
    join(homedir(), '.local/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  for (const folder of folders) {
    const file = join(folder, name)
    try {
      accessSync(file, constants.X_OK)
      return file
    } catch {}
  }
  throw new RequestError('not_found', `${name} is not installed`)
}
