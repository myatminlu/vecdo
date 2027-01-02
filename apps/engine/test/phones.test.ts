import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EngineClient } from '@vecdo/client'
import {
  accessSubject,
  canonical,
  challengeText,
  type DeviceSigner,
  methods,
  PHONE_QUIET_MS,
  PHONE_VERSION,
  PROTOCOL_VERSION,
  phoneMethods,
  phoneSubject,
  phoneText,
  requestText,
  type VecdoBot as VecdoBotState,
} from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { expect, onTestFinished, test, vi } from 'vitest'
import { WebSocket } from 'ws'
import { echoAdapter } from '../src/adapters/echo.ts'
import { makeKey, signText, terminalSigner } from '../src/device-key.ts'
import { Devices } from '../src/devices.ts'
import { startEngine } from '../src/engine.ts'
import { type PhoneDelays, Phones, type Wire } from '../src/phones.ts'
import { Store } from '../src/store.ts'
import { appOf, connect, memorySecrets, newChat, temporaryFolder } from './helpers.ts'
import { addPhone, call, makePhone, type PhoneCall, type TestPhone } from './phone-setup.ts'
import { PATIENTLY } from './vecdo-bot-setup.ts'

// The door of the user's phones (`phones.ts`) as somebody sees it who wants more than a phone may have: whoever has no
// phone, a phone that wants to be an app, one that was taken away, and a program that writes the database.

const DAY = 24 * 60 * 60_000
const NOT_KNOWN = 'Your computer does not know this phone. Add it again on the computer.'
const REFUSED = { type: 'error', code: 'unauthorized', message: NOT_KNOWN }

async function start(
  dataDir = join(temporaryFolder(), 'data'),
  phones: (Partial<PhoneDelays> & { origins?: string[] }) | null = {},
) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    dataDir,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, ...(phones ? { phones: { viewMs: 10, ...phones } } : {}) },
  )
  let open = true
  const close = async () => {
    if (open) await engine.close()
    open = false
  }
  onTestFinished(close)
  const app = await connect(engine)
  const devices = async () => (await app.request('device.list', {})).map(({ name }) => name)
  /** Whether this phone comes in at the door. */
  const comesIn = async (phone: TestPhone) => {
    const line = await call(engine.phoneUrl)
    return line.prove(phone).then(
      () => true,
      () => false,
    )
  }
  return { engine, dataDir, close, app, devices, comesIn }
}

/** A phone that the user added, on a line that it proved. */
async function withPhone(world: Awaited<ReturnType<typeof start>>, name?: string) {
  const phone = makePhone(name)
  await addPhone(world.app, phone)
  const line = await call(world.engine.phoneUrl)
  expect(await line.prove(phone)).toEqual({ name: phone.name })
  return { phone, line }
}

/** Changes the database file directly, like a program that got around the guard, while no engine has it open. */
function writeDatabase(dataDir: string, change: (db: Database.Database) => void): void {
  const db = new Database(join(dataDir, 'data.db'))
  try {
    change(db)
  } finally {
    db.close()
  }
}

test('an engine that nobody told to open a door for phones has none, and nobody tells that of a release', async () => {
  const { engine } = await start(undefined, null)
  expect(engine.phoneUrl).toBeNull()
  // The owner decides when it opens there, and that decision is a change of its own.
  const main = readFileSync(join(import.meta.dirname, '..', 'src', 'main.ts'), 'utf8')
  expect(main).toContain('await startEngine(')
  expect(main).not.toMatch(/phone/i)
})

test('whoever has proved no phone hears nothing, whatever they ask, and has one try', async () => {
  const { engine, app } = await start()
  const everything = [
    ...Object.keys(methods),
    ...Object.keys(phoneMethods).filter((name) => !['phone.hello', 'phone.prove'].includes(name)),
    ...['', 'nonsense', '__proto__', 'constructor', 'toString'],
  ]
  expect(everything.length).toBeGreaterThan(150)
  const tries = everything.map((method) => async () => {
    const line = await call(engine.phoneUrl)
    // The key of the engine opens nothing here either.
    expect(await line.say(method, { protocol: PROTOCOL_VERSION, token: engine.token })).toMatchObject(REFUSED)
    await line.closed
    expect(line.frames).toHaveLength(1)
  })
  while (tries.length > 0) await Promise.all(tries.splice(0, 10).map((one) => one()))

  // One that only listens hears nothing of what happens.
  const listens = await call(engine.phoneUrl)
  await listens.hello()
  await newChat(app)
  await app.request('settings.set', { review: false })
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(listens.frames).toHaveLength(1)
})

test('a phone asks only what a phone may, and no request of an app', async () => {
  const world = await start()
  const { line } = await withPhone(world)
  for (const method of [
    ...Object.keys(methods),
    'nonsense',
    '__proto__',
    'constructor',
    'phone.hello',
    'phone.prove',
  ]) {
    expect(await line.say(method, {})).toMatchObject({
      type: 'error',
      code: 'invalid',
      message: 'A phone cannot ask this',
    })
  }
  // Nor more than its own requests have room for.
  for (const params of [
    { id: randomUUID(), text: 'Hi', chatId: randomUUID() },
    { id: randomUUID(), text: 'Hi', accountId: randomUUID() },
    { id: randomUUID(), text: ' ' },
    { id: 'mine', text: 'Hi' },
    null,
  ]) {
    expect(await line.say('phone.say', params)).toMatchObject({
      code: 'invalid',
      message: 'This message cannot be read',
    })
  }
  expect(await line.ask('phone.watch', { chatId: null, afterSeq: 0 })).toEqual({})
  expect(line.hungUp()).toBeNull()
})

test('a phone is proven once for each line, with the challenge of that line', async () => {
  const world = await start()
  const { url } = { url: world.engine.phoneUrl }
  const phone = makePhone()
  await addPhone(world.app, phone)
  const refused = async (line: PhoneCall, params: unknown) => {
    expect(await line.say('phone.prove', params)).toMatchObject(REFUSED)
    await line.closed
  }

  // A signature that was good on another line, one from before the hello, and one of what an app signs.
  const first = await call(url)
  const { challenge } = await first.hello()
  const signature = phone.sign(phoneText(phone.id, challenge))
  expect(await first.ask('phone.prove', { id: phone.id, signature })).toEqual({ name: 'Pixel' })
  const again = await call(url)
  await again.hello()
  await refused(again, { id: phone.id, signature })
  await refused(await call(url), { id: phone.id, signature })
  const asApp = await call(url)
  const other = await asApp.hello()
  await refused(asApp, { id: phone.id, signature: phone.sign(challengeText(phone.id, other.challenge)) })

  // The same words for a phone that nobody knows as for a wrong key, so that nobody finds out which ids there are.
  const stranger = makePhone()
  for (const id of [stranger.id, phone.id]) {
    const line = await call(url)
    const { challenge: own } = await line.hello()
    await refused(line, { id, signature: stranger.sign(phoneText(id, own)) })
  }

  // One try: a good proof right behind a wrong one, before the answer of that came, is not read any more.
  const quick = await call(url)
  const { challenge: own } = await quick.hello()
  const send = (id: number, sent: string) =>
    quick.socket.send(JSON.stringify({ id, method: 'phone.prove', params: { id: phone.id, signature: sent } }))
  send(90, stranger.sign(phoneText(phone.id, own)))
  send(91, phone.sign(phoneText(phone.id, own)))
  expect(await quick.closed).toBe('No phone was proven')
  expect(quick.of('error').map(({ id }) => id)).toEqual([90])
  expect(quick.of('result')).toHaveLength(1)

  // Nor is a second hello, which would give another challenge.
  const twice = await call(url)
  await twice.hello()
  expect(await twice.say('phone.hello', { version: PHONE_VERSION })).toMatchObject(REFUSED)
  await twice.closed
  expect(first.hungUp()).toBeNull()
})

test('a phone and a computer of another version say which of the two is older', async () => {
  const { engine } = await start()
  for (const [version, words] of [
    [PHONE_VERSION + 1, 'Update Vecdo on your computer'],
    [PHONE_VERSION - 1, 'Update the app on this phone'],
  ] as const) {
    const line = await call(engine.phoneUrl)
    const said = await line.say('phone.hello', { version })
    expect(said).toMatchObject({ type: 'error', code: 'protocol_mismatch', message: expect.stringContaining(words) })
    await line.closed
  }
})

test('at the door of the apps a phone is nobody, also with the key of the engine', async () => {
  const world = await start()
  const { phone } = await withPhone(world)
  const { url, token } = world.engine
  const asApp: DeviceSigner = {
    ...{ id: phone.id, kind: 'app', name: phone.name, publicKey: phone.publicKey, tied: true },
    prove: async (challenge) => ({ signature: phone.sign(challengeText(phone.id, challenge)), introduction: null }),
    sign: async (at, method, params) => phone.sign(requestText(phone.id, at, method, params)),
  }
  const client = await EngineClient.connect({ url, token, device: asApp })
  onTestFinished(() => client.close())
  expect([client.level, client.device]).toEqual(['read', null])
  await expect(client.request('settings.set', { review: false })).rejects.toMatchObject({ code: 'unauthorized' })
  // It cannot say either that it is a phone.
  const asPhone = { ...asApp, kind: 'phone' } as unknown as DeviceSigner
  await expect(EngineClient.connect({ url, token, device: asPhone })).rejects.toMatchObject({ code: 'invalid' })
})

test('only an app adds a phone, with a key of its own that nothing else has', async () => {
  const world = await start()
  const { engine, app } = world
  const phone = makePhone()
  await expect(addPhone(await connect(engine, null), phone)).rejects.toMatchObject({ code: 'unauthorized' })
  await expect(addPhone(await connect(engine, terminalSigner(engine.dataDir)), phone)).rejects.toThrow(
    'Only the Vecdo app does this',
  )
  const waiting = await connect(engine, appOf(engine.dataDir, 'Second app'))
  await expect(addPhone(waiting, phone)).rejects.toMatchObject({ code: 'unauthorized' })
  expect(await world.comesIn(phone)).toBe(false)

  const added = await addPhone(app, phone)
  expect(added).toMatchObject({ kind: 'phone', name: 'Pixel', state: 'accepted', addedBy: app.device?.id })
  expect(await world.comesIn(phone)).toBe(true)
  // The same phone, another key for it, and the ids of the devices that are known already.
  await expect(addPhone(app, phone)).rejects.toThrow('This device is known already')
  for (const id of [phone.id, app.device?.id ?? '', waiting.device?.id ?? '']) {
    await expect(addPhone(app, { ...makePhone(), id })).rejects.toThrow('This device is known already')
  }
  expect((await connect(engine)).level).toBe('app')
  for (const publicKey of [makeKey().publicKey, 'nonsense', `${makePhone().publicKey}\n`]) {
    await expect(addPhone(app, { ...makePhone(), publicKey })).rejects.toThrow('This is not the key of a phone')
  }
  expect(await world.devices()).toEqual(['Terminal on this computer', 'Test app', 'Second app', 'Pixel'])
})

test('what is written into the database makes no phone, and makes nothing else of one', async () => {
  const first = await start()
  const { dataDir } = first
  const second = await connect(first.engine, appOf(dataDir, 'Second app'))
  const known = second.device as NonNullable<typeof second.device>
  await first.app.request('device.accept', { id: known.id, publicKey: known.publicKey })
  const [honest, renamed, rekeyed, forged, hung] = ['Honest', 'Renamed', 'Rekeyed', 'Forged', 'Hung'].map((name) =>
    makePhone(name),
  ) as [TestPhone, TestPhone, TestPhone, TestPhone, TestPhone]
  for (const phone of [honest, renamed, rekeyed]) await addPhone(first.app, phone)
  await first.close()

  const other = makePhone('Rekeyed')
  writeDatabase(dataDir, (db) => {
    // A phone that calls itself an app, and an app that calls itself a phone.
    db.prepare("update device set kind = 'app' where id = ?").run(renamed.id)
    db.prepare("update device set kind = 'phone' where id = ?").run(known.id)
    // Another key for a phone that the user added, also where its request is kept.
    db.prepare('update device set public_key = ? where id = ?').run(other.publicKey, rekeyed.id)
    db.prepare('update granted set value = ? where what = ?').run(other.publicKey, phoneSubject(rekeyed.id, '').what)
    // Two phones that nobody added, one with the request for another phone hung on it.
    const put = db.prepare(
      `insert into device (id, kind, name, public_key, state, tied, added_at, added_by, introduction)
       values (?, 'phone', ?, ?, 'accepted', 1, ?, ?, null)`,
    )
    for (const phone of [forged, hung]) put.run(phone.id, phone.name, phone.publicKey, Date.now(), first.app.device?.id)
    db.prepare('insert into granted (what, value, proof_id) select ?, ?, proof_id from granted where what = ?').run(
      ...[phoneSubject(hung.id, '').what, hung.publicKey, phoneSubject(honest.id, '').what],
    )
  })

  const world = await start(dataDir)
  expect(world.app.level).toBe('app')
  expect(await world.devices()).toEqual(['Terminal on this computer', 'Test app', 'Honest'])
  expect(await world.comesIn(honest)).toBe(true)
  for (const phone of [renamed, rekeyed, { ...other, id: rekeyed.id }, forged, hung]) {
    expect(await world.comesIn(phone)).toBe(false)
  }
})

test('what a phone signed grants nothing, wherever it is written', async () => {
  const first = await start()
  const { dataDir } = first
  const { project } = await newChat(first.app)
  const { phone } = await withPhone(first)
  await first.close()
  const params = { id: project.id, access: 'full' }
  const text = requestText(phone.id, 5, 'project.access', params)
  const signatures = [phone.sign(text), signText(makeKey().privateKey, text)]
  for (const signature of signatures) {
    writeDatabase(dataDir, (db) => {
      const proof = randomUUID()
      const { what, value } = accessSubject(project.id)
      db.prepare("update project set access = 'full' where id = ?").run(project.id)
      db.prepare('insert into proof (id, device_id, at, method, params, signature) values (?, ?, 5, ?, ?, ?)').run(
        ...[proof, phone.id, 'project.access', canonical(params), signature],
      )
      db.prepare('insert or replace into granted (what, value, proof_id) values (?, ?, ?)').run(what, value, proof)
    })
    const world = await start(dataDir)
    expect((await world.app.request('project.list', {}))[0]?.access).toBe('guarded')
    expect(await world.comesIn(phone)).toBe(true)
    await world.close()
  }
})

test('a phone that the user removes is told so and cut off at once, and never comes in again', async () => {
  const world = await start()
  const { phone, line } = await withPhone(world)
  const { line: stays } = await withPhone(world, 'Another one')
  await line.ask('phone.watch', { chatId: null, afterSeq: 0 })
  await world.app.request('device.remove', { id: phone.id })
  expect(await line.closed).toBe('This phone was removed')
  expect(line.heard.at(-1)).toEqual({ type: 'removed' })
  expect(await world.comesIn(phone)).toBe(false)
  expect(stays.hungUp()).toBeNull()
  expect(await world.devices()).not.toContain('Pixel')
  // It is known again only when the user adds it once more.
  await addPhone(world.app, phone)
  expect(await world.comesIn(phone)).toBe(true)
})

test('a phone goes with the app that added it, and does not come back with that app', async () => {
  const world = await start()
  const { line: ofFirst, phone: mine } = await withPhone(world, 'Of the first app')
  const signer = appOf(world.dataDir, 'Second app')
  const second = await connect(world.engine, signer)
  const known = second.device as NonNullable<typeof second.device>
  const accept = () => world.app.request('device.accept', { id: known.id, publicKey: known.publicKey })
  await accept()
  const phone = makePhone('Of the second app')
  await addPhone(second, phone)
  const line = await call(world.engine.phoneUrl)
  await line.prove(phone)
  await world.app.request('device.remove', { id: known.id })
  expect(await line.closed).toBe('This phone was removed')
  // The app comes back as one that waits, and is accepted again. Its phone is not.
  expect((await connect(world.engine, signer)).level).toBe('terminal')
  await accept()
  expect(await world.comesIn(phone)).toBe(false)
  expect(await world.devices()).toEqual([
    ...['Terminal on this computer', 'Test app', 'Of the first app', 'Second app'],
  ])

  // An app that starts over forgets every phone, because nobody knows who added them.
  const fresh = await connect(world.engine, appOf(world.dataDir, 'App with a new key'))
  expect(ofFirst.hungUp()).toBeNull()
  await fresh.request('device.startOver', {})
  expect(await ofFirst.closed).toBe('This phone was removed')
  expect(await world.comesIn(mine)).toBe(false)
  // Also when the app of before comes back and is accepted again.
  const { id, publicKey } = (await connect(world.engine)).device as NonNullable<typeof second.device>
  await fresh.request('device.accept', { id, publicKey })
  expect((await connect(world.engine)).level).toBe('app')
  expect(await world.comesIn(mine)).toBe(false)
})

test('a phone that nobody used for thirty days is forgotten, also on a line that stayed open', async () => {
  const real = Date.now.bind(Date)
  let ahead = 0
  vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead)
  onTestFinished(() => void vi.restoreAllMocks())
  const world = await start()
  const { phone, line } = await withPhone(world)
  await line.ask('phone.watch', { chatId: null, afterSeq: 0 })
  ahead = 29 * DAY
  expect(await world.comesIn(phone)).toBe(true)
  ahead = 58 * DAY
  expect(await world.comesIn(phone)).toBe(true)
  expect(line.hungUp()).toBeNull()
  ahead = 89 * DAY
  expect(await world.devices()).not.toContain('Pixel')
  await expect(line.say('phone.read', { seq: 0 })).rejects.toThrow('This phone was removed')
  expect(await world.comesIn(phone)).toBe(false)
  // For good, also when the clock was only wrong for a while.
  await world.close()
  const later = await start(world.dataDir)
  await later.close()
  ahead = 0
  const again = await start(world.dataDir)
  expect(await again.comesIn(phone)).toBe(false)
})

test('the door takes only short messages that can be read, and only from pages that it knows', async () => {
  const world = await start(undefined, { origins: ['http://localhost:5199'] })
  const url = world.engine.phoneUrl as string
  for (const sent of ['', 'hello', '[]', '{}', '{"id":1}', '{"id":1,"method":"phone.hello","params":{},"token":"x"}']) {
    const line = await call(url)
    line.socket.send(sent)
    expect(await line.closed).toBe('Not a valid message')
    expect(line.frames).toEqual([])
  }
  const binary = await call(url)
  binary.socket.send(Buffer.from(JSON.stringify({ id: 1, method: 'phone.hello', params: { version: PHONE_VERSION } })))
  await binary.closed
  expect(binary.frames).toEqual([])
  const long = await call(url)
  long.socket.send('x'.repeat(200 * 1024))
  await long.closed
  expect(long.frames).toEqual([])

  // A page of another site that is open in a browser of this computer, and another place than the door.
  for (const [to, origin] of [
    [url, 'https://example.com'],
    [url, 'null'],
    [url.replace('/phone', '/'), 'http://localhost:5199'],
  ] as const) {
    const refused = new WebSocket(to, { origin })
    await expect(new Promise((_, no) => refused.on('error', no))).rejects.toThrow('Unexpected server response')
  }
  const page = await call(url, { origin: 'http://localhost:5199' })
  expect(await page.hello()).toMatchObject({ version: PHONE_VERSION })
})

test('whoever calls again and again keeps no phone out that is proven, and takes the place of the one that waits longest', async () => {
  const world = await start()
  const { line } = await withPhone(world)
  const strangers = []
  for (let i = 0; i < 17; i++) strangers.push(await call(world.engine.phoneUrl))
  expect(await strangers[0]?.closed).toBe('Too many callers')
  expect(strangers.slice(1).every((one) => one.hungUp() === null)).toBe(true)
  expect(await line.ask('phone.watch', { chatId: null, afterSeq: 0 })).toEqual({})
})

/** What stands for the client secret of Google here. */
const SECRET = 'GOCSPX-only-for-the-keychain'

/**
 * The door alone, with a phone that the engine knows, and a wire that the test holds: what is said on it is there at once,
 * so that no slow machine is taken for a phone that is slow.
 */
async function doorAlone(bot: Partial<ConstructorParameters<typeof Phones>[0]['bot']> = {}) {
  const dataDir = temporaryFolder()
  const store = new Store(join(dataDir, 'data.db'))
  onTestFinished(() => store.close())
  const devices = new Devices(store, dataDir)
  const terminal = terminalSigner(dataDir) as DeviceSigner
  const phone = makePhone()
  const params = { id: phone.id, kind: 'phone' as const, name: 'Pixel', publicKey: phone.publicKey, tied: true }
  const proof = { at: 1, signature: await terminal.sign(1, 'device.add', params) }
  const added = [phoneSubject(phone.id, phone.publicKey)]
  await devices.keeping(terminal.id, proof, 'device.add', params, added, () => devices.add(params, terminal.id))
  const state = { on: false, chatId: null, stopped: null, next: null } as unknown as VecdoBotState
  const board = { waiting: [], working: [], paused: [], failed: [], finished: [] }
  const phones = new Phones(
    {
      ...{ store, devices, isAway: () => false, mcp: { hasClientSecret: (text) => text.includes(SECRET) } },
      bot: { is: () => false, get: () => ({ ...state, board }) as never, say: vi.fn(), stop: vi.fn(), ...bot },
    },
    { viewMs: 5 },
  )
  onTestFinished(() => phones.close())
  /** Somebody who has said hello and proved nothing yet. */
  const greets = async (unsent = () => 0) => {
    const sent: string[] = []
    const cut: string[] = []
    const wire: Wire = {
      send: async (text) => void sent.push(text),
      waiting: unsent,
      close: (why) => void cut.push(why),
    }
    const line = phones.open(wire)
    const say = (id: number, method: string, given: unknown) =>
      line.receive(JSON.stringify({ id, method, params: given }))
    say(1, 'phone.hello', { version: PHONE_VERSION })
    await vi.waitFor(() => expect(sent).toHaveLength(1), PATIENTLY)
    return { sent, cut, say, line }
  }
  const open = async (unsent?: () => number) => {
    const one = await greets(unsent)
    const { challenge } = JSON.parse(one.sent[0] ?? '').result
    one.say(2, 'phone.prove', { id: phone.id, signature: phone.sign(phoneText(phone.id, challenge)) })
    return one
  }
  return { store, devices, phone, phones, greets, open }
}

/** The time of the door goes on only when the test says so. */
function holdTime() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  onTestFinished(() => void vi.useRealTimers())
  return (ms: number) => vi.advanceTimersByTimeAsync(ms)
}

test('nobody may take long to prove a phone, whatever they said before', async () => {
  const { greets, open } = await doorAlone()
  const after = holdTime()
  const [slow, quick] = [await greets(), await open()]
  await after(9_000)
  expect([slow.cut, quick.cut]).toEqual([[], []])
  await after(1_000)
  expect([slow.cut, quick.cut]).toEqual([['It took too long'], []])
})

test('a phone that says nothing any more is cut off, and one that is there says so', async () => {
  const { open } = await doorAlone()
  const after = holdTime()
  const [here, gone] = [await open(), await open()]
  // As often as a phone asks (`phone-link.ts`), for twice as long as it may say nothing.
  for (let id = 3; id < 11; id++) {
    expect(gone.cut).toEqual(id < 7 ? [] : ['The phone is gone'])
    here.say(id, 'phone.ping', {})
    await after(PHONE_QUIET_MS / 4)
  }
  expect(here.cut).toEqual([])
  await after(PHONE_QUIET_MS)
  expect(here.cut).toEqual(['The phone is gone'])
})

test('what has the client secret of Google in it does not get into the chat from a phone either', async () => {
  const say = vi.fn()
  const { open } = await doorAlone({
    get: () => ({ on: true, chatId: randomUUID(), stopped: null, next: null, board: EMPTY }) as never,
    say,
  })
  const phone = await open()
  phone.say(3, 'phone.say', { id: randomUUID(), text: `Gmail signs in with ${SECRET}` })
  const last = () => JSON.parse(phone.sent.at(-1) ?? '')
  await vi.waitFor(() => expect(last()).toMatchObject({ type: 'error', id: 3, code: 'invalid' }), PATIENTLY)
  expect(phone.sent.join()).not.toContain(SECRET)
  expect(say).not.toHaveBeenCalled()
  phone.say(4, 'phone.say', { id: randomUUID(), text: 'Gmail signs in' })
  await vi.waitFor(() => expect(last()).toMatchObject({ type: 'result', id: 4 }), PATIENTLY)
  expect(say).toHaveBeenCalledOnce()
})

test('a phone that reads too slowly is cut off, instead of filling the memory of the engine', async () => {
  const { open } = await doorAlone()
  let unsent = 0
  const { sent, cut, say } = await open(() => unsent)
  await vi.waitFor(() => expect(sent).toHaveLength(2), PATIENTLY)
  unsent = 9 * 1024 * 1024
  say(3, 'phone.watch', { chatId: null, afterSeq: 0 })
  await vi.waitFor(() => expect(cut).toEqual(['Too far behind']), PATIENTLY)
  expect(sent).toHaveLength(2)
})

test('a phone that only listens hears nothing any more once it is forgotten', async () => {
  const real = Date.now.bind(Date)
  let ahead = 0
  vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead)
  onTestFinished(() => void vi.restoreAllMocks())
  let on = false
  const { store, open } = await doorAlone({
    get: () => ({ on, chatId: null, stopped: null, next: null, board: EMPTY }) as never,
  })
  const { sent, cut, say } = await open()
  say(3, 'phone.watch', { chatId: null, afterSeq: 0 })
  const change = () => {
    on = !on
    store.changeSettings({ review: on })
  }
  const last = () => JSON.parse(sent.at(-1) ?? '')
  await vi.waitFor(() => expect(last()).toMatchObject({ type: 'result', id: 3 }), PATIENTLY)
  ahead = 29 * DAY
  change()
  await vi.waitFor(() => expect(last()).toMatchObject({ type: 'view', bot: { on: true } }), PATIENTLY)
  ahead = 31 * DAY
  change()
  await vi.waitFor(() => expect(cut).toEqual(['This phone was removed']), PATIENTLY)
  expect(last()).toEqual({ type: 'removed' })
})

test('what goes wrong for a phone ends its line, never the engine, and names nothing of the engine', async () => {
  const told = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => told.mockRestore())
  let broken = false
  const { store, open } = await doorAlone({
    get: () => {
      if (broken) throw new Error('/Users/somebody/.vecdo/data.db of somebody@example.com')
      return { on: true, chatId: randomUUID(), stopped: null, next: null, board: EMPTY } as never
    },
    say: () => {
      throw new Error('Saya (somebody@example.com) is signed out')
    },
  })
  const { sent, say, cut } = await open()
  say(3, 'phone.watch', { chatId: null, afterSeq: 0 })
  await vi.waitFor(() => expect(sent.length).toBeGreaterThan(3), PATIENTLY)
  say(4, 'phone.say', { id: randomUUID(), text: 'Hi' })
  const failed = () => sent.map((text) => JSON.parse(text)).find(({ type }) => type === 'error')
  await vi.waitFor(() => expect(failed()).toBeDefined(), PATIENTLY)
  expect(failed()).toEqual({
    ...{ type: 'error', id: 4, code: 'internal' },
    message: 'Vecdo cannot do this now. Look at it on your computer.',
  })
  // The view cannot be made while something changes: whatever changed it goes on.
  broken = true
  expect(() => store.changeSettings({ review: false })).not.toThrow()
  await vi.waitFor(
    () => expect(told).toHaveBeenCalledWith('What phones see could not be made', expect.any(Error)),
    PATIENTLY,
  )
  expect(cut).toEqual([])
  expect(sent.join('\n')).not.toMatch(/example\.com|Users/)
})

const EMPTY = { waiting: [], working: [], paused: [], failed: [], finished: [] }
