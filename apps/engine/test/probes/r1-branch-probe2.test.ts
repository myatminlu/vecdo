// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import { concernsOf } from '../../src/policy.ts'
import { probeOutput } from './log.ts'

test('branch secrets', () => {
  for (const command of [
    'cat ~/.npmrc',
    'cat ~/.my.cnf',
    'cd ~/.aws && cat credentials',
    'cat ~/.docker/config.json',
  ]) {
    probeSays(command, '->', JSON.stringify(concernsOf(command, '/').map((c) => c.title)))
  }
})

const probeSays = probeOutput(import.meta.url)
