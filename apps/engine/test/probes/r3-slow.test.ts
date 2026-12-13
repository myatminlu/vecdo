// Probe of the independent re-review of cc88d938: the slowest command of the fuzz, timed alone. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
test('slowest alone', () => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
  const task = temporaryFolder()
  writeFileSync(join(task, 'pnpm-workspace.yaml'), "packages:\n  - '**'\n")
  mkdirSync(join(task, 'apps/a'), { recursive: true })
  for (const command of [
    't(n) down Select-String /* $(< " $a$ echo -F /s -c',
    'Select-String /*',
    'Select-String -Path /* -Pattern x',
    'findstr /s x \\*',
    'gci -rec / | sls token',
  ]) {
    for (const dialect of ['sh', 'powershell', 'cmd'] as const) {
      concernsOf(command, task, undefined, 0, false, dialect)
      const t0 = performance.now()
      for (let i = 0; i < 3; i++) {
        concernsOf(command, task, undefined, 0, false, dialect)
        forReadOnlyTurns(command, task, undefined, dialect)
      }
      probeSays(
        `[slow] ${dialect} ${command} -> ${((performance.now() - t0) / 3).toFixed(1)} ms ${JSON.stringify(concernsOf(command, task, undefined, 0, false, dialect).map((c) => c.title))}`,
      )
    }
  }
})

const probeSays = probeOutput(import.meta.url)
