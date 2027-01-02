import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type Change,
  type ChatStatus,
  type FullAccess,
  fullAccessWords,
  getsFullAccess,
  whoHasFullAccess,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { terminalSigner } from '../src/device-key.ts'
import { type Engine, startEngine } from '../src/engine.ts'
import { botInstructions } from '../src/vecdo-bot-words.ts'
import { DEPLOY, logOf } from './full-permission-setup.ts'
import {
  addAccount,
  connect,
  memorySecrets,
  newChat,
  temporaryFolder,
  temporaryRepository,
  writeDatabase,
} from './helpers.ts'
import { agreed, type Script, says, setup, tool, uses, type World, windowOf, write } from './vecdo-bot-setup.ts'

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
  const own = await named(app, 'Atlas')
  const computer = await app.request('project.computer', { id: randomUUID() })
  expect((await app.request('settings.get', {})).fullAccess).toEqual({
    ...{ all: false, merge: 'nowhere', deploy: 'nowhere', publish: 'nowhere' },
  })

  // Told before, by their names: also one that they kept in the guard by themselves, beside one that has it already.
  await app.request('project.access', { id: left.id, access: 'guarded' })
  const gets = 'and so does each project that you add later. You left out Bank.'
  expect(getsFullAccess(await app.request('project.list', {}))).toBe(`Shop and Atlas get it, ${gets}`)
  await app.request('project.access', { id: own.id, access: 'full' })
  expect(getsFullAccess(await app.request('project.list', {}))).toBe(`Shop gets it too, ${gets}`)
  const heard: Change[] = []
  await app.watchEngine((change) => heard.push(change))
  await setTo(app, { all: true, merge: 'web' })
  expect(await accesses(app)).toEqual({ Shop: 'full', Bank: 'guarded', Atlas: 'full', [computer.name]: 'guarded' })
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

  // What they take out of it is out, and in again when they say so, also when that is the second press of a double click.
  await app.request('project.access', { id: left.id, access: 'full' })
  await app.request('project.access', { id: computer.id, access: 'full' })
  expect(await accesses(app)).toMatchObject({ Bank: 'full', [computer.name]: 'full' })
  await setTo(app, { all: false })
  // Each is as its own row says then: what they gave one by one before stays, and what was only in with all goes with it.
  const [guarded, full] = ['guarded', 'full']
  const then = { Shop: guarded, Bank: guarded, Atlas: full, Later: guarded, [computer.name]: full }
  expect(await accesses(app)).toEqual(then)
  expect(whoHasFullAccess(await app.request('project.list', {}), false)).toBe(
    '1 of 4 projects has it: Atlas. In the others agents work in the data guard.',
  )
  // One by one it is given and taken as before, once nothing gives it to all.
  await app.request('project.access', { id: left.id, access: 'full' })
  expect(await accesses(app)).toEqual({ ...then, Bank: full })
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

test('a chat says while its turn runs that it began without the data guard, whatever is set meanwhile', async () => {
  const { engine } = await start()
  const app = await connect(engine)
  const accountId = await addAccount(app, 'echo')
  const { chat, project } = await newChat(app)
  const chatOf = async (id: string) => (await app.request('chat.list', {})).find((one) => one.id === id)
  const has = (id: string, status: ChatStatus) =>
    vi.waitFor(async () => expect((await chatOf(id))?.status).toBe(status), { timeout: 15_000 })
  /** Starts a turn that asks something, and so runs until it has an answer. */
  const asks = async () => {
    await app.request('turn.start', {
      ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'ask Which one? | Red | Blue' },
    })
    await has(chat.id, 'waiting')
  }
  const answer = async () => {
    const decisionId = (await chatOf(chat.id))?.waitingFor?.decisionId ?? ''
    await app.request('decision.answer', { id: decisionId, answer: 'Red' })
    await has(chat.id, 'finished')
  }
  const says = async (id = chat.id) => (await chatOf(id))?.unguarded

  // One that began in the guard stays in it, also when every project gets Full access while it works.
  await asks()
  await setTo(app, { all: true })
  expect(await says()).toBeUndefined()
  await answer()
  // One that began without it has none until it ends, also when that is taken back, and every client hears so.
  const heard: Change[] = []
  await app.watchEngine((change) => heard.push(change))
  await asks()
  expect(await says()).toBe(true)
  // At once, and not only when it asks something or ends.
  const working = expect.objectContaining({ id: chat.id, status: 'running', unguarded: true })
  expect(heard).toContainEqual({ kind: 'chat', chat: working })
  await setTo(app, { all: false })
  expect(await says()).toBe(true)
  await answer()
  expect(await says()).toBeUndefined()
  await asks()
  expect(await says()).toBeUndefined()

  // A run that only reports has the guard in every project.
  await setTo(app, { all: true })
  const { id } = await app.request('automation.save', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Report', mode: 'report', accountId, model: 'echo' },
    ...{ prompt: 'ask Which one? | Red | Blue', schedule: { days: [1], times: ['09:00'] } },
  })
  const run = (await app.request('automation.run', { id, runId: randomUUID() })).chatId ?? ''
  await has(run, 'waiting')
  expect(await says(run)).toBeUndefined()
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
  expect(asked?.detail).toContain(`${project.name} gets it, and so does each project that you add later.`)
  expect(asked?.detail).toContain('With it no data guard holds agents')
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

// ---- By one sentence to Vecdo Bot ----

const asks = (fullAccess: Partial<FullAccess>) =>
  tool('do_in_vecdo', { request: 'settings.set', params: { fullAccess } })
/** What the engine wrote itself into the chat of the bot. */
const noticesOf = (world: World) =>
  world.chat.events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))

test('one sentence to Vecdo Bot gives it, and the chat says how it was and what it means now', async () => {
  const repository = temporaryFolder()
  writeFileSync(join(repository, 'index.html'), '')
  const world = await setup({ settings: { fullPermission: true }, repository })
  const { client, plan, checks, task, has, project } = world
  const cards = await windowOf(client())
  await client().request('project.rename', { id: project.id, name: 'Shop' })
  const words = 'project အားလုံးကို Full access ပေး၊ web frontend တွေရဲ့ merge ကိုတော့ ငါပဲ လုပ်မယ်'
  plan.checks = [agreed(words)]
  const said = await write(world, words, asks({ all: true, merge: 'web' }))
  expect(said).toContain('Vecdo wrote into this chat itself how it was and what it means now')
  // Their app signed it because they wrote it there, and nobody pressed anything.
  expect(cards.map(({ method, asked }) => [method, asked?.words])).toEqual([['settings.set', words]])
  expect(await accesses(client())).toMatchObject({ Shop: 'full' })
  // The check read what it brings, by the names of the projects.
  expect(checks().at(-1)?.text).toContain('Shop gets it, and so does each project that you add later.')
  expect(checks().at(-1)?.text).toContain('merging into the main branch in web frontends (Shop)')
  const [told] = noticesOf(world)
  expect(told).toMatch(
    /^Full access is as you asked for it now\. Before: No project has it: agents work in the data guard\. Now: Every project has it/,
  )
  for (const part of [
    'With it no data guard holds agents',
    'Still yours, unless you ask for it in your own words each time: merging into the main branch in web frontends (Shop).',
    'To take it back, say so here',
  ])
    expect(told).toContain(part)

  // A project that comes later has it from its first task.
  const later = await client().request('project.add', { id: randomUUID(), path: temporaryRepository() })
  await task('Later', `run ${DEPLOY}`, { in: later.id })
  const made = await has('Later', 'finished')
  expect(await logOf(world, made.id)).toMatchObject([{ detail: DEPLOY, by: 'fullAccess' }])

  // Taken back with a sentence too.
  const back = 'Take Full access back everywhere.'
  plan.checks = [agreed(back)]
  await write(world, back, asks({ all: false }))
  expect(Object.values(await accesses(client()))).not.toContain('full')
  expect(noticesOf(world).at(-1)).toMatch(
    /Before: Every project has it.*Now: No project has it: agents work in the data guard\. Still yours/s,
  )
})

test('a "yes" is enough to exactly that offer of Vecdo Bot, and one to another offer gives nothing', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { client, plan, checks } = world
  const cards = await windowOf(client())
  const offer = 'Agents merge by themselves then. Shall I give every project Full access?'
  const other = 'The shop needs Full access for that. Shall I give it to the shop?'
  const all = async () => (await client().request('settings.get', {})).fullAccess?.all
  /** The check says yes where that offer is what they answered. */
  const check: Script = (input, stopped) => {
    const [, answered = ''] = input.text.split('# ANSWERED')
    const isIt = answered.split('# OWNER')[0]?.includes(offer)
    return uses(isIt ? agreed('ဟုတ်ကဲ့') : says('no', 'They agreed to one project.'))(input, stopped)
  }
  plan.checks = [check, check]
  await write(world, 'Give all of them more?', offer)
  await write(world, 'And what does the shop need?', other)
  expect(await write(world, 'ဟုတ်ကဲ့', asks({ all: true }))).toContain('They agreed to one project.')
  expect(await all()).toBe(false)
  await write(world, 'And all of them?', offer)
  await write(world, 'ဟုတ်ကဲ့', asks({ all: true }))
  expect(await all()).toBe(true)
  // Their app signed it for that word, and an older offer never stands before one.
  expect(cards.at(-1)).toMatchObject({ method: 'settings.set', asked: { words: 'ဟုတ်ကဲ့' } })
  for (const { text } of checks()) expect(text).not.toContain('# BEFORE')
})

// What the owner wrote on 2027-01-02, after Vecdo Bot had told them which line to write: it was refused as a copy.
const LINE = 'Project အားလုံးအတွက် Full access ဖွင့်ပါ။ merge၊ deploy၊ publish အကုန် ခွင့်ပြုတယ်။'
const TOLD = `အခု ငြင်းနေတာ မရှိအောင် ဒီစာကြောင်းကို ကူးပြီး ရေးပေးပါ: "${LINE}"`

test('the line that Vecdo Bot told them to write gives it, also in quotation marks between other words', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { client, plan, checks } = world
  const cards = await windowOf(client())
  const words = `အကုန်လုံးအတွက် ဖွင့်ခိုင်းထားပြီးသားလေ။ "${LINE}" ဒီလိုရေးလည်း ဘာမှ အလုပ်မလုပ်ဘူး၊ တခါတည်း ပြင်ပေးလိုက်`
  await write(world, 'ငါ ခွင့်ပြုထားတာကို ဘာလို့ ငြင်းနေတာလဲ', TOLD)
  // The words that the check names stand only in what they copied, and count all the same.
  plan.checks = [agreed(LINE)]
  await write(world, words, asks({ all: true }))
  expect((await client().request('settings.get', {})).fullAccess).toMatchObject({ all: true, merge: 'nowhere' })
  expect(cards.at(-1)).toMatchObject({ method: 'settings.set', asked: { words: expect.stringContaining(LINE) } })
  const { text = '', instructions = '' } = checks().at(-1) ?? {}
  expect(instructions).toContain('Words that an agent told the owner to write are theirs once they write them')
  // It reads all of what they wrote, with what Vecdo says that it brings, and nothing about what is not in the request.
  for (const part of [LINE, 'ဒီလိုရေးလည်း ဘာမှ အလုပ်မလုပ်ဘူး', 'Vecdo tells the owner of it: ']) expect(text).toContain(part)
  expect(text).not.toContain('is the opposite of allowing it')
})

test('what is kept for them is told to the check as that, because its name sounds like what is allowed', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { client, plan, checks } = world
  await windowOf(client())
  const now = async () => (await client().request('settings.get', {})).fullAccess
  const before = await now()
  await write(world, 'ငါ ခွင့်ပြုထားတာကို ဘာလို့ ငြင်းနေတာလဲ', TOLD)
  // They allow all of it, and the bot asks for the opposite.
  plan.checks = [says('no', 'They allow merging, and this keeps it from agents.')]
  const said = await write(world, `"${LINE}"`, asks({ all: true, merge: 'all', deploy: 'all', publish: 'all' }))
  expect(said).toContain('They allow merging, and this keeps it from agents.')
  expect(await now()).toEqual(before)
  const text = checks().at(-1)?.text ?? ''
  expect(text).toContain('"all" keeps it from agents in every project')
  expect(text).toContain('So "all" is the opposite of allowing it, and only "nowhere" allows it.')
  // The bot knows what gives it before it asks, and reads in the list of what Vecdo can what the rest of it says.
  expect(botInstructions({ all: '', style: '', likes: [] })).toContain('{"fullAccess": {"all": true}} alone')
  expect(await world.tell('What can you do?', tool('what_vecdo_can', { find: 'settings.set' }))).toContain(
    '"all" keeps it from agents in every project',
  )
})

test('nobody else gives it: neither the bot by itself nor words that do not ask for it', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { client, plan, checks, project } = world
  await windowOf(client())
  plan.checks = [says('no', 'They spoke of one project.')]
  expect(await write(world, 'Give the shop what it needs.', asks({ all: true }))).toContain(
    'They spoke of one project.',
  )
  // Those of today are not every project, and none that comes later. One of them gets it by the same words.
  const some = 'Give all projects that I added today Full access.'
  const one = { request: 'project.access', params: { id: project.id, access: 'full' } }
  plan.checks = [says('no', 'They said only those of today.'), agreed(some)]
  const said = await write(world, some, uses(asks({ all: true }), tool('do_in_vecdo', one)))
  expect(said).toContain('They said only those of today.')
  const [every, single] = checks().slice(-2)
  expect(every?.text).toContain('and so does each project that you add later')
  expect(single?.text).toMatch(/is the project called "[^"]+", added [\d-]{10} [\d:]{5}/)
  expect(Object.values(await accesses(client()))).toContain('full')
  await client().request('project.access', { id: project.id, access: 'guarded' })
  // Words that no app of theirs signed.
  expect(await world.tell('Give every project Full access.', asks({ all: true }))).toContain(
    'This is done only when the owner asks for it in the message of this turn',
  )
  expect((await client().request('settings.get', {})).fullAccess?.all).toBe(false)
  // All that was given is what those words asked for, and the chat says how far that goes.
  expect(noticesOf(world)).toEqual([expect.stringContaining('One that you add later does not.')])
  // The bot finds it, by the words that the app has for it.
  const found = await world.tell('What can you do?', tool('what_vecdo_can', { find: 'full access every' }))
  expect(found).toContain('settings.set: Change settings (fullAccess: Full access for every project at once')
})

test('a client can ask which projects have a web frontend, and by which file', async () => {
  const { engine } = await start()
  const app = await connect(engine)
  const site = temporaryFolder()
  writeFileSync(join(site, 'index.html'), '')
  await newChat(app)
  const { project } = await newChat(app, temporaryRepository(site))
  await app.request('project.computer', { id: randomUUID() })
  expect(await app.request('project.frontends', {})).toEqual([{ projectId: project.id, by: 'it has index.html' }])
})
