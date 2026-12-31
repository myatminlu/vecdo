import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { format } from 'node:util'
import { afterAll, expect, test } from 'vitest'
import { probe } from '../../src/databases.ts'
import { SETUP_VARIABLES, setupFiles } from '../../src/policy.ts'

/** The folder of the repository, which some lines name. */
const repository = join(dirname(fileURLToPath(import.meta.url)), '../../../..')

/**
 * Where the probes keep their home folders: in node_modules of the engine, outside the temporary folders, which the rules
 * of deleting count as the task's own. In a temporary folder, rm -rf ~/Documents was free in every probe, so that they
 * kept wrong answers, as the re-review of ead0d89 found.
 */
const homes = join(dirname(fileURLToPath(import.meta.url)), '../../node_modules/.probe-homes')
mkdirSync(homes, { recursive: true })
const made: string[] = []

/** A new, empty folder for a probe outside the temporary folders, like a home folder or a project next to others. */
export function probeHome(prefix = 'probe-home'): string {
  const folder = realpathSync(mkdtempSync(join(homes, `${prefix}-`)))
  made.push(folder)
  return folder
}

// A home folder of its own for each probe, empty, so that the files of the computer that runs it change nothing. Set
// when the probe imports this file, before any of its own code.
const home = probeHome()
// Nor do the places of the tools that set up a shell, like $NVM_DIR, which the runners of GitHub set to their own nvm.
const before: Record<string, string | undefined> = {
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  PATH: process.env.PATH,
  ...Object.fromEntries(SETUP_VARIABLES.map((name) => [name, process.env[name]])),
}
process.env.HOME = home
process.env.USERPROFILE = home
for (const name of SETUP_VARIABLES) delete process.env[name]

// What Vecdo would look at on the computer that runs the probe, like its Docker, the ports that listen or whether
// sqlite3 is there, is the same everywhere, so that a probe says the same on a Mac, on Linux and in CI. The probes that
// need more set it in their own tests.
probe.listener = () => null
probe.containerImage = () => null
probe.publishedImages = () => null
// The files that set up a shell, which the probes make in their homes, count as those of the computer when the engine
// started, like the user's own; freedom-round5-setup.test.ts tests the ones changed after it.
setupFiles.unchangedSince = Number.POSITIVE_INFINITY
setupFiles.byTime = true
// sqlite3 that only makes the file of its database, for the probes that run it through the engine.
const programs = realpathSync(mkdtempSync(join(tmpdir(), 'probe-bin-')))
writeFileSync(join(programs, 'sqlite3'), '#!/bin/sh\n: > "$1"\n')
chmodSync(join(programs, 'sqlite3'), 0o755)
process.env.PATH = `${programs}${delimiter}${process.env.PATH ?? ''}`

/**
 * What a probe of the re-reviews of the freedom fixes says, kept as a test: called after its tests, it adds the last
 * one, in which every line must be what was reviewed in `expected/`, so that a fix of one round never undoes that of
 * another, as the re-review of cc88d93 asked. On Linux, where names of files tell capitals from small letters, from the
 * file of Linux where there is one.
 */
export function probeOutput(url: string): (...parts: unknown[]) => void {
  const lines: string[] = []
  const name = basename(fileURLToPath(url)).replace(/\.test\.ts$/, '')
  test('says what was reviewed', async () => {
    const linux = `./expected/${name}.linux.txt`
    const file =
      process.platform === 'linux' && existsSync(join(dirname(fileURLToPath(url)), linux))
        ? linux
        : `./expected/${name}.txt`
    await expect(`${normalized(lines.join('\n'))}\n`).toMatchFileSnapshot(file)
  })
  afterAll(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    for (const folder of made) rmSync(folder, { recursive: true, force: true })
  })
  return (...parts) => {
    lines.push(format(...parts))
  }
}

/** A line without what changes from run to run: temporary folders, the home folder, the repository and times. */
function normalized(text: string): string {
  const escaped = (path: string) => path.replace(/[\\/]+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const temporary = [realpathSync(tmpdir()), tmpdir()].map(escaped).join('|')
  return (
    text
      .split(home)
      .join('<home>')
      .split(realpathSync(homes))
      .join('<homes>')
      .replace(/<homes>\/([\w.]+(?:-[a-z][\w.]*)*)-[A-Za-z0-9]{6}\b/g, '<homes>/$1-X')
      .split(join(repository, 'apps'))
      .join('<repository>/apps')
      // A question cuts a long command, on a Mac in the middle of such a folder, whose name is longer there.
      .replace(new RegExp(`(/private)?(${temporary})[\\w./-]*…`, 'g'), '<tmp>/…')
      .replace(
        new RegExp(`(/private)?(${temporary})/(vecdo|fakehome-cc88|fakehome|probe-home|probe-bin)-`, 'g'),
        '<tmp>/$3-',
      )
      .replace(/\b(vecdo|fakehome-cc88|fakehome|probe-home|probe-bin)-[A-Za-z0-9]{6}\b/g, '$1-X')
      .replace(/slowest \d+(\.\d+)? ?ms: .*$/gm, 'slowest N ms')
      .replace(/\d+(\.\d+)? ?ms\b/g, 'N ms')
      // Some probes add the time only to a slow line, which a busy computer makes slow at another line each run.
      .replace(/\s+\(N ms\)$/gm, '')
      .replace(/\bin \d+(\.\d+)? s\b/g, 'in N s')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
  )
}
