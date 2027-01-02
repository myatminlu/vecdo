import { randomUUID } from 'node:crypto'
import type { Chat, WorksWith } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { connect } from './helpers.ts'
import { atLimit, gate, PATIENTLY, type Script, settled, setup, works } from './vecdo-bot-setup.ts'

// The user chose tasks in the app and gives all of them another account, model or effort with one request
// (`chat.switchMany`, switching.ts). It starts nothing, changes nothing that is otherwise by now than they saw, and is
// taken back by the same request the other way round.

type World = Awaited<ReturnType<typeof world>>

async function world() {
  const made = await setup({ goOnRetryMs: 50 })
  const { client, idOf, chatNamed, plan, task, has, eventsOf, working } = made
  const now = async (name: string): Promise<Chat> => {
    const chat = await chatNamed(name)
    if (!chat) throw new Error(`No ${name}`)
    return chat
  }
  /** What the app shows in the composer of a task: what is chosen there, else what worked there last. */
  const goesOn = async (name: string): Promise<WorksWith> => {
    const { next, lastTurn } = await now(name)
    const { accountId, model, effort } = next ?? lastTurn ?? { accountId: '', model: '', effort: null }
    return { accountId, model, effort: effort ?? null }
  }
  const switchThem = async (names: readonly string[], to: Partial<WorksWith>) => {
    const chats = await Promise.all(
      names.map(async (name) => {
        const from = await goesOn(name)
        return { chatId: (await now(name)).id, from, to: { ...from, ...to } }
      }),
    )
    const said = await client().request('chat.switchMany', { chats })
    // As Undo of the app does it.
    const back = () =>
      client().request('chat.switchMany', {
        chats: chats.map(({ from, to, ...one }) => ({ ...one, from: to, to: from })),
      })
    return { ...said, back }
  }
  const rests = async (name: string, account = 'Saya') => {
    const one = await task(name, 'Hello', { account })
    await has(name, 'finished')
    return one
  }
  /** The agent that begins this task does this, and whoever goes on with it works until it is stopped. */
  const begins = (name: string, script: Script) => {
    let first = true
    plan.tasks.set(name, (input, stopped) => {
      // It is told to go on, and not the name of the task again: that it works on in its folder says that it is this one.
      working.add(input.cwd)
      const which = first ? script : works
      first = false
      return which(input, stopped)
    })
  }
  /** A task whose agent runs a command until `end` is called, and then works on. */
  const runs = async (name: string) => {
    const command = gate()
    const script: Script = async function* (_, stopped) {
      yield { type: 'tool.started', id: 'build', kind: 'command', title: 'pnpm build' }
      await Promise.race([command.opened, stopped])
      yield { type: 'tool.finished', id: 'build', ok: true }
      await stopped
    }
    begins(name, script)
    const one = await task(name, `${name} now`)
    const types = async () => (await eventsOf(one.id)).map(({ event }) => event.type)
    await vi.waitFor(async () => expect(await types()).toContain('tool.started'), PATIENTLY)
    return { ...one, end: command.open }
  }
  const lastUsed = async () => (await client().request('settings.get', {})).lastUsed
  const SAYA = { accountId: idOf('Saya'), model: 'sonnet', effort: null }
  return { ...made, now, goesOn, switchThem, rests, begins, runs, lastUsed, SAYA }
}
const turnsIn = async ({ eventsOf }: World, id: string) =>
  (await eventsOf(id)).filter(({ event }) => event.type === 'turn.started').length

test('tasks that rest take it with what they do next, one that works after its step, and nothing starts', async () => {
  const made = await world()
  const { client, idOf, login, rests, begins, runs, task, has, now, goesOn, switchThem, eventsOf, lastUsed } = made
  const { plan, SAYA } = made
  const team = await login('Team')
  begins('Limited', atLimit)
  plan.used.set('YEC', 100)
  await client().request('account.check', { id: idOf('YEC') })
  const [resting, working, limited, paused] = [
    await rests('Resting'),
    await runs('Working'),
    await task('Limited', 'Limited now', { account: 'YEC' }),
    await rests('Paused'),
  ]
  await vi.waitFor(async () => {
    expect((await eventsOf(limited.id)).map(({ event }) => event.type)).toContain('turn.waits')
  }, PATIENTLY)
  await client().request('pause.start', { id: randomUUID(), chatIds: [paused.id] })
  const before = await lastUsed()

  const all = ['Resting', 'Working', 'Limited', 'Paused']
  const to = { accountId: team, model: 'opus', effort: 'high' as const }
  const said = await switchThem(all, to)
  expect(said).toMatchObject({
    switched: [
      { chatId: resting.id, when: 'next' },
      { chatId: working.id, when: 'step' },
      { chatId: limited.id, when: 'soon' },
      { chatId: paused.id, when: 'next' },
    ],
    same: [],
    left: [],
  })
  // What that means for the account that they came to.
  expect(said.warning).toContain('With this, 2 tasks work on Team (Claude): 80% is left there')
  for (const name of all) expect(await goesOn(name)).toEqual(to)

  // The command of the one that works ends first.
  await settled()
  expect((await now('Working')).lastTurn).toMatchObject(SAYA)
  working.end()
  await vi.waitFor(async () => {
    expect((await now('Working')).lastTurn).toMatchObject({ ...to, status: 'running' })
    expect((await now('Limited')).lastTurn).toMatchObject({ ...to, status: 'running' })
  }, PATIENTLY)
  expect(await turnsIn(made, working.id)).toBe(1)
  // Those that rest go on resting.
  await has('Resting', 'finished')
  expect([await turnsIn(made, resting.id), await turnsIn(made, paused.id)]).toEqual([1, 1])
  // It says nothing of what new tasks start with.
  expect(await lastUsed()).toEqual(before)

  // Repeated, nobody switches twice.
  const again = await switchThem(all, to)
  expect(again).toMatchObject({ switched: [], left: [], warning: null })
  expect(again.same).toHaveLength(4)

  // And back, each to what it had.
  expect((await said.back()).left).toEqual([])
  for (const name of ['Resting', 'Paused']) {
    expect(await goesOn(name)).toEqual(SAYA)
    expect((await now(name)).next).toBeUndefined()
  }
  await vi.waitFor(async () => expect((await now('Working')).lastTurn).toMatchObject(SAYA), PATIENTLY)
})

test('one that cannot have it stays with why, and the others go on with it all the same', async () => {
  const made = await world()
  const { client, idOf, rests, task, goesOn, now, switchThem, chat, SAYA } = made
  const names = ['Good', 'Archived', 'Deleted', 'Changed'] as const
  const [good, archived, deleted, changed] = await Promise.all(names.map((name) => rests(name)))
  const fresh = await task('New')
  if (!good || !archived || !deleted || !changed) throw new Error('Not made')
  await client().request('workspace.archive', { id: archived.workspaceId })
  await client().request('workspace.delete', { id: deleted.workspaceId })
  // In another window they gave this one something else a moment ago.
  await switchThem(['Changed'], { effort: 'low' })

  const to = { ...SAYA, effort: 'high' as const }
  const one = (chatId: string, given: Partial<WorksWith> = {}) => ({ chatId, from: SAYA, to: { ...to, ...given } })
  const ask = (...chats: ReturnType<typeof one>[]) => client().request('chat.switchMany', { chats })
  const said = await ask(...[good, archived, deleted, changed, fresh, chat].map(({ id }) => one(id)))
  expect(said).toEqual({
    switched: [{ chatId: good.id, when: 'next' }],
    same: [],
    left: [
      { chatId: archived.id, why: 'It is archived. Restore it first.' },
      { chatId: deleted.id, why: 'It was deleted meanwhile.' },
      { chatId: changed.id, why: 'It was given something else meanwhile.' },
      { chatId: fresh.id, why: 'It has not worked yet. Choose it with its first message.' },
      {
        chatId: chat.id,
        why: 'This is the chat of Vecdo Bot. Its account is chosen in its own chat or in Settings › Vecdo Bot.',
      },
    ],
    warning: null,
  })
  expect(await goesOn('Changed')).toEqual({ ...SAYA, effort: 'low' })
  expect((await now('New')).next).toBeUndefined()

  // Never a model or an effort that the account does not have, whatever a window that is a while old offers.
  const { id } = await rests('Other')
  const why = async (given: Partial<WorksWith>) => (await ask(one(id, given))).left[0]?.why
  expect(await why({ model: 'gpt-9' })).toBe('Saya (Claude) does not have the model gpt-9.')
  expect(await why({ effort: 'xhigh' })).toBe('Sonnet 5.5 has no effort Extra high.')
  // Nor an account with which nobody can work now. One that they paused they may choose by hand.
  const yec = idOf('YEC')
  await client().request('account.pause', { id: yec, pause: { from: Date.now(), until: null } })
  expect((await ask(one(id, { accountId: yec }))).switched).toHaveLength(1)
  const { id: last } = await rests('Last')
  await client().request('account.remove', { id: yec })
  expect((await ask(one(last, { accountId: yec }))).left).toEqual([{ chatId: last, why: 'That account was removed.' }])
})

test('an API key that they chose for tasks is theirs to spend, and what is left of its budget is said', async () => {
  const { key, runs, switchThem, now, goesOn, plan } = await world()
  plan.used.set('Key', null)
  const paid = await key('Key', 25)
  const working = await runs('Working')
  const said = await switchThem(['Working'], { accountId: paid })
  expect(said.warning).toContain('on Key (Claude): $25 of $25 is left there of its budget for this month')
  working.end()
  await vi.waitFor(async () => expect((await now('Working')).lastTurn).toMatchObject({ accountId: paid }), PATIENTLY)
  expect((await goesOn('Working')).accountId).toBe(paid)
})

test('asked once more over the next connection it says again what it switched, and that is taken back', async () => {
  const { client, engine, rests, now, goesOn, SAYA } = await world()
  const { id } = await rests('Resting')
  const to = { ...SAYA, effort: 'high' as const }
  const once = randomUUID()
  const chats = [{ chatId: id, from: SAYA, to }]
  const said = await client().request('chat.switchMany', { chats }, { once })
  expect(said).toMatchObject({ switched: [{ chatId: id, when: 'next' }], same: [] })
  // The app did not hear that, because its connection ended.
  const next = await connect(engine())
  expect(await next.request('chat.switchMany', { chats }, { once })).toEqual(said)
  expect(await goesOn('Resting')).toEqual(to)
  // The same words as another request find nothing to do.
  expect(await next.request('chat.switchMany', { chats })).toMatchObject({ switched: [], same: [id] })
  await next.request('chat.switchMany', { chats: [{ chatId: id, from: to, to: SAYA }] }, { once: randomUUID() })
  expect((await now('Resting')).next).toBeUndefined()
})

test('a client with the key of the engine alone switches nothing', async () => {
  const { engine, rests, now, SAYA } = await world()
  const { id } = await rests('Resting')
  const reads = await connect(engine(), null)
  const chats = [{ chatId: id, from: SAYA, to: { ...SAYA, effort: 'high' as const } }]
  await expect(reads.request('chat.switchMany', { chats })).rejects.toThrow()
  await expect(reads.request('workspace.deleteMany', { tasks: [] as never })).rejects.toThrow()
  expect((await now('Resting')).next).toBeUndefined()
})
