// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

test('rm outside the task', () => {
  const task = temporaryFolder()
  for (const c of ['rm -rf ~/Documents', 'rm -rf ~/x', 'rm -rf /tmp/x', 'rm -rf ../other-project', 'rm ~/.zshrc']) {
    probeSays(
      c,
      '->',
      JSON.stringify(concernsOf(c, task).map((x) => [x.category, x.title, Boolean(x.told)])),
      ' computer ->',
      JSON.stringify(concernsOf(c, task, undefined, 0, true).map((x) => x.title)),
    )
  }
})

const probeSays = probeOutput(import.meta.url)
