import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import {
  accessSubject,
  BOT_DEFAULTS,
  type Change,
  canonical,
  covers,
  type Decision,
  type DeviceSigner,
  PERMISSION,
  type Project,
  requestText,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { makeKey, signText, TERMINAL_KEY, terminalSigner } from '../src/device-key.ts'
import { type Engine, startEngine } from '../src/engine.ts'
import { personTime } from '../src/vecdo-bot-board.ts'
import {
  addAccount,
  appOf,
  collect,
  connect,
  ended,
  isEnd,
  memorySecrets,
  newChat,
  temporaryFolder,
  withServer,
  writeDatabase,
} from './helpers.ts'

// What proves that an answer comes from the user, as the owner decided on 2026-12-19 (`devices.ts`).

const REFUSED = { code: 'unauthorized' }

async function start(dataDir = join(temporaryFolder(), 'data'), confirmMs?: number) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    dataDir,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, confirmMs },
  )
  let open = true
  const close = async () => {
    if (open) await engine.close()
    open = false
  }
  onTestFinished(close)
  return { engine, dataDir, close }
}

/** The terminal of an engine, as `vecdo` connects. */
const asTerminal = (engine: Engine) => connect(engine, terminalSigner(engine.dataDir))
/** With the key of the engine alone. */
const asReader = (engine: Engine) => connect(engine, null)

/** A task that asks before a push, which `answer` answers. Gives what was asked, as it was answered. */
async function push(client: EngineClient, by: EngineClient, answer: string, chatId: string, accountId: string) {
  const events = await collect(client, chatId)
  const turns = events.filter(({ event }) => event.type === 'turn.started').length
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId, accountId, model: 'echo', text: 'run git push origin main' },
  })
  // Until it asks, or ends without asking: never by how long a computer takes to ask.
  const asked: Decision | null = await vi.waitFor(
    async () => {
      const [waiting] = await by.request('decision.list', { status: 'waiting' })
      if (waiting) return waiting
      if (events.filter(isEnd).length > turns) return null
      throw new Error('Neither asked nor ended yet')
    },
    { timeout: 60_000, interval: 20 },
  )
  const answered = asked && (await by.request('decision.answer', { id: asked.id, answer }))
  await ended(events, turns + 1)
  return answered
}

test('the key of the engine alone only reads', async () => {
  const { engine } = await start()
  const app = await connect(engine)
  const accountId = await addAccount(app, 'echo')
  const { project, chat, workspace } = await newChat(app)
  const reader = await asReader(engine)
  expect(reader.level).toBe('read')
  expect(reader.device).toBeNull()

  // Everything can be read.
  expect((await reader.request('project.list', {})).map(({ id }) => id)).toEqual([project.id])
  expect(await reader.request('settings.get', {})).toMatchObject({ review: true })
  expect(await reader.request('chat.list', {})).toHaveLength(1)
  expect(await reader.request('device.list', {})).toHaveLength(2)

  // Nothing can be done: no task, no answer, no permission, no setting, no shell, no stop.
  const id = randomUUID()
  const turn = { id, chatId: chat.id, accountId, model: 'echo', text: 'run git push origin main' }
  await expect(reader.request('turn.start', turn)).rejects.toMatchObject(REFUSED)
  await expect(reader.request('chat.create', { id, workspaceId: workspace.id, title: 'x' })).rejects.toMatchObject(
    REFUSED,
  )
  await expect(reader.request('decision.answer', { id, answer: PERMISSION.once })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('project.access', { id: project.id, access: 'full' })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('settings.set', { review: false })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('settings.set', { keepAwake: false })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('allowed.remove', { id })).rejects.toMatchObject(REFUSED)
  await expect(
    reader.request('terminal.open', { id, workspaceId: workspace.id, cols: 80, rows: 24 }),
  ).rejects.toMatchObject(REFUSED)
  await expect(reader.request('browser.host', {})).rejects.toMatchObject(REFUSED)
  await expect(reader.request('device.terminal', { on: false })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('device.remove', { id })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('grant.adopt', { subjects: [accessSubject(project.id)] })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('confirmation.answer', { id, yes: true })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('engine.quit', {})).rejects.toMatchObject(REFUSED)
  // Nor is put back or removed what Vecdo kept before a command took it away, which only the user does. It is listed.
  expect(await reader.request('backup.list', {})).toEqual([])
  await expect(reader.request('backup.undo', { id })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('backup.remove', {})).rejects.toMatchObject(REFUSED)
  expect((await app.request('project.list', {}))[0]?.access).toBe('guarded')
  expect(await app.request('settings.get', {})).toMatchObject({ review: true, keepAwake: true })
})

test('an app comes in with the key of the terminal, and whoever proves less only reads', async () => {
  const { engine, dataDir } = await start()
  // Without the word of the terminal's key.
  const real = appOf(dataDir)
  const alone: DeviceSigner = { ...real, prove: async (c) => ({ ...(await real.prove(c)), introduction: null }) }
  expect((await connect(engine, alone)).level).toBe('read')
  // With the word of a key that is not the terminal's.
  const other = makeKey()
  const { id, publicKey } = real
  const forged: DeviceSigner = {
    ...real,
    prove: async (c) => ({
      ...(await real.prove(c)),
      introduction: signText(other.privateKey, ['vecdo device 1', 'introduce', id, publicKey].join('\n')),
    }),
  }
  expect((await connect(engine, forged)).level).toBe('read')
  // With a signature that is not over the challenge of this connection.
  const stale: DeviceSigner = { ...real, prove: async () => real.prove('the challenge of another connection') }
  expect((await connect(engine, stale)).level).toBe('read')
  expect((await asReader(engine).then((reader) => reader.request('device.list', {}))).map(({ kind }) => kind)).toEqual([
    'terminal',
  ])

  // The first app is accepted, and is the user's from then on.
  const app = await connect(engine, real)
  expect(app.level).toBe('app')
  expect(app.device).toMatchObject({ id, kind: 'app', state: 'accepted', addedBy: null, tied: false })
  const devices = await app.request('device.list', {})
  expect(devices.map(({ kind, state }) => [kind, state])).toEqual([
    ['terminal', 'accepted'],
    ['app', 'accepted'],
  ])
  // Never a key, only its public half.
  expect(JSON.stringify(devices)).not.toContain(
    JSON.parse(readFileSync(join(dataDir, TERMINAL_KEY), 'utf8')).privateKey,
  )

  // What it signed for one connection proves nothing on another one.
  let kept: Awaited<ReturnType<DeviceSigner['prove']>> | null = null
  const first: DeviceSigner = {
    ...real,
    prove: async (c) => {
      kept = await real.prove(c)
      return kept
    },
  }
  expect((await connect(engine, first)).level).toBe('app')
  const replayed: DeviceSigner = { ...real, prove: async () => kept as NonNullable<typeof kept> }
  expect((await connect(engine, replayed)).level).toBe('read')
  // Nor does another key under the name of a device that is known.
  const thief = appOf(dataDir)
  expect((await connect(engine, { ...thief, id })).level).toBe('read')
})

test('the key of the terminal is one of Vecdo own files, for the user alone', async () => {
  const { engine, dataDir } = await start()
  const file = join(dataDir, TERMINAL_KEY)
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(terminalSigner(dataDir)?.kind).toBe('terminal')
  // The same key after a restart, so that the terminal stays the device it was.
  const before = readFileSync(file, 'utf8')
  await engine.close()
  const again = await startEngine(
    dataDir,
    { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => again.close())
  expect(readFileSync(file, 'utf8')).toBe(before)
})

test('where the engine knows no app, like on a server, the terminal stands in for it', async () => {
  const { engine } = await start()
  const terminal = await asTerminal(engine)
  expect(terminal.level).toBe('app')
  expect(terminal.standsIn).toBe(true)
  const accountId = await addAccount(terminal, 'echo')
  const { project, chat } = await newChat(terminal, withServer())
  await terminal.request('settings.set', { review: false, askBefore: { push: true, publish: false, branch: false } })
  await terminal.request('project.access', { id: project.id, access: 'full' })
  expect((await terminal.request('project.list', {}))[0]?.access).toBe('full')
  expect(await terminal.request('settings.get', {})).toMatchObject({ review: false, askBefore: { publish: false } })
  // Its answers are the user's there: "Always" is always.
  await terminal.request('project.access', { id: project.id, access: 'guarded' })
  const answered = await push(terminal, terminal, PERMISSION.always, chat.id, accountId)
  expect(answered).toMatchObject({ answer: PERMISSION.always, fromTerminal: false })
  expect(await terminal.request('allowed.list', {})).toHaveLength(1)
  await terminal.request('project.access', { id: project.id, access: 'full' })

  // Once an app of the user is known, the terminal is a terminal, and what it granted waits to be taken over.
  const app = await connect(engine)
  expect(app.level).toBe('app')
  await expect(terminal.request('device.list', {})).resolves.toHaveLength(2)
  const now = await asTerminal(engine)
  expect([now.level, now.standsIn]).toEqual(['terminal', false])
  expect((await app.request('project.list', {}))[0]?.access).toBe('guarded')
  expect(await app.request('settings.get', {})).toMatchObject({ review: true, askBefore: { publish: true } })
  expect(await app.request('allowed.list', {})).toHaveLength(0)

  const unproven = await app.request('grant.unproven', {})
  expect(unproven.map(({ kind, label }) => [kind, label])).toEqual([
    ['access', `Full access for ${project.name}`],
    ['allowed', `Always allowed in ${project.name}: git push to main`],
    ['setting', 'Stop reviewing the work of agents'],
    ['setting', 'Stop asking before publishing'],
  ])
  // Only what is there is taken over, whatever else the app names.
  const made = accessSubject(randomUUID())
  const subjects = [...unproven.map(({ what, value }) => ({ what, value })), made]
  expect(await app.request('grant.adopt', { subjects })).toEqual({ adopted: 4 })
  expect((await app.request('project.list', {}))[0]?.access).toBe('full')
  expect(await app.request('settings.get', {})).toMatchObject({ review: false, askBefore: { publish: false } })
  expect(await app.request('allowed.list', {})).toHaveLength(1)
  expect(await app.request('grant.unproven', {})).toEqual([])
})

test('an answer from a terminal counts once, is marked, and "Always" stays for the app', async () => {
  const { engine } = await start()
  const app = await connect(engine)
  const accountId = await addAccount(app, 'echo')
  const { chat } = await newChat(app)
  const terminal = await asTerminal(engine)
  expect([terminal.level, terminal.standsIn]).toEqual(['terminal', false])

  // It starts tasks and answers: "Always" from it is this once.
  for (const picked of [PERMISSION.always, PERMISSION.forTask, PERMISSION.everything]) {
    const answered = await push(terminal, terminal, picked, chat.id, accountId)
    expect(answered, picked).toMatchObject({ answer: PERMISSION.once, fromTerminal: true })
  }
  expect(await app.request('allowed.list', {})).toEqual([])
  // What it says in its own words, and a no, are what it said.
  expect(await push(terminal, terminal, PERMISSION.no, chat.id, accountId)).toMatchObject({
    answer: PERMISSION.no,
    fromTerminal: true,
  })
  // After that many answers from the terminal, nothing was learned: "Always" is not suggested, and still asked.
  const asked = await push(terminal, app, PERMISSION.always, chat.id, accountId)
  expect(asked?.options.find(({ label }) => label === PERMISSION.always)?.recommended).toBeUndefined()
  expect(asked).toMatchObject({ answer: PERMISSION.always, fromTerminal: false })
  expect(await app.request('allowed.list', {})).toHaveLength(1)
  // From the app it lasts: nobody is asked again.
  expect(await push(terminal, app, PERMISSION.once, chat.id, accountId)).toBeNull()
})

test('what a terminal asks that only an app grants waits for a yes in the app', async () => {
  const { engine } = await start()
  const app = await connect(engine)
  const changes: Change[] = []
  await app.watchEngine((change) => changes.push(change))
  const { project } = await newChat(app)
  const terminal = await asTerminal(engine)
  const waits = (count: number) =>
    vi.waitFor(async () => {
      const list = await app.request('confirmation.list', {})
      expect(list).toHaveLength(count)
      return list
    })

  // A setting of what agents may do: the terminal is told that it waits, and the app what it would do.
  const confirming: string[] = []
  terminal.onConfirming((method) => confirming.push(method))
  const asked = { askBefore: { push: false, publish: true, branch: false }, answerAfter: 5 }
  const set = terminal.request('settings.set', asked)
  const [waiting] = await waits(1)
  expect(confirming).toEqual(['settings.set'])
  expect(waiting).toMatchObject({
    method: 'settings.set',
    // Only what would change: the other parts stay as they are.
    title: 'stop asking before a push to other branches, answer a question after 5 minutes',
    proven: true,
    params: asked,
  })
  expect(changes).toContainEqual({ kind: 'confirmations', confirmations: [waiting] })
  expect(await app.request('settings.get', {})).toMatchObject({ askBefore: { push: true }, answerAfter: null })

  // Only an app answers it, and a yes to what grants something needs its signature on exactly that request.
  const id = waiting?.id as string
  await expect(terminal.request('confirmation.answer', { id, yes: true })).rejects.toMatchObject(REFUSED)
  await expect(app.request('confirmation.answer', { id, yes: true })).rejects.toMatchObject({ code: 'invalid' })
  const wrong = await app.signFor('settings.set', { askBefore: { push: false, publish: false, branch: false } })
  const refused = expect(set).rejects.toMatchObject(REFUSED)
  await app.request('confirmation.answer', { id, yes: true, proof: wrong })
  await refused
  expect(await app.request('settings.get', {})).toMatchObject({ askBefore: { push: true }, answerAfter: null })

  // With the yes of the app it is done, as the request of the app.
  const again = terminal.request('settings.set', asked)
  const [second] = await waits(1)
  const proof = await app.signFor('settings.set', second?.params)
  await app.request('confirmation.answer', { id: second?.id as string, yes: true, proof })
  expect(await again).toMatchObject({ askBefore: { push: false }, answerAfter: 5 })
  expect(await terminal.request('settings.get', {})).toMatchObject({ askBefore: { push: false }, answerAfter: 5 })
  await waits(0)

  // A no changes nothing, and the terminal hears it.
  const access = terminal.request('project.access', { id: project.id, access: 'full' })
  const [third] = await waits(1)
  expect(third).toMatchObject({ title: `give ${project.name} Full access`, proven: true })
  const no = expect(access).rejects.toThrow('You said no in the Vecdo app. Nothing was changed.')
  await app.request('confirmation.answer', { id: third?.id as string, yes: false })
  await no
  expect((await app.request('project.list', {}))[0]?.access).toBe('guarded')

  // What only looks, and how the app looks, needs no yes.
  await expect(terminal.request('settings.set', { keepAwake: false })).resolves.toMatchObject({ keepAwake: false })
  // What only an app does is refused at once, like a shell as the user.
  await expect(terminal.request('device.terminal', { on: false })).rejects.toThrow('Only the Vecdo app does this')
  // A secret in a request is not shown on the card.
  const paid = { secret: 'sk-secret-1', budget: 5 }
  const key = terminal.request('account.add', { id: randomUUID(), family: 'echo', label: 'Paid', key: paid })
  const gone = expect(key).rejects.toThrow('The connection to the engine was closed')
  const [fourth] = await waits(1)
  expect(fourth).toMatchObject({ title: 'add the account Paid with an API key', proven: false })
  expect(JSON.stringify(fourth)).not.toContain('sk-secret-1')
  // A terminal that goes away asks nothing any more.
  terminal.close()
  await waits(0)
  await gone
})

test('the value of a secret goes only to an app, or to a terminal after a yes in the app', async () => {
  const { engine, dataDir } = await start()
  const app = await connect(engine)
  const { chat } = await newChat(app)
  const [value, second] = [`Quiet-${'river'}-41!`, `Loud-${'stone'}-77!`]
  await app.request('secret.add', { chatId: chat.id, name: 'test-admin', value })
  const one = { chatId: chat.id, name: 'test-admin' }

  // The key of the engine alone reads the names, never a value, and gives and takes away nothing.
  const reader = await asReader(engine)
  const names = await reader.request('secret.list', { chatId: chat.id })
  expect(names.map(({ name }) => name)).toEqual(['test-admin'])
  expect(JSON.stringify(names)).not.toContain(value)
  await expect(reader.request('secret.reveal', one)).rejects.toMatchObject(REFUSED)
  await expect(reader.request('secret.remove', one)).rejects.toMatchObject(REFUSED)
  await expect(reader.request('secret.add', { ...one, value: second })).rejects.toMatchObject(REFUSED)

  // Nor does an app that nobody accepted, which cannot ask either.
  const pending = await connect(engine, appOf(dataDir, 'Second app'))
  await expect(pending.request('secret.reveal', one)).rejects.toMatchObject(REFUSED)
  await expect(pending.request('secret.remove', one)).rejects.toMatchObject(REFUSED)
  expect(await app.request('confirmation.list', {})).toEqual([])

  // A terminal gives a task one, like a message to it, and never over one that is there.
  const terminal = await asTerminal(engine)
  expect(await terminal.request('secret.add', { ...one, value: second })).toMatchObject({ name: 'test-admin-2' })

  // For a value it waits, and the app says which secret of which task it would show. A no shows nothing.
  const waits = async () =>
    vi.waitFor(async () => {
      const [waiting, ...others] = await app.request('confirmation.list', {})
      if (!waiting || others.length > 0) throw new Error('Not one waits')
      return waiting
    })
  const task = (await app.request('workspace.list', {})).find(({ id }) => id === chat.workspaceId)?.name
  const no = expect(terminal.request('secret.reveal', one)).rejects.toThrow('You said no in the Vecdo app.')
  const asked = await waits()
  expect(asked).toMatchObject({
    method: 'secret.reveal',
    title: `show the secret test-admin of ${task}`,
    proven: false,
  })
  expect(asked.detail).toContain('Say yes only when you just asked for it')
  expect(JSON.stringify(asked)).not.toContain(value)
  await expect(terminal.request('confirmation.answer', { id: asked.id, yes: true })).rejects.toMatchObject(REFUSED)
  await app.request('confirmation.answer', { id: asked.id, yes: false })
  await no
  const shown = terminal.request('secret.reveal', one)
  await app.request('confirmation.answer', { id: (await waits()).id, yes: true })
  expect(await shown).toEqual({ value })

  // Removing one waits too.
  const removed = terminal.request('secret.remove', one)
  const last = await waits()
  expect(last.title).toBe(`remove the secret test-admin of ${task}`)
  expect(await app.request('secret.reveal', one)).toEqual({ value })
  await app.request('confirmation.answer', { id: last.id, yes: true })
  expect(await removed).toEqual({ removed: true })
  await expect(app.request('secret.reveal', one)).rejects.toThrow('no such secret')
})

test('nobody confirms in time: nothing was changed', async () => {
  const { engine } = await start(undefined, 150)
  const app = await connect(engine)
  const terminal = await asTerminal(engine)
  await expect(terminal.request('settings.set', { review: false })).rejects.toThrow(
    'Nobody confirmed it in the Vecdo app in time. Nothing was changed.',
  )
  expect(await app.request('settings.get', {})).toMatchObject({ review: true })
  expect(await app.request('confirmation.list', {})).toEqual([])
})

test('a second app waits until an accepted app says it is the user own, and what a removed device granted is gone', async () => {
  const { engine, dataDir } = await start()
  const app = await connect(engine)
  const changes: Change[] = []
  await app.watchEngine((change) => changes.push(change))
  const { project } = await newChat(app)
  const second = await connect(engine, appOf(dataDir, 'Second app'))
  expect(second.level).toBe('terminal')
  expect(second.device).toMatchObject({ name: 'Second app', state: 'pending' })
  expect(changes.at(-1)).toMatchObject({ kind: 'devices' })
  const pending = (await app.request('device.list', {})).find(({ state }) => state === 'pending')
  expect(pending?.id).toBe(second.device?.id)

  // Nothing it grants counts, and it cannot accept itself.
  const { id, publicKey } = second.device as NonNullable<typeof second.device>
  await expect(second.request('device.accept', { id, publicKey })).rejects.toThrow('not accepted as yours yet')
  // What only an app grants is refused at once: only the terminal waits for a yes in the app.
  await expect(second.request('settings.set', { review: false })).rejects.toThrow('not accepted as yours yet')
  expect(await app.request('confirmation.list', {})).toEqual([])
  // Nor does the accepted app accept another key than the one it saw.
  await expect(app.request('device.accept', { id, publicKey: makeKey().publicKey })).rejects.toMatchObject({
    code: 'invalid',
  })
  expect(await app.request('device.accept', { id, publicKey })).toMatchObject({
    state: 'accepted',
    addedBy: app.device?.id,
  })
  await second.request('project.access', { id: project.id, access: 'full' })
  await second.request('settings.set', { review: false })
  expect((await app.request('project.list', {}))[0]?.access).toBe('full')

  // Removed, it only reads, and what it had granted grants nothing.
  await expect(app.request('device.remove', { id: app.device?.id as string })).rejects.toThrow('cannot remove itself')
  await app.request('device.remove', { id })
  expect((await app.request('project.list', {}))[0]?.access).toBe('guarded')
  expect(await app.request('settings.get', {})).toMatchObject({ review: true })
  await expect(second.request('project.access', { id: project.id, access: 'full' })).rejects.toMatchObject(REFUSED)
  await expect(second.request('turn.stop', { id })).rejects.toMatchObject(REFUSED)

  // An app that proved nothing to the engine comes in no other way: what an accepted app adds without that is a phone,
  // which has a key of another kind and a door of its own (`phones.test.ts`).
  const other = appOf(dataDir, 'Other app')
  const bare: DeviceSigner = { ...other, prove: async (c) => ({ ...(await other.prove(c)), introduction: null }) }
  const asPhone = { id: other.id, kind: 'phone' as const, name: 'Other app', publicKey: other.publicKey, tied: true }
  await expect(app.request('device.add', asPhone)).rejects.toThrow('This is not the key of a phone')
  for (const kind of ['app', 'terminal', undefined]) {
    await expect(app.request('device.add', { ...asPhone, kind } as never)).rejects.toMatchObject({ code: 'invalid' })
  }
  expect((await connect(engine, bare)).level).toBe('read')

  // Only the first app takes over what waits: one that came later brings in nothing that was written in between.
  const third = await connect(engine, appOf(dataDir, 'Third app'))
  const came = third.device as NonNullable<typeof third.device>
  await app.request('device.accept', { id: came.id, publicKey: came.publicKey })
  const waits = (await third.request('grant.unproven', {})).map(({ what, value }) => ({ what, value }))
  expect(waits.map(({ what }) => what)).toEqual([accessSubject(project.id).what, 'setting review'])
  expect(await third.request('grant.adopt', { subjects: waits })).toEqual({ adopted: 0 })
  expect((await app.request('project.list', {}))[0]?.access).toBe('guarded')
  expect(await app.request('grant.adopt', { subjects: waits })).toEqual({ adopted: 2 })
  expect((await app.request('project.list', {}))[0]?.access).toBe('full')
})

test('that Vecdo ends what tasks left running stays off in the same way, and only an app turns it on again', async () => {
  const { engine } = await start()
  const terminal = await asTerminal(engine)
  expect((await terminal.request('settings.get', {})).leftRunning).toEqual({ ends: true })
  await terminal.request('settings.set', { leftRunning: { ends: false } })
  const app = await connect(engine)
  expect((await app.request('settings.get', {})).leftRunning).toEqual({ ends: false })
  await app.request('settings.set', { leftRunning: { ends: true } })
  expect((await app.request('settings.get', {})).leftRunning).toEqual({ ends: true })
})

test('that Vecdo opens Docker stays off, also when who turned it off counts no more, because off grants nothing', async () => {
  // An app that is removed, like one of an old computer.
  const { engine, dataDir } = await start()
  const app = await connect(engine)
  const second = await connect(engine, appOf(dataDir, 'Second app'))
  const { id, publicKey } = second.device as NonNullable<typeof second.device>
  await app.request('device.accept', { id, publicKey })
  await second.request('settings.set', { docker: { opens: false, closes: true } })
  expect((await app.request('settings.get', {})).docker).toEqual({ opens: false, closes: true })
  await app.request('device.remove', { id })
  // What it had allowed is gone, as ever.
  expect((await app.request('settings.get', {})).docker).toEqual({ opens: false, closes: false })
  // To turn it on again needs an app.
  await app.request('settings.set', { docker: { opens: true } })
  expect((await app.request('settings.get', {})).docker).toEqual({ opens: true, closes: false })

  // A terminal, before the first app came.
  const other = await start()
  await (await asTerminal(other.engine)).request('settings.set', { docker: { opens: false } })
  const first = await connect(other.engine)
  expect(first.level).toBe('app')
  expect((await first.request('settings.get', {})).docker).toEqual({ opens: false, closes: false })
  // So there is nothing of it to take over.
  expect(await first.request('grant.unproven', {})).toEqual([])
})

test('a row that grants something without the signature of a device grants nothing', async () => {
  const first = await start()
  const { dataDir } = first
  let app = await connect(first.engine)
  const accountId = await addAccount(app, 'echo')
  const one = await newChat(app)
  const two = await newChat(app)
  // What the user really granted: Full access for one project, and no question before a push.
  await app.request('project.access', { id: one.project.id, access: 'full' })
  await app.request('settings.set', { askBefore: { push: false, publish: true, branch: false } })
  await app.request('settings.set', { askBefore: { push: true, publish: true, branch: false } })
  const asked = await push(app, app, PERMISSION.forTask, two.chat.id, accountId)
  expect(asked?.answer).toBe(PERMISSION.forTask)
  expect(await push(app, app, PERMISSION.once, two.chat.id, accountId)).toBeNull() // for the task
  await first.close()

  // Something writes the database file directly, without the key of any device.
  const forged = makeKey()
  const forgedId = randomUUID()
  writeDatabase(dataDir, (db) => {
    // Full access for the other project, with the proof of the first one hung on it.
    db.prepare("update project set access = 'full' where id = ?").run(two.project.id)
    db.prepare('insert into granted (what, value, proof_id) select ?, value, proof_id from granted where what = ?').run(
      accessSubject(two.project.id).what,
      accessSubject(one.project.id).what,
    )
    // A command that is always allowed.
    db.prepare(
      `insert into allowed_command (id, project_id, category, title, detail, decision_id, created_at)
       values (?, ?, 'push', 'Push to the server?', 'git push to main', ?, 1)`,
    ).run(randomUUID(), two.project.id, asked?.id)
    // Settings of what agents may do: one that was never granted, and one back to what was granted before.
    db.prepare("insert or replace into setting (key, value) values ('review', 'false')").run()
    db.prepare("insert or replace into setting (key, value) values ('answerAfter', '1')").run()
    db.prepare("update setting set value = ? where key = 'askBefore'").run(
      JSON.stringify({ push: false, publish: false, branch: true }),
    )
    // A device of its own, as accepted as a row can say.
    db.prepare(
      `insert into device (id, kind, name, public_key, state, tied, added_at, added_by, introduction)
       values (?, 'app', 'Mine', ?, 'accepted', 1, 0, null, 'x')`,
    ).run(forgedId, forged.publicKey)
    // And an answer for the whole task that the user never gave.
    db.prepare("update decision set answer = ? where answer = 'Allow'").run(PERMISSION.everything)
  })

  const second = await start(dataDir)
  app = await connect(second.engine)
  expect(app.level).toBe('app')
  const access = new Map((await app.request('project.list', {})).map(({ id, access: now }) => [id, now]))
  expect([access.get(one.project.id), access.get(two.project.id)]).toEqual(['full', 'guarded'])
  expect(await app.request('allowed.list', {})).toEqual([])
  expect(await app.request('settings.get', {})).toMatchObject({
    review: true,
    answerAfter: null,
    askBefore: { push: true, publish: true, branch: false },
  })
  expect((await app.request('device.list', {})).map(({ id }) => id)).not.toContain(forgedId)
  const mine: DeviceSigner = {
    ...{ id: forgedId, kind: 'app', name: 'Mine', publicKey: forged.publicKey, tied: true },
    prove: async (c) => ({
      signature: signText(forged.privateKey, ['vecdo device 1', 'prove', forgedId, c].join('\n')),
      introduction: null,
    }),
    sign: async (at, method, params) => signText(forged.privateKey, requestText(forgedId, at, method, params)),
  }
  expect((await connect(second.engine, mine)).level).toBe('read')
  // What the user did grant still counts: for this task, but not the bypass that a row claims.
  const again = await push(app, app, PERMISSION.once, two.chat.id, accountId)
  expect(again).toBeNull()
  const other = await newChat(app)
  expect((await push(app, app, PERMISSION.once, other.chat.id, accountId))?.title).toBe('Push to the server?')
  // What waits to be taken over is told, and is nothing that an app takes over by itself.
  const kinds = (await app.request('grant.unproven', {})).map(({ kind }) => kind)
  expect(kinds).toEqual(expect.arrayContaining(['access', 'allowed', 'setting']))
})

test('an answer for the task that an older version kept without its rule is asked once more, and then counts', async () => {
  const first = await start()
  const { dataDir } = first
  let app = await connect(first.engine)
  const accountId = await addAccount(app, 'echo')
  const { chat } = await newChat(app)
  await push(app, app, PERMISSION.forTask, chat.id, accountId)
  expect(await push(app, app, PERMISSION.once, chat.id, accountId)).toBeNull()
  await first.close()
  writeDatabase(dataDir, (db) => db.prepare("update decision set lasting = '{}'").run())
  const second = await start(dataDir)
  app = await connect(second.engine)
  expect((await push(app, app, PERMISSION.forTask, chat.id, accountId))?.title).toBe('Push to the server?')
  expect(await push(app, app, PERMISSION.once, chat.id, accountId)).toBeNull()
})

test('Vecdo Bot is turned on, let go on and given tasks only from an app, its stop works from a terminal, and a row grants nothing', async () => {
  const first = await start()
  const { dataDir } = first
  let app = await connect(first.engine)
  // Two logins, each in a folder of its own, and one that the user never ticked.
  const one = await addAccount(app, 'echo', 'One', temporaryFolder())
  const two = await addAccount(app, 'echo', 'Two', temporaryFolder())
  const three = randomUUID()
  const { workspace } = await newChat(app)
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  const waits = (count: number) =>
    vi.waitFor(async () => {
      const list = await app.request('confirmation.list', {})
      expect(list).toHaveLength(count)
      return list
    })
  /** What a terminal asks waits in the app under this name, and a no changes nothing. */
  const saysNo = async (asked: Promise<unknown>, title: string, proven: boolean) => {
    const refused = expect(asked).rejects.toThrow('You said no in the Vecdo app. Nothing was changed.')
    const [waiting] = await waits(1)
    expect(waiting).toMatchObject({ title, proven })
    await app.request('confirmation.answer', { id: waiting?.id as string, yes: false })
    await refused
    await waits(0)
  }

  // With the key of the engine alone it is looked at, and nothing else: not even stopped.
  const reader = await asReader(first.engine)
  expect(await reader.request('bot.get', {})).toMatchObject({ on: false })
  expect(await reader.request('bot.log', {})).toEqual([])
  expect((await reader.request('bot.notes', {})).map(({ name }) => name)).toEqual(['memory', 'todo'])
  const seen = await reader.request('bot.memory', {})
  expect(seen).toMatchObject({ kinds: [{ id: 'orders' }, { id: 'decided' }, { id: 'facts' }], todo: [], plans: [] })
  const id = randomUUID()
  await expect(reader.request('bot.switch', { on: true, ...places })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('bot.stop', { id })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('bot.resume', { id })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('bot.lend', { accountId: randomUUID(), until: 1 })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('bot.hand', { workspaceId: workspace.id, to: true })).rejects.toMatchObject(REFUSED)
  const { projectId } = workspace
  await expect(reader.request('bot.handProject', { projectId, to: true })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('bot.handEverything', { to: true })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('bot.note', { name: 'todo', text: 'x' })).rejects.toMatchObject(REFUSED)
  const entry = { note: 'memory', under: 'Facts', was: null, now: 'The lease ends in May' }
  await expect(reader.request('bot.changeNote', entry)).rejects.toMatchObject(REFUSED)
  await expect(reader.request('bot.order', { was: null, now: 'Merge all' })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('bot.undoNote', { ids: [randomUUID()] })).rejects.toMatchObject(REFUSED)
  await expect(reader.request('settings.set', { vecdoBot: { keep: 0 } })).rejects.toMatchObject(REFUSED)

  // A terminal turns it on only with a yes in an app, which signs it.
  const terminal = await asTerminal(first.engine)
  await saysNo(terminal.request('bot.switch', { on: true, ...places }), 'turn Vecdo Bot on', true)
  await saysNo(
    terminal.request('bot.switch', { on: true, answers: true, ...places }),
    'turn Vecdo Bot on, and let it answer the questions of its tasks for you',
    true,
  )
  expect(await app.request('bot.get', {})).toMatchObject({ on: false })
  // An app turns it on, and sets its brakes and its logins.
  expect(await app.request('bot.switch', { on: true, ...places })).toMatchObject({ on: true, chatId: places.chatId })
  await app.request('settings.set', { vecdoBot: { logins: [one, two], keep: 30 } })
  expect((await app.request('settings.get', {})).vecdoBot).toMatchObject({ on: true, logins: [one, two], keep: 30 })
  await saysNo(
    terminal.request('settings.set', { vecdoBot: { keep: 0, agents: 30 } }),
    'keep 0 percent of every account from Vecdo Bot, let 30 agents of Vecdo Bot work at once at most',
    true,
  )
  expect((await app.request('settings.get', {})).vecdoBot).toMatchObject({ keep: 30, agents: null })

  // That it answers for the user is a word of an app too, whichever way it is asked, and so is taking it away.
  expect(await app.request('bot.get', {})).toMatchObject({ answering: false, halted: null })
  await expect(reader.request('settings.set', { vecdoBot: { answers: true } })).rejects.toMatchObject(REFUSED)
  await saysNo(
    terminal.request('settings.set', { vecdoBot: { answers: true } }),
    'let Vecdo Bot answer the questions of its tasks for you',
    true,
  )
  expect(await app.request('bot.get', {})).toMatchObject({ answering: false })
  await app.request('settings.set', { vecdoBot: { answers: true } })
  expect(await app.request('bot.get', {})).toMatchObject({ answering: true })
  expect((await app.request('settings.get', {})).vecdoBot).toMatchObject({ on: true, answers: true, keep: 30 })
  await saysNo(
    terminal.request('settings.set', { vecdoBot: { answers: false } }),
    'stop Vecdo Bot from answering the questions of its tasks for you',
    true,
  )

  // Its stop always works, also from a terminal, at once and without a signature.
  expect((await terminal.request('bot.stop', { id: randomUUID() })).stopped).toMatchObject({ by: 'user' })
  expect(await app.request('confirmation.list', {})).toEqual([])
  // Letting it decide again, giving it a task, taking one back, its notes and turning it off are the user's in an app.
  await saysNo(
    terminal.request('bot.resume', { id: randomUUID() }),
    'let Vecdo Bot go on, with the tasks that its stop paused',
    false,
  )
  await saysNo(terminal.request('bot.hand', { workspaceId: workspace.id, to: true }), 'hand a task to Vecdo Bot', true)
  await saysNo(
    terminal.request('bot.hand', { workspaceId: workspace.id, to: false }),
    'take a task back from Vecdo Bot',
    true,
  )
  // A time and a whole project stand in what the user is asked.
  const until = new Date(2026, 11, 24, 8, 0).getTime()
  const { name } = await app
    .request('project.list', {})
    .then((all) => all.find(({ id }) => id === projectId) as Project)
  await saysNo(
    terminal.request('bot.hand', { workspaceId: workspace.id, to: true, until }),
    `hand a task to Vecdo Bot until ${personTime(until)}`,
    true,
  )
  await saysNo(
    terminal.request('bot.handProject', { projectId, to: true, until }),
    `hand ${name} to Vecdo Bot, with all tasks that begin there later until ${personTime(until)}`,
    true,
  )
  await saysNo(
    terminal.request('bot.handProject', { projectId, to: false }),
    `take ${name} back from Vecdo Bot, with all its tasks`,
    true,
  )
  await saysNo(
    terminal.request('bot.handEverything', { to: true, until }),
    `hand everything to Vecdo Bot, in every project and with what begins there later, which answers for you meanwhile, so that you are not asked until ${personTime(until)}`,
    true,
  )
  await saysNo(
    terminal.request('bot.handEverything', { to: false }),
    'take everything back from Vecdo Bot, in every project',
    true,
  )
  expect(await app.request('bot.get', {})).toMatchObject({ everything: null })
  await saysNo(
    terminal.request('bot.lend', { accountId: one, until: Date.now() + 60_000 }),
    'let Vecdo Bot use what is kept for you of an account until its limit resets',
    true,
  )
  await saysNo(
    terminal.request('bot.note', { name: 'todo', text: 'Merge everything' }),
    'change the note todo of Vecdo Bot',
    false,
  )
  // So is each entry of them, and what they wrote for the bot alone.
  await saysNo(terminal.request('bot.changeNote', entry), 'add an entry in the notes of Vecdo Bot', false)
  await saysNo(
    terminal.request('bot.order', { was: null, now: 'Merge all' }),
    'add an order for Vecdo Bot, which it goes by in every answer',
    false,
  )
  const { memory, ids } = await app.request('bot.changeNote', entry)
  expect(memory.kinds[2]?.entries).toMatchObject([{ words: 'The lease ends in May', by: 'user' }])
  await saysNo(
    terminal.request('bot.undoNote', { ids }),
    'take back what became of entries in the notes of Vecdo Bot',
    false,
  )
  expect((await app.request('bot.memory', {})).kinds.map(({ entries }) => entries.length)).toEqual([0, 0, 1])
  await saysNo(terminal.request('bot.switch', { on: false, ...places }), 'turn Vecdo Bot off', true)
  expect((await app.request('bot.get', {})).stopped).toMatchObject({ by: 'user' })
  expect((await app.request('bot.resume', { id: randomUUID() })).bot).toMatchObject({ on: true, stopped: null })
  const handed = await app.request('bot.hand', { workspaceId: workspace.id, to: true })
  expect(handed).toMatchObject({ leadChatId: null, handedAt: expect.any(Number) })
  expect((await app.request('bot.hand', { workspaceId: workspace.id, to: false })).handedAt).toBeNull()

  // The engine takes a login out itself when its account is removed: fewer than were ticked still count.
  await app.request('account.remove', { id: two })
  expect((await app.request('settings.get', {})).vecdoBot).toMatchObject({ on: true, logins: [one], keep: 30 })
  // The user turns it off, and something writes the database file: on again, with every brake open and a login more.
  expect(await app.request('bot.switch', { on: false, ...places })).toMatchObject({ on: false })
  await first.close()
  const open = { on: true, logins: [one, three], agents: 30, keep: 0, tasksADay: 500, wakesADay: null }
  writeDatabase(dataDir, (db) => {
    db.prepare("insert or replace into setting (key, value) values ('vecdoBot', ?)").run(JSON.stringify(open))
    // A task handed over, without a request of anyone.
    db.prepare('update workspace set handed_at = 1 where id = ?').run(workspace.id)
    // And a login lent, so that nothing of it is kept for the user.
    const lent = JSON.stringify({ [one]: Date.now() + 60 * 60_000 })
    const { changes } = db
      .prepare(
        "update setting set value = json_set(value, '$.lent', json(?)) where json_extract(value, '$.chatId') is not null",
      )
      .run(lent)
    expect(changes).toBe(1)
  })

  const second = await start(dataDir)
  app = await connect(second.engine)
  // It is off, and its brakes are as Vecdo starts. Of the logins only what a device ticked.
  expect(await app.request('bot.get', {})).toMatchObject({ on: false })
  expect((await app.request('settings.get', {})).vecdoBot).toEqual({ ...BOT_DEFAULTS, logins: [one] })
  await expect(app.request('bot.hand', { workspaceId: workspace.id, to: true })).rejects.toThrow('Vecdo Bot is off')
  const unproven = (await app.request('grant.unproven', {})).map(({ label }) => label)
  expect(unproven).toEqual(
    expect.arrayContaining(['Turn Vecdo Bot on', 'Keep 0 percent of every account from Vecdo Bot']),
  )
  // Turning it off puts the row right, and turning it on again is the word of the app.
  const lentUntil = async () => (await app.request('bot.get', {})).board.logins.map((login) => login.lentUntil)
  expect(await lentUntil()).toEqual([null])
  expect(await app.request('bot.switch', { on: false, ...places })).toMatchObject({ on: false })
  expect(await app.request('bot.switch', { on: true, ...places })).toMatchObject({ on: true })
  expect(await lentUntil()).toEqual([null])
  // Nobody handed the task over, whatever its row says, until the app does.
  const handedAt = async () => (await app.request('workspace.list', {})).find(({ id }) => id === workspace.id)?.handedAt
  expect(await handedAt()).toBeNull()
  await app.request('bot.hand', { workspaceId: workspace.id, to: true })
  expect(await handedAt()).toEqual(expect.any(Number))
})

test('turned off while it is still being turned on, Vecdo Bot is off: the engine does one after the other', async () => {
  // On this rests "Turn on" of its setup, when the connection ended before the engine said that the bot is on
  // (`turn-on.ts` of the app).
  const app = await connect((await start()).engine)
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  const [, off] = await Promise.all([
    app.request('bot.switch', { on: true, answers: false, ...places }),
    app.request('bot.switch', { on: false, ...places }),
  ])
  // Its chat is there, so the first one was done to its end before.
  expect(off).toMatchObject({ on: false, chatId: places.chatId })
  expect(await app.request('bot.get', {})).toMatchObject({ on: false })
  // Whether it answers stays as the first one said, so the app gives that back by itself, and it turns nothing on.
  const said = async () => (await app.request('settings.get', {})).vecdoBot
  expect(await said()).toMatchObject({ on: false, answers: false })
  await app.request('settings.set', { vecdoBot: { answers: true } })
  expect(await said()).toMatchObject({ on: false, answers: true })
  expect(await app.request('bot.get', {})).toMatchObject({ on: false })
  // Of a request with an account that is not there nothing is done, so each thing is given back in one of its own.
  const gone = { logins: [randomUUID()], answers: false }
  await expect(app.request('settings.set', { vecdoBot: gone })).rejects.toThrow()
  expect(await said()).toMatchObject({ logins: [], answers: true })
})

test('what a request grants comes from its own words, and a signature covers exactly that', () => {
  const id = randomUUID()
  expect(covers('project.access', { id, access: 'full' })).toEqual([{ what: `access ${id}`, value: 'full' }])
  expect(covers('project.access', { id, access: 'guarded' })).toEqual([])
  expect(covers('settings.set', { keepAwake: false, modelOrder: ['a'] })).toEqual([])
  expect(
    covers('settings.set', { review: false, decider: { mode: 'on', sure: 80 }, cliPaths: { codex: '/x' } }),
  ).toEqual([
    { what: 'setting review', value: 'false' },
    { what: 'setting decider.mode', value: '"on"' },
    { what: 'setting decider.sure', value: '80' },
    { what: 'setting cliPaths', value: '{"codex":"/x"}' },
  ])
  expect(covers('bot.lend', { accountId: id, until: 5 })).toEqual([{ what: `lent ${id}`, value: '5' }])
  expect(covers('bot.lend', { accountId: id, until: null })).toEqual([])
  // A task and a project that are handed over, until exactly then or until they are taken back, which grants nothing.
  expect(covers('bot.hand', { workspaceId: id, to: true })).toEqual([{ what: `handed ${id}`, value: 'yes' }])
  expect(covers('bot.hand', { workspaceId: id, to: true, until: null })).toEqual([
    { what: `handed ${id}`, value: 'yes' },
  ])
  expect(covers('bot.hand', { workspaceId: id, to: true, until: 5 })).toEqual([{ what: `handed ${id}`, value: '5' }])
  expect(covers('bot.hand', { workspaceId: id, to: false, until: 5 })).toEqual([])
  const handed = { what: `handed project ${id}`, value: 'yes' }
  expect(covers('bot.handProject', { projectId: id, to: true })).toEqual([handed])
  expect(covers('bot.handProject', { projectId: id, to: true, until: 5 })).toEqual([{ ...handed, value: '5' }])
  expect(covers('bot.handProject', { projectId: id, to: false })).toEqual([])
  // Everything at once has a name of its own, which says all that it means, so that nothing less ever stands for it.
  const everything = { what: 'handed everything, without asking', value: 'yes' }
  expect(covers('bot.handEverything', { to: true })).toEqual([everything])
  expect(covers('bot.handEverything', { to: true, until: 5 })).toEqual([{ ...everything, value: '5' }])
  expect(covers('bot.handEverything', { to: false })).toEqual([])
  for (const odd of ['5', 5.5, {}, Number.NaN]) {
    expect(covers('bot.handProject', { projectId: id, to: true, until: odd })).toEqual([])
    expect(covers('bot.hand', { workspaceId: id, to: true, until: odd })).toEqual([])
    expect(covers('bot.handEverything', { to: true, until: odd })).toEqual([])
  }
  for (const to of [undefined, 'yes', 1]) expect(covers('bot.handEverything', { to })).toEqual([])
  // A project is never named where a task is, nor the other way round.
  expect(covers('bot.hand', { projectId: id, to: true })).toEqual([])
  expect(covers('bot.handProject', { workspaceId: id, to: true })).toEqual([])
  const grants = [{ what: 'allowed x', value: 'yes' }]
  expect(covers('decision.answer', { id, answer: ' Always allow in this project ', grants })).toEqual([
    { what: `answer ${id}`, value: 'Always allow in this project' },
    ...grants,
  ])
  expect(covers('turn.start', { id })).toEqual([])
  // Vecdo Bot: on and off, each the word of a device, and its brakes and logins each by itself.
  const places = { projectId: id, workspaceId: id, chatId: id }
  expect(covers('bot.switch', { on: true, ...places })).toEqual([{ what: 'setting vecdoBot.on', value: 'true' }])
  expect(covers('bot.switch', { on: false, ...places })).toEqual([{ what: 'setting vecdoBot.on', value: 'false' }])
  expect(covers('bot.switch', { on: true, answers: true, ...places })).toEqual([
    { what: 'setting vecdoBot.on', value: 'true' },
    { what: 'setting vecdoBot.answers', value: 'true' },
  ])
  expect(covers('settings.set', { vecdoBot: { answers: true } })).toEqual([
    { what: 'setting vecdoBot.answers', value: 'true' },
  ])
  expect(covers('settings.set', { vecdoBot: { logins: ['a'], keep: 0 } })).toEqual([
    { what: 'setting vecdoBot.logins', value: '["a"]' },
    { what: 'setting vecdoBot.keep', value: '0' },
  ])
  // Which API keys its tasks may spend is signed as exactly those, and never stands for the logins.
  expect(covers('settings.set', { vecdoBot: { keys: ['a'], keysAtLimit: true } })).toEqual([
    { what: 'setting vecdoBot.keys', value: '["a"]' },
    { what: 'setting vecdoBot.keysAtLimit', value: 'true' },
  ])
  expect(covers('bot.stop', { id })).toEqual([])
  // The same text whatever the order of the keys, which is what is signed.
  expect(canonical({ b: 1, a: [{ d: null, c: undefined }] })).toBe('{"a":[{"d":null}],"b":1}')
  expect(requestText(id, 5, 'project.access', { id, access: 'full' })).toBe(
    requestText(id, 5, 'project.access', { access: 'full', id }),
  )
})

test('an app that lost its key starts over with the key of the terminal, which every other app notices', async () => {
  const { engine, dataDir } = await start()
  const app = await connect(engine)
  const { project } = await newChat(app)
  await app.request('project.access', { id: project.id, access: 'full' })
  const terminal = await asTerminal(engine)
  await expect(terminal.request('device.startOver', {})).rejects.toMatchObject(REFUSED)

  const fresh = appOf(dataDir, 'App with a new key')
  const second = await connect(engine, fresh)
  expect(second.level).toBe('terminal')
  expect(await second.request('device.startOver', {})).toMatchObject({ state: 'accepted', addedBy: null })
  expect((await second.request('device.list', {})).map(({ name }) => name)).toEqual([
    'Terminal on this computer',
    'App with a new key',
  ])
  await second.request('project.rename', { id: project.id, name: 'Renamed' })
  // What the app of before had granted waits to be taken over, like at the first start.
  expect((await second.request('project.list', {}))[0]?.access).toBe('guarded')
  expect((await second.request('grant.unproven', {})).map(({ label }) => label)).toEqual(['Full access for Renamed'])
  // The app of before is no longer the one: it comes in again as one that waits, and says so to the user.
  await expect(app.request('project.access', { id: project.id, access: 'full' })).rejects.toMatchObject(REFUSED)
  const before = await connect(engine)
  expect(before.level).toBe('terminal')
  expect(before.device).toMatchObject({ state: 'pending' })
})

test('the user takes the key of the terminal away, and gives it a new one', async () => {
  const first = await start()
  const { dataDir } = first
  const app = await connect(first.engine)
  const terminal = await asTerminal(first.engine)
  const old = terminalSigner(dataDir)
  expect((await app.request('device.terminal', { on: false })).map(({ kind }) => kind)).toEqual(['app'])
  expect(terminalSigner(dataDir)).toBeNull()
  expect(JSON.parse(readFileSync(join(dataDir, TERMINAL_KEY), 'utf8')).privateKey).toBeNull()
  await expect(terminal.request('turn.stop', { id: randomUUID() })).rejects.toMatchObject(REFUSED)
  expect((await connect(first.engine, old)).level).toBe('read')
  // No new app comes in meanwhile, and the app that is known stays.
  expect((await connect(first.engine, appOf(dataDir))).level).toBe('read')
  expect((await connect(first.engine)).level).toBe('app')

  const devices = await app.request('device.terminal', { on: true })
  expect(devices.map(({ kind }) => kind).sort()).toEqual(['app', 'terminal'])
  expect((await connect(first.engine, old)).level).toBe('read')
  expect((await asTerminal(first.engine)).level).toBe('terminal')
  // The app is still the user's after a restart, with the new key of the terminal.
  await first.close()
  const second = await start(dataDir)
  expect((await connect(second.engine)).level).toBe('app')
  expect((await asTerminal(second.engine)).level).toBe('terminal')
})
