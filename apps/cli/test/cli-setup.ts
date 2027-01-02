import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { onTestFinished } from 'vitest'
import { realPath } from '../../engine/src/platform.ts'

// `vecdo` as a person types it, with an engine, a home folder and a repository of its own. For the tests of the commands,
// which are in more than one file, because the tests of a file run one after another.

// The folder of the notes as the CLI writes it, with the separator of this system.
export const NOTES = join('~', 'notes')

const VECDO = fileURLToPath(new URL('../bin/vecdo.js', import.meta.url))
// The tests here get 150 seconds. Each runs many commands one after the other, and every command starts Node.js again,
// which takes seconds on the slowest Macs of GitHub: a test of 9 seconds on Linux once took 64 there.
/**
 * How long a test waits for a task to get somewhere. Two commands, the engine, the agents and git can share a quarter of a
 * computer in the slow container, where two tasks once took more than 15 seconds to ask their questions.
 */
export const SLOW_MS = 60_000

export function setup() {
  const folder = realPath(mkdtempSync(join(tmpdir(), 'vecdo-cli-')))
  const home = join(folder, 'data')
  const repository = join(folder, 'shop')
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', repository])
  writeFileSync(join(repository, 'README.md'), 'x')
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args])
  git('add', '-A')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'First')
  const pipe = (input: string, ...args: string[]) =>
    new Promise<{ code: number; output: string }>((resolve) => {
      const child = execFile(
        process.execPath,
        [VECDO, ...args],
        // Its own home folder, so that the skills of this computer are not seen.
        // USERPROFILE is the home folder on Windows.
        {
          cwd: repository,
          env: { ...process.env, HOME: folder, USERPROFILE: folder, VECDO_HOME: home, NO_COLOR: '1' },
        },
        (error, stdout, stderr) => resolve({ code: Number(error?.code ?? 0), output: stdout + stderr }),
      )
      child.stdin?.end(input)
    })
  const vecdo = (...args: string[]) => pipe('', ...args)
  onTestFinished(async () => {
    await vecdo('quit')
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  })
  return { folder, home, repository, vecdo, pipe }
}
