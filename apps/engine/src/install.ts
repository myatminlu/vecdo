import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { AGENT_NAMES, type Params, RequestError, type Result } from '@vecdo/protocol'
import { findPrograms } from './guard.ts'
import { createOwn, makeOwnFolder } from './own-files.ts'
import { findOnPath, foundProgram, isWindows, killTree, windowsPowerShell } from './platform.ts'
import { spawn } from './processes.ts'
import type { Adapters } from './runner.ts'

// Installing what Vecdo needs, when the user clicks Install on the first launch, as the owner chose on 2026-12-10: the
// CLIs with the installers of their makers, and on Windows, which has no git of its own, Git for Windows with winget.
// Signing in stays in each CLI.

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

export interface Installing {
  adapters: Adapters
  /** Vecdo's data folder, where the scripts of the installers are kept to run. */
  dataDir: string
  /** The command line that runs a script: Windows PowerShell by default. Tests give their own. */
  shell?: (file: string) => string[]
  /** How a script is got: `fetch` by default. Tests give their own. */
  get?: typeof fetch
  /** How long getting a script may take, in all. */
  fetchMs?: number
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
  }
  return { path: found }
}

/** The installers that run, so that a second click or a repeated request waits for the same one. */
const running = new Map<What, Promise<Result<'agent.install'>>>()

/** Runs the installer, and says whether it worked, with the end of what it printed. */
export function install({ what }: Params<'agent.install'>, installing: Installing): Promise<Result<'agent.install'>> {
  const already = running.get(what)
  if (already) return already
  const started = (what === 'git' ? installGit() : installCli(what, installing)).finally(() => running.delete(what))
  running.set(what, started)
  return started
}

async function installGit(): Promise<Result<'agent.install'>> {
  // winget as it was found when the engine started, never by its name (`findPrograms`).
  const winget = isWindows ? foundProgram('winget') : null
  if (!winget) throw new RequestError('invalid', 'Vecdo cannot install git on this computer. Its own page says how.')
  const result = await run([
    ...[winget, 'install', '--id', 'Git.Git', '--exact', '--source', 'winget'],
    ...['--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'],
  ])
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
  what: Exclude<What, 'git'>,
  { adapters, dataDir, shell = inWindowsPowerShell, get = fetch, fetchMs = FETCH_MS }: Installing,
): Promise<Result<'agent.install'>> {
  const script = adapters[what].installScript?.() ?? null
  if (!script) {
    throw new RequestError('invalid', `Vecdo cannot install ${what} on this computer. Its own page says how.`)
  }
  const name = AGENT_NAMES[what]
  const yourself = `You can install ${name} yourself: run  irm ${script.address} | iex  in PowerShell.`
  let text: Buffer
  try {
    text = await fetchScript(script, get, fetchMs)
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
  const file = join(folder, `${what}-${randomUUID()}.ps1`)
  createOwn(file, readableByPowerShell(text))
  const result = await run(shell(file)).finally(() => {
    try {
      rmSync(file, { force: true })
    } catch {
      // Held by something, like an antivirus that looks at it: a file of another run is never run again.
    }
  })
  if (result.ok) return result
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
): Promise<Buffer> {
  const signal = AbortSignal.timeout(ms)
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
    if (signal.aborted) throw new Error(`it took longer than ${ms / 1000} seconds`)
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
function installerEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'))
}

/** Runs an installer, and says whether it worked, with the end of what it printed. */
function run([file = '', ...args]: string[]): Promise<Result<'agent.install'>> {
  return new Promise((resolve) => {
    let output = ''
    const keep = (data: Buffer) => {
      output = (output + data).slice(-OUTPUT_LENGTH)
    }
    // In a group of its own, so that a stop ends what the installer started too.
    const child = spawn(file, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: installerEnv(),
      detached: !isWindows,
      windowsHide: true,
    })
    const timer = setTimeout(() => killTree(child), TIMEOUT_MS)
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, output: error.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, output: output.trim() })
    })
  })
}
