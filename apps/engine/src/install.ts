import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { type Params, RequestError, type Result } from '@vecdo/protocol'
import { findPrograms } from './guard.ts'
import { findOnPath, foundProgram, isWindows, killTree } from './platform.ts'
import type { Adapters } from './runner.ts'

// Installing what Vecdo needs, when the user clicks Install on the first launch, as the owner chose on 2026-12-10: the
// CLIs with the installers of their makers, and on Windows, which has no git of its own, Git for Windows with winget.
// Signing in stays in each CLI.

/** What an installer printed last, enough to see why it failed. */
const OUTPUT_LENGTH = 4_000
/** An installer that takes longer than this is stopped. */
const TIMEOUT_MS = 15 * 60_000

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
const running = new Map<Params<'agent.install'>['what'], Promise<Result<'agent.install'>>>()

/** Runs the installer, and says whether it worked, with the end of what it printed. */
export function install({ what }: Params<'agent.install'>, adapters: Adapters): Promise<Result<'agent.install'>> {
  const already = running.get(what)
  if (already) return already
  const started = run(what, adapters).finally(() => running.delete(what))
  running.set(what, started)
  return started
}

async function run(what: Params<'agent.install'>['what'], adapters: Adapters): Promise<Result<'agent.install'>> {
  // winget as it was found when the engine started, never by its name (`findPrograms`).
  const winget = isWindows ? foundProgram('winget') : null
  const command =
    what === 'git'
      ? winget
        ? [
            ...[winget, 'install', '--id', 'Git.Git', '--exact', '--source', 'winget'],
            ...['--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'],
          ]
        : null
      : (adapters[what].installer?.() ?? null)
  if (!command) {
    throw new RequestError('invalid', `Vecdo cannot install ${what} on this computer. Its own page says how.`)
  }
  const [file = '', ...args] = command
  const result = await new Promise<Result<'agent.install'>>((resolve) => {
    let output = ''
    const keep = (data: Buffer) => {
      output = (output + data).slice(-OUTPUT_LENGTH)
    }
    // In a group of its own, so that a stop ends what the installer started too.
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: !isWindows, windowsHide: true })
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
  if (what === 'git') findGit()
  return result
}
