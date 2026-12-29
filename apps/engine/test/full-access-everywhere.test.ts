import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type Change, type FullAccess, fullAccessWords, getsFullAccess, whoHasFullAccess } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { terminalSigner } from '../src/device-key.ts'
import { type Engine, startEngine } from '../src/engine.ts'
import { connect, memorySecrets, newChat, temporaryFolder, writeDatabase } from './helpers.ts'

// Full access for every project with one switch or one sentence, as the owner asked on 2026-12-29, also for those that
// they add later, and what they left out of it.

const REFUSED = { code: 'unauthorized' }

async function start(dataDir = join(temporaryFolder(), 'data')) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    dataDir,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, confirmMs: 60_000 },
  )
  let open = true
  const close = async () => {
    if (open) await engine.close()
    open = false
  }
  onTestFinished(close)
  return { engine, dataDir, close }
}

const asTerminal = (engine: Engine) => connect(engine, terminalSigner(engine.dataDir))
type Client = Awaited<ReturnType<typeof connect>>

const named = async (app: Client, name: string) => {
  const { project } = await newChat(app)
  return await app.request('project.rename', { id: project.id, name })
}
/** How freely agents work in each project, by its name. */
const accesses = async (app: Client) =>
  Object.fromEntries((await app.request('project.list', {})).map(({ name, access }) => [name, access]))
const setTo = (app: Client, fullAccess: Partial<FullAccess>) => app.request('settings.set', { fullAccess })

test('one switch gives it to every project, also to those added later, but not to what they left out', async () => {
  const { engine } = await start()
  const app = await connect(engine)
  await named(app, 'Shop')
  const left = await named(app, 'Bank')
  const computer = await app.request('project.computer', { id: randomUUID() })
  expect((await app.request('settings.get', {})).fullAccess).toEqual({
    ...{ all: false, merge: 'nowhere', deploy: 'nowhere', publish: 'nowhere' },
  })

  // Told before, by their names: also one that they kept in the guard by themselves.
  await app.request('project.access', { id: left.id, access: 'guarded' })
  const before = await app.request('project.list', {})
  expect(getsFullAccess(before)).toBe(
    'Shop gets it too, and so does each project that you add later. You left out Bank.',
  )
  const heard: Change[] = []
  await app.watchEngine((change) => heard.push(change))
  await setTo(app, { all: true, merge: 'web' })
  expect(await accesses(app)).toEqual({ Shop: 'full', Bank: 'guarded', [computer.name]: 'guarded' })
  // Clients hear of each project, because nothing in its own row changed.
  await vi.waitFor(() =>
    expect(heard).toContainEqual(
      expect.objectContaining({ kind: 'project', project: expect.objectContaining({ name: 'Shop', access: 'full' }) }),
    ),
  )
  // A later one has it from its first task, without a word about it.
  await named(app, 'Later')
  expect((await accesses(app)).Later).toBe('full')
  const now = await app.request('project.list', {})
  const { fullAccess } = await app.request('settings.get', {})
  expect(fullAccess).toEqual({ all: true, merge: 'web', deploy: 'nowhere', publish: 'nowhere' })
  const words = fullAccessWords(fullAccess as FullAccess, now, ['Shop'])
  expect(words).toContain('Every project has it, also each that you add later, but Bank')
  expect(words).toContain('merging into the main branch in web frontends (Shop)')

  // What they take out of it is out, and in again when they say so.
  await app.request('project.access', { id: left.id, access: 'full' })
  expect((await accesses(app)).Bank).toBe('full')
  await setTo(app, { all: false })
  // Each is as its own row says then: what they gave one by one stays.
  expect(await accesses(app)).toEqual({ Shop: 'guarded', Bank: 'full', Later: 'guarded', [computer.name]: 'guarded' })
  expect(whoHasFullAccess(await app.request('project.list', {}), false)).toBe(
    '1 of 3 projects has it: Bank. In the others agents work in the data guard.',
  )
  // One part leaves the others as they are.
  expect((await app.request('settings.get', {})).fullAccess).toMatchObject({ all: false, merge: 'web' })
})

test('what was left out stays out, also when it comes back as a project', async () => {
  const { engine } = await start()
  const app = await connect(engine)
  const { project, workspace } = await newChat(app)
  await setTo(app, { all: true })
  await app.request('project.access', { id: project.id, access: 'guarded' })
  await setTo(app, { all: false })
  await setTo(app, { all: true })
  expect(await accesses(app)).toEqual({ [project.name]: 'guarded' })
  await app.request('workspace.delete', { id: workspace.id })
  await app.request('project.remove', { id: project.id })
  await app.request('project.add', { id: randomUUID(), path: project.path })
  expect(await accesses(app)).toEqual({ [project.name]: 'guarded' })
})

test('a terminal takes it back alone, but gives it only after a yes in the app that says what it means', async () => {
  const { engine } = await start()
  const app = await connect(engine)
  const { project } = await newChat(app)
  const terminal = await asTerminal(engine)
  const given = setTo(terminal, { all: true })
  const [asked] = await vi.waitFor(async () => {
    const waiting = await app.request('confirmation.list', {})
    expect(waiting).toHaveLength(1)
    return waiting
  })
  expect(asked?.title).toBe('give every project Full access, also those that you add later')
  expect(asked?.detail).toContain(`${project.name} gets it too`)
  expect(asked?.detail).toContain('No data guard holds agents there')
  expect(await accesses(app)).toEqual({ [project.name]: 'guarded' })
  const proof = await app.signFor('settings.set', asked?.params)
  await app.request('confirmation.answer', { id: asked?.id ?? '', yes: true, proof })
  await given
  expect(await accesses(app)).toEqual({ [project.name]: 'full' })
  await setTo(terminal, { all: false })
  expect(await accesses(app)).toEqual({ [project.name]: 'guarded' })
  // What a connection without a key says counts for nothing.
  const reader = await connect(engine, null)
  await expect(setTo(reader, { all: true })).rejects.toMatchObject(REFUSED)
})

test('a row without their signature gives nothing, and takes back nothing of what they kept', async () => {
  const first = await start()
  let app = await connect(first.engine)
  const { project } = await newChat(app)
  await setTo(app, { merge: 'web' })
  await first.close()
  const write = (value: object) =>
    writeDatabase(first.dataDir, (db) => {
      db.prepare("insert or replace into setting (key, value) values ('fullAccess', ?)").run(JSON.stringify(value))
    })
  write({ all: true, merge: 'nowhere', deploy: 'all', publish: 'somewhere' })

  const second = await start(first.dataDir)
  app = await connect(second.engine)
  expect(await accesses(app)).toEqual({ [project.name]: 'guarded' })
  expect((await app.request('settings.get', {})).fullAccess).toEqual({
    all: false,
    // What an app of theirs said last, because less than that would let agents do more.
    merge: 'web',
    // It only takes something away from agents, so it counts without anybody.
    deploy: 'all',
    // What this version does not know keeps more for them, never less.
    publish: 'all',
  })
  // Their own word counts, both ways.
  await setTo(app, { all: true, merge: 'nowhere', deploy: 'nowhere', publish: 'nowhere' })
  expect(await accesses(app)).toEqual({ [project.name]: 'full' })
  expect((await app.request('settings.get', {})).fullAccess).toEqual({
    ...{ all: true, merge: 'nowhere', deploy: 'nowhere', publish: 'nowhere' },
  })
  await second.close()
  // And after a restart.
  const third = await start(first.dataDir)
  app = await connect(third.engine)
  expect(await accesses(app)).toEqual({ [project.name]: 'full' })
})
