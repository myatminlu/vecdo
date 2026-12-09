import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { findGit, install } from '../src/install.ts'
import type { Adapters } from '../src/runner.ts'
import { temporaryFolder } from './helpers.ts'

/** Adapters whose installers are small Node.js programs, so that nothing is installed for real. */
function adaptersWith(installers: Partial<Record<keyof Adapters, string | null>>): Adapters {
  const adapter = (script: string | null | undefined) => ({
    installer: () => (script ? [process.execPath, '-e', script] : null),
  })
  return {
    claude: adapter(installers.claude),
    codex: adapter(installers.codex),
    antigravity: adapter(installers.antigravity),
  } as unknown as Adapters
}

test('a CLI is installed with the installer of its maker, once when asked twice, and says why when it did not work', async () => {
  const runs = join(temporaryFolder(), 'runs')
  const adapters = adaptersWith({
    claude: `require('node:fs').appendFileSync(${JSON.stringify(runs)}, 'run\\n'); setTimeout(() => console.log('Claude Code installed'), 300)`,
    codex: "console.error('The network is not there'); process.exit(3)",
    antigravity: null,
  })

  // A second click while it runs waits for the same installer.
  const [first, second] = await Promise.all([
    install({ what: 'claude' }, adapters),
    install({ what: 'claude' }, adapters),
  ])
  expect(first).toEqual({ ok: true, output: 'Claude Code installed' })
  expect(second).toEqual(first)
  expect(readFileSync(runs, 'utf8')).toBe('run\n')

  expect(await install({ what: 'codex' }, adapters)).toEqual({ ok: false, output: 'The network is not there' })
  // Where its maker has no installer that runs by itself, its own page says how.
  await expect(install({ what: 'antigravity' }, adapters)).rejects.toThrow(/cannot install antigravity/)
})

test.skipIf(process.platform === 'win32')(
  'git is installed by Vecdo only on Windows, which has none of its own',
  async () => {
    await expect(install({ what: 'git' }, adaptersWith({}))).rejects.toThrow(/cannot install git/)
  },
)

test('git is found where it is', () => {
  expect(findGit().path).toMatch(/git(\.exe)?$/i)
})
