// Probe of the independent re-review of cc88d938: secrets read through < and $(<). Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'
import { probeOutput } from './log.ts'

const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'

test('secrets through input redirection', () => {
  fake.home = join(realpathSync(mkdtempSync(join(tmpdir(), 'fakehome-in-'))), 'me')
  mkdirSync(join(fake.home, '.ssh'), { recursive: true })
  writeFileSync(join(fake.home, '.ssh/id_ed25519'), 'KEY')
  writeFileSync(join(fake.home, '.npmrc'), 'x')
  const task = temporaryFolder()
  for (const [command, dialect] of [
    ['cat ~/.ssh/id_ed25519', 'sh'],
    ['cat < ~/.ssh/id_ed25519', 'sh'],
    ['base64 < ~/.npmrc', 'sh'],
    ['read -r TOKEN < ~/.npmrc; echo "$TOKEN"', 'sh'],
    ['while read l; do echo "$l"; done < ~/.npmrc', 'sh'],
    ['echo "$(< ~/.ssh/id_ed25519)"', 'sh'],
    ['cd ~/.ssh && cat < id_ed25519', 'sh'],
    ['Get-Content -Path $env:USERPROFILE\\.ssh\\id_ed25519', 'powershell'],
    ['cmd /c "type %USERPROFILE%\\.ssh\\id_ed25519"', 'cmd'],
  ] as const) {
    const concerns = concernsOf(command, task, undefined, 0, false, dialect)
    const text =
      concerns.map((c) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
    probeSays(
      `[input] ${command}\n      -> ${text}  || reviewer: ${forReadOnlyTurns(command, task, undefined, dialect) ? 'ALLOWED' : 'refused'}`,
    )
  }
})

const probeSays = probeOutput(import.meta.url)
