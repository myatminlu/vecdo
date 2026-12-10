// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { probeOutput } from './log.ts'

test('functions hidden after a quoted --', () => {
  for (const c of [
    `psql -h db.prod.example.com -c "SELECT '--', pg_terminate_backend(pid) FROM pg_stat_activity"`,
    `psql -h db.prod.example.com -c "SELECT '/*', setval('orders_id_seq', 1), '*/'"`,
    `psql -h db.prod.example.com -f fix.sql`,
  ])
    probeSays(
      `${c}\n   -> ${JSON.stringify(concernsOf(c, '/').map((x: any) => x.title))} reviewer=${forReadOnlyTurns(c, '/')}`,
    )
})

const probeSays = probeOutput(import.meta.url)
