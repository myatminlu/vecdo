import { mkdirSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import type { DatabaseAt } from '../src/databases-taken.ts'
import {
  accountsOf,
  containersIn,
  databasesOf,
  envLeads,
  envSays,
  foldersIn,
  localEyes,
  programsIn,
  said,
  setupFiles,
} from '../src/local-look.ts'
import { probe } from '../src/local-servers.ts'
import { concernsOf, takingDatabases } from '../src/policy.ts'
import { databasesMade } from '../src/sql.ts'
import { temporaryFolder } from './helpers.ts'
import { everyPortIsPostgres } from './pretend-databases.ts'

// What the engine sees by itself for the list of the local setup: which databases a command names or makes, what Docker
// and lsof say, and which files of a project say how it is set up, without what is secret in them.

beforeEach(everyPortIsPostgres)

test('a program that only looks is waited for no longer than its time, also where it does not hear that it should end', async () => {
  const begins = Date.now()
  // Like lsof, while a disk in the network does not answer. This one ends by itself a moment later.
  const deaf = "process.on('SIGTERM', () => {}); setTimeout(() => {}, 6_000)"
  await expect(said(process.execPath, ['-e', deaf], { ms: 500 })).rejects.toThrow()
  expect(Date.now() - begins).toBeLessThan(4_500)
})

const named = (at: DatabaseAt | undefined) => (at?.engine === 'sqlite' ? at.file : at?.name)
/** What a command reaches, with a + before what it may make. */
const reached = (command: string, folder = temporaryFolder()) =>
  takingDatabases(() => concernsOf(command, folder)).reached.map(
    ({ at, server, makes }) => `${makes ? '+' : ''}${server ? JSON.stringify(server) : named(at)}`,
  )

test('a command that reaches a database names it, one that may make one says so, and what is not plain names none', () => {
  const at = 'psql -h localhost -U app'
  expect(reached(`${at} -d shop -c "select 1"`)).toEqual(['shop'])
  expect(reached(`${at} -d postgres -c "create database shop_test"`)).toEqual(['+shop_test'])
  expect(reached(`${at} -d postgres -c 'CREATE DATABASE "Shop Test" OWNER app'`)).toEqual(['+Shop Test'])
  expect(reached('createdb -h localhost -U app -T template0 shop_test')).toEqual(['+shop_test'])
  expect(reached('docker exec db createdb -U app --owner=app shop_test')).toEqual(['+shop_test'])
  expect(reached('docker exec db mysqladmin -u root create shop_test')).toEqual(['+shop_test'])
  expect(reached('docker exec db mysql -u root -e "create schema if not exists shop_test"')).toEqual(['+shop_test'])
  expect(reached('redis-cli -p 6380 ping')).toEqual(['{"kind":"port","port":6380}'])
  // What it means is only known when it runs.
  expect(reached(`${at} -d "$NAME" -c "select 1"`)).toEqual([])
  expect(reached('createdb $(cat name)')).toEqual([])
  expect(reached('echo createdb shop_test')).toEqual([])
  // Neither what only looks like a statement.
  expect(databasesMade("select 'create database no'; -- create database no", 'psql')).toEqual([])
  expect(databasesMade('create schema only_postgres', 'psql')).toEqual([])
  // Many empty lines take no time.
  const start = performance.now()
  databasesMade(`select 1;${'\n '.repeat(50_000)}x`, 'psql')
  expect(performance.now() - start).toBeLessThan(2000)
})

test('a tool that migrates may make the database that its env file names', () => {
  const folder = temporaryFolder()
  writeFileSync(join(folder, '.env'), 'DATABASE_URL="postgresql://app:made-up@localhost:5432/shop_dev?schema=public"\n')
  mkdirSync(join(folder, 'prisma'))
  writeFileSync(
    join(folder, 'prisma', 'schema.prisma'),
    'datasource db {\n provider = "postgresql"\n url = env("DATABASE_URL")\n}\n',
  )
  expect(reached('npx prisma migrate dev', folder)).toEqual(['+shop_dev'])
  expect(reached('npx prisma migrate reset --force', folder)).toEqual(['+shop_dev'])
  // Not the one of another place.
  writeFileSync(join(folder, '.env'), 'DATABASE_URL="postgresql://app:made-up@db.example.com/shop"\n')
  expect(reached('npx prisma migrate dev', folder)).toEqual([])
})

test('containers are read from what Docker says, and lines that are none are left out', () => {
  const id = 'a'.repeat(64)
  const made = '2026-12-03T10:00:00.123456789Z'
  const ports = { '5432/tcp': [{ HostPort: '5432' }, { HostPort: '5432' }], '8080/tcp': null }
  const mounts = [
    { Type: 'bind', Source: '/Users/me/shop/data' },
    { Type: 'bind', Source: '/host_mnt/Users/me/shop/init.sql' },
    // As Docker Desktop says one of Windows.
    { Type: 'bind', Source: '/run/desktop/mnt/host/c/Users/me/shop/logs' },
    { Type: 'bind', Source: '/run/desktop/mnt/host/d' },
    { Type: 'volume', Name: 'shop_db', Source: '/var/lib/docker/volumes/shop_db/_data' },
  ]
  const line = JSON.stringify([
    ...[id, '/shop-db-1', 'postgres:18', true, made, ports, mounts, 'task', 'project', '/Users/me/shop', 'shop', 'db'],
  ])
  const bare = JSON.stringify([id, '/x', 'redis', false, 'never', null, null, '', '', null, null, null])
  expect(containersIn(`${line}\n\nError: no such object\n${JSON.stringify(['short', '/x'])}\n${bare}\n`)).toEqual([
    {
      ...{ id, name: 'shop-db-1', image: 'postgres:18', running: true, madeAt: Date.parse(made), ports: [5432] },
      ...{ task: 'task', project: 'project', folder: '/Users/me/shop', compose: { project: 'shop', service: 'db' } },
      mounts: ['/Users/me/shop/data', '/Users/me/shop/init.sql', 'C:\\Users\\me\\shop\\logs', 'D:\\'],
    },
    {
      ...{ id, name: 'x', image: 'redis', running: false, madeAt: null, ports: [] },
      ...{ task: null, project: null, folder: null, compose: null, mounts: [] },
    },
  ])
})

test('programs are read with the ports they listen on and are connected to here', () => {
  const out = [
    ...['p100', 'cnode', 'f20', 'n*:3000', 'f21', 'n[::1]:3000', 'f22', 'n127.0.0.1:51000->127.0.0.1:5432'],
    // To another computer, and on a port that the system gave out.
    ...['p200', 'ccurl', 'f3', 'n192.168.1.4:52000->93.184.216.34:443', 'p300', 'cvitest', 'f4', 'n127.0.0.1:49152'],
  ].join('\n')
  expect([...programsIn(out)]).toEqual([[100, { name: 'node', listens: [3000], connects: [5432] }]])
  expect([...foldersIn('p100\nfcwd\nn/Users/me/shop/web\np200\nfcwd\nnunknown (denied)\n')]).toEqual([
    [100, '/Users/me/shop/web'],
  ])
})

test.runIf(process.platform === 'darwin')('lsof of this Mac is read as it really answers', async () => {
  const programs = await localEyes.programs()
  expect(programs).not.toBeNull()
  for (const { folder, listens, connects } of programs ?? []) {
    expect(folder.startsWith('/')).toBe(true)
    expect(listens.length + connects.length).toBeGreaterThan(0)
  }
})

test('the files of a project say its env files, databases and test accounts, never a password or another place', async () => {
  const root = temporaryFolder()
  const write = (path: string, text: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  write('.env', 'A=1\nDATABASE_URL=postgres://app:Tr0ub4dor@localhost:5432/shop_dev # the one we share\n')
  write('api/.env.local', "export DB_URL='mysql://root:Tr0ub4dor@127.0.0.1:3306/stock'\nREDIS_URL=redis://localhost\n")
  write('.env.example', 'DATABASE_URL=postgres://user:pass@localhost:5432/example\n')
  write('.env.production', 'DATABASE_URL=postgres://app:Tr0ub4dor@localhost:5432/live\n')
  write('node_modules/x/.env', 'DATABASE_URL=postgres://app@localhost:5432/not_ours\n')
  write('prisma/seed.ts', "make({ email: 'admin@shop.test', password: hash('Tr0ub4dor') })\n")
  write('src/user.ts', "const email = 'none@shop.test', password = 'x'\n")
  write('db/seeds/staff.yml', `${'x: 1\n'.repeat(3)}email: staff@shop.test\npassword: Tr0ub4dor\n`)
  const found = await setupFiles(root)
  expect(found.env).toEqual([
    { file: '.env', leads: 'here' },
    { file: 'api/.env.local', leads: 'here' },
  ])
  expect(found.databases.map(({ at, file }) => [named(at), file])).toEqual([
    ['shop_dev', '.env'],
    ['stock', 'api/.env.local'],
  ])
  expect(found.accounts).toEqual([
    { email: 'admin@shop.test', file: 'prisma/seed.ts' },
    { email: 'staff@shop.test', file: 'db/seeds/staff.yml' },
  ])
  expect(JSON.stringify(found)).not.toContain('Tr0ub4dor')
  // An address of another place, one that is only filled in later, and a file that is not there.
  write(
    '.env.test',
    'A=postgres://app@db.example.com/far\nB=postgres://app@$HOST/later\nC=postgres://app@localhost/$NAME\n',
  )
  expect(databasesOf(join(root, '.env.test'), root)).toEqual([])
  expect(databasesOf(join(root, 'none'), root)).toEqual([])
  // An email far from every password is no account.
  write('seed.sql', `-- by someone@shop.test\n${'\n'.repeat(20)}insert into user (password) values ('x');\n`)
  expect(accountsOf(join(root, 'seed.sql'))).toEqual([])
})

test('an env file says whether its database is on this computer, elsewhere, or nowhere that Vecdo can tell', () => {
  const root = temporaryFolder()
  const leads = (...lines: string[]) => {
    writeFileSync(join(root, '.env'), `PORT=3000\n${lines.join('\n')}\n`)
    return envLeads(join(root, '.env'), root)
  }
  // It names no database.
  expect(leads()).toBeNull()
  expect(
    leads('API_URL=https://api.example.com', 'DATABASE_URL=', '# DATABASE_URL=postgres://db.example.com/x'),
  ).toBeNull()
  for (const line of [
    'DATABASE_URL=postgres://app:made-up@localhost:5432/shop',
    'DATABASE_URL="postgresql+asyncpg://app:made-up@127.0.0.1:5432/shop"',
    'SPRING_DATASOURCE_URL=jdbc:postgresql://localhost:5432/shop',
    'DB_HOST=localhost\nDB_PORT=5432\nDB_NAME=shop',
    'PGHOST=127.0.0.1',
    'DATABASE_URL=file:./dev.db',
    'DATABASE_URL=host=localhost port=5432 dbname=shop password=made-up',
    'DB_DSN=app:made-up@tcp(127.0.0.1:3306)/shop',
    'REDIS_URL=redis://localhost',
    'SUPABASE_URL=http://127.0.0.1:54321\nDATABASE_URL=postgres://app@localhost:5432/shop',
  ])
    expect([line, leads(line)]).toEqual([line, 'here'])
  for (const line of [
    'DATABASE_URL=postgres://app:made-up@db.example.com/shop',
    'DATABASE_URL="postgresql+asyncpg://app:made-up@dpg-x.frankfurt-postgres.example.com/shop?ssl=true"',
    // Its password has what a shell would read, and its host is still plain.
    'DATABASE_URL=postgres://app:pa$x@db.example.com:5432/shop',
    'DATABASE_URL=postgres://a.example.com:5432,localhost:5432/shop',
    'MONGO_URI=mongodb+srv://app:made-up@cluster0.example.net/shop',
    'export DB_HOST=db.example.com # the live one',
    "MYSQL_HOST='10.0.0.5'",
    'POSTGRES_HOSTNAME=db.example.com:5432',
    'DATABASE_URL=host=db.example.com dbname=shop',
    'DB_DSN=app:made-up@tcp(db.example.com:3306)/shop',
    'NEXT_PUBLIC_SUPABASE_URL=https://abcdefgh.supabase.co',
    'QUEUE=rediss://default:made-up@eu1-x.example.io:6379',
    // One of several is enough.
    'DATABASE_URL=postgres://app@localhost:5432/shop\nDIRECT_URL=postgres://app@db.example.com/shop',
  ])
    expect([line, leads(line)]).toEqual([line, 'elsewhere'])
  for (const line of [
    'DATABASE_URL=postgres://app:made-up@$DB_HOST:5432/shop',
    'DB_HOST=$OTHER',
    // A container of compose, or a computer of the network.
    'DB_HOST=db',
    'DATABASE_URL=postgres://app:made-up@db:5432/shop',
    'DATABASE_URL=postgres://app@/shop?host=/cloudsql/one:two:three',
    'DATABASE_URL=whatever this is',
  ])
    expect([line, leads(line)]).toEqual([line, 'unknown'])
  // What listens there is a tunnel to somewhere.
  probe.listener = () => ['ssh']
  expect(leads('DB_HOST=localhost', 'DB_PORT=5439')).toBe('unknown')
  // One that is too big to read.
  expect(leads(`DB_HOST=localhost\n${'#'.repeat(300_000)}`)).toBe('unknown')
})

test('before a database goes, its name is looked for in everything that may be an env file, in every folder', async () => {
  const root = temporaryFolder()
  const says = async (path: string, text: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
    const said = await envSays(root, 'shop_test')
    rmSync(join(root, path))
    return said
  }
  for (const path of [
    ...[
      '.env',
      '.env.staging',
      '.env.production.local',
      '.env.preview',
      '.env.example',
      '.envrc',
      '.dev.vars',
      '.env~',
    ],
    ...[
      'project.env',
      'env.sample',
      '.flaskenv',
      'a/b/c/d/e/f/.env',
      '.envs/.local/.postgres',
      '.devcontainer/dev.env',
    ],
  ]) {
    expect([path, await says(path, 'DB_NAME=shop_test\n')]).toEqual([path, true])
    expect([path, await says(path, 'DB_NAME=shop\nOTHER=shop_test_2 my-shop_test\n')]).toEqual([path, false])
  }
  expect(await says('.env', 'DATABASE_URL="postgres://app@localhost/SHOP_TEST?schema=public"')).toBe(true)
  expect(await says('.env', '# DB=shop_test')).toBe(true)
  // A link to another folder, and one that cannot be read, may have it. What is no env file does not count.
  expect(await says('.env', `A=1\n${'#'.repeat(300_000)}`)).toBe(true)
  expect(await says('README.md', 'shop_test')).toBe(false)
  if (process.platform !== 'win32') {
    const other = temporaryFolder()
    writeFileSync(join(other, 'settings'), 'DB_NAME=shop_test\n')
    symlinkSync(join(other, 'settings'), join(root, '.env'))
    expect(await envSays(root, 'shop_test')).toBe(true)
    rmSync(join(root, '.env'))
    // A folder that Vecdo may not read.
    mkdirSync(join(root, 'closed'), { mode: 0o000 })
    expect(await envSays(root, 'shop_test')).toBe(process.getuid?.() !== 0)
    rmdirSync(join(root, 'closed'))
  }
  // A project that is not there now, like on another disk.
  expect(await envSays(join(root, 'away'), 'shop_test')).toBe(true)
  expect(await envSays(root, 'shop_test')).toBe(false)
  // More folders than Vecdo looks through: when in doubt it is there.
  for (let n = 0; n < 5_001; n++) mkdirSync(join(root, 'many', String(n)), { recursive: true })
  expect(await envSays(root, 'shop_test')).toBe(true)
})
