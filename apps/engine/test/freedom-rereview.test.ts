import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { probe } from '../src/databases.ts'
import { concernsOf } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// Every scenario of the re-review of the freedom fixes at 6dd3907, after the review of #167.

const original = { ...probe }
const variables = [
  ...[
    'MYSQL_HOST',
    'MYSQL_TCP_PORT',
    'MYSQL_UNIX_PORT',
    'PGHOST',
    'PGHOSTADDR',
    'PGSERVICE',
    'PGSERVICEFILE',
    'PGPORT',
  ],
  ...['DOCKER_HOST', 'DOCKER_CONTEXT', 'DATABASE_URL', 'CONTAINER_HOST', 'COMPOSE_FILE', 'COMPOSE_PROJECT_NAME'],
  ...['NODE_ENV', 'RAILS_ENV', 'PAGER', 'GIT_SSH_COMMAND'],
]
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  // A server of a database listens on the usual ports here, unless a test says otherwise, and anything else is a tunnel.
  probe.listener = (target) =>
    'port' in target && [5432, 3306, 6379, 27017].includes(target.port) ? ['postgres'] : ['ssh']
  probe.answers = () => false
  for (const name of [...variables, 'DOCKER_CONFIG']) saved[name] = process.env[name]
  for (const name of variables) delete process.env[name]
  process.env.DOCKER_CONFIG = temporaryFolder()
})

afterEach(() => {
  Object.assign(probe, original)
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

/** What a command line asks and tells, in a folder of a task. */
function judge(command: string, folder = temporaryFolder()) {
  const concerns = concernsOf(command, folder)
  return { asked: concerns.filter((concern) => !concern.told), told: concerns.filter((concern) => concern.told) }
}
const isAsked = (command: string, folder?: string) => judge(command, folder).asked.length > 0

test('B1: the options of psql and mysql are read like their getopt reads them, and an unknown one is asked', () => {
  for (const command of [
    // Clusters of short options, with the value stuck to its letter or after it.
    'psql -Xh db.prod.example.com -c "DROP TABLE users"',
    'psql -qAtXh db.prod.example.com -c "DROP TABLE users"',
    'pg_restore --clean -Ch db.prod.example.com -d shop dump.sql',
    'psql -h localhost -Xp 5433 -c "DROP TABLE users"',
    'psql -h localhost -Xp5433 -c "DROP TABLE users"',
    // Long options by the start of their name.
    'psql --hos=db.prod.example.com -c "DROP TABLE users"',
    'psql --ho db.prod.example.com -c "DROP TABLE users"',
    'psql --dbn=postgresql://db.prod.example.com/shop -c "DROP TABLE users"',
    'dropdb --hos=db.prod.example.com shop',
    // The last of a parameter given twice, as libpq takes it.
    'psql "postgresql://localhost/shop?host=localhost&host=db.prod.example.com" -c "DROP TABLE users"',
    'psql "postgresql://localhost/shop?port=5432&port=5433" -c "DROP TABLE users"',
    // An address of IPv4 written as one of IPv6.
    'psql -h ::ffff:10.0.0.5 -c "DROP TABLE users"',
    'PGHOST=::ffff:10.0.0.5 psql -c "DROP TABLE users"',
    // --protocol with a space.
    'mysql -h localhost --protocol TCP -P 3307 shop -e "DROP TABLE users"',
    // An option that is not psql's own: where it goes cannot be told.
    'psql --made-up=1 -h localhost -c "DROP TABLE users"',
  ]) {
    expect(isAsked(command), command).toBe(true)
  }
  // The same written plainly, to a server here, is told.
  for (const command of [
    'psql -Xh localhost -c "DROP TABLE users"',
    'psql -qAtX -h localhost -c "DROP TABLE users"',
    'psql --host=localhost --port=5432 -c "DROP TABLE users"',
    'psql -h ::ffff:127.0.0.1 -c "DROP TABLE users"',
    'mysql -h localhost --protocol TCP -P 3306 shop -e "DROP TABLE users"',
  ]) {
    expect(judge(command).told, command).toHaveLength(1)
  }
})
