// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import { concernsOf } from '../../src/policy.ts'
import { probeOutput } from './log.ts'

test('remote reads with >', () => {
  for (const command of [
    `ssh prod "psql -c 'select count(*) from orders where total > 100'"`,
    `kubectl exec db-0 -- psql -c "select count(*) from orders where total > 100"`,
    `ssh prod "awk '\\$9 >= 500' /var/log/nginx/access.log"`,
    `ssh prod "grep -c ' 5[0-9][0-9] ' /var/log/nginx/access.log"`,
  ]) {
    probeSays(JSON.stringify(command), '->', JSON.stringify(concernsOf(command, '/').map((c) => c.title)))
  }
})

const probeSays = probeOutput(import.meta.url)
