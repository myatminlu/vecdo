import { existsSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { type Params, RequestError } from '@vecdo/protocol'
import { type IPty, spawn } from 'node-pty'
import { cleanEnv } from './agent-process.ts'
import { isWindows, powerShell, systemProgram } from './platform.ts'
import { execFile } from './processes.ts'
import type { Store } from './store.ts'

/** What a terminal has shown lately, for a client that opens it again. Not stored. */
const KEPT = 100_000
/** Output that comes at once is sent together. */
const GATHER_MS = 5
/** A client that has this much unsent output makes the shell wait, like a slow terminal does. */
const BEHIND_BYTES = 1024 * 1024
const CATCH_UP_MS = 50
/** A terminal that no client has open ends after this, so a lost connection can come back to it. */
const ALONE_MS = 10 * 60_000
/** A shell that does not end on the hangup of a close is killed after this. On Windows it counts as ended then. */
const KILL_AFTER_MS = 3_000

/** A client that has terminals open. */
export interface Viewer {
  output(id: string, data: string): void
  exited(id: string, exitCode: number | null): void
  /** Output it has not sent yet, in bytes. */
  behind(): number
}

interface Terminal {
  pty: IPty
  workspaceId: string
  recent: string
  unsent: string
  viewers: Set<Viewer>
  gathering: NodeJS.Timeout | null
  waiting: NodeJS.Timeout | null
  alone: NodeJS.Timeout | null
  /** The size of the client. On Windows the shell gets it only once it has shown something, see `#resize`. */
  size: { cols: number; rows: number }
  hasShown: boolean
  /** Set by `close`. Clients then hear that it was closed, whatever the shell does on the hangup. */
  closing: NodeJS.Timeout | null
  ended: Promise<void>
  /** Tells everybody that it has ended, once. */
  end: (exitCode: number | null) => void
}

/**
 * The shell of the user, as a login shell, which reads the profile of the user like a terminal app does. On Windows
 * PowerShell, the newer one when it is installed, like Windows Terminal opens it.
 */
export function userShell(): string[] {
  if (isWindows) return [powerShell(), '-NoLogo']
  // By its whole path, as a login sets it, never one found by its name on PATH.
  const shell = [process.env.SHELL, userInfo().shell].find((path) => path && isAbsolute(path)) ?? '/bin/sh'
  return ['bash', 'zsh', 'fish', 'sh', 'ksh', 'dash', 'tcsh', 'csh'].includes(basename(shell)) ? [shell, '-l'] : [shell]
}

/**
 * Shells of the user in the folders of tasks, for the terminal of the tool panel. The user types, not an agent, so
 * nothing here goes through the data guard or `permit`. Only clients that have opened a terminal get its output.
 */
export class Terminals {
  readonly #store: Store
  readonly #shell: string[]
  readonly #aloneMs: number
  readonly #open = new Map<string, Terminal>()

  constructor(store: Store, { shell = userShell(), aloneMs = ALONE_MS } = {}) {
    this.#store = store
    this.#shell = shell
    this.#aloneMs = aloneMs
  }

  /** Opening it again, also from another client, gives the same shell and what it has shown lately. */
  open({ id, workspaceId, cols, rows }: Params<'terminal.open'>, viewer: Viewer): { output: string } {
    const { path, name, archivedAt, projectId } = this.#store.getWorkspace(workspaceId)
    if (archivedAt !== null)
      throw new RequestError('invalid', `"${name}" is archived. Restore it to open a terminal in it.`)
    const known = this.#open.get(id)
    if (known && known.workspaceId !== workspaceId) {
      throw new RequestError('invalid', `Terminal ${id} belongs to another task`)
    }
    // A chat of This computer is about the computer, not about the agent's folder: its terminal starts at home.
    const cwd = this.#store.getProject(projectId).computer ? homedir() : path
    const terminal = known ?? this.#start(id, workspaceId, cwd, cols, rows)
    terminal.viewers.add(viewer)
    if (terminal.alone) clearTimeout(terminal.alone)
    terminal.alone = null
    if (known) this.#resize(known, cols, rows)
    return { output: terminal.recent }
  }

  write(id: string, data: string): void {
    this.#get(id).pty.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    this.#resize(this.#get(id), cols, rows)
  }

  /**
   * Tells the shell its size. One that has ended a moment ago, which only its `exit` tells, has none any more. node-pty
   * says so with an error, on Windows also later, for what waited there until the shell showed something first. That one
   * nothing hears, and it would end the engine with every task.
   */
  #resize(terminal: Terminal, cols: number, rows: number): void {
    terminal.size = { cols, rows }
    if (isWindows && !terminal.hasShown) return
    try {
      terminal.pty.resize(cols, rows)
    } catch {}
  }

  /**
   * Ends the shell with a hangup, like closing a terminal window does, and kills it when it does not end by itself. Clients
   * hear `terminal.exited` without an exit code. Closing one that has ended already does nothing.
   */
  close(id: string): void {
    const terminal = this.#open.get(id)
    if (!terminal || terminal.closing) return
    // On Windows node-pty ends every program of the terminal itself, and has no signal to end them harder: asked for one it
    // throws, here in a timer, where nothing hears it and the engine ends.
    const forSure = () => (isWindows ? terminal.end(null) : terminal.pty.kill('SIGKILL'))
    terminal.closing = setTimeout(forSure, KILL_AFTER_MS)
    terminal.closing.unref()
    // A shell that waits for a slow client cannot end either, also not when it is killed.
    this.#goOn(terminal)
    terminal.pty.kill()
  }

  /**
   * What runs in a terminal now, which closing it would stop, like `node` for `pnpm dev`: the programs in front of its
   * shell, also the rest of a pipe whose first program has ended, like `cat data.csv | python import.py`, else a job
   * stopped with Ctrl+Z. `null` while the shell waits for a command. Jobs started with `&` are not told: shells keep
   * helpers in the background too, like those of a prompt, and from outside they look the same. `null` on Windows, whose
   * terminals do not say.
   */
  async running(id: string): Promise<string | null> {
    const terminal = this.#open.get(id)
    if (!terminal || terminal.closing || isWindows) return null
    return runningIn(terminal.pty.pid, await processTable())
  }

  /** Whether a program runs in one of the terminals of a task now, like `pnpm dev`. */
  async busyTask(workspaceId: string): Promise<boolean> {
    const ids = [...this.#open].filter(([, terminal]) => terminal.workspaceId === workspaceId).map(([id]) => id)
    return (await Promise.all(ids.map((id) => this.running(id)))).some((program) => program !== null)
  }

  /** The process ids of the shells of a task, which end with its folder (`closeTask`). */
  shellsOf(workspaceId: string): number[] {
    return [...this.#open.values()].filter((one) => one.workspaceId === workspaceId).map(({ pty }) => pty.pid)
  }

  /** Ends the shells of a task, before its folder goes. Waits until they have ended. */
  async closeTask(workspaceId: string): Promise<void> {
    const ofTask = [...this.#open].filter(([, terminal]) => terminal.workspaceId === workspaceId)
    for (const [id] of ofTask) this.close(id)
    await Promise.all(ofTask.map(([, terminal]) => terminal.ended))
  }

  /** A client has gone. Its terminals keep running for a while, so that it can open them again. */
  leave(viewer: Viewer): void {
    for (const [id, terminal] of this.#open) {
      if (!terminal.viewers.delete(viewer) || terminal.viewers.size > 0) continue
      terminal.alone = setTimeout(() => this.close(id), this.#aloneMs)
      terminal.alone.unref()
    }
  }

  /** When the engine stops. Waits until every shell has ended, so that none is left behind. */
  async closeAll(): Promise<void> {
    const ended = [...this.#open.values()].map((terminal) => terminal.ended)
    for (const id of this.#open.keys()) this.close(id)
    let timer: NodeJS.Timeout | undefined
    // In case a shell is not even ended by the kill.
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, KILL_AFTER_MS + 2_000)
    })
    await Promise.race([Promise.all(ended), late])
    clearTimeout(timer)
  }

  #get(id: string): Terminal {
    const terminal = this.#open.get(id)
    if (!terminal) throw new RequestError('not_found', `No open terminal ${id}`)
    return terminal
  }

  #start(id: string, workspaceId: string, cwd: string, cols: number, rows: number): Terminal {
    if (!existsSync(cwd)) throw new RequestError('not_found', `The folder of this task is gone: ${cwd}`)
    const [file = '/bin/sh', ...args] = this.#shell
    const pty = spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env: environment() })
    const { promise: ended, resolve } = Promise.withResolvers<void>()
    const terminal: Terminal = {
      ...{ pty, workspaceId, recent: '', unsent: '', viewers: new Set<Viewer>() },
      ...{ gathering: null, waiting: null, alone: null, closing: null },
      ...{ size: { cols, rows }, hasShown: false, ended },
      end: (exitCode) => {
        if (this.#open.get(id) !== terminal) return
        this.#flush(id, terminal)
        const timers = [terminal.gathering, terminal.waiting, terminal.alone, terminal.closing]
        for (const timer of timers) if (timer) clearTimeout(timer)
        this.#open.delete(id)
        // A shell like zsh ends with a code of its own on the hangup of a close.
        for (const viewer of terminal.viewers) viewer.exited(id, terminal.closing ? null : exitCode)
        resolve()
      },
    }
    this.#open.set(id, terminal)
    // An error of its pipes, like when they close while it still writes, is thrown where nothing hears it, unless somebody
    // listens. The shell has ended then, which `exit` tells.
    const pipes = pty as unknown as NodeJS.EventEmitter
    pipes.on('error', () => {})
    pty.onData((data) => {
      terminal.recent = keepEnd(terminal.recent + data)
      terminal.unsent += data
      terminal.gathering ??= setTimeout(() => this.#flush(id, terminal), GATHER_MS)
    })
    pty.onExit(({ exitCode, signal }) => terminal.end(signal ? null : exitCode))
    return terminal
  }

  #flush(id: string, terminal: Terminal): void {
    if (terminal.gathering) clearTimeout(terminal.gathering)
    terminal.gathering = null
    if (!terminal.unsent) return
    if (!terminal.hasShown) {
      terminal.hasShown = true
      const { cols, rows } = terminal.size
      if (cols !== terminal.pty.cols || rows !== terminal.pty.rows) this.#resize(terminal, cols, rows)
    }
    const isBehind = () => [...terminal.viewers].some((viewer) => viewer.behind() > BEHIND_BYTES)
    // What it still writes while it closes does not go to a client that is behind: only its end does.
    const { unsent } = terminal
    terminal.unsent = ''
    if (terminal.closing && isBehind()) return
    for (const viewer of terminal.viewers) viewer.output(id, unsent)
    // The shell waits until slow clients have caught up, instead of filling the memory.
    if (terminal.waiting || terminal.closing || !isBehind()) return
    terminal.pty.pause()
    terminal.waiting = setInterval(() => {
      if (!isBehind()) this.#goOn(terminal)
    }, CATCH_UP_MS)
  }

  /** Lets a shell that waits for a slow client write again. */
  #goOn(terminal: Terminal): void {
    if (!terminal.waiting) return
    clearInterval(terminal.waiting)
    terminal.waiting = null
    terminal.pty.resume()
  }
}

const execFileAsync = promisify(execFile)

/** A process as `ps` of macOS and Linux tells it. */
export interface ProcessRow {
  pid: number
  ppid: number
  /** Its group. */
  pgid: number
  /** The group in front of its terminal. */
  tpgid: number
  /** Like `S`, `R+` or `T` for stopped. */
  stat: string
  /** Its program, a name or a path. */
  comm: string
}

/** Every process, from `ps`; none when it cannot say. */
async function processTable(): Promise<ProcessRow[]> {
  try {
    const fields = ['pid=', 'ppid=', 'pgid=', 'tpgid=', 'stat=', 'comm=']
    const { stdout } = await execFileAsync(systemProgram('ps'), ['-A', '-o', fields.join(',')], {
      timeout: 2_000,
      maxBuffer: 8 << 20,
    })
    return stdout.split('\n').flatMap((line) => {
      const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line)
      if (!found) return []
      const [, pid, ppid, pgid, tpgid, stat = '', comm = ''] = found
      return [{ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), tpgid: Number(tpgid), stat, comm }]
    })
  } catch {
    return []
  }
}

/**
 * What runs in the terminal of the shell `shell`, from the processes `rows`: the last program of the group in front of
 * the terminal when that is not the shell's own, else the last job of the shell stopped with Ctrl+Z. Programs that the
 * shell started come first, like `pnpm` (its `node`) before the `esbuild` that `pnpm dev` starts in turn, and the last
 * of a pipe. `null` when the shell waits for a command.
 */
export function runningIn(shell: number, rows: readonly ProcessRow[]): string | null {
  const own = rows.find(({ pid }) => pid === shell)
  if (!own) return null
  const name = (row: ProcessRow | undefined) => (row ? basename(row.comm).replace(/^-/, '') || null : null)
  /** The last of `found` that the shell started itself, else the last of them. */
  const first = (found: ProcessRow[]) => {
    const started = found.filter(({ ppid }) => ppid === shell)
    return name((started.length > 0 ? started : found).at(-1))
  }
  if (own.tpgid > 0 && own.tpgid !== own.pgid) {
    const ahead = rows.filter(({ pgid, pid }) => pgid === own.tpgid && pid !== shell)
    if (ahead.length > 0) return first(ahead)
  }
  const parents = new Map(rows.map(({ pid, ppid }) => [pid, ppid]))
  /** Whether a process descends from the shell, so that it is one of its jobs and not of another terminal. */
  const fromShell = (pid: number) => {
    let at = parents.get(pid)
    for (let depth = 0; at !== undefined && at > 1 && depth < 64; depth++) {
      if (at === shell) return true
      at = parents.get(at)
    }
    return false
  }
  const stopped = rows.filter(({ pid, stat }) => pid !== shell && stat.startsWith('T') && fromShell(pid))
  return stopped.length > 0 ? first(stopped) : null
}

/** The end of the output, from the beginning of a line, so that it does not start in the middle of a sequence. */
function keepEnd(output: string): string {
  if (output.length <= KEPT) return output
  const end = output.slice(-KEPT)
  const line = end.indexOf('\n')
  return line >= 0 ? end.slice(line + 1) : end
}

/** Without the settings of the engine and the agents. A login shell reads those of the user again. */
function environment(): Record<string, string> {
  const extra: Record<string, string> = { TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Vecdo' }
  // Apps that macOS starts have no language, and without UTF-8 the shell breaks letters like Burmese ones. Windows has
  // none of these.
  if (!isWindows && !(process.env.LANG || process.env.LC_ALL || process.env.LC_CTYPE)) {
    extra.LANG = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8'
  }
  const env = cleanEnv(extra)
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined))
}
