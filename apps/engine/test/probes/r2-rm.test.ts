// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { join } from 'node:path'
import { test } from 'vitest'
import { concernsOf } from '../../src/policy.ts'
import { probeHome, probeOutput } from './log.ts'

test('rm outside the task', () => {
  // A project next to others, outside the temporary folders, which count as the task's own, as the re-review of ead0d89
  // found: there, every line was free.
  const task = join(probeHome('projects'), 'shop')
  for (const c of ['rm -rf ~/Documents', 'rm -rf ~/x', 'rm -rf /tmp/x', 'rm -rf ../other-project', 'rm ~/.zshrc']) {
    probeSays(
      c,
      '->',
      JSON.stringify(concernsOf(c, task).map((x) => [x.category, x.title, Boolean(x.told)])),
      ' computer ->',
      JSON.stringify(concernsOf(c, task, undefined, 0, true).map((x) => x.title)),
      ' full ->',
      JSON.stringify(concernsOf(c, task, undefined, 0, 'full').map((x) => x.title)),
    )
  }
})

const probeSays = probeOutput(import.meta.url)
