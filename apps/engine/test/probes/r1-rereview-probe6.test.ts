// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

test('throw probes', () => {
  const task = temporaryFolder()
  for (const command of [
    'cd /var/root && git fetch origin main:main',
    'cd /var/root/x && git merge --ff-only origin/main',
    'cd /var/root && git checkout -B main',
    'git -C /var/root fetch origin main:main',
  ]) {
    let text: string
    try {
      text = JSON.stringify(concernsOf(command, task).map((c) => c.title))
      text += ` reviewer=${forReadOnlyTurns(command, task)}`
    } catch (error) {
      text = `THROWS ${(error as Error).message}`
    }
    probeSays(`${command} -> ${text}`)
  }
})

const probeSays = probeOutput(import.meta.url)
