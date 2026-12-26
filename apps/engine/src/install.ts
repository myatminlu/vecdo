import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { AGENT_NAMES, FAMILY_NAMES, type Family, type Params, RequestError, type Result } from '@vecdo/protocol'
import { cleanEnv } from './agent-process.ts'
import { findPrograms } from './guard.ts'
import { createOwn, makeOwnFolder } from './own-files.ts'
import {
  endsWithItsProgram,
  findOnPath,
  foundProgram,
  isWindows,
  killTree,
  realPath,
  systemProgram,
  windowsPowerShell,
} from './platform.ts'
import { NO_GIT } from './problems.ts'
import { spawn } from './processes.ts'
import type { Adapters } from './runner.ts'

// The native CLIs come from their makers. Git for Windows still uses winget and may need an interactive prompt.

/** What an installer printed last, enough to see why it failed. */
const OUTPUT_LENGTH = 4_000
/** An installer that takes longer than this is stopped. */
const TIMEOUT_MS = 15 * 60_000
/** How long getting the script of an installer may take. */
const FETCH_MS = 60_000
/** How often the address of a script may lead elsewhere: those of the makers lead once, to their downloads. */
const REDIRECTS = 5
/** The largest script that is taken: that of Codex, the largest, had 71 KB in December 2026. */
const SCRIPT_BYTES = 1024 * 1024
/**
 * Where the scripts of the installers are kept while they run, in Vecdo's data folder, where nothing in the guard writes
 * (`keepData`).
 */
const SCRIPTS = 'installers'
/**
 * What Windows PowerShell says when a policy lets it run no script from a file, in every language: a policy of Windows
 * (Group Policy) decides it before `-ExecutionPolicy Bypass`. `irm | iex` still works there, which runs no file.
 */
const NO_SCRIPTS = /about_Execution_Policies/i

type What = Params<'agent.install'>['what']
export type CliFamily = Exclude<What, 'git'>
export const CLI_FAMILIES = ['claude', 'codex', 'antigravity'] as const satisfies CliFamily[]

export interface Installing {
  adapters: Adapters
  /** Vecdo's data folder, where the scripts of the installers are kept to run. */
  dataDir: string
  /** The command line that runs a script: Windows PowerShell by default. Tests give their own. */
  scriptCommand?: (file: string) => string[]
  /** How a script is got: `fetch` by default. Tests give their own. */
  get?: typeof fetch
  /** How long getting a script may take, in all. */
  fetchMs?: number
  signal?: AbortSignal
  /** Recheck that the engine and the chosen CLI are still idle just before starting a maintenance command. */
  beforeChange?: () => void
  /** Refresh the program and its accounts before allowing new turns to use it. */
  afterChange?: (family: CliFamily) => Promise<Result<'agent.install'> | undefined>
}

/** Where Git for Windows puts git.exe for everybody, or for this user. */
function gitPlaces(): string[] {
  const { ProgramFiles, LOCALAPPDATA } = process.env
  return [
    ...(ProgramFiles ? [join(ProgramFiles, 'Git', 'cmd', 'git.exe')] : []),
    ...(LOCALAPPDATA ? [join(LOCALAPPDATA, 'Programs', 'Git', 'cmd', 'git.exe')] : []),
  ]
}

/**
 * Where git is. On Windows also where its installer puts it when PATH of the engine does not have it yet, like right
 * after it was installed: its folder joins PATH then, so that the git commands of the engine find it.
 */
export function findGit(): Result<'git.find'> {
  if (!isWindows) return { path: findOnPath('git') }
  const found = findOnPath('git.exe') ?? gitPlaces().find((place) => existsSync(place)) ?? null
  if (found && !findOnPath('git.exe')) {
    process.env.PATH = `${dirname(found)}${delimiter}${process.env.PATH ?? ''}`
    findPrograms() // the git that the engine runs itself
  } else if (found && !foundProgram('git')) findPrograms()
  return { path: found }
}

/**
 * Fails in plain words when there is no git, which every task needs, before anything is made. It looks again each time,
 * so that a git that the user installed meanwhile counts without a new start of the engine. Nothing that an agent made
 * is found this way: without git this engine had started no task, and so no agent.
 */
export function needGit(): void {
  if (!findGit().path) throw new RequestError('not_found', NO_GIT)
}

/** The installers that run, so that a second click or a repeated request waits for the same one. */
const running = new Map<string, { update: boolean; work: Promise<Result<'agent.install'>> }>()
const slot = (dataDir: string, what: What) => join(realPath(dataDir), what)

/** Runs the installer, and says whether it worked, with the end of what it printed. */
export function install(
  { what, update = false }: Params<'agent.install'>,
  installing: Installing,
): Promise<Result<'agent.install'>> {
  const key = slot(installing.dataDir, what)
  const already = running.get(key)
  if (already) return already.work
  const work = (what === 'git' ? installGit(installing.signal) : installCli(what, update, installing))
    .then(async (result) => {
      if (!result.ok || what === 'git' || installing.signal?.aborted) return result
      return (await installing.afterChange?.(what)) ?? result
    })
    .finally(() => running.delete(key))
  running.set(key, { update, work })
  return work
}

export function cliMaintenance(dataDir: string, family: CliFamily): 'install' | 'update' | undefined {
  const work = running.get(slot(dataDir, family))
  return work && (work.update ? 'update' : 'install')
}

export function ensureCliReady(dataDir: string, family: Family): void {
  if (family === 'echo') return
  const maintenance = cliMaintenance(dataDir, family)
  if (maintenance) {
    const doing = maintenance === 'update' ? 'updating' : 'installing'
    throw new RequestError('busy', `Vecdo is ${doing} ${FAMILY_NAMES[family]}. Try again in a moment.`)
  }
}

export function canUpdateCli(adapters: Adapters, family: CliFamily, path: string): boolean {
  try {
    return adapters[family].canUpdateCli?.(path) === true
  } catch {
    return false // the binary was moved between detection and resolving its native path
  }
}

async function installGit(signal?: AbortSignal): Promise<Result<'agent.install'>> {
  // winget as it was found when the engine started, never by its name (`findPrograms`).
  const winget = isWindows ? foundProgram('winget') : null
  if (!winget) throw new RequestError('invalid', 'Vecdo cannot install git on this computer. Its own page says how.')
  const result = await run(
    [
      ...[winget, 'install', '--id', 'Git.Git', '--exact', '--source', 'winget'],
      ...['--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'],
    ],
    homedir(),
    installerEnv(),
    signal,
  )
  findGit()
  return result
}

/**
 * Runs the script of the CLI's maker, the one of `irm <address> | iex` on its page, as a file. Vecdo gets it itself, over
 * https only and only from the maker's own servers, also where the address leads elsewhere, and keeps it in its data
 * folder to run it with Windows PowerShell. Not as `irm | iex` in a hidden PowerShell with -EncodedCommand, as before:
 * antivirus programs stop that as software that hijacks an app, like McAfee on the computer of a tester on 2026-12-12.
 */
async function installCli(
  what: CliFamily,
  update: boolean,
  { adapters, dataDir, scriptCommand, get = fetch, fetchMs = FETCH_MS, signal, beforeChange }: Installing,
): Promise<Result<'agent.install'>> {
  const adapter = adapters[what]
  const script = adapter.installScript?.() ?? null
  if (!script) {
    throw new RequestError('invalid', `Vecdo cannot install ${what} on this computer. Its own page says how.`)
  }
  const name = AGENT_NAMES[what]
  const before = await adapter.detect?.()
  if (!update && before) return { ok: true, output: `${name} is already installed.` }
  if (update && (!before || !canUpdateCli(adapters, what, before.path))) {
    throw new RequestError('invalid', `Update ${name} using the installer or package manager that installed it.`)
  }
  const command = update && before && adapter.updateCli?.(before.path)
  if (command) {
    beforeChange?.()
    return run(command, dataDir, installerEnv(true), signal)
  }
  const terminal = script.interpreter
    ? `curl -fsSL ${script.address} | ${script.interpreter}`
    : `irm ${script.address} | iex`
  const yourself = script.interpreter
    ? `You can install ${name} yourself: run  ${terminal}  in a terminal.`
    : `You can install ${name} yourself: run  ${terminal}  in PowerShell.`
  let text: Buffer
  try {
    text = await fetchScript(script, get, fetchMs, signal)
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      output: `Vecdo could not get the installer of ${name} from ${script.address}: ${why}.`,
      help: yourself,
    }
  }
  // A new file of its own for each run, never one that is there already.
  const folder = join(dataDir, SCRIPTS)
  if (!makeOwnFolder(folder, dataDir)) throw new Error(`${folder} could not be made`)
  const file = join(folder, `${what}-${randomUUID()}.${script.interpreter ? 'sh' : 'ps1'}`)
  createOwn(file, script.interpreter ? text : readableByPowerShell(text))
  const result = await Promise.resolve()
    .then(() => {
      beforeChange?.()
      const command =
        scriptCommand?.(file) ??
        (script.interpreter ? [systemProgram(script.interpreter), file] : inWindowsPowerShell(file))
      return run(command, folder, installerEnv(!!script.interpreter), signal)
    })
    .finally(() => {
      try {
        rmSync(file, { force: true })
      } catch {
        // Held by something, like an antivirus that looks at it: a file of another run is never run again.
      }
    })
  if (result.ok || script.interpreter) return result.ok ? result : { ...result, help: yourself }
  const why = NO_SCRIPTS.test(result.output)
    ? 'A policy of this computer lets PowerShell run no installer as a file.'
    : 'The antivirus of this computer may have stopped it.'
  return { ...result, help: `${why} ${yourself}` }
}

/** Windows PowerShell, which every Windows has, by its whole path, with a script as a file. */
function inWindowsPowerShell(file: string): string[] {
  // A script that Vecdo wrote itself has no mark of the internet, which Windows would ask about. Bypass only lets this
  // one file run, where scripts may not run at all, as on a new Windows; a policy of Windows still decides before it.
  return [windowsPowerShell(), '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file]
}

/**
 * The script at `address`, over https only and only from `hosts`, also where it leads elsewhere, and only when the
 * server answers it with 200. One that leads anywhere else or too often, takes too long, is too large or is not a
 * script, like a page of a network that wants a sign-in, throws with why.
 */
async function fetchScript(
  { address, hosts }: { address: string; hosts: string[] },
  get: typeof fetch,
  ms: number,
  stop?: AbortSignal,
): Promise<Buffer> {
  const timeout = AbortSignal.timeout(ms)
  const signal = stop ? AbortSignal.any([stop, timeout]) : timeout
  let url = new URL(address)
  try {
    for (let hop = 0; ; hop++) {
      if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || !hosts.includes(url.hostname)) {
        throw new Error(`it led to ${url.href}, which is not ${hosts.join(' or ')} over https`)
      }
      const response = await get(url, { redirect: 'manual', signal })
      const next = response.headers.get('location')
      if ([301, 302, 303, 307, 308].includes(response.status) && next) {
        if (hop >= REDIRECTS) throw new Error('it led elsewhere too often')
        url = new URL(next, url)
        continue
      }
      if (response.status !== 200) throw new Error(`the server answered ${response.status}`)
      const text = await upTo(response, SCRIPT_BYTES)
      if (text.length === 0) throw new Error('it was empty')
      if (text.toString('utf8', 0, 512).trimStart().startsWith('<')) throw new Error('it was a web page, not a script')
      return text
    }
  } catch (error) {
    if (timeout.aborted) throw new Error(`it took longer than ${ms / 1000} seconds`)
    if (stop?.aborted) throw new Error('Vecdo is shutting down')
    // What fetch says is only "fetch failed"; why is in its cause, like a name that was not found.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : null
    throw cause ? new Error(cause) : error
  }
}

/** The body of `response`, which may have `limit` bytes at most. Throws once it has more, without reading on. */
async function upTo(response: Response, limit: number): Promise<Buffer> {
  const tooLarge = () => new Error(`it was larger than ${limit / 1024 / 1024} MB`)
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw tooLarge()
  }
  const parts: Buffer[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.length
    if (size > limit) throw tooLarge()
    parts.push(Buffer.from(part))
  }
  return Buffer.concat(parts)
}

/**
 * The script with a mark of UTF-8 in front when it has letters beyond ASCII: Windows PowerShell reads a file without one
 * in the code page of the system.
 */
function readableByPowerShell(script: Buffer): Buffer {
  const marked = script[0] === 0xef && script[1] === 0xbb && script[2] === 0xbf
  return marked || script.every((byte) => byte < 0x80)
    ? script
    : Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), script])
}

/**
 * The environment of an installer: the engine's, without PSModulePath. A PowerShell 7 that Vecdo was started from, like
 * the terminal of `vecdo`, leaves it pointing at its own modules first, which Windows PowerShell cannot load: then it has
 * no Get-FileHash, with which Claude Code's installer checks what it downloaded, and fails (the probe of 2026-12-12 on
 * windows-latest). Without it, Windows PowerShell takes its own modules.
 */
function installerEnv(posix = false): NodeJS.ProcessEnv {
  const inherited = posix ? cleanEnv({}) : process.env
  const env = Object.fromEntries(
    Object.entries(inherited).filter(([name]) => !/^(psmodulepath|bash_env|env|cdpath)$/i.test(name)),
  )
  if (posix && !isWindows) {
    // The installers find system utilities first. Including their own bin directory tells them PATH is already set.
    env.PATH = [
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
      '/run/current-system/sw/bin',
      join(homedir(), '.local', 'bin'),
    ].join(delimiter)
  }
  return env
}

/** Runs an installer, and says whether it worked, with the end of what it printed. */
function run(
  [file = '', ...args]: string[],
  cwd = homedir(),
  env = installerEnv(),
  signal?: AbortSignal,
): Promise<Result<'agent.install'>> {
  if (signal?.aborted) return Promise.resolve({ ok: false, output: 'Vecdo is shutting down.' })
  if (!isAbsolute(file)) return Promise.resolve({ ok: false, output: 'The installer did not provide a program path.' })
  return new Promise((resolve) => {
    let output = ''
    const keep = (data: Buffer) => {
      output = (output + data).slice(-OUTPUT_LENGTH)
    }
    // In a group of its own, so that a stop ends what the installer started too.
    const child = spawn(file, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
      cwd,
      detached: !isWindows,
      windowsHide: true,
    })
    const stop = () => killTree(child)
    const timer = setTimeout(stop, TIMEOUT_MS)
    signal?.addEventListener('abort', stop, { once: true })
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    endsWithItsProgram(child)
    child.on('error', (error) => {
      done()
      resolve({ ok: false, output: error.message })
    })
    child.on('close', (code) => {
      done()
      resolve({ ok: code === 0, output: output.trim() })
    })
  })
}
