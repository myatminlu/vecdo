import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Change, LocalThing, Workspace } from '@vecdo/protocol'
import { beforeEach, expect, vi } from 'vitest'
import { notOnWindowsYet, temporaryRepository } from './helpers.ts'
import { everyPortIsPostgres, Pretend } from './pretend-databases.ts'
import { DAY, fails, PATIENTLY, type Script, settled, setup } from './vecdo-bot-setup.ts'

// What goes from the local setup by itself, as the owner decided on 2026-12-19: only what a task made that is finished,
// that nobody used for 7 days, while Vecdo Bot is on, and only once it is kept and proven. Whatever is not so, stays.

// Some make and archive a task for each thing that they try, one after the other: more than 60 s on a busy computer.
vi.setConfig({ testTimeout: 180_000 })

beforeEach(everyPortIsPostgres)

const AS = 'psql -h localhost -p 5499 -U app -d'

/** Vecdo Bot is on, and a task of the user made the database shop_test on a server that has another one. */
async function withOld(server = new Pretend()) {
  server.databases.set('shop', { customer: ['Aye'] })
  const local = { containers: async () => [], programs: async () => [] }
  const world = await setup({ servers: (at, signal) => server.find(at, signal), local })
  const { client, clock, plan, project, start, task, has } = world
  /** An agent runs a command, which then does this. */
  const runs = (command: string, does = () => {}): Script =>
    async function* (input) {
      yield { type: 'tool.started', id: command, kind: 'command', title: command }
      const { allowed } = await input.permit(command, undefined, null, undefined, command)
      if (allowed) does()
      yield { type: 'tool.finished', id: command, ok: allowed }
      yield { type: 'turn.finished' }
    }
  const list = async (look = false): Promise<LocalThing[]> =>
    (await client().request('local.list', { projectId: project.id, look })).things
  const find = async (name = 'shop_test') => (await list()).find((thing) => thing.name === name)
  plan.tasks.set(
    'Make',
    runs(`${AS} postgres -c "create database shop_test"`, () => void server.databases.set('shop_test', { a: ['1'] })),
  )
  const report = await task('Report API', 'Make it')
  await has('Report API', 'finished')
  await vi.waitFor(async () => expect((await find())?.madeBy?.name).toBe('Report API'), PATIENTLY)
  /** Archiving a task that has nothing lets the engine tidy up, as it also does every hour. */
  const sweep = async () => {
    const other = await task(`Other ${clock.ahead}`)
    await client().request('workspace.archive', { id: other.workspaceId })
    await settled()
  }
  const goes = async () => {
    await sweep()
    return !server.databases.has('shop_test')
  }
  /**
   * It goes, and how long that takes depends on the computer, because it is kept and proven first: waits for that end
   * itself. For what has to stay, `goes` looks after a while.
   */
  const isGone = async (name = 'shop_test') => {
    await sweep()
    await vi.waitFor(async () => expect((await find(name))?.status).toBe('removed'), PATIENTLY)
    expect(server.databases.has(name)).toBe(false)
  }
  return { ...world, server, runs, list, find, report, goes, isGone, start }
}

notOnWindowsYet('what a finished task made and nobody used for 7 days goes, kept and proven, with Undo', async () => {
  const { server, clock, goes, isGone, find, client, report, eventsOf, log } = await withOld()
  expect(await goes()).toBe(false)
  clock.ahead += 6.9 * DAY
  expect(await goes()).toBe(false)
  clock.ahead += 0.2 * DAY
  await isGone()
  // The one that was there before, which no task of Vecdo made, stays.
  expect([...server.databases.keys()]).toEqual(['shop'])
  const gone = await find()
  expect(gone).toMatchObject({ status: 'removed', removed: { by: 'bot' } })
  // The chat of the task that made it says so, and so does the log of the bot.
  const said = (await eventsOf(report.id)).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(said.at(-1)).toMatch(
    /^Vecdo Bot removed the database shop_test, which this task made: nobody used it for 7 days/,
  )
  expect((await log('local')).map(({ text }) => text)).toEqual([expect.stringContaining('shop_test')])
  const [backup] = await client().request('backup.list', {})
  expect(backup).toMatchObject({ id: gone?.removed?.backupId, status: 'kept', kind: 'database' })
  // Kept for 7 days from now.
  expect(((backup?.expiresAt ?? 0) - Date.now()) / DAY).toBeCloseTo(7, 1)
  await client().request('backup.undo', { id: backup?.id ?? '' })
  expect(server.databases.get('shop_test')).toEqual({ a: ['1'] })
  // Put back by the user, it is used, and does not go again at once.
  expect(await goes()).toBe(false)
})

notOnWindowsYet('it stays when one thing is not so, whatever else is', async () => {
  const world = await withOld()
  const { server, clock, goes, isGone, client, project, plan, runs, report, task, has, turnOn, eventsOf } = world
  const changes: Change[] = []
  await client().watchEngine((change) => changes.push(change))
  /**
   * The engine makes and proves a copy, and then takes it away again, because the database stays after all. Waits for
   * that end itself: how long it takes depends on the computer, and until then the copy is in the list.
   */
  const keepsAfterAll = async () => {
    const [dumps, from] = [server.dumps, changes.length]
    expect(await goes()).toBe(false)
    const since = () => changes.slice(from)
    await vi.waitFor(() => {
      const kept = since().flatMap((one) => (one.kind === 'backup' ? [one.backup.id] : []))
      expect(kept).toHaveLength(1)
      expect(since()).toContainEqual({ kind: 'removed', what: 'backup', id: kept[0] })
    }, PATIENTLY)
    expect(server.dumps).toBe(dumps + 1)
    expect(server.databases.has('shop_test')).toBe(true)
    expect(await client().request('backup.list', {})).toEqual([])
  }
  clock.ahead += 8 * DAY
  // Vecdo Bot is off: then only the user removes it.
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  await client().request('bot.switch', { on: false, ...places })
  expect(await goes()).toBe(false)
  // Somebody is connected to it.
  server.connected.set('shop_test', 1)
  await turnOn()
  expect(await goes()).toBe(false)
  server.connected.clear()
  // The copy cannot be proven, or not be made.
  server.comesOut = () => ({ a: [] })
  expect(await goes()).toBe(false)
  server.comesOut = (rows) => rows
  // What could not be kept is tried again a day later, not every hour.
  const tries = server.dumps
  expect(await goes()).toBe(false)
  expect(server.dumps).toBe(tries)
  clock.ahead += 1.1 * DAY
  server.bytes = 5_000_000_000
  expect(await goes()).toBe(false)
  server.bytes = 5_000_000
  clock.ahead += 1.1 * DAY
  // An env file of the project names it.
  const env = join(project.path, '.env')
  writeFileSync(env, 'DATABASE_URL=postgres://app@localhost:5499/shop_test\n')
  expect(await goes()).toBe(false)
  rmSync(env)
  // Nor one in the folder of a task, which its tests may use.
  const { path } = (await client().request('workspace.list', { projectId: project.id })).find(
    ({ id }) => id === report.workspaceId,
  ) as Workspace
  mkdirSync(join(path, 'apps', 'api'), { recursive: true })
  const deep = join(path, 'apps', 'api', '.env.test')
  // Not as an address, but in the parts that some tools want.
  writeFileSync(deep, 'DB_HOST=127.0.0.1\nDB_NAME=shop_test\n')
  expect(await goes()).toBe(false)
  rmSync(deep)
  // Nor one of another project, which shares the server.
  const other = temporaryRepository()
  await client().request('project.add', { id: randomUUID(), path: other })
  writeFileSync(join(other, '.env.local'), 'DB_URL=postgres://app@localhost:5499/shop_test\n')
  expect(await goes()).toBe(false)
  rmSync(join(other, '.env.local'))
  // The user stopped Vecdo Bot with all that it leads.
  const stop = () => client().request('bot.stop', { id: randomUUID() })
  const resume = () => client().request('bot.resume', { id: randomUUID() })
  await stop()
  expect(await goes()).toBe(false)
  expect(server.dumps).toBe(tries)
  await resume()
  // Or stops it while the copy is made.
  server.meanwhile = async () => {
    server.meanwhile = () => {}
    await stop()
  }
  await keepsAfterAll()
  await resume()
  clock.ahead += 1.1 * DAY
  // The user paused all.
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
  expect(await goes()).toBe(false)
  await client().request('pause.resume', { id: randomUUID(), chatIds: null })
  // Another server has its address now.
  server.id = 'postgres 2'
  expect(await goes()).toBe(false)
  server.id = 'postgres 1'
  // Something that Vecdo did not see used it, as its server counts.
  server.sessions.set('shop_test', 1)
  expect(await goes()).toBe(false)
  clock.ahead += 6 * DAY
  expect(await goes()).toBe(false)
  // Another task uses it just when all is so, while the copy is made.
  plan.tasks.set('Use', runs(`${AS} shop_test -c "select 1"`))
  server.meanwhile = async () => {
    server.meanwhile = () => {}
    await task('Reader', 'Use it')
    await has('Reader', 'finished')
    await settled()
  }
  clock.ahead += 1.1 * DAY
  await keepsAfterAll()
  await has('Reader', 'finished')
  clock.ahead += 6 * DAY
  expect(await goes()).toBe(false)
  // A command that reaches it was let run while the copy is made, and has not ended when the database is about to go.
  clock.ahead += 2 * DAY
  const gate = Promise.withResolvers<void>()
  plan.tasks.set('Hold', async function* (input) {
    const command = `${AS} shop_test -c "select 2"`
    yield { type: 'tool.started', id: 'hold', kind: 'command', title: command }
    await input.permit(command, undefined, null, undefined, command)
    yield { type: 'text.delta', text: 'It runs.' }
    await gate.promise
    yield { type: 'tool.finished', id: 'hold', ok: true }
    yield { type: 'turn.finished' }
  })
  server.meanwhile = async () => {
    server.meanwhile = () => {}
    const { id } = await task('Holder', 'Hold it')
    await vi.waitFor(async () => {
      expect((await eventsOf(id)).some(({ event }) => event.type === 'text.delta')).toBe(true)
    }, PATIENTLY)
  }
  await keepsAfterAll()
  gate.resolve()
  await has('Holder', 'finished')
  await settled()
  // Now all is so.
  clock.ahead += 8 * DAY
  await isGone()
})

notOnWindowsYet('nothing of a project goes that Vecdo has no more', async () => {
  const { server, clock, client, project, report } = await withOld()
  await client().request('workspace.delete', { id: report.workspaceId })
  await client().request('project.remove', { id: project.id })
  clock.ahead += 8 * DAY
  const path = temporaryRepository()
  const { id } = await client().request('project.add', { id: randomUUID(), path })
  const next = await client().request('workspace.create', { id: randomUUID(), projectId: id, name: 'Next' })
  await client().request('workspace.archive', { id: next.id })
  await settled()
  expect([...server.databases.keys()]).toEqual(['shop', 'shop_test'])
})

notOnWindowsYet('it stays while the task that made it is not finished', async () => {
  const { clock, goes, plan, start, report, has } = await withOld()
  plan.tasks.set('Fail', fails)
  await start(report.id, 'Fail now')
  await has('Report API', 'failed')
  clock.ahead += 8 * DAY
  expect(await goes()).toBe(false)
  await start(report.id, 'ask Which one? | A | B')
  await has('Report API', 'waiting')
  clock.ahead += 8 * DAY
  expect(await goes()).toBe(false)
})

notOnWindowsYet.each([
  ['an old PostgreSQL', true],
  ['MySQL', false],
])('where the server does not count who uses it, like %s, only the user removes it', async (_, tells) => {
  const { server, clock, goes, find, client } = await withOld(Object.assign(new Pretend(), { counts: false, tells }))
  clock.ahead += 30 * DAY
  expect(await goes()).toBe(false)
  const old = await find()
  expect(old).toMatchObject({ inUse: false, removable: true, taskEnded: true })
  await client().request('local.remove', { id: old?.id ?? '' })
  expect(server.databases.has('shop_test')).toBe(false)
})

notOnWindowsYet('it stays when it is made again between the look and the removal', async () => {
  const { server, clock, goes } = await withOld()
  clock.ahead += 8 * DAY
  const { find } = server
  let looks = 0
  server.find = async (at, signal) => {
    // The first look finds the old one. Then the user makes it again, with the same in it.
    if (at.name === 'shop_test' && ++looks === 2) server.databases.set('shop_test', { a: ['1'] })
    return find(at, signal)
  }
  expect(await goes()).toBe(false)
  expect(looks).toBeGreaterThan(1)
  expect(server.dumps).toBe(0)
})

notOnWindowsYet('what the user made, or put back, never goes by itself, whoever makes it again', async () => {
  const { server, clock, goes, isGone, find, client, plan, runs, task, has } = await withOld()
  const { databases } = server
  const does = async (name: string, ...commands: [string, () => void][]) => {
    plan.tasks.set(`Do ${name}`, async function* (input, signal) {
      for (const [command, run] of commands) {
        for await (const event of runs(command, run)(input, signal)) if (event.type !== 'turn.finished') yield event
      }
      yield { type: 'turn.finished' }
    })
    await task(name, `Do ${name}`)
    await has(name, 'finished')
    await settled()
  }
  const drop = (name: string): [string, () => void] => [
    `${AS} postgres -c "drop database ${name}"`,
    () => databases.delete(name),
  ]
  const make = (name: string): [string, () => void] => [
    `${AS} postgres -c "create database ${name}"`,
    () => void databases.set(name, { made: ['anew'] }),
  ]
  // The database of the user, which a task deletes and makes again, in two commands: it is still not the task's.
  await does('Reset', drop('shop'), make('shop'))
  await vi.waitFor(async () => expect(await find('shop')).toMatchObject({ status: 'there', madeBy: null }), PATIENTLY)
  expect(databases.get('shop')).toEqual({ made: ['anew'] })
  // Nor is one that Vecdo never saw and that a line gives the name which it then makes, if none has it.
  databases.set('stock', { mine: ['1'] })
  const rename = `${AS} postgres -c "alter database stock rename to stock_old"; createdb -h localhost -p 5499 -U app stock_old`
  await does('Rename', [
    rename,
    () => {
      databases.set('stock_old', databases.get('stock') ?? {})
      databases.delete('stock')
    },
  ])
  await vi.waitFor(async () => expect(await find('stock_old')).toMatchObject({ madeBy: null }), PATIENTLY)
  databases.delete('stock_old')
  // The one of a task, which another task makes again: it is of that one now.
  await does('Again', drop('shop_test'), make('shop_test'))
  await vi.waitFor(async () => expect((await find())?.madeBy?.name).toBe('Again'), PATIENTLY)
  // The user makes it again by hand, under the same name: nobody of Vecdo made that.
  databases.set('shop_test', { mine: ['1'] })
  clock.ahead += 8 * DAY
  expect(await goes()).toBe(false)
  expect(await find()).toMatchObject({ madeBy: null })
  clock.ahead += 30 * DAY
  expect(await goes()).toBe(false)
  expect([...databases.keys()].sort()).toEqual(['shop', 'shop_test'])
  // One that went and that the user wanted back is the user's.
  await does('Third', make('shop_third'))
  await vi.waitFor(async () => expect((await find('shop_third'))?.madeBy?.name).toBe('Third'), PATIENTLY)
  const tidy = () => goes().then(() => databases.has('shop_third'))
  expect(await tidy()).toBe(true)
  clock.ahead += 8 * DAY
  await isGone('shop_third')
  const backup = (await client().request('backup.list', {})).find(({ what }) => what === 'Database shop_third')
  await client().request('backup.undo', { id: backup?.id ?? '' })
  expect(await tidy()).toBe(true)
  clock.ahead += 30 * DAY
  expect(await tidy()).toBe(true)
  expect(await find('shop_third')).toMatchObject({ status: 'there', madeBy: null, removable: true })
})
