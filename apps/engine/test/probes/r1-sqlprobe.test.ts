// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import { concernsOf } from '../../src/policy.ts'
import { probeOutput } from './log.ts'

test('remote read-only SQL', () => {
  for (const command of [
    `psql -h db.prod.example.com -c "WITH t AS (SELECT status, count(*) n FROM orders GROUP BY 1) SELECT * FROM t"`,
    `psql -h db.prod.example.com -c "-- orders per day
select date(created_at), count(*) from orders group by 1"`,
    `psql -h db.prod.example.com -c "/* check */ SELECT count(*) FROM orders"`,
    `psql -h db.prod.example.com -c "SET statement_timeout = '5s'; SELECT count(*) FROM orders"`,
    `psql -h db.prod.example.com -c "(SELECT 1) UNION ALL (SELECT 2)"`,
    `psql -h db.prod.example.com -c "select coalesce(sum(total), 0)::numeric(12,2) from orders"`,
    `psql -h db.prod.example.com -c "select id, extract(epoch from now() - created_at) from orders limit 5"`,
    `psql -h db.prod.example.com -c "select o.id, u.email from orders o join users u using (user_id) where o.total > 100"`,
    `mysql -h db.prod.example.com shop -e "select json_extract(meta, '$.a'), ifnull(x, 0) from orders limit 5"`,
  ]) {
    probeSays(JSON.stringify(command.slice(0, 90)), '->', JSON.stringify(concernsOf(command, '/').map((c) => c.title)))
  }
})

const probeSays = probeOutput(import.meta.url)
