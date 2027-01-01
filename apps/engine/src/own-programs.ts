import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Result } from '@vecdo/protocol'
import { type FixedFile, type Getting, getFile, isDiskFull, whyNotGot } from './downloads.ts'
import { createOwn, makeOwnFolder } from './own-files.ts'
import { freeOn } from './platform.ts'

// The programs that Vecdo gets from their makers into its own data folder: git (own-git.ts) and that of GitHub
// (own-gh.ts). Which file it is and its SHA-256 are in the code: another one never runs. Each copy is in a folder of its
// own with its version, and counts only once it is whole and was tried. Nothing in the guard writes in the data folder
// (`keepData`), so no agent changes what the engine runs from there.

/** A program to get: a file, and what unpacks it into the folder that it is in. */
export interface OwnRelease extends FixedFile {
  version: string
  /** How much room it takes once it is unpacked, in bytes. */
  unpacked: number
  unpack: (file: string) => string[]
}

/** What is the same for each version of a program. */
export interface OwnProgram {
  /** Its name for the user, at the start of a sentence. */
  name: string
  /** Where its copies are in the data folder. */
  folder: string
  /** The program itself in a copy. */
  at: (copy: string) => string
}

/** The file that says that a copy is whole and was tried: one that broke off half way has none. */
const WHOLE = 'whole'

/** The copies of a program in the data folder that are whole, the newest first. */
function copies({ folder, at }: OwnProgram, dataDir: string): string[] {
  const madeAt = (copy: string) => statSync(join(copy, WHOLE), { throwIfNoEntry: false })?.mtimeMs ?? 0
  try {
    return readdirSync(join(dataDir, folder))
      .map((name) => join(dataDir, folder, name))
      .filter((copy) => existsSync(join(copy, WHOLE)) && existsSync(at(copy)))
      .sort((one, other) => madeAt(other) - madeAt(one))
  } catch {
    return [] // Vecdo never got one
  }
}

/** The program that Vecdo got itself, `null` when it has none. */
export function ownCopy(program: OwnProgram, dataDir: string): string | null {
  const [newest] = copies(program, dataDir)
  return newest ? program.at(newest) : null
}

/** Whether Vecdo has a copy of its own, but not of the one that this version of Vecdo gets. */
export function isOldCopy(program: OwnProgram, dataDir: string, release: OwnRelease | null): boolean {
  const [newest] = copies(program, dataDir)
  return !!release && !!newest && !basename(newest).startsWith(`${release.version}-`)
}

/** Removes what is left of older copies and of those that broke off. When the engine starts, so that nothing uses them. */
export function tidyCopies(program: OwnProgram, dataDir: string): void {
  const [newest] = copies(program, dataDir)
  let names: string[] = []
  try {
    names = readdirSync(join(dataDir, program.folder))
  } catch {
    return // Vecdo never got one
  }
  for (const name of names) {
    const copy = join(dataDir, program.folder, name)
    // In the background, because it may have thousands of files. One that a program still uses goes the next time.
    if (copy !== newest) void rm(copy, { recursive: true, force: true }).catch(() => {})
  }
}

export type Run = (command: string[], cwd: string) => Promise<Result<'agent.install'>>

/** `full`: the disk has no room for it, so nothing else gets it there either. */
export type Got = Result<'agent.install'> & { full?: true }

export type GettingCopy = Getting & {
  free?: typeof freeOn | undefined
  /** Makes the folders that the unpacking needs. */
  prepare?: (copy: string) => void
  /** What the copy needs before it is tried, like settings of its own. */
  finish?: (copy: string) => Promise<Result<'agent.install'>>
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`
/** With less than this a disk is full: what broke off then had no room. */
const FULL = 50_000_000

/** Gets a program, tries it, and only then lets the engine find it. It never throws for what can go wrong on a computer. */
export async function getCopy(
  program: OwnProgram,
  release: OwnRelease,
  dataDir: string,
  run: Run,
  { free = freeOn, prepare, finish, ...getting }: GettingCopy,
): Promise<Got> {
  const { name } = program
  // Before the download, which has room where the unpacking, seven times as large, has none any more. A disk that does
  // not say how much is free is tried.
  const needs = release.bytes + release.unpacked
  const room = (await free(dataDir)) ?? needs
  if (room < needs) {
    const output = `${name} needs ${megabytes(needs)} on the disk, and only ${megabytes(room)} are free. Make room on it, then try again.`
    return { ok: false, full: true, output }
  }
  const copy = join(dataDir, program.folder, `${release.version}-${randomUUID().slice(0, 8)}`)
  if (!makeOwnFolder(copy, dataDir)) throw new Error(`${copy} could not be made`)
  const file = join(copy, basename(new URL(release.address).pathname))
  let whole = false
  try {
    try {
      await getFile(release, file, getting)
    } catch (error) {
      if (getting.signal?.aborted) return { ok: false, output: 'Vecdo is shutting down.' }
      const output = `Vecdo could not download ${name}: ${whyNotGot(error, release)}`
      return { ok: false, output, ...(isDiskFull(error) ? { full: true } : {}) }
    }
    prepare?.(copy)
    let done = await run(release.unpack(file), copy)
    if (done.ok && finish) done = await finish(copy)
    if (done.ok) done = await run([program.at(copy), '--version'], copy)
    if (!done.ok) {
      // It unpacks without a word, also when another program took the room meanwhile.
      if (((await free(dataDir)) ?? FULL) < FULL) {
        const output = `Vecdo downloaded ${name}, but the disk is full. Make room on it, then try again.`
        return { ok: false, full: true, output }
      }
      const said = done.output.split('\n').filter(Boolean).at(-1)
      return {
        ok: false,
        output: `Vecdo downloaded ${name}, but this computer did not let it start${said ? ` (${said})` : ''}: its antivirus or a policy may have stopped it.`,
      }
    }
    createOwn(join(copy, WHOLE), `${release.version}\n`)
    whole = true
    return { ok: true, output: done.output }
  } finally {
    try {
      if (whole) rmSync(file, { force: true })
      else await rm(copy, { recursive: true, force: true, maxRetries: 5 })
    } catch {
      // Held by something, like an antivirus that looks at it: gone the next time the engine starts.
    }
  }
}
