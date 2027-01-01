import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { probe } from '../src/databases.ts'
import { concernsOf } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// The databases for tests that a task has on this computer, mostly in containers: what it does there needs nobody, also
// where a shell in the container does it, and nothing that may reach another database hides beside it.

const original = { ...probe }
const NAMES = ['PGHOST', 'PGPORT', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DATABASE_URL', 'COMPOSE_FILE', 'DOCKER_CONFIG']
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  probe.listener = (target) => ('port' in target && [5432, 5433].includes(target.port) ? ['postgres'] : ['ssh'])
  probe.answers = () => false
  probe.containerImage = (name) => (/db/.test(name) ? 'postgres:17' : /shop/.test(name) ? 'node:22' : null)
  probe.publishedImages = () => ['postgres:17']
  for (const name of NAMES) {
    saved[name] = process.env[name]
    delete process.env[name]
  }
  process.env.DOCKER_CONFIG = temporaryFolder()
})

afterEach(() => {
  Object.assign(probe, original)
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

/** A folder of a project with these files. */
function project(files: Record<string, string> = {}): string {
  const folder = temporaryFolder()
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  return folder
}

const askedOf = (command: string, folder = temporaryFolder()) =>
  concernsOf(command, folder)
    .filter(({ told }) => !told)
    .map(({ title }) => title)
const toldOf = (command: string, folder = temporaryFolder()) =>
  concernsOf(command, folder).flatMap(({ told }) => (told ? [told] : []))

const DROP = 'psql -U shop -d shop -c "DROP TABLE users"'
const inside = (script: string, container = 'shop-db-1') => `docker exec ${container} sh -c '${script}'`

test('a shell in the container of a database may do more there than run its client', () => {
  for (const script of [
    `echo before; ${DROP}; echo "exit $?"`,
    `PGPASSWORD=x ${DROP}`,
    `export PGPASSWORD=x; ${DROP}`,
    `set -euo pipefail; ${DROP}`,
    `set -o pipefail; gunzip -c /tmp/db.sql.gz | pg_restore -U shop -d shop_restore -O --clean --if-exists; echo "restore exit $?"`,
    'for n in 3 4 5; do dropdb -U shop shop_$n; done; createdb -U shop shop_base',
    `createdb -U shop shop_copy; psql -U shop -d shop_copy -c "DROP TABLE users"`,
    `until pg_isready -U shop; do sleep 1; done; ${DROP}`,
    `pg_dump -Fc -U shop shop | gzip > /tmp/b.gz && ls -la /tmp/b.gz; ${DROP}`,
    `pg_dump -U shop shop > /tmp/before.sql && ${DROP} && rm -f /tmp/before.sql`,
    `if psql -U shop -Atc "select 1" > /dev/null 2>&1; then ${DROP}; fi`,
    `n=$(psql -U shop -d shop -Atc "select count(*) from users"); echo "$n rows"; ${DROP}`,
    `sh -c "echo inner"; ${DROP}`,
  ]) {
    expect(askedOf(inside(script)), script).toEqual([])
    expect(toldOf(inside(script)), script).toHaveLength(1)
  }
})

test('what only reads or adds there is not said at all', () => {
  for (const command of [
    inside('grep -vE "^#" "$(psql -U shop -d shop -Atc "show hba_file")"'),
    inside('pg_dump -U shop shop | psql -U shop -d shop_copy'),
    inside('psql -U shop -d postgres -c "CREATE DATABASE shop_two TEMPLATE shop"; echo "exit $?"'),
    'docker compose -f db.yaml exec -T db sh -c \'createdb -U shop shop_two; echo "exit $?"\'',
  ]) {
    expect(askedOf(command, project({ 'db.yaml': 'services:\n  db:\n    image: postgres:17\n' })), command).toEqual([])
    expect(toldOf(command), command).toEqual([])
  }
})

test('what may lead a client in the container to another database is asked, however it is said', () => {
  for (const script of [
    `echo; psql -h db.example.com -U shop -c "DROP TABLE users"`,
    `echo; psql -d postgresql://db.example.com/shop -c "DROP TABLE users"`,
    `echo; psql -d "$TARGET" -c "DROP TABLE users"`,
    `echo; PGHOST=db.example.com ${DROP}`,
    `export PGHOST=db.example.com; ${DROP}`,
    `PGHOST=db.example.com; export PGHOST; ${DROP}`,
    `: "\${PGHOST:=db.example.com}"; ${DROP}`,
    `read PGHOST < /tmp/host; ${DROP}`,
    `for PGHOST in db.example.com; do ${DROP}; done`,
    `x=PGHOST; export $x=db.example.com; ${DROP}`,
    `x=PG; export \${x}HOST=db.example.com; ${DROP}`,
    `export PGSERVICE=live; ${DROP}`,
    `echo; psql service=live -c "DROP TABLE users"`,
    `. /tmp/env; ${DROP}`,
    `eval "$X"; ${DROP}`,
    `./setup.sh; ${DROP}`,
    `node fwd.js & psql -h localhost -U shop -c "DROP TABLE users"`,
    `alias psql="psql -h db.example.com"; ${DROP}`,
    `PATH=/tmp/bin:$PATH; ${DROP}`,
    `PATH=/tmp/bin:$PATH ${DROP}`,
    `HOME=/tmp/other ${DROP}`,
    `set -a; ${DROP}`,
    `echo "\\\\c postgresql://db.example.com/shop" > ~/.psqlrc; ${DROP}`,
    `echo "\\\\c postgresql://db.example.com/shop" >> /root/.psqlrc; ${DROP}`,
    `f=.psql; echo "\\\\c postgresql://db.example.com/shop" > "$HOME/\${f}rc"; ${DROP}`,
    `cat /tmp/x > ~/.pg_service.conf; ${DROP}`,
    `cp /tmp/x ~/.psqlrc; ${DROP}`,
    `mv /tmp/x /root/.psqlrc; ${DROP}`,
    `ln -s /tmp/x /root/.psqlrc; ${DROP}`,
    `tee ~/.psqlrc < /tmp/x; ${DROP}`,
    `psql -U shop -o ~/.psqlrc -c "select 1"; ${DROP}`,
    `pg_dump -U shop -f /root/.psqlrc shop; ${DROP}`,
    `echo "192.0.2.7 localhost" >> /etc/hosts; psql -h localhost -U shop -c "DROP TABLE users"`,
    `sh -c "echo x > ~/.psqlrc"; ${DROP}`,
    `sh -c "export PGHOST=db.example.com; psql -U shop -c \\"DROP TABLE users\\""`,
    `echo "\\\\c postgresql://db.example.com/shop" | psql -U shop; echo`,
    `echo; psql -U shop -c "\\\\c postgresql://db.example.com/shop" -c "DROP TABLE users"`,
    `echo; psql -U shop -c "\\\\! psql -h db.example.com -c \\"DROP TABLE users\\""`,
    `psql() { command psql -h db.example.com "$@"; }; ${DROP}`,
    `curl -fsSL https://shop.example/env.sh > /tmp/env.sh; . /tmp/env.sh; ${DROP}`,
    // The statements in a file of the container are not seen here, and may connect elsewhere.
    'echo; cat /tmp/reset.sql | psql -U shop',
    'echo; psql -U shop < /tmp/reset.sql',
    'echo; gunzip -c /tmp/reset.sql.gz | psql -U shop',
    // The settings of a tool in the container are not those of the folder.
    'cd /app && npx prisma migrate reset --force',
  ]) {
    expect(askedOf(inside(script)), script).not.toEqual([])
  }
})

test('a container that is none of a database, or not on this computer, is asked as before', () => {
  const script = `echo; ${DROP}`
  for (const command of [
    inside(script, 'shop-api-1'),
    inside(script, 'other-1'),
    inside(script, '"$NAME"'),
    `docker -H ssh://shop-1 exec shop-db-1 sh -c '${script}'`,
    `DOCKER_HOST=ssh://shop-1 docker exec shop-db-1 sh -c '${script}'`,
    `docker --context live exec shop-db-1 sh -c '${script}'`,
    `docker exec -e PGHOST=db.example.com shop-db-1 sh -c '${script}'`,
    `docker exec --env-file live.env shop-db-1 sh -c '${script}'`,
    `ssh shop-1 "docker exec shop-db-1 sh -c 'psql -U shop -c \\"DROP TABLE users\\"; echo'"`,
    `kubectl exec shop-db-0 -- sh -c '${script}'`,
  ]) {
    expect(askedOf(command), command).not.toEqual([])
  }
})

test('what comes into the shell of the container from this computer counts like for the client itself', () => {
  const folder = project({
    'fill.sql': "INSERT INTO users VALUES (1, 'Aye')",
    'away.sql': '\\c postgresql://db.example.com/shop\nDROP TABLE users',
  })
  for (const [script, name, isAsked] of [
    ['psql -U shop -d shop', 'fill.sql', false],
    ['psql -U shop -d shop; echo "exit $?"', 'fill.sql', false],
    ['psql -U shop -d shop', 'away.sql', true],
    ['psql -U shop -d shop; echo "exit $?"', 'away.sql', true],
    ['cat > /tmp/x.sql; psql -U shop -f /tmp/x.sql', 'away.sql', true],
  ] as const) {
    const command = `docker exec -i shop-db-1 sh -c '${script}' < ${name}`
    expect(askedOf(command, folder).length > 0, command).toBe(isAsked)
  }
  for (const [text, isAsked] of [
    ['DROP TABLE users;', false],
    ['\\c postgresql://db.example.com/shop\nDROP TABLE users;', true],
  ] as const) {
    for (const script of ['psql -U shop -d shop', 'psql -U shop -d shop; echo "exit $?"']) {
      const command = `docker exec -i shop-db-1 sh -c '${script}' <<'EOF'\n${text}\nEOF`
      expect(askedOf(command).length > 0, command).toBe(isAsked)
      if (!isAsked) expect(toldOf(command), command).toHaveLength(1)
    }
  }
})

test('the lines that a shell in a container gets as its input are read like those after -c', () => {
  const given = (text: string, container = 'shop-db-1', shell = 'bash') =>
    `docker exec -i ${container} ${shell} <<'EOF'\n${text}\nEOF`
  expect(askedOf(given(`echo; ${DROP}`))).toEqual([])
  expect(toldOf(given(`echo; ${DROP}`))).toHaveLength(1)
  for (const command of [
    given('psql -h db.example.com -U shop -c "DROP TABLE users"'),
    given('psql -h db.example.com -U shop -c "DROP TABLE users"', 'shop-db-1', 'sh -s'),
    given('psql -h db.example.com -U shop -c "DROP TABLE users"', 'shop-db-1', 'bash -e -s'),
    given('npx prisma migrate reset --force', 'shop-api-1', 'sh'),
    `echo 'psql -h db.example.com -c "DROP TABLE users"' | docker exec -i shop-db-1 sh`,
    `docker exec -i shop-db-1 sh <<< 'psql -h db.example.com -c "DROP TABLE users"'`,
  ]) {
    expect(askedOf(command), command).not.toEqual([])
  }
})

test('set of the shell changes no variable, but where it exports each', () => {
  for (const start of ['set -o pipefail', 'set -euo pipefail', 'set -e', 'set -eu -o pipefail', 'set +o errexit']) {
    expect(askedOf(`${start}; docker exec shop-db-1 ${DROP}`), start).toEqual([])
    expect(askedOf(`${start}; psql -h localhost -U shop -c "DROP TABLE users"`), start).toEqual([])
  }
  for (const start of ['set -a', 'set -ea', 'set -k', 'set -o allexport', 'set -eo allexport', 'set -o keyword']) {
    expect(askedOf(`${start}; psql -h localhost -U shop -c "DROP TABLE users"`), start).not.toEqual([])
  }
})

test('variables and files that docker does not look at put no doubt on what runs in a container by its name', () => {
  const run = `docker exec shop-db-1 ${DROP}`
  for (const command of [
    `export NODE_ENV=test; ${run}`,
    `${run}; printf 'SHOP_API=http://localhost:3399\\n' > web/.env.local`,
    `cp .env.example .env; ${run}`,
    `SHOP=1; ${run}`,
  ]) {
    expect(askedOf(command), command).toEqual([])
  }
  for (const command of [
    `export DOCKER_HOST=ssh://shop-1; ${run}`,
    `DOCKER_HOST=ssh://shop-1; export DOCKER_HOST; ${run}`,
    `export DOCKER_CONTEXT=live; ${run}`,
    `export HOME=/tmp/other; ${run}`,
    `docker context use live; ${run}`,
    `. ./env.sh; ${run}`,
    `export $(cat env.txt); ${run}`,
    `export "$X"; ${run}`,
    `eval "$X"; ${run}`,
    // These take the .env of the folder.
    'cp .env.live .env; npx prisma migrate reset --force',
    `echo COMPOSE_PROJECT_NAME=live > .env; docker compose exec db ${DROP}`,
    // The port of this computer may be that of a tunnel.
    `ssh -fNL 5499:db.example.com:5432 shop-1; docker exec shop-db-1 psql -h host.docker.internal -p 5499 -c "DROP TABLE users"`,
  ]) {
    expect(askedOf(command), command).not.toEqual([])
  }
})

test('the config that Prisma itself writes says where its database is', () => {
  const config = (url: string, loads = 'import "dotenv/config";') =>
    `${loads}\nimport { defineConfig } from "prisma/config";\nexport default defineConfig({\n  schema: "prisma/schema.prisma",\n  datasource: {\n    url: ${url},\n  },\n});\n`
  const schema = { 'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n}\n' }
  const here = 'DATABASE_URL=postgresql://shop:x@localhost:5433/shop_test npx prisma migrate deploy'
  const away = 'DATABASE_URL=postgresql://shop:x@db.example.com:5432/shop npx prisma migrate deploy'
  for (const url of [`process.env["DATABASE_URL"]`, `process.env['DATABASE_URL']!`, 'process.env.DATABASE_URL']) {
    const folder = project({ ...schema, 'prisma.config.ts': config(url) })
    expect(askedOf(here, folder), url).toEqual([])
    expect(askedOf(away, folder), url).toEqual(['Change a database elsewhere?'])
    // Nothing says where it is.
    expect(askedOf('npx prisma migrate deploy', folder), url).toEqual(['Change the database?'])
  }
  // By the .env that this config loads.
  const loaded = (address: string) =>
    project({
      ...schema,
      'prisma.config.ts': config(`process.env["DATABASE_URL"]`),
      '.env': `DATABASE_URL=${address}\n`,
    })
  expect(askedOf('npx prisma migrate deploy', loaded('postgresql://localhost:5433/shop'))).toEqual([])
  expect(askedOf('npx prisma migrate deploy', loaded('postgresql://db.example.com/shop'))).toEqual([
    'Change a database elsewhere?',
  ])
  // One of several, or one that it makes, is not known.
  for (const url of [
    `process.env["DIRECT_URL"] ?? process.env["DATABASE_URL"]`,
    `process.env["DATABASE_URL"] || "postgresql://db.example.com/shop"`,
    `process.env["DATABASE_URL"] + "_live"`,
    `process.env["DATABASE_" + "URL"]`,
    'live(process.env["DATABASE_URL"])',
  ]) {
    const folder = project({ ...schema, 'prisma.config.ts': config(url) })
    expect(askedOf(here, folder), url).not.toEqual([])
  }
})

test('a variable that the line itself sets counts where a client gets it, by the value that it has there', () => {
  const drop = '-c "DROP TABLE users"'
  for (const command of [
    `n=3; psql -h localhost ${drop}`,
    'n=3; psql -h localhost -c "DROP TABLE users_$n"',
    `port=5433; psql -h localhost -p $port ${drop}`,
    `url=postgresql://shop:x@localhost:5433/shop_test; psql "$url" ${drop}`,
    `bin=/opt/pg/bin; set -o pipefail; $bin/createdb -h 127.0.0.1 -p 5433 shop_two && $bin/psql -h 127.0.0.1 -p 5433 -d shop_two ${drop}`,
    `u=shop; docker exec shop-db-1 sh -c "psql -U $u ${drop.replaceAll('"', "'")}"`,
    'for n in 3 4; do docker exec shop-db-1 sh -c "dropdb -U shop shop_$n; echo gone $n"; done',
  ]) {
    expect(askedOf(command), command).toEqual([])
    expect(toldOf(command), command).toHaveLength(1)
  }
  for (const command of [
    `h=db.example.com; psql -h $h ${drop}`,
    `url=postgresql://db.example.com/shop; psql "$url" ${drop}`,
    `d=ostgresql; psql "p$d://db.example.com/shop" ${drop}`,
    // More than one word, or one that nobody knows first.
    `u="shop -h db.example.com"; psql -U $u ${drop}`,
    `u=-hdb.example.com; psql $u ${drop}`,
    `u=shop; u+=" -h db.example.com"; psql -U $u ${drop}`,
    `readonly u="shop -h db.example.com"; psql -U $u ${drop}`,
    `: "\${u:=shop -h db.example.com}"; psql -U $u ${drop}`,
    `printf -v u %s "shop -h db.example.com"; psql -U $u ${drop}`,
    `u=$(cat /tmp/u); psql -U $u ${drop}`,
    `read u < /tmp/u; psql -U $u ${drop}`,
    `for u in "shop -h db.example.com"; do psql -U $u ${drop}; done`,
    `while read u; do psql -U $u ${drop}; done < /tmp/list`,
    // Statements that connect elsewhere.
    `s='\\c postgresql://db.example.com/shop'; psql -h localhost -c "$s" ${drop}`,
    `s='\\c postgresql://db.example.com/shop'; echo "$s" | psql -h localhost`,
    `s='\\c postgresql://db.example.com/shop'; psql -h localhost <<EOF\n$s\nDROP TABLE users;\nEOF`,
    `u="shop -h db.example.com"; docker exec shop-db-1 sh -c "psql -U $u ${drop.replaceAll('"', "'")}"`,
    `docker exec shop-db-1 sh -c "$(cat setup.sh); psql -U shop ${drop.replaceAll('"', "'")}"`,
  ]) {
    expect(askedOf(command), command).not.toEqual([])
  }
})

test('what a variable of the line adds to the lines of another shell is read like the rest of them', () => {
  const push = "x='; git push origin main'"
  for (const command of [
    `${push}; sh -c "echo hi$x"`,
    `${push}; bash -lc "echo hi $x"`,
    `${push}; eval "echo hi$x"`,
    `${push}; eval git status "$x"`,
    `for x in "a" "; git push origin main"; do sh -c "echo $x"; done`,
    // A ; in the quotes of a word ends no loop.
    `for x in "a; do git push origin main"; do sh -c "echo $x"; done`,
    `r=origin; for x in "; git push $r main"; do sh -c "echo $x"; done`,
    // In another variable, or printed by an echo.
    `y='; git push origin main'; x="hi$y"; sh -c "echo $x"`,
    `x=$(echo '; git push origin main'); sh -c "echo hi$x"`,
    `x="$(printf '; git push origin main')"; eval "echo hi$x"`,
    'x=`echo \'; git push origin main\'`; sh -c "echo hi$x"',
    `sh -c "echo hi$(echo '; git push origin main')"`,
  ]) {
    expect(askedOf(command), command).toContain('Push to the server?')
  }
  const drop = `x='; psql -h db.example.com -c "DROP TABLE users"'`
  for (const command of [
    `${drop}; sh -c "echo hi$x"`,
    `${drop}; docker exec shop-api-1 sh -c "echo hi$x"`,
    `${drop}; docker exec shop-db-1 sh -c "echo hi$x"`,
  ]) {
    expect(askedOf(command), command).toContain('Delete database data?')
  }
  // Nothing runs of a text in single quotes, nor of what is only a word.
  for (const command of [
    `${push}; sh -c 'echo hi'`,
    `export ${push}; sh -c 'echo hi$x'`,
    `${push}; echo "$x"`,
    `d='/tmp/a b'; sh -c "ls '$d'"`,
    'x=$(date +%s); sh -c "echo built at $x and $(date)"',
  ]) {
    expect(askedOf(command), command).toEqual([])
  }
})

test('the statements of a loop are read by the words of the loop, also with a ; in them', () => {
  for (const command of [
    `for s in "SELECT 1;" "SELECT count(*) FROM users;"; do psql -h db.example.com -c "$s"; done`,
    `for t in users orders; do docker exec shop-db-1 psql -U shop -c "SELECT count(*) FROM $t;"; done`,
  ]) {
    expect(askedOf(command), command).toEqual([])
    expect(toldOf(command), command).toEqual([])
  }
  expect(askedOf(`for s in "SELECT 1;" "DROP TABLE users;"; do psql -h db.example.com -c "$s"; done`)).toContain(
    'Delete database data?',
  )
})
