import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import {
  AGENT_NAMES,
  FAMILY_NAMES,
  type Family,
  type InstallNow,
  type Params,
  RequestError,
  type Result,
} from '@vecdo/protocol'
import type { AgentAdapter } from './adapter.ts'
import { cleanEnv } from './agent-process.ts'
import { type CliBefore, keepBefore } from './cli-before.ts'
import { causeOf, follow, type Source } from './downloads.ts'
import { findPrograms } from './guard.ts'
import { createOwn, makeOwnFolder } from './own-files.ts'
import {
  GIT_BY_HAND,
  type GitRelease,
  getGit,
  gitProgress,
  gitRelease,
  isOldGit,
  ownGit,
  whileGitComes,
} from './own-git.ts'
import {
  endsWithItsProgram,
  endTree,
  foundProgram,
  type freeOn,
  gitOnPath,
  isWindows,
  realPath,
  systemProgram,
  windowsPowerShell,
} from './platform.ts'
import { NO_GIT } from './problems.ts'
import { spawn } from './processes.ts'
import { registryText } from './registry.ts'
import type { Adapters } from './runner.ts'

// The native CLIs come from their makers, and so does git on a Windows or a Mac without one (own-git.ts).

/** What an installer printed last, enough to see why it failed. */
const OUTPUT_LENGTH = 4_000
/** An installer that takes longer than this is stopped. */
const TIMEOUT_MS = 15 * 60_000
/** How long getting the script of an installer may take. */
const FETCH_MS = 60_000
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
  /** The git that Vecdo gets where there is none: that of `gitRelease` by default. Tests give their own. */
  git?: GitRelease | null
  /** How long a download of git that broke off waits before it goes on. Shorter in tests. */
  retryMs?: number
  /** How much room a disk has: what the system says by default. Tests give their own. */
  free?: typeof freeOn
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
 * Where a git is that was installed after the engine started, as Windows tells the programs that start now: in a folder
 * that the user chose, or from another installer that only put it on PATH.
 */
function newlyInstalledGit(): string | null {
  const installed = ['HKCU', 'HKLM'].map((root) => registryText(`${root}\\Software\\GitForWindows`, 'InstallPath'))
  const paths = [
    registryText('HKCU\\Environment', 'Path'),
    registryText('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'Path'),
  ]
  const folders = [
    ...installed.flatMap((folder) => (folder ? [join(folder, 'cmd')] : [])),
    ...paths.flatMap((path) => path?.split(delimiter) ?? []),
  ]
  const places = folders.filter((folder) => isAbsolute(folder)).map((folder) => join(folder, 'git.exe'))
  return places.find((place) => existsSync(place)) ?? null
}

/** From now on everything finds the program at `path` by its name: the engine, and through PATH agents and terminals. */
export function putOnPath(path: string): void {
  process.env.PATH = `${dirname(path)}${delimiter}${process.env.PATH ?? ''}`
  findPrograms()
}

/**
 * Looks for git. On Windows also where its installer puts it when PATH of the engine does not have it yet, like right
 * after it was installed, and in the end the one that Vecdo got itself into `dataDir`: its folder joins PATH then, so
 * that the engine, the agents and the terminals find it at once.
 */
function lookForGit(dataDir?: string): string | null {
  const onPath = gitOnPath()
  const place = onPath ?? (isWindows ? (gitPlaces().find((path) => existsSync(path)) ?? newlyInstalledGit()) : null)
  const path = place ?? (dataDir ? ownGit(dataDir) : null)
  if (path && !onPath) putOnPath(path)
  // The git that the engine runs itself, once the user installed one.
  else if (path && !foundProgram('git')) findPrograms()
  return path
}

/**
 * Where git is, or how far the one is that comes. Until that has ended none is there: an installer that still writes has
 * its git.exe there before the rest of it, and who needs git waits for all of it. `release`: the one that Vecdo can get
 * where there is none.
 */
export function findGit(dataDir?: string, release: GitRelease | null = null): Result<'git.find'> {
  const getting = gitProgress()
  const path = getting === null ? lookForGit(dataDir) : null
  if (path || !release?.from) return { path, getting }
  return { path, getting, offer: { from: release.from, bytes: release.bytes } }
}

/**
 * Fails in plain words when there is no git, which every task needs, before anything is made. It looks again each time,
 * so that a git that the user installed meanwhile counts without a new start of the engine. Nothing that an agent made
 * is found this way: without git this engine had started no task, and so no agent.
 */
export function needGit(dataDir?: string): void {
  if (!findGit(dataDir).path) throw new RequestError('not_found', NO_GIT)
}

/**
 * The installers that run, so that a second click or a repeated request waits for the same one. `cancel`: the user wants
 * no more of it.
 */
const running = new Map<string, { update: boolean; cancel: AbortController; work: Promise<Result<'agent.install'>> }>()
const slot = (dataDir: string, what: What) => join(realPath(dataDir), what)

/** Runs the installer, and says whether it worked, with the end of what it printed. */
export function install(
  { what, update = false }: Params<'agent.install'>,
  installing: Installing,
): Promise<Result<'agent.install'>> {
  const key = slot(installing.dataDir, what)
  const already = running.get(key)
  if (already) return already.work
  const cancel = new AbortController()
  const work = (
    what === 'git' ? installGit(update, installing) : installCli(what, update, installing, cancel.signal)
  ).finally(() => running.delete(key))
  running.set(key, { update, cancel, work })
  return work
}

/**
 * Cancels the installer or the updater of a CLI that runs, and waits until it has ended with all that it started and the
 * CLI is as it was before, so that the next one can begin at once. It ends only what `install` began itself.
 */
export async function cancelInstall(dataDir: string, what: CliFamily): Promise<void> {
  const one = running.get(slot(dataDir, what))
  one?.cancel.abort()
  await one?.work.catch(() => {}) // whoever began it hears why
}

export function cliMaintenance(dataDir: string, family: CliFamily): 'install' | 'update' | undefined {
  const work = running.get(slot(dataDir, family))
  return work && (work.update ? 'update' : 'install')
}

/**
 * What is installed or updated now, which the end of the engine would cut off. Not what the user has just cancelled, nor
 * a newer git in place of Vecdo's own, which the next start gets by itself.
 */
export function installsNow(dataDir: string): InstallNow[] {
  return (['git', ...CLI_FAMILIES] as const).flatMap((what) => {
    const one = running.get(slot(dataDir, what))
    if (!one || one.cancel.signal.aborted || (what === 'git' && one.update)) return []
    return [{ what, update: one.update }]
  })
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

/** Runs what unpacks a program of Vecdo's own, and tries it, as `getCopy` asks for it. `signal` ends it. */
export const unpacks =
  (signal?: AbortSignal) =>
  (command: string[], cwd = homedir()): Promise<Result<'agent.install'>> =>
    run(command, cwd, installerEnv(), signal)

/**
 * Gets git where there is none: that of `gitRelease` into Vecdo's own folder, which needs no administrator, and where
 * that does not work, like in a network that only Windows itself gets through, the same one with its installer, which
 * may ask an administrator. `update`: a newer one in place of Vecdo's own. A git of the user is never touched.
 */
async function installGit(
  update: boolean,
  { dataDir, git = gitRelease(), get = fetch, retryMs, free, signal }: Installing,
): Promise<Result<'agent.install'>> {
  if (update ? !isOldGit(dataDir, git) : findGit(dataDir).path) return { ok: true, output: 'Git is already installed.' }
  if (!git) throw new RequestError('invalid', 'Vecdo cannot install git on this computer. Its own page says how.')
  const start = unpacks(signal)
  const getting = { get, signal, retryMs, free }
  // An update counts from the next start of the engine: agents use the older one now, and nobody waits for it.
  if (update) {
    const { ok, output } = await getGit(git, dataDir, start, getting)
    return { ok, output }
  }
  return whileGitComes(async (progress) => {
    const { full, ...own } = await getGit(git, dataDir, start, { ...getting, progress })
    if (full) return own
    // Not where the user installed one themselves meanwhile.
    const installer = own.ok || signal?.aborted || lookForGit(dataDir) ? null : git.installer()
    if (installer) {
      progress(1)
      await start(installer)
    }
    if (!lookForGit(dataDir)) return { ...own, ok: false, help: GIT_BY_HAND }
    return own.ok ? own : { ok: true, output: 'Git is installed.' }
  })
}

/** A CLI as `detect` of its adapter finds it. An error: it is there and does not start. */
type Found = { path: string; version: string | null } | Error | null

const works = (found: Found): found is Exclude<Found, Error | null> => found !== null && !(found instanceof Error)

/**
 * Installs or updates a CLI, unless it is there already. What does not end well leaves the CLI as it was before, whoever
 * ended it: the user (`cancel`), the end of the engine or the installer itself. What counts then is what is there, not
 * what was pressed or what the installer said.
 */
async function installCli(
  what: CliFamily,
  update: boolean,
  installing: Installing,
  cancel: AbortSignal,
): Promise<Result<'agent.install'>> {
  const { adapters, dataDir, signal: closing } = installing
  const adapter = adapters[what]
  const script = adapter.installScript?.() ?? null
  if (!script) {
    throw new RequestError('invalid', `Vecdo cannot install ${what} on this computer. Its own page says how.`)
  }
  const name = AGENT_NAMES[what]
  const look = async (): Promise<Found> => (await adapter.detect?.().catch((error: Error) => error)) ?? null
  // One that does not run is as good as none, like the half of a file that an installer left when a restart ended it: the
  // installer puts a whole one in its place, or else `removeHalf` of its adapter makes room for that.
  const found = await look()
  if (update && found instanceof Error) {
    throw new RequestError('invalid', `This computer does not start ${name} (${found.message}). Install it again.`)
  }
  const before = found instanceof Error ? null : found
  const refreshed = async (result: Result<'agent.install'>) =>
    closing?.aborted ? result : ((await installing.afterChange?.(what)) ?? result)
  if (!update && before) return refreshed({ ok: true, output: `${name} is already installed.` })
  if (update && (!before || !canUpdateCli(adapters, what, before.path))) {
    throw new RequestError('invalid', `Update ${name} using the installer or package manager that installed it.`)
  }
  const folder = join(dataDir, SCRIPTS)
  let kept: CliBefore | null = null
  if (before && makeOwnFolder(folder, dataDir)) {
    try {
      kept = await keepBefore(before.path, join(folder, `${what}.before`))
    } catch {
      return { ok: false, output: `The disk has no room to update ${name}. Make room on it, then try again.` }
    }
  }
  try {
    const signal = closing ? AbortSignal.any([closing, cancel]) : cancel
    const ran = await runInstaller(what, before?.path ?? null, script, { ...installing, signal })
    const result = ran.ok ? await refreshed(ran) : ran
    if (result.ok) return result

    // One that is whole, as its installer says, stays also when this computer does not start it: a virus scanner may hold
    // it, and the user allow it there.
    if (!ran.ok) await adapter.removeHalf?.().catch(() => {}) // held by something: the next installer tries again
    let now = await look()
    let isBack = false
    if (!works(now) && (await kept?.putBack())) {
      now = await look()
      isBack = works(now)
    }
    if (closing?.aborted) return result
    if (!cancel.aborted) return isBack ? { ...result, output: withMore(result.output, IS_BACK) } : result
    // It was done already when the user cancelled it, and only its last words were missing.
    if (works(now) && !isBack && (!before || isOther(now, before))) {
      return await refreshed({ ok: true, output: `${name} is ${update ? 'updated' : 'installed'}.` })
    }
    if (before && !works(now)) {
      const why = now ? `does not start any more (${now.message})` : 'is gone'
      return { ok: false, output: `The update was cancelled, but ${name} ${why}. Install it again.` }
    }
    return wasCancelled(what, update)
  } finally {
    kept?.forget()
  }
}

/** The answer to who began an installation or an update that the user cancelled: nothing of it is there, and nothing failed. */
export const wasCancelled = (what: CliFamily, update: boolean): Result<'agent.install'> => ({
  ...{ ok: false, cancelled: true },
  output: `The ${update ? 'update' : 'installation'} of ${AGENT_NAMES[what]} was cancelled.`,
})

/** After why an update did not work, where it had left nothing that starts. */
const IS_BACK = 'Vecdo put the earlier version back.'

/** `text` with one more sentence in its last line, which is the one that the app shows. */
const withMore = (text: string, more: string) => (text ? `${text}${/[.!?]$/.test(text) ? '' : '.'} ${more}` : more)

/** Whether it surely has another version than before. */
const isOther = (now: { version: string | null }, before: { version: string | null }) =>
  now.version !== null && before.version !== null && now.version !== before.version

/**
 * Runs the updater of the CLI at `program`, or else the script of the CLI's maker, the one of `irm <address> | iex` on
 * its page, as a file. Vecdo gets it itself, over https only and only from the maker's own servers, also where the
 * address leads elsewhere, and keeps it in its data folder to run it with Windows PowerShell. Not as `irm | iex` in a
 * hidden PowerShell with -EncodedCommand, as before: antivirus programs stop that as software that hijacks an app, like
 * McAfee on the computer of a tester on 2026-12-12.
 */
async function runInstaller(
  what: CliFamily,
  program: string | null,
  script: NonNullable<ReturnType<NonNullable<AgentAdapter['installScript']>>>,
  { adapters, dataDir, scriptCommand, get = fetch, fetchMs = FETCH_MS, signal, beforeChange }: Installing,
): Promise<Result<'agent.install'>> {
  const adapter = adapters[what]
  const name = AGENT_NAMES[what]
  const command = program !== null && adapter.updateCli?.(program)
  if (command) {
    if (signal?.aborted) return STOPPED
    beforeChange?.()
    return run(command, dataDir, { ...installerEnv(true), ...adapter.ownEnv?.() }, signal)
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
  let result = STOPPED
  try {
    if (program === null) await adapter.removeHalf?.().catch(() => {}) // held by something: the installer says so
    if (!signal?.aborted) {
      beforeChange?.()
      const command =
        scriptCommand?.(file) ??
        (script.interpreter ? [systemProgram(script.interpreter), file] : inWindowsPowerShell(file))
      result = await run(command, folder, { ...installerEnv(!!script.interpreter), ...adapter.ownEnv?.() }, signal)
    }
  } finally {
    try {
      rmSync(file, { force: true })
    } catch {
      // Held by something, like an antivirus that looks at it: a file of another run is never run again.
    }
  }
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
async function fetchScript(script: Source, get: typeof fetch, ms: number, stop?: AbortSignal): Promise<Buffer> {
  const timeout = AbortSignal.timeout(ms)
  const signal = stop ? AbortSignal.any([stop, timeout]) : timeout
  try {
    const text = await upTo(await follow(script, get, signal), SCRIPT_BYTES)
    if (text.length === 0) throw new Error('it was empty')
    if (text.toString('utf8', 0, 512).trimStart().startsWith('<')) throw new Error('it was a web page, not a script')
    return text
  } catch (error) {
    if (timeout.aborted) throw new Error(`it took longer than ${ms / 1000} seconds`)
    if (stop?.aborted) throw new Error('Vecdo is shutting down')
    throw causeOf(error)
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

/** What an installer says that did not begin because the engine ends. Who cancelled one hears that instead. */
const STOPPED: Result<'agent.install'> = { ok: false, output: 'Vecdo is shutting down.' }

/**
 * Runs an installer, and says whether it worked, with the end of what it printed. One that is stopped answers once
 * nothing of it runs any more.
 */
function run(
  [file = '', ...args]: string[],
  cwd = homedir(),
  env = installerEnv(),
  signal?: AbortSignal,
): Promise<Result<'agent.install'>> {
  if (signal?.aborted) return Promise.resolve(STOPPED)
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
    let ending: Promise<void> | null = null
    const stop = () => {
      ending ??= endTree(child)
    }
    const timer = setTimeout(stop, TIMEOUT_MS)
    signal?.addEventListener('abort', stop, { once: true })
    const end = async (result: Result<'agent.install'>) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      await ending
      resolve(result)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    endsWithItsProgram(child)
    child.on('error', (error) => void end({ ok: false, output: error.message }))
    child.on('close', (code) => void end({ ok: code === 0, output: output.trim() }))
  })
}
