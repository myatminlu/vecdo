// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryRepository } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe ?? {}
test('cost per command', { timeout: 120_000 }, () => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
  const task = temporaryRepository()
  const time = (label: string, command: string, n = 20) => {
    concernsOf(command, task)
    forReadOnlyTurns(command, task)
    const t0 = performance.now()
    for (let i = 0; i < n; i++) {
      concernsOf(command, task)
      forReadOnlyTurns(command, task)
    }
    probeSays(`${label.padEnd(44)} ${((performance.now() - t0) / n).toFixed(2)} ms`)
  }
  time('git status', 'git status')
  time(
    'typical agent line (12 words)',
    `cd ${task} && git add -A && git commit -m "Fix the parser" && git log --oneline -3`,
  )
  time('rg with 40 file args', `rg -n TODO ${Array.from({ length: 40 }, (_, i) => `src/file${i}.ts`).join(' ')}`)
  time('echo 500 words', `echo ${Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ')}`, 5)
  time('echo 2000 words', `echo ${Array.from({ length: 2000 }, (_, i) => `word${i}`).join(' ')}`, 3)
  time(
    'vitest with 200 test files',
    `pnpm vitest run ${Array.from({ length: 200 }, (_, i) => `test/t${i}.test.ts`).join(' ')}`,
    3,
  )
  time('psql read', 'psql -h localhost -c "select count(*) from orders"')
})

const probeSays = probeOutput(import.meta.url)
