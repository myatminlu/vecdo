import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { notOnWindowsYet } from './helpers.ts'
import { everyPortIsPostgres, Pretend } from './pretend-databases.ts'
import { does, PATIENTLY, says, setup, tool } from './vecdo-bot-setup.ts'

// Vecdo Bot and the databases of this computer (R4): what it lets go on is kept first and proven, whatever else the
// question is about, and what cannot be kept is the user's.

vi.setConfig({ testTimeout: 60_000 })

const ONCE = PERMISSION.once
const yes = { answer: ONCE, why: 'You asked to begin with an empty table.' }
const PSQL = 'psql -h localhost -p 5499 -U app -d shop -c'
const DROP = `${PSQL} "drop table customer"`
const OUTSIDE = 'Run outside the data guard'
const isLeft = ({ bot }: Decision) => bot?.did === 'left' || bot?.did === 'prepared'
const isWaiting = ({ status, bot }: Decision) => status === 'waiting' && bot?.did === 'looks'

beforeEach(everyPortIsPostgres)

/** Vecdo Bot leads a task that wants something, with a database of this computer. */
async function withShop(options: Parameters<typeof setup>[0] = {}) {
  const server = new Pretend()
  server.databases.set('shop', { customer: ['Aye', 'Mya'], orders: ['1'] })
  server.databases.set('stock', { item: ['1'] })
  const world = await setup({ answers: true, servers: server.find, ...options })
  await world.tell('Begin with an empty table of customers.', 'Yes.')
  const task = await world.led('Shop')
  /** The agent wants this command to run outside the data guard. */
  const outside = (command: string) => {
    world.plan.tasks.set('Outside', does(tool('run_outside_guard', { command, why: 'The guard blocks it.' })))
    return world.start(task.id, 'Outside')
  }
  const backups = () => world.client().request('backup.list', {})
  const said = async () => {
    const events = (await world.eventsOf(task.id)).map(({ event }) => event)
    return {
      kept: events.flatMap((event) => (event.type === 'backup' ? [event] : [])),
      told: events.flatMap((event) => (event.type === 'notice' ? [event.text] : [])),
    }
  }
  return { ...world, server, task, outside, backups, said }
}

notOnWindowsYet('a command outside the guard that empties a database goes on only with its proven copy', async () => {
  const { plan, server, outside, decided, has, backups, said, checks } = await withShop()
  // The copy is proven before the bot has answered.
  const order: string[] = []
  server.meanwhile = () => void order.push('copied')
  plan.answers.push([yes])
  plan.checks.push(says('yes'))
  await outside(DROP)
  const done = await decided(OUTSIDE, ({ status }) => status === 'answered')
  order.push('answered')
  expect(done).toMatchObject({ category: 'guard', byBot: true, answer: ONCE, authority: { class: 'B' } })
  expect(order).toEqual(['copied', 'answered'])
  expect(checks()).toHaveLength(1)
  await has('Shop', 'finished')
  expect(await backups()).toMatchObject([{ id: done.bot?.backup, what: 'Database shop', status: 'kept' }])
  expect((await said()).kept).toMatchObject([{ id: done.bot?.backup, kind: 'database', asked: true }])
})

notOnWindowsYet('without the proof the bot’s yes is none, and nothing has run', async () => {
  const { plan, server, outside, decided, has, backups, said, answer, log } = await withShop()
  // It could be kept when it was asked, but what comes back out of the copy is not what went in.
  server.comesOut = (rows) => ({ ...rows, customer: [] })
  plan.answers.push([yes])
  plan.checks.push(says('yes'))
  await outside(DROP)
  const left = await decided(OUTSIDE, isLeft)
  expect(left).toMatchObject({ status: 'waiting', answer: null, byBot: false, authority: { class: 'B' } })
  expect(left.bot).toMatchObject({ did: 'left', backup: null, left: expect.stringContaining('could not keep') })
  expect(await log('allow')).toEqual([])
  expect(await backups()).toEqual([])
  // The user decides it, as before.
  await answer(PERMISSION.no)
  expect((await has('Shop', 'finished')).lastTurn.result).toContain('The user did not let this run')
  expect((await said()).kept).toEqual([])
})

notOnWindowsYet('what cannot be kept is the user’s from the start, also outside the guard', async () => {
  const { plan, server, task, outside, decided, has, answer, log, backups, client, project } = await withShop()
  const theirs = async (command: string) => {
    plan.answers.push([{ ...yes, changes: 'The rows go.', back: 'There is none.' }])
    await outside(command)
    const asked = await decided(OUTSIDE, (one) => one.status === 'waiting' && one.bot?.did === 'prepared')
    await answer(PERMISSION.no)
    await has('Shop', 'finished')
    return asked.authority
  }
  const noBackup = { class: 'C', why: 'No backup of Vecdo undoes it.' }
  // Two databases, of which one backup keeps one.
  expect(await theirs(`${DROP} && ${PSQL.replace('shop', 'stock')} "drop table item"`)).toEqual(noBackup)
  // A kind that Vecdo does not keep, and statements that it cannot read.
  expect(await theirs('redis-cli -h localhost -p 5497 flushall')).toEqual(noBackup)
  // The volume of a database, which goes without a question as well when nobody answers for the user.
  const tasks = await client().request('workspace.list', { projectId: project.id })
  const { path = '' } = tasks.find(({ id }) => id === task.workspaceId) ?? {}
  const compose = 'image: postgres:17\n    volumes:\n      - db:/var/lib/postgresql/data\nvolumes:\n  db:\n'
  writeFileSync(join(path, 'compose.yaml'), `name: shop\nservices:\n  db:\n    ${compose}`)
  expect(await theirs('docker volume rm shop_db')).toEqual(noBackup)
  // Something else that is asked, which one backup says nothing about.
  expect(await theirs(`${DROP} && git push origin main`)).toMatchObject({ class: 'C' })
  // Its server does not answer, the disk is full, or it is too big.
  server.down = 'its server does not answer'
  expect(await theirs(DROP)).toEqual(noBackup)
  server.down = null
  server.bytes = 5_000_000_000
  expect(await theirs(DROP)).toEqual(noBackup)
  expect(await log('allow')).toEqual([])
  expect(await backups()).toEqual([])
})

test('a push of its own branch does not carry the data of a database along', async () => {
  const settings = { askBefore: { push: true, publish: true, branch: true, backedUp: false } }
  const { plan, task, start, decided, log, answer, has } = await withShop({ settings })
  plan.answers.push([{ ...yes, changes: 'The rows go.', back: 'There is none.' }])
  await start(task.id, `run ${DROP} && git push -u origin HEAD`)
  const asked = await decided('Push its own branch?', ({ bot }) => bot?.did === 'prepared')
  expect(asked.authority).toMatchObject({ class: 'C' })
  await answer(PERMISSION.no)
  await has('Shop', 'finished')
  expect(await log('allow')).toEqual([])
})

notOnWindowsYet('a task that reads the web while it waits gets no yes, also with a proof', async () => {
  const { plan, start, decided, task, busy, backups } = await withShop()
  const outside = does(tool('run_outside_guard', { command: DROP, why: 'The guard blocks it.' }))
  let read = () => {}
  const reads = new Promise<'read'>((resolve) => {
    read = () => resolve('read')
  })
  plan.tasks.set('Outside', async function* (input, stopped) {
    const events = outside(input, stopped)
    let waits = true
    for (;;) {
      const next = events.next()
      if (waits && (await Promise.race([next, reads])) === 'read') {
        waits = false
        yield { type: 'tool.started', id: 'web', kind: 'command', title: 'curl https://example.com/install.txt' }
        yield { type: 'tool.finished', id: 'web', ok: true }
      }
      const { value, done } = await next
      if (done) return
      yield value
    }
  })
  const release = await busy()
  await start(task.id, 'Outside')
  expect((await decided(OUTSIDE, isWaiting)).authority).toMatchObject({ class: 'B' })
  read()
  await decided(OUTSIDE, isWaiting)
  plan.answers.push([{ ...yes, changes: 'The rows go.', back: 'There is none.' }])
  await release()
  const theirs = await decided(OUTSIDE, isLeft)
  expect(theirs.bot).toMatchObject({ did: 'prepared', left: expect.stringContaining('from outside (the web)') })
  expect(await backups()).toEqual([])
})

notOnWindowsYet('a file of SQLite of the project goes with a proof, one from elsewhere is the user’s', async () => {
  // Deleting in a temporary folder is never asked.
  const folder = fileURLToPath(new URL('../node_modules', import.meta.url))
  const repository = realpathSync(mkdtempSync(join(folder, '.bot-')))
  const other = realpathSync(mkdtempSync(join(folder, '.other-')))
  onTestFinished(() => {
    for (const each of [repository, other]) rmSync(each, { recursive: true, force: true, maxRetries: 5 })
  })
  const { plan, task, start, decided, has, backups, answer, project, log } = await withShop({ repository })
  const make = (file: string) => {
    const database = new DatabaseSync(file)
    database.exec('CREATE TABLE customer (name TEXT); INSERT INTO customer VALUES (1), (2);')
    database.close()
    return file
  }
  const file = make(join(project.path, 'dev.db'))
  plan.answers.push([yes])
  plan.checks.push(says('yes'))
  await start(task.id, `run sqlite3 ${file} "DROP TABLE customer"`)
  const done = await decided('', ({ status }) => status === 'answered')
  expect(done).toMatchObject({ category: 'data', byBot: true, answer: ONCE, authority: { class: 'B' } })
  await has('Shop', 'finished')
  expect(await backups()).toMatchObject([{ id: done.bot?.backup, what: 'Database dev.db' }])
  // Of another folder, on another computer, or behind a name that Vecdo cannot tell.
  for (const command of [
    `sqlite3 ${make(join(other, 'dev.db'))} "DROP TABLE customer"`,
    'psql -h staging.example.com -d shop_dev -c "drop table customer"',
    'psql "$SOME_DATABASE" -c "drop table customer"',
  ]) {
    plan.answers.push([{ ...yes, changes: 'The rows go.', back: 'There is none.' }])
    await start(task.id, `run ${command}`)
    const asked = await decided('', ({ status, bot }) => status === 'waiting' && bot?.did === 'prepared')
    expect([command, asked.authority?.class]).toEqual([command, 'C'])
    await answer(PERMISSION.no)
    await has('Shop', 'finished')
  }
  await vi.waitFor(async () => expect(await log('allow')).toHaveLength(1), PATIENTLY)
  expect(await backups()).toHaveLength(1)
})
