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
  delete process.env.PGHOST
})
afterEach(() => Object.assign(probe, original))

test('more probes', () => {
  const task = temporaryFolder()
  const out: string[] = []
  for (const command of [
    'psql -h ::ffff:10.0.0.5 -c "DROP TABLE users"',
    'PGHOST=::ffff:10.0.0.5 psql -c "DROP TABLE users"',
    'psql -h "[::ffff:10.0.0.5]" -c "DROP TABLE users"',
    'psql "postgresql://app:s3cret@localhost/shop" -c "DROP TABLE x"',
    `psql "host=localhost password=s3cret dbname=shop" -c "DROP TABLE x"`,
    'mongosh "mongodb://u:s3cret@localhost/shop" --eval "db.dropDatabase()"',
    'redis-cli -u redis://:s3cret@localhost:6379 FLUSHALL',
    'sqlcmd -S localhost -U sa -P s3cret -Q "DROP TABLE x"',
    'docker exec -e MYSQL_PWD=s3cret db mysql -e "DROP DATABASE shop"',
    'aws ecr get-login-password --region eu-west-1 # login --password-stdin',
    `mysql -h 127.0.0.1 --pager="ssh prod uptime #" shop -e "select 1"`,
    `PAGER='ssh prod uptime #' psql -h localhost -c '\\pset pager always' -c 'select 1'`,
    `psql -h localhost -c "\\copy t to program 'ssh prod rm -rf /data'"`,
  ]) {
    const concerns = concernsOf(command, task)
    const text =
      concerns.map((c) => (c.told ? `TOLD: ${c.told}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
    out.push(`${command}\n   -> ${text}\n   reviewer: ${forReadOnlyTurns(command, task) ? 'ALLOWED' : 'refused'}`)
  }
  probeSays(out.join('\n'))
})

const probeSays = probeOutput(import.meta.url)
