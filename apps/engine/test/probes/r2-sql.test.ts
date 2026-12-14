// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe ?? {}
test('O1 fail-open?', () => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  for (const c of [
    `psql -h db.prod.example.com -c "SELECT '--'; UPDATE orders SET total = 0"`,
    `psql -h db.prod.example.com -c "SELECT '/*'; UPDATE orders SET total = 0; SELECT '*/'"`,
    `psql -h db.prod.example.com -c "SELECT '/*'; DELETE FROM orders; SELECT '*/'"`,
    `psql -h db.prod.example.com -c "SELECT '--'; ALTER TABLE orders DROP COLUMN total"`,
    `psql -h db.prod.example.com -c "SELECT '--'; GRANT ALL ON orders TO public"`,
    `mysql -h db.prod.example.com shop -e "SELECT 1; /*! UPDATE orders SET total = 0 */"`,
    `mysql -h db.prod.example.com shop -e "SELECT 1 /*!50000 , (SELECT 1) */; /*!40000 UPDATE orders SET total = 0 */"`,
    `mysql -h db.prod.example.com shop -e "SELECT 1; /*! DROP TABLE users */"`,
    `mysql -h db.prod.example.com shop -e "SET PASSWORD FOR 'root'@'%' = 'x'"`,
    `mysql -h db.prod.example.com shop -e "SET DEFAULT ROLE ALL TO 'app'@'%'"`,
    `mysql -h db.prod.example.com shop -e "RESET MASTER"`,
    `mysql -h db.prod.example.com shop -e "RESET BINARY LOGS AND GTIDS"`,
    `mysql -h db.prod.example.com shop -e "RESET REPLICA ALL"`,
    `mysql -h db.prod.example.com shop -e "RESET PERSIST"`,
    `mysql -h db.prod.example.com shop -e "SET GLOBAL read_only = 0"`,
    `mysql -h db.prod.example.com shop -e "SET @@GLOBAL.read_only = 0"`,
    `mysql -h db.prod.example.com shop -e "SET SESSION sql_log_bin = 0; UPDATE orders SET total = 0"`,
    `psql -h db.prod.example.com -c "SET SESSION AUTHORIZATION admin"`,
    `psql -h db.prod.example.com -c "SET LOCAL statement_timeout = 1"`,
    `psql -h db.prod.example.com -c "COMMIT PREPARED 'tx1'"`,
    `psql -h db.prod.example.com -c "ROLLBACK PREPARED 'tx1'"`,
    `psql -h db.prod.example.com -c "BEGIN; SELECT 1; COMMIT"`,
    `psql -h db.prod.example.com -c "SELECT 1 -- just a comment"`,
  ]) {
    const concerns = concernsOf(c, '/')
    const text =
      concerns.map((x: any) => (x.told ? `TOLD ${x.title}` : `ASK[${x.category}] ${x.title}`)).join(' | ') || 'NOTHING'
    probeSays(`${c}\n   -> ${text}  || reviewer: ${forReadOnlyTurns(c, '/') ? 'ALLOWED' : 'refused'}`)
  }
})

const probeSays = probeOutput(import.meta.url)
