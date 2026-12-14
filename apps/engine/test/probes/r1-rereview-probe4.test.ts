// Probe file of the independent re-review of 6dd3907. Kept as a test: what it says must stay as reviewed, in expected/.

import { afterEach, beforeEach, test } from 'vitest'
import { probe } from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const original = { ...probe }
beforeEach(() => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
})
afterEach(() => Object.assign(probe, original))

test('sudo probes', () => {
  const task = temporaryFolder()
  const out: string[] = []
  for (const command of [
    'sudo -u postgres psql -h db.prod.example.com -c "DROP TABLE users"',
    'sudo -iu postgres psql -h db.prod.example.com -c "DROP TABLE users"',
    'sudo -Hu postgres dropdb -h db.prod.example.com shop',
    'sudo --user postgres psql -h db.prod.example.com -c "DROP TABLE users"',
    'sudo --user=postgres psql -h db.prod.example.com -c "DROP TABLE users"',
    'sudo -iu deploy git push --force origin main',
    'sudo -iu deploy ssh prod uptime',
  ]) {
    const concerns = concernsOf(command, task)
    const text =
      concerns.map((c) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
    out.push(`${command}\n   -> ${text}   reviewer: ${forReadOnlyTurns(command, task) ? 'ALLOWED' : 'refused'}`)
  }
  probeSays(out.join('\n'))
})

const probeSays = probeOutput(import.meta.url)
