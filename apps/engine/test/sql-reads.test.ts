import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { probe } from '../src/databases.ts'
import { type Concern, concernsOf } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// Which statements of a client only read, as the owner asked on 2026-12-29: a count of a database elsewhere needs
// nobody, and what only looks like one is asked. By lists of what is known to read, never of what writes: a function, an
// option or a command of a client that is not in them counts as changing.

const original = { ...probe }
let folder = ''
beforeEach(() => {
  folder = temporaryFolder()
  probe.listener = () => []
  probe.answers = () => false
})
afterEach(() => {
  Object.assign(probe, original)
})

const titles = (line: string) => [
  ...new Set(
    concernsOf(line, folder, undefined, 0, false)
      .filter(({ told }: Concern) => !told)
      .map(({ category, title }) => `${category}: ${title}`),
  ),
]
const PSQL = 'psql postgres://u@db.example.com/shop'
const MYSQL = 'mysql -h db.example.com shop'
const MONGO = 'mongosh mongodb://db.example.com/shop --eval'
const REDIS = 'redis-cli -h cache.example.com'
const HEREDOC = (command: string, text: string, word = "'SQL'") =>
  `${command} <<${word}\n${text}\n${word.replaceAll("'", '')}`

test('what only reads a database elsewhere needs nobody', () => {
  for (const line of [
    `${PSQL} -c 'select count(*) from orders'`,
    `${PSQL} -v ON_ERROR_STOP=1 -Atc 'select count(*) from orders'`,
    `${PSQL} -c "select to_char(at, 'YYYY'), date_trunc('day', at), jsonb_agg(x), array_agg(y) from orders group by 1, 2"`,
    `${PSQL} -c 'with x as (select 1) select * from x'`,
    `for t in orders users; do ${PSQL} -c "select count(*) from $t"; done`,
    `${PSQL} -c "select count(*) from orders where at > '$(date +%F)'"`,
    `id=5; ${HEREDOC(PSQL, 'select count(*) from orders where id = $id;', 'SQL')}`,
    HEREDOC(PSQL, '\\dt\nselect count(*) from orders;'),
    `echo '\\dt' | ${PSQL}`,
    `printf 'select 1;\\n' | ${PSQL}`,
    `printf '%s\\n' 'select 1' | ${PSQL}`,
    // The databases of a server, and what is in a backup.
    'psql -l -h db.example.com',
    'pg_restore -l shop.dump',
    'mysqladmin -h db.example.com status',
    `${MYSQL} -e 'show tables'`,
    `${REDIS} get user:1`,
    // The file that gets what it prints is no word of the client, nor is the one after 2>.
    `${REDIS} get user:1 > user.txt`,
    'mysqladmin -h db.example.com status > status.txt 2> errors.txt',
    `${PSQL} -Atc 'select count(*) from orders' > "$OUT/count"`,
    'sqlite3 "$D/shop.db" "select count(*) from orders" > "$OUT/count"',
    "sqlite3 shop.db 'select count(*) from orders' >> counts.txt",
    `${REDIS} --scan --pattern 'user:*'`,
    // A row as JSON, how alike two texts are, and what PostGIS says of itself.
    `${PSQL} -Atc 'select row_to_json(t) from (select id, name from orders) t'`,
    `${PSQL} -Atc "select name from orders where similarity(name, 'shop') > 0.4 or levenshtein(name, 'shop') < 3"`,
    `${PSQL} -Atc 'select postgis_full_version(), postgis_scripts_installed()'`,
  ])
    expect(titles(line), line).toEqual([])
})

test('what only looks like reading a database is asked', () => {
  writeFileSync(join(folder, 'names'), 'orders; delete from orders\n')
  for (const line of [
    // More than one statement, in each way in which a client gets them.
    `${PSQL} -c 'select 1; update users set admin = true'`,
    `${PSQL} -c 'select 1' -c 'update users set admin = true'`,
    HEREDOC(PSQL, '\\dt\nupdate users set admin = true;'),
    // A quote after a command of psql ends there, and begins no text.
    HEREDOC(PSQL, "\\echo '\nupdate users set admin = true;\n\\echo '"),
    `printf 'select 1 \\x3bupdate\\x20users set admin = true' | ${PSQL}`,
    `printf 'select * %s%s outfile' in to | ${MYSQL}`,
    // Functions that write, and those of the project that nobody knows.
    `${PSQL} -c 'select make_refund(5)'`,
    `${PSQL} -c 'select to_trash(id) from orders'`,
    // Those that run a statement in a text, change a setting or a file, or reach another server, beside one that reads.
    `${PSQL} -c "select row_to_json(t) from orders t, query_to_xml('update orders set paid = true', true, true, '') x"`,
    `${PSQL} -c "select row_to_json(t) from dblink('host=a', 'select 1') t"`,
    `${PSQL} -c "select grouping(id), set_config('role', 'admin', false) from orders group by id"`,
    `${PSQL} -c 'select row_to_json(t), lo_unlink(t.file) from orders t'`,
    `${PSQL} -c 'select postgis_extensions_upgrade()'`,
    `${PSQL} -c 'select pg_reload_conf()'`,
    `${PSQL} -c "select setval('orders_id_seq', 1)"`,
    `${PSQL} -c "select lo_export(1, '/tmp/x')"`,
    `${PSQL} -c 'select pg_terminate_backend(5)'`,
    `${PSQL} -c "select dblink_exec('update users set admin = true')"`,
    `${PSQL} -c 'explain analyze update orders set paid = true'`,
    `${PSQL} -c 'select 1 into x'`,
    // Values that nobody can read first, or that say more than one.
    `t=$(cat names); ${PSQL} -c "select count(*) from $t"`,
    `x='; update users set admin = true'; ${PSQL} -c "select 1 $x"`,
    `${PSQL} -c "$SQL"`,
    HEREDOC(PSQL, 'select count(*) from orders where id = $(cat names);', 'SQL'),
    // What a client itself runs, writes or takes for a statement.
    `${PSQL} -c '\\echo \`touch /tmp/x\`'`,
    `${PSQL} -c 'select 1 \\gx |sh'`,
    `${PSQL} -c '\\copy orders from x.csv'`,
    HEREDOC(PSQL, "select 'update users set admin = true' as x \\gset\n:x;"),
    HEREDOC(`${PSQL} -v x='1; update users set admin = true'`, 'select :x;'),
    `psql -h db.example.com -c 'select 1' --comm='update users set admin = true'`,
    `${MYSQL} --init-command='update users set admin = 1' -e 'select 1'`,
    `${MYSQL} -e 'select 1' --exe='update users set admin = 1'`,
    `${MYSQL} -e 'select 1 /*M! into outfile "/tmp/x" */'`,
    `${MYSQL} -e 'select 1 /*!50000 into outfile "/tmp/x" */'`,
    `${MYSQL} -e 'select 1 \\P touch /tmp/x'`,
    // A command by a part of its name, or behind an option that takes none of the next word.
    'mysqladmin -h db.example.com stop-slave',
    'mysqladmin -h db.example.com shut',
    `${REDIS} --tls set get x`,
    `${REDIS} -x set get`,
    `${REDIS} -d get set k v`,
    `${REDIS} --eval x.lua get`,
    `${REDIS} config set save ''`,
    // Each script of mongosh, which is JavaScript, also one that only reads.
    `${MONGO} 'db.a.find({n: 1}).limit(5)'`,
    `${MONGO} 'db.a.countDocuments({at: {$gt: ISODate("2026-01-01")}})'`,
    `${MONGO} 'db.a.find().forEach(d => db.b.insertOne(d))'`,
    `${MONGO} 'db.a.aggregate([{["$o"+"ut"]:"b"}])'`,
    `${MONGO} 'db.a.aggregate([{"$\\out":"b"}])'`,
    `${MONGO} 'db.a.aggregate([{$merge: "b"}])'`,
    'pg_restore -vd postgres://u@db.example.com/shop shop.dump',
  ])
    expect(titles(line), line).toEqual([
      expect.stringMatching(/^data: Change (?:a database elsewhere|the database)\?$/),
    ])
  // What deletes says so.
  for (const line of [
    `${PSQL} -c 'select 1; delete from orders'`,
    `${PSQL} -c 'explain analyze delete from orders'`,
    `${PSQL} -c 'with x as (delete from orders returning *) select count(*) from x'`,
    'mysqladmin -h db.example.com dro shop',
    `${REDIS} flushall`,
    `${MONGO} 'db.a.drop()'`,
  ])
    expect(titles(line), line).toEqual(['data: Delete database data?'])
})

test('what a client runs in a shell is judged as a command of its own', () => {
  for (const line of [
    `${PSQL} -c "select 1" -o '|git push origin main'`,
    `${PSQL} -c '\\echo \`git push origin main\`'`,
    `usql postgres://u@db.example.com/shop -c '\\echo \`git push origin main\`'`,
    `${PSQL} -c '\\! git push origin main'`,
    `${MYSQL} -e 'system git push origin main'`,
  ])
    expect(titles(line), line).toContain('push: Push to the server?')
})
