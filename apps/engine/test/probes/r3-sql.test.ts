// Probe of the independent re-review of cc88d938 (SQL read in one pass). Kept as a test: what it says must stay as reviewed, in expected/.

import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import * as sql from '../../src/sql.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe ?? {}

function show(label: string, command: string) {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  let text: string
  try {
    const concerns = concernsOf(command, '/')
    text =
      concerns.map((x: any) => (x.told ? `TOLD ${x.title}` : `ASK[${x.category}] ${x.title}`)).join(' | ') || 'NOTHING'
    text += `  || reviewer: ${forReadOnlyTurns(command, '/') ? 'ALLOWED' : 'refused'}`
  } catch (error) {
    text = `THROWS ${(error as Error).message}`
  }
  probeSays(`[${label}] ${command}\n      -> ${text}`)
}

test('new SQL holes?', () => {
  // 1. A $tag$ inside an unquoted name, which PostgreSQL and MySQL take as part of the name, not as a dollar quote.
  show(
    'pg $ in name',
    `psql -h db.prod.example.com -c 'SELECT 1 AS foo$x$; UPDATE orders SET total = 0; SELECT 1 AS bar$x$'`,
  )
  show(
    'pg $ in name grant',
    `psql -h db.prod.example.com -c 'SELECT 1 AS a$q$; GRANT ALL ON orders TO public; SELECT 1 AS b$q$'`,
  )
  show(
    'pg $ in name fn',
    `psql -h db.prod.example.com -c 'SELECT 1 AS a$q$, pg_terminate_backend(pid) AS b$q$ FROM pg_stat_activity'`,
  )
  show(
    'my $ in name',
    `mysql -h db.prod.example.com shop -e 'SELECT 1 AS a$x$; UPDATE orders SET total = 0; SELECT 1 AS b$x$'`,
  )
  show(
    'my $ name start',
    `mysql -h db.prod.example.com shop -e 'SELECT 1 AS $x$; UPDATE orders SET total = 0; SELECT 1 AS $x$'`,
  )
  // 2. MySQL takes # to the end of the line as a comment; a quote in it opens nothing.
  show(
    'my # comment quote',
    `mysql -h db.prod.example.com shop -e "SELECT 1 # don't\n; UPDATE orders SET total = 0 # '"`,
  )
  show(
    'my # comment quote 2',
    `mysql -h db.prod.example.com shop -e "SELECT 1; # it's done\nUPDATE orders SET total = 0; # '"`,
  )
  // 3. MySQL takes -- as a comment only before a space; 1--1 is arithmetic.
  show('my -- no space', `mysql -h db.prod.example.com shop -e "SELECT 1--1; UPDATE orders SET total = 0"`)
  show('my -- no space grant', `mysql -h db.prod.example.com shop -e "SELECT 2--1; GRANT ALL ON shop.* TO 'app'@'%'"`)
  // 4. SET of MySQL takes a list, with GLOBAL or PERSIST in any item after the first.
  show('my SET list global', `mysql -h db.prod.example.com shop -e "SET autocommit = 1, GLOBAL read_only = 0"`)
  show('my SET list @@global', `mysql -h db.prod.example.com shop -e "SET sql_mode = '', @@GLOBAL.read_only = 0"`)
  show('my SET list persist', `mysql -h db.prod.example.com shop -e "SET autocommit = 1, PERSIST max_connections = 1"`)
  show('my SET NAMES list', `mysql -h db.prod.example.com shop -e "SET NAMES utf8mb4, GLOBAL read_only = 0"`)
  show('my SET fn', `mysql -h db.prod.example.com shop -e "SET autocommit = shop.wipe_orders()"`)
  show('my SET subquery', `mysql -h db.prod.example.com shop -e "SET sql_select_limit = (SELECT wipe_orders())"`)
  // 5. Over-asking of plain session settings.
  show('my SET @x', `mysql -h db.prod.example.com shop -e "SET @x = 1; SELECT @x"`)
  show('my SET @@session', `mysql -h db.prod.example.com shop -e "SET @@session.sql_mode = ''; SELECT 1"`)
  show('pg SET TRANSACTION RW', `psql -h db.prod.example.com -c "SET TRANSACTION READ WRITE; SELECT 1"`)
  show('pg BEGIN ISOLATION', `psql -h db.prod.example.com -c "BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT 1; COMMIT"`)
  show(
    'pg SET search_path',
    `psql -h db.prod.example.com -c "SET search_path = app, public; SELECT count(*) FROM orders"`,
  )
  // 6. Variants of the listed O1 statements.
  show('my SET/**/GLOBAL', `mysql -h db.prod.example.com shop -e "SET/**/GLOBAL read_only = 0"`)
  show('my set global lower', `mysql -h db.prod.example.com shop -e "set global read_only=0"`)
  show(
    'my SET SESSION=GLOBAL?',
    `mysql -h db.prod.example.com shop -e "SET SESSION read_only = 0, GLOBAL read_only = 0"`,
  )
  show('pg e-string', `psql -h db.prod.example.com -c "SELECT E'\\\\'; UPDATE orders SET total = 0; SELECT E'\\\\'"`)
  show(
    'pg nested comment',
    `psql -h db.prod.example.com -c "SELECT 1 /* a /* b */ ; UPDATE orders SET total = 0; -- */"`,
  )
  show('pg copy to stdout', `psql -h db.prod.example.com -c "COPY (SELECT * FROM orders) TO STDOUT"`)
  show('pg copy program', `psql -h db.prod.example.com -c "COPY orders TO STDOUT; COPY orders TO PROGRAM 'curl x'"`)
  show('pg copy stdout prog opt', `psql -h db.prod.example.com -c "COPY orders TO STDOUT WITH (FORMAT program)"`)
  show(
    'pg with recursive upd',
    `psql -h db.prod.example.com -c "WITH RECURSIVE t(n) AS (SELECT 1) UPDATE orders SET total = 0"`,
  )
  show('pg with cols fn', `psql -h db.prod.example.com -c "WITH t(n) AS (SELECT wipe()) SELECT * FROM t"`)
  show('pg with fn as name', `psql -h db.prod.example.com -c "WITH wipe(n) AS (SELECT 1) SELECT wipe(1)"`)
  show('pg set_config', `psql -h db.prod.example.com -c "SELECT set_config('x', 'y', false)"`)
  show('pg sleep then upd', `psql -h db.prod.example.com -c "SELECT pg_sleep(1); UPDATE orders SET total = 0"`)
  probeSays(
    'readSql foo$x$ ->',
    JSON.stringify(sql.readSql('SELECT 1 AS foo$x$; UPDATE orders SET total = 0; SELECT 1 AS bar$x$')),
  )
  probeSays('onlyReads foo$x$ ->', sql.onlyReads('SELECT 1 AS foo$x$; UPDATE orders SET total = 0; SELECT 1 AS bar$x$'))
  probeSays('onlyReads # quote ->', sql.onlyReads("SELECT 1 # don't\n; UPDATE orders SET total = 0 # '"))
  probeSays('onlyReads 1--1 ->', sql.onlyReads('SELECT 1--1; UPDATE orders SET total = 0'))
  probeSays('onlyReads SET list ->', sql.onlyReads('SET autocommit = 1, GLOBAL read_only = 0'))
})

const probeSays = probeOutput(import.meta.url)
