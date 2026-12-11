// Probe of the independent re-review of cc88d938: masks of N-2 and nc missing (S-2). Kept as a test: what it says must stay as reviewed, in expected/.

import { test, vi } from 'vitest'

// The engine runs nc only by its whole path, since #194, never one of PATH: it is missing where that path has none.
const nc = vi.hoisted(() => ({ missing: false }))
vi.mock('../../src/platform.ts', async (importOriginal) => {
  const platform = await importOriginal<typeof import('../../src/platform.ts')>()
  const systemProgram = (name: string) =>
    name === 'nc' && nc.missing ? '/nonexistent/vecdo-probe/nc' : platform.systemProgram(name)
  return { ...platform, systemProgram }
})

import * as databases from '../../src/databases.ts'
import { probeOutput } from './log.ts'

test('masks and nc', () => {
  const shown = (databases as any).shown
  for (const command of [
    'mongosh mongodb://localhost/shop -p s3cret --eval "db.dropDatabase()"',
    'mongosh --password s3cret mongodb://localhost/shop',
    'mysql --password=s3cret -h localhost shop -e "DROP TABLE x"',
    'mysql -ps3cret -h localhost',
    'redis-cli -a s3cret FLUSHALL',
    'sqlcmd -S localhost -U sa -P s3cret -Q "DROP TABLE x"',
    'psql "postgresql://app:s3cret@localhost/shop" -c "DROP TABLE x"',
    'PGPASSWORD=s3cret psql -h localhost -c "DROP TABLE x"',
  ])
    probeSays(`[mask] ${command}\n      -> ${shown(command)}`)
  nc.missing = true
  try {
    probeSays('[nc missing] answers(5499) ->', (databases as any).probe.answers(5499))
  } finally {
    nc.missing = false
  }
})

const probeSays = probeOutput(import.meta.url)
