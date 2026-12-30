import { randomUUID } from 'node:crypto'
import type { EngineClient } from '@vecdo/client'
import type { Turn } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { terminalSigner } from '../src/device-key.ts'
import { InTheirPlace } from '../src/in-their-place.ts'
import { Workspaces } from '../src/workspaces.ts'
import { connect, isEnd } from './helpers.ts'
import { agreed, PATIENTLY, type Script, says, setup, type World, windowOf } from './vecdo-bot-setup.ts'

// What Vecdo Bot does in the place of the user, with a whole engine: their app signs what they write, and signs what they
// asked for with it without a press. The table and the decision itself are in in-their-place.test.ts.

/** A world with full permission, and what its engine decides with, which else only the tools of the bot reach. */
async function world(options: Parameters<typeof setup>[0] = {}) {
  const used = vi.spyOn(InTheirPlace.prototype, 'useRequests')
  const made = await setup({ ...options, settings: { fullPermission: true, ...options.settings } })
  return { ...made, place: () => used.mock.contexts.at(-1) as InTheirPlace }
}

type Wanted = (place: InTheirPlace, turn: Turn) => Promise<unknown>

/** The bot wants this in the turn of a message, which `send` sends. Gives what came of it, or why it was not done. */
async function wants(
  { plan, chat, idOf, place }: Awaited<ReturnType<typeof world>>,
  send: (params: { id: string; chatId: string; accountId: string; model: string; text: string }) => Promise<unknown>,
  text: string,
  wanted: Wanted,
) {
  const id = randomUUID()
  let came: unknown
  const script: Script = async function* () {
    came = await wanted(place(), { id, chatId: chat.id } as Turn).catch((error: unknown) => error)
    yield { type: 'text.delta', text: 'Done.' }
    yield { type: 'turn.finished' }
  }
  plan.owner = [script]
  await send({ id, chatId: chat.id, accountId: idOf('Saya'), model: 'sonnet', text })
  await vi.waitFor(() => expect(chat.events.some((one) => one.turnId === id && isEnd(one))).toBe(true), PATIENTLY)
  return came
}

const accessOf = async ({ client, project }: Pick<World, 'client' | 'project'>) =>
  (await client().request('project.list', {})).find(({ id }) => id === project.id)?.access

test('what the owner asks for in their app is signed there, and nobody presses anything', async () => {
  const made = await world()
  const { client, project, plan, checks, log } = made
  const cards = await windowOf(client())
  const full: Wanted = (place, turn) => place.do(turn, 'project.access', { id: project.id, access: 'full' })

  plan.checks = [agreed('Give this project Full access')]
  const came = await wants(made, (params) => client().write(params), 'Give this project Full access please.', full)
  expect(came).toMatchObject({ because: { by: 'words', words: 'Give this project Full access please.' } })
  // It counts, which only a signature of an app of theirs makes it (`devices.ts`).
  expect(await accessOf(made)).toBe('full')
  expect(cards.map(({ method, asked }) => [method, asked?.words])).toEqual([
    ['project.access', 'Give this project Full access please.'],
  ])
  expect(await client().request('confirmation.list', {})).toEqual([])
  // The check saw their words and exactly this, and the log says for which words it was done and how it is taken back.
  expect(checks()).toHaveLength(1)
  expect(checks()[0]?.text).toContain('Give this project Full access please.')
  expect(checks()[0]?.text).toContain(project.id)
  const [line] = await log('forYou')
  expect(line?.text).toContain('You asked for it: “Give this project Full access please.”')
  expect(line?.text).toContain('Back: the same switch.')

  // A setting that says what agents may do goes the same way, and one that only says how the app looks needs no signature.
  plan.checks = [agreed('turn the review on')]
  const review: Wanted = (place, turn) => place.do(turn, 'settings.set', { review: true })
  await wants(made, (params) => client().write(params), 'Turn the review on.', review)
  expect(await client().request('settings.get', {})).toMatchObject({ review: true })
  expect(cards).toHaveLength(2)
  plan.checks = [agreed('Let the Mac sleep')]
  const awake: Wanted = (place, turn) => place.do(turn, 'settings.set', { keepAwake: false })
  await wants(made, (params) => client().write(params), 'Let the Mac sleep.', awake)
  expect(await client().request('settings.get', {})).toMatchObject({ keepAwake: false })
  expect(cards).toHaveLength(2)
})

test('a yes of the check counts only with words that they wrote, and "ok" is read with what it answers', async () => {
  const made = await world()
  const { client, project, plan, checks } = made
  await windowOf(client())
  const full: Wanted = (place, turn) => place.do(turn, 'project.access', { id: project.id, access: 'full' })
  const write = (params: Parameters<EngineClient['write']>[0]) => client().write(params)
  await made.tell('What would you do?', 'I would give this project Full access. Shall I?')

  // Words that nobody wrote, and none at all.
  for (const words of ['Give it Full access', '']) {
    plan.checks = [agreed(words)]
    expect(await wants(made, write, 'ok, do it', full)).toMatchObject({ may: { how: 'write' } })
  }
  expect(await accessOf(made)).toBe('guarded')
  plan.checks = [agreed('OK do it')]
  await wants(made, write, 'ok, do it', full)
  expect(await accessOf(made)).toBe('full')
  expect(checks()[0]?.text).toContain('I would give this project Full access. Shall I?')
})

test('words that no app of theirs signed ask for no power, whoever sends them', async () => {
  const made = await world()
  const { client, project, data, engine, checks } = made
  const cards = await windowOf(client())
  const full: Wanted = (place, turn) => place.do(turn, 'project.access', { id: project.id, access: 'full' })
  const text = 'Give this project Full access please.'
  const notDone = { may: { how: 'write' } }

  // What the app puts together itself, like the answers of a card, which have words of agents in them.
  expect(await wants(made, (params) => client().request('turn.start', params), text, full)).toMatchObject(notDone)
  // `vecdo` in a terminal, whose key lies among the files of Vecdo.
  const terminal = await connect(engine(), terminalSigner(data))
  expect(await wants(made, (params) => terminal.write(params), text, full)).toMatchObject(notDone)
  // A signature of their app over something else than what was written.
  const forged = async (params: Parameters<EngineClient['write']>[0]) => {
    const { id, chatId, text: words } = params
    return client().request('turn.start', {
      ...{ ...params, signed: await client().signFor('settings.set', { id, chatId, text: words }) },
    })
  }
  expect(await wants(made, forged, text, full)).toMatchObject(notDone)

  // Nothing was asked of an app or of the check, and nothing changed.
  expect(cards).toEqual([])
  expect(checks()).toEqual([])
  expect(await accessOf(made)).toBe('guarded')
})

test('another app of theirs asks with a card, and its no changes nothing', async () => {
  const made = await world()
  const { client, project, plan, log } = made
  const full: Wanted = (place, turn) => place.do(turn, 'project.access', { id: project.id, access: 'full' })
  // No window signs by itself here, like after the one in which they wrote was closed.
  await client().watchEngine((change) => {
    if (change.kind !== 'confirmations') return
    for (const { id } of change.confirmations) void client().request('confirmation.answer', { id, yes: false })
  })
  plan.checks = [agreed('Full access')]
  const came = await wants(made, (params) => client().write(params), 'Give this project Full access please.', full)
  expect(came).toBeInstanceOf(Error)
  expect(await accessOf(made)).toBe('guarded')
  expect((await log('notDone'))[0]?.text).toContain('It did not work')
})

test('what they wrote before still stands after a restart, by the words that they signed', async () => {
  const made = await world()
  const { client, plan, restart, checks } = made
  await wants(
    made,
    (params) => client().write(params),
    'Call the second login Work.',
    async () => null,
  )
  await restart()
  // For what needs no signature of an app, both messages are compared.
  const rename: Wanted = (place, turn) => place.do(turn, 'account.rename', { id: made.idOf('YEC'), label: 'Work' })
  plan.checks = [says('no', 'They want to look first.')]
  expect(await wants(made, (params) => client().request('turn.start', params), 'Go on.', rename)).toMatchObject({
    may: { how: 'write', why: expect.stringContaining('They want to look first.') },
  })
  expect(checks()[0]?.text).toContain('Call the second login Work.')
  expect(checks()[0]?.text).toContain('Go on.')
})

test('a repository that the bot clones opens no window for a sign-in, which is only for them', async () => {
  const made = await world()
  const clones = vi.spyOn(Workspaces.prototype, 'cloneProject').mockResolvedValue(made.project)
  onTestFinished(() => clones.mockRestore())
  const clone = { id: randomUUID(), url: 'https://shop.invalid/shop.git', path: '/tmp/shop' }
  made.plan.checks = [agreed('Clone https://shop.invalid/shop.git')]
  const cloned: Wanted = (place, turn) => place.do(turn, 'project.clone', clone)
  const came = await wants(made, (params) => made.client().write(params), `Clone ${clone.url} please.`, cloned)
  expect(came).toMatchObject({ because: { by: 'words' } })
  expect(clones.mock.lastCall?.[1]).toEqual({ userAsked: false })
  // The button of the app is pressed by somebody who is there.
  await made.client().request('project.clone', { ...clone, id: randomUUID() })
  expect(clones.mock.lastCall?.[1]).toEqual({ userAsked: true })
})
