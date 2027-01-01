import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LocalThing, Project } from '@vecdo/protocol'
import { beforeEach, expect, test, vi } from 'vitest'
import type { LocalEyes, SeenContainer, SeenProgram } from '../src/local-look.ts'
import { probe } from '../src/local-servers.ts'
import { type Options, setup } from './database-setup.ts'
import { notOnWindowsYet, temporaryRepository } from './helpers.ts'
import { everyPortIsPostgres, Pretend } from './pretend-databases.ts'

// The local setup of a project (PL, as the owner decided on 2026-12-19): the engine writes down what a project has on
// this computer from what it sees itself, tells every new task of it, gives one that changes the schema its own copy,
// and removes only what is kept and proven first. Here with a server that only pretends.

vi.setConfig({ testTimeout: 60_000 })

const PATIENTLY = { timeout: 20_000, interval: 20 }
const AS = 'psql -h localhost -p 5499 -U app -d'
const DAY = 24 * 60 * 60_000

beforeEach(everyPortIsPostgres)

/** What the engine does beside the chat has ended by then. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 300))

const container = (more: Partial<SeenContainer> = {}): SeenContainer => ({
  ...{ id: 'c1'.padEnd(64, '0'), name: 'shop-db-1', image: 'postgres:18', running: true, madeAt: Date.now() - DAY },
  ...{ ports: [5499], task: null, project: null, folder: null, compose: null, mounts: [] },
  ...more,
})

/** A project whose server pretends, with a database shop that was there before Vecdo. */
async function withSetup(options: Options = {}, dataDir?: string) {
  const server = new Pretend()
  server.databases.set('shop', { customer: ['Aye', 'Mya', 'Zaw'], orders: ['1', '2'] })
  const clock = { ahead: 0 }
  const seen = { containers: [] as SeenContainer[] | null, programs: [] as SeenProgram[] | null }
  const local: LocalEyes = { containers: async () => seen.containers, programs: async () => seen.programs }
  const world = await setup({ servers: server.find, local, now: () => Date.now() + clock.ahead, ...options }, dataDir)
  world.does.run = (command) => {
    const made = /(?:create database |createdb .* )(\w+)/.exec(command)?.[1]
    if (made && !server.databases.has(made)) server.databases.set(made, { customer: [] })
    const dropped = /drop database (\w+)/.exec(command)?.[1]
    if (dropped) server.databases.delete(dropped)
  }
  const { client } = world
  const list = async ({ id }: Pick<Project, 'id'>, look = false) =>
    (await client.request('local.list', { projectId: id, look })).things
  /** A thing of the list once it is so. */
  const has = async (project: Project, name: string, is: (thing: LocalThing) => boolean = () => true) => {
    const find = async () => (await list(project)).find((thing) => thing.name === name && is(thing))
    await vi.waitFor(async () => expect(await find(), name).toBeDefined(), PATIENTLY)
    return (await find()) as LocalThing
  }
  return { ...world, server, clock, seen, list, has }
}

test('a database that a task makes comes into the list with its maker, one that was there with none', async () => {
  const { task, has, list, server } = await withSetup()
  const { say, project, workspace } = await task(undefined, 'Report API')
  await say(`do ${AS} shop -c "select 1"`)
  const shop = await has(project, 'shop')
  expect(shop).toMatchObject({
    ...{ kind: 'database', what: 'PostgreSQL 18', where: 'localhost:5499', status: 'there', bytes: 5_000_000 },
    ...{ madeBy: null, madeAt: null, copyOf: null, inUse: true, container: { name: 'shop-db-1', madeBy: null } },
    usedToday: [{ workspaceId: workspace.id, name: 'Report API' }],
  })
  await say(`do ${AS} postgres -c "create database shop_test"`)
  const made = await has(project, 'shop_test', ({ madeBy }) => madeBy !== null)
  expect(made).toMatchObject({ madeBy: { workspaceId: workspace.id, name: 'Report API' }, taskEnded: true })
  expect(made.madeAt).not.toBeNull()
  // A task in which something is open is not finished, although its turn is: here it looks at something again tomorrow.
  const when = new Date(Date.now() + DAY - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  await say(`tool follow_up ${JSON.stringify({ when, title: 'Look again', task: 'Look' })}`)
  await has(project, 'shop_test', ({ taskEnded }) => !taskEnded)
  // Making one that is there makes nothing: it has no maker by that.
  server.databases.set('stock', { item: [] })
  await say(`do createdb -h localhost -p 5499 -U app stock`)
  expect(await has(project, 'stock')).toMatchObject({ madeBy: null })
  // The databases that every server has are none of the project, and what is not on this computer is not even looked at.
  const found = server.found
  probe.listener = () => ['ssh']
  await say(`do psql -h localhost -p 5498 -U app -d production -c "select 1"`)
  await say('do psql -h db.example.com -d far -c "select 1"')
  expect(server.found).toBe(found)
  expect((await list(project)).map(({ name }) => name)).toEqual(['shop', 'shop_test', 'stock'])
})

test('no password is ever in the list, nor in what tasks are told of it', async () => {
  const { task, has, client, inputs, dataDir, list, close } = await withSetup()
  const repository = temporaryRepository()
  mkdirSync(join(repository, 'prisma'))
  writeFileSync(join(repository, '.env.local'), 'DATABASE_URL="postgres://app:Tr0ub4dor-env@localhost:5499/shop"\n')
  writeFileSync(join(repository, '.env.production'), 'DATABASE_URL=postgres://app:Tr0ub4dor-far@db.example.com/live\n')
  writeFileSync(
    join(repository, 'prisma', 'seed.ts'),
    "await make({ email: 'admin@shop.test',\n  password: 'Tr0ub4dor-seed' })\n",
  )
  const { say, project } = await task(repository)
  await say('do psql "postgres://app:Tr0ub4dor-line@localhost:5499/shop" -c "select 1"')
  await say(`do PGPASSWORD=Tr0ub4dor-word ${AS} postgres -c "create database shop_test"`)
  await has(project, 'shop_test')
  const things = await list(project, true)
  expect(things.map(({ kind, name, where }) => [kind, name, where])).toEqual(
    expect.arrayContaining([
      ['database', 'shop', 'localhost:5499'],
      ['env', '.env.local', repository],
      ['account', 'admin@shop.test', 'prisma/seed.ts'],
    ]),
  )
  // An env file of another place is no part of the local setup, and is not opened.
  expect(things.map(({ name }) => name)).not.toContain('.env.production')
  const other = await task(repository, 'Next', project)
  await other.say('Hello')
  const told = inputs.at(-1)?.instructions ?? ''
  expect(told).toContain('# Local setup')
  expect(told).toContain('- PostgreSQL 18 database shop at localhost:5499 (container shop-db-1)')
  expect(told).toContain('- Test account admin@shop.test: its password is in prisma/seed.ts')
  expect(told).toContain('.env.local')
  const said = await other.say('tool local_setup {}')
  expect(said.text).toContain('- Test account admin@shop.test: its password is in prisma/seed.ts')
  for (const text of [told, said.text, JSON.stringify(await client.request('local.list', { projectId: project.id }))])
    expect(text).not.toContain('Tr0ub4dor')
  // Nor in the database of Vecdo, but in the words of the chat that the user wrote themselves. Nothing else opens it.
  await close()
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(join(dataDir, 'data.db'), { readOnly: true })
  expect(JSON.stringify(database.prepare('SELECT * FROM local_thing').all())).not.toContain('Tr0ub4dor')
  database.close()
})

test('an env file that leads to another computer is told as one not to use, without its address, and at once', async () => {
  const { task, inputs } = await withSetup()
  const repository = temporaryRepository()
  const write = (file: string, ...lines: string[]) => writeFileSync(join(repository, file), `${lines.join('\n')}\n`)
  write('.env', 'DATABASE_URL=postgres://app:Tr0ub4dor@db.example.com:5432/live')
  write('.env.local', 'DATABASE_URL=postgres://app:Tr0ub4dor@localhost:5499/shop')
  write('.env.test', 'PORT=3000')
  write('project.env', 'DB_HOST=10.20.30.40', 'DB_PASSWORD=Tr0ub4dor')
  write('.env.docker', 'DB_HOST=somewhere', 'DB_PASSWORD=Tr0ub4dor')
  const { say, project } = await task(repository)
  const lines = (text = '') => text.split('\n').filter((line) => line.startsWith('- Env files'))
  await say('Hello')
  const told = lines(inputs.at(-1)?.instructions)
  expect(told).toEqual([
    expect.stringMatching(/: \.env\.local, \.env\.test\. Copy one to the same place in yours/),
    expect.stringMatching(
      /which is not on this computer: \.env, project\.env\. Do not start the app, migrate or seed with one of them or with a copy\. Use a local database instead/,
    ),
    expect.stringMatching(/Vecdo cannot tell where it is: \.env\.docker\. Find out first/),
  ])
  const asked = (await say('tool local_setup {}')).text
  for (const line of told) expect(asked).toContain(line)
  for (const text of [asked, told.join('\n')]) expect(text).not.toMatch(/Tr0ub4dor|example\.com|10\.20|somewhere/)
  // The user points it to this computer, and another one away from it: the next turn knows, without waiting for a look.
  write('.env', 'DATABASE_URL=postgres://app:Tr0ub4dor@localhost:5499/shop')
  write('.env.local', 'DATABASE_URL=postgres://app:Tr0ub4dor@db.example.com:5432/live')
  await (await task(repository, 'Next', project)).say('Hello')
  expect(lines(inputs.at(-1)?.instructions).slice(0, 2)).toEqual([
    expect.stringMatching(/: \.env, \.env\.test\. Copy one/),
    expect.stringMatching(/not on this computer: \.env\.local, project\.env\. Do not/),
  ])
})

test('a new task is told what is there, and one that makes another says why', async () => {
  const { task, has, inputs } = await withSetup()
  const first = await task(undefined, 'First')
  await first.say('Hello')
  // Nothing was seen yet, so nothing is told.
  expect(inputs.at(-1)?.instructions).not.toContain('# Local setup')
  await first.say(`do ${AS} shop -c "select 1"`)
  await has(first.project, 'shop')
  const next = await task(undefined, 'Next', first.project)
  await next.say('Hello')
  expect(inputs.at(-1)?.instructions).toContain('database shop at localhost:5499')
  expect(inputs.at(-1)?.instructions).toContain('make no second one beside it')
  expect((await next.say('tool local_setup {"making": "shop_e2e"}')).text).toContain('Say in reason why')
  const noted = await next.say('tool local_setup {"making": "shop_e2e", "reason": "The e2e tests empty it each time"}')
  expect(noted.text).toContain('database shop at localhost:5499')
  expect(noted.text).toContain('Noted why you make shop_e2e')
  await next.say(`do ${AS} postgres -c "create database shop_e2e"`)
  expect(await has(first.project, 'shop_e2e', ({ madeBy }) => madeBy !== null)).toMatchObject({
    ...{ madeBy: { name: 'Next' }, reason: 'The e2e tests empty it each time' },
  })
})

notOnWindowsYet('a task that changes the schema gets a copy of its own, which goes with the task', async () => {
  const { task, has, server, client, backups, undo, list } = await withSetup()
  const shop = await task(undefined, 'Order board')
  await shop.say(`do ${AS} shop -c "select 1"`)
  await has(shop.project, 'shop')
  const stock = await task(undefined, 'Stock screens', shop.project)
  const copied = await stock.say('tool copy_database {"name": "shop", "reason": "A migration adds a table"}')
  expect(copied.asked).toEqual([])
  expect(copied.text).toContain('Made shop_task_stock_screens, a copy of shop with the same 2 tables with 5 rows.')
  expect(server.databases.get('shop_task_stock_screens')).toEqual(server.databases.get('shop'))
  // Nothing was made for it that stays: no throwaway database and no backup.
  expect([...server.databases.keys()]).toEqual(['shop', 'shop_task_stock_screens'])
  expect(await backups()).toEqual([])
  const copy = await has(shop.project, 'shop_task_stock_screens')
  expect(copy).toMatchObject({ copyOf: 'shop', reason: 'A migration adds a table', madeBy: { name: 'Stock screens' } })
  // Asked again it is the same one, and other tasks are not told of it.
  const again = await stock.say('tool copy_database {"name": "shop", "reason": "Again"}')
  expect(again.text).toContain('Use shop_task_stock_screens at localhost:5499')
  expect(server.databases.size).toBe(2)
  // The task writes into it, and is archived: the copy is kept as it was then, and goes. The database stays.
  server.databases.get('shop_task_stock_screens')?.customer?.push('Hla')
  await client.request('workspace.archive', { id: stock.workspace.id })
  await vi.waitFor(() => expect([...server.databases.keys()]).toEqual(['shop']), PATIENTLY)
  const gone = await has(shop.project, 'shop_task_stock_screens', ({ status }) => status === 'removed')
  expect(gone.removed).toMatchObject({ by: 'task' })
  await undo(gone.removed?.backupId ?? '')
  expect(server.databases.get('shop_task_stock_screens')?.customer).toContain('Hla')
  expect((await list(shop.project)).find(({ name }) => name === copy.name)).toMatchObject({ status: 'there' })
  // Put back it is the user's, so tidying up leaves it.
  await client.request('workspace.archive', { id: shop.workspace.id })
  await settled()
  expect([...server.databases.keys()]).toEqual(['shop', 'shop_task_stock_screens'])
})

notOnWindowsYet('a copy that its task makes again stays its copy', async () => {
  const { task, has, server, client, does } = await withSetup()
  const { say, project, workspace } = await task(undefined, 'Stock')
  await say(`do ${AS} shop -c "select 1"`)
  await has(project, 'shop')
  await say('tool copy_database {"name": "shop", "reason": "A migration"}')
  await say(`do ${AS} postgres -c "drop database shop_task_stock"`)
  expect(server.databases.has('shop_task_stock')).toBe(false)
  await say(`do ${AS} postgres -c "create database shop_task_stock"`)
  await has(project, 'shop_task_stock', ({ copyOf }) => copyOf === 'shop')
  // In one command too, like a reset of a tool.
  does.run = () => void server.databases.set('shop_task_stock', { customer: ['new'] })
  await say(
    `do ${AS} postgres -c "drop database shop_task_stock" && createdb -h localhost -p 5499 -U app shop_task_stock`,
  )
  await has(project, 'shop_task_stock', ({ copyOf }) => copyOf === 'shop')
  // It stays as long as its own task does, whatever other task is archived.
  const another = await task(undefined, 'Another', project)
  await client.request('workspace.archive', { id: another.workspace.id })
  await settled()
  expect([...server.databases.keys()]).toEqual(['shop', 'shop_task_stock'])
  // The user works on with the copy: their own env file has its name, so it stays when the task is archived.
  const other = await task(undefined, 'Other', project)
  const env = join(project.path, '.env.local')
  writeFileSync(env, 'DB_HOST=localhost\nDB_NAME="shop_task_stock"\n')
  await client.request('workspace.archive', { id: workspace.id })
  await settled()
  expect([...server.databases.keys()]).toEqual(['shop', 'shop_task_stock'])
  rmSync(env)
  await client.request('workspace.archive', { id: other.workspace.id })
  await vi.waitFor(() => expect([...server.databases.keys()]).toEqual(['shop']), PATIENTLY)
})

notOnWindowsYet('the user removes one with a proven copy, and Undo brings it back', async () => {
  const { task, has, server, client, backups, undo } = await withSetup()
  const { say, project } = await task()
  await say(`do ${AS} postgres -c "create database shop_test"`)
  const { id } = await has(project, 'shop_test')
  const remove = () => client.request('local.remove', { id })
  // Somebody works with it, or writes into it just then, or another server is there now: it stays.
  server.connected.set('shop_test', 1)
  await expect(remove()).rejects.toThrow('shop_test stays as it is, because something is connected to it now')
  server.connected.clear()
  server.beforeGone = () => void server.databases.get('shop_test')?.customer?.push('Hla')
  await expect(remove()).rejects.toThrow('something wrote into it meanwhile')
  server.beforeGone = () => {}
  server.id = 'postgres 2'
  await expect(remove()).rejects.toThrow('another server is there now')
  server.id = 'postgres 1'
  server.comesOut = () => ({ customer: [] })
  await expect(remove()).rejects.toThrow('stays as it is, because the tables and rows that came out of its copy')
  server.comesOut = (rows) => rows
  server.down = 'its server does not answer'
  await expect(remove()).rejects.toThrow('its server does not answer')
  server.down = null
  expect([...server.databases.keys()]).toEqual(['shop', 'shop_test'])
  expect(await backups()).toEqual([])
  const removed = await remove()
  expect(removed).toMatchObject({ status: 'removed', removed: { by: 'user' }, removable: false })
  expect([...server.databases.keys()]).toEqual(['shop'])
  // Asked again, like after a lost answer, it is the same.
  expect(await remove()).toEqual(removed)
  expect(await backups()).toMatchObject([
    { id: removed.removed?.backupId, kind: 'database', what: 'Database shop_test' },
  ])
  await undo(removed.removed?.backupId ?? '')
  expect(server.databases.get('shop_test')).toEqual({ customer: ['Hla'] })
  expect(await has(project, 'shop_test')).toMatchObject({ status: 'there', removed: null })
})

test('containers and servers of the project are in the list, those of others are not', async () => {
  const { task, seen, list, clock } = await withSetup()
  const { project, workspace, path } = await task(undefined, 'Web')
  seen.containers = [
    container({ id: 'a'.repeat(64), name: 'shop-redis-1', image: 'redis:8', ports: [6379], folder: path }),
    container({ id: 'b'.repeat(64), name: 'other-db', image: 'postgres:18', ports: [5411], folder: '/somewhere/else' }),
  ]
  seen.programs = [
    { name: 'node', folder: join(path, 'web'), listens: [3000], connects: [6379] },
    { name: 'ollama', folder: '/opt/ollama', listens: [11434], connects: [] },
  ]
  const things = await list(project, true)
  expect(things.map(({ kind, name, where }) => [kind, name, where])).toEqual([
    ['container', 'shop-redis-1', 'localhost:6379'],
    ['port', '3000', 'web'],
  ])
  expect(things[0]).toMatchObject({ what: 'redis:8', madeBy: { workspaceId: workspace.id }, removable: false })
  // The server of the task is connected to it.
  expect(things[0]?.usedToday).toMatchObject([{ name: 'Web' }])
  // What Vecdo cannot see is not gone, and nobody is told that a container runs while Docker is closed.
  const redis = seen.containers
  Object.assign(seen, { containers: null, programs: null })
  clock.ahead += DAY
  expect((await list(project, true)).map(({ status }) => status)).toEqual(['unknown', 'there'])
  Object.assign(seen, { containers: redis })
  clock.ahead += DAY
  expect((await list(project, true)).map(({ status }) => status)).toEqual(['there', 'there'])
  Object.assign(seen, { containers: [], programs: [] })
  clock.ahead += DAY
  expect((await list(project, true)).map(({ kind, status }) => [kind, status])).toEqual([['port', 'stopped']])
})

test('a chat of This computer has no local setup', async () => {
  const { task, client } = await withSetup()
  const { say, project } = await task(null)
  await say(`do ${AS} shop -c "select 1"`)
  expect(await client.request('local.list', { projectId: project.id, look: true })).toEqual({
    things: [],
    remake: null,
  })
  expect((await say('tool copy_database {"name": "shop", "reason": "x"}')).text).toContain(
    'no project with a local setup',
  )
})

test('a file of SQLite is listed by its place, and never removed from here', async () => {
  const { task, has, client } = await withSetup()
  const { say, project, path } = await task()
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(join(path, 'dev.db'))
  database.exec('CREATE TABLE a (b)')
  database.close()
  await say('do sqlite3 dev.db "select 1"')
  const file = await has(project, 'dev.db')
  expect(file).toMatchObject({ what: 'SQLite', removable: false, why: 'It is a file, which goes with its folder' })
  await expect(client.request('local.remove', { id: file.id })).rejects.toThrow('only databases of a server')
  expect(readFileSync(join(path, 'dev.db')).length).toBeGreaterThan(0)
  rmSync(join(path, 'dev.db'))
})
