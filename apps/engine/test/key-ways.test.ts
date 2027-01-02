import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ChatEvent, CONTINUE, PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { withoutBudget } from './helpers.ts'
import { afterTurns, DAY, does, PATIENTLY, type Script, settled, setup, spends, tool } from './vecdo-bot-setup.ts'

// A task with an API key that has a budget for a month is never asked for money, in every way in which it starts or goes
// on, as the owner decided on 2026-12-28: with full permission and without it. What its budget ends waits for the user, and
// nothing of it is lost. How far a budget goes, also with many at once, is in key-budget.test.ts and keys.test.ts.

const MODES = [{ fullPermission: true }, { fullPermission: false }]

/** The world of the bot with an API key that has this budget, and tasks that work with it. */
async function withKey({ fullPermission = true, budget = 100 } = {}) {
  const world = await setup({ settings: { fullPermission, wakeLeads: true } })
  const { client, eventsOf, chats, log: _, ...rest } = world
  const key = await world.key('Key', budget)
  const say = (chatId: string, text: string) =>
    client().request('turn.start', { id: randomUUID(), chatId, accountId: key, model: 'sonnet', text })
  /** Every question that was ever asked about money. */
  const asksForMoney = async () =>
    (await client().request('decision.list', {})).filter(({ category }) => category === 'spend')
  const account = async () => {
    const found = (await client().request('account.list', {})).find(({ id }) => id === key)
    if (!found) throw new Error('No key')
    return found
  }
  const eventOf = async (chatId: string) => (await eventsOf(chatId)).map(({ event }) => event)
  const startsOf = async (chatId: string) => (await eventOf(chatId)).filter((event) => event.type === 'turn.started')
  const noticesOf = async (chatId: string) =>
    (await eventOf(chatId)).flatMap((event) => (event.type === 'notice' ? [event.text] : []))
  return { ...rest, world, client, eventsOf, chats, key, say, asksForMoney, account, startsOf, noticesOf }
}

const costs = ({ event }: ChatEvent) => event.type === 'cost'
/** Costs something, and then works until it is stopped. */
const costsAndWorks: Script = async function* (_, stopped) {
  yield { type: 'cost', usd: 0.2 }
  await stopped
}

test.each(MODES)(
  'messages, a turn far past $5, one after an error and a review ask nothing about money, full permission: $fullPermission',
  async ({ fullPermission }) => {
    const { world, plan, task, client, key, say, eventsOf, asksForMoney, account, inputs } = await withKey({
      fullPermission,
    })
    const one = await task('One')
    plan.tasks.set('First', spends(0.5))
    plan.tasks.set('Much', spends(1.5, 6))
    let tries = 0
    plan.tasks.set('Try', async function* () {
      yield { type: 'cost', usd: 3 }
      if (tries++ < 2) return yield { type: 'turn.failed', reason: 'network', message: 'fetch failed' }
      yield { type: 'text.delta', text: 'Tried.' }
      yield { type: 'turn.finished' }
    })
    await say(one.id, 'First')
    await afterTurns(world, one.id, 1)
    await say(one.id, 'Much')
    await afterTurns(world, one.id, 2)
    await say(one.id, 'Try')
    await afterTurns(world, one.id, 3)
    expect(tries).toBe(3)

    // The agent of the task reviews its own work, with its key.
    await client().request('settings.set', { review: true })
    plan.tasks.set('Change', async function* (input) {
      writeFileSync(join(input.cwd, 'a.txt'), 'x')
      yield { type: 'cost', usd: 0.5 }
      yield { type: 'text.delta', text: 'Changed.' }
      yield { type: 'turn.finished' }
    })
    plan.tasks.set('', async function* () {
      yield { type: 'cost', usd: 6 }
      yield { type: 'text.delta', text: 'VERDICT: OK' }
      yield { type: 'turn.finished' }
    })
    await say(one.id, 'Change')
    await afterTurns(world, one.id, 4)
    expect(inputs.filter(({ readOnly, account: { id } }) => readOnly && id === key)).toHaveLength(1)

    const events = await eventsOf(one.id)
    expect(events.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(4)
    expect(await asksForMoney()).toEqual([])
    expect((await account()).spent).toBeCloseTo(0.5 + 9 + 9 + 6.5)
    // Once in the log, and not for each step.
    expect(
      events.flatMap(({ event }) => (event.type === 'passed' && event.category === 'spend' ? [event] : [])),
    ).toEqual([expect.objectContaining({ by: 'budget', title: 'Work with the API key "Key"?' })])
  },
)

test.each(MODES)(
  'tasks that an agent splits off work with its key, and wake their main chat with it, full permission: $fullPermission',
  async ({ fullPermission }) => {
    const { plan, task, has, key, say, asksForMoney, answer, startsOf, project } = await withKey({ fullPermission })
    plan.tasks.set('Split', does(tool('new_task', { project: project.name, name: 'Part', task: 'First part' })))
    plan.tasks.set('First', spends(6))
    const lead = await task('Lead')
    await say(lead.id, 'Split')
    // What an agent starts is asked as with a login, and never how much it may spend.
    if (!fullPermission) await answer(PERMISSION.once)
    const part = await has('Part', 'finished')
    expect(part.lastTurn.accountId).toBe(key)
    await vi.waitFor(async () => expect(await startsOf(lead.id)).toHaveLength(2), PATIENTLY)
    expect((await startsOf(lead.id)).at(-1)).toMatchObject({
      woke: { tasks: [{ name: 'Part', kind: 'task.finished' }] },
    })
    expect((await has('Lead', 'finished')).lastTurn.accountId).toBe(key)
    expect(await asksForMoney()).toEqual([])
  },
)

test.each(MODES)(
  'after Resume all, after the engine ended in the middle and at a follow-up it goes on with its key, full permission: $fullPermission',
  async ({ fullPermission }) => {
    const { plan, task, has, client, key, say, eventsOf, asksForMoney, startsOf, restart, clock, world } =
      await withKey({
        fullPermission,
      })
    plan.tasks.set('Long', costsAndWorks)
    const one = await task('One')
    const paid = async (times: number) =>
      vi.waitFor(async () => expect((await eventsOf(one.id)).filter(costs)).toHaveLength(times), PATIENTLY)
    await say(one.id, 'Long')
    await paid(1)
    await client().request('pause.start', { id: randomUUID(), chatIds: null })
    await has('One', 'paused')
    expect(await client().request('pause.resume', { id: randomUUID(), chatIds: null })).toMatchObject({
      ...{ resumed: [one.id], keys: [], failed: [] },
    })
    await vi.waitFor(async () => expect(await startsOf(one.id)).toHaveLength(2), PATIENTLY)
    expect((await has('One', 'finished')).lastTurn).toMatchObject({ accountId: key, text: CONTINUE })

    await say(one.id, 'Long')
    await paid(2)
    await restart()
    await vi.waitFor(async () => expect(await startsOf(one.id)).toHaveLength(4), PATIENTLY)
    expect((await has('One', 'finished')).lastTurn).toMatchObject({ accountId: key, text: CONTINUE })

    const at = new Date(Date.now() + 2 * DAY)
    const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    await say(one.id, tool('follow_up', { when: local, title: 'Look again', task: 'Look at the logs', changes: false }))
    expect(await afterTurns(world, one.id, 5)).toContain('Vecdo starts it here by itself then')
    clock.ahead += 2 * DAY + 60_000
    await vi.waitFor(async () => expect(await startsOf(one.id)).toHaveLength(6), PATIENTLY)
    expect((await has('One', 'finished')).lastTurn).toMatchObject({ accountId: key, text: 'Look at the logs' })
    expect(await asksForMoney()).toEqual([])
  },
)

test.each(MODES)(
  'what its budget ended goes on by nothing but the user, also not in the next month, full permission: $fullPermission',
  async ({ fullPermission }) => {
    const { plan, task, has, client, key, say, asksForMoney, account, startsOf, restart, clock, get } = await withKey({
      ...{ fullPermission, budget: 5 },
    })
    const steps = vi.fn()
    plan.tasks.set('Spend', async function* (input, stopped) {
      for await (const event of spends(2, 10)(input, stopped)) {
        if (event.type === 'cost') steps()
        yield event
      }
    })
    const one = await task('One')
    await say(one.id, 'Spend')
    const { lastTurn } = await has('One', 'failed')
    // Its third step could have passed the budget, so that never began.
    expect(steps).toHaveBeenCalledTimes(2)
    expect(lastTurn.failure).toEqual({
      reason: 'limit',
      message:
        'The budget of "Key" for this month is used up: $4 of $5 is spent, and one more step could cost more than the rest',
    })
    expect(await account()).toMatchObject({ spent: 4, budgetTold: { part: 100, budget: 5 } })
    // It asks for nothing, and stands on no list: the budget was their answer.
    expect(await asksForMoney()).toEqual([])
    expect((await get()).board.aside ?? []).toEqual([])

    await restart()
    await client().request('pause.start', { id: randomUUID(), chatIds: null })
    await client().request('pause.resume', { id: randomUUID(), chatIds: null })
    await settled()
    expect(await startsOf(one.id)).toHaveLength(1)
    clock.ahead += 32 * DAY
    await settled()
    expect(await account()).toMatchObject({ spent: 0, budgetTold: null })
    expect(await startsOf(one.id)).toHaveLength(1)
    // The user lets it go on, and it has the whole budget of this month.
    await say(one.id, CONTINUE)
    expect((await has('One', 'finished')).lastTurn).toMatchObject({ accountId: key })
    expect(await asksForMoney()).toEqual([])
  },
)

test('a task that was cut off says why it does not go on with a key whose budget is used up, or that has none', async () => {
  const { plan, task, client, key, say, eventsOf, startsOf, noticesOf, restart, data, chatNamed } = await withKey()
  plan.tasks.set('Long', costsAndWorks)
  const one = await task('One')
  await say(one.id, 'Long')
  await vi.waitFor(async () => expect((await eventsOf(one.id)).some(costs)).toBe(true), PATIENTLY)
  // The user lowers the budget below what is spent already, and the engine ends before the next step of the agent.
  await client().request('account.change', { id: key, budget: 0.1 })
  await restart()
  await settled()
  expect(await noticesOf(one.id)).toEqual([
    'The task was cut off, and it does not go on by itself, because the budget of "Key" for this month is used up. Set a higher one in Settings › Accounts or choose another account, then press Continue.',
  ])
  expect((await chatNamed('One'))?.status).toBe('interrupted')
  expect(await startsOf(one.id)).toHaveLength(1)
  // Said once, also when the engine starts again.
  await restart(() => withoutBudget(data))
  await settled()
  expect(await noticesOf(one.id)).toHaveLength(1)

  const two = await task('Two')
  await client().request('account.change', { id: key, budget: 50 })
  await say(two.id, 'Long')
  await vi.waitFor(async () => expect((await eventsOf(two.id)).some(costs)).toBe(true), PATIENTLY)
  await restart(() => withoutBudget(data))
  await settled()
  expect(await noticesOf(two.id)).toEqual([
    expect.stringContaining(
      'does not go on by itself, because "Key" is an API key without a budget for a month. Set one in Settings › Accounts',
    ),
  ])
  expect(await startsOf(two.id)).toHaveLength(1)
})

test('nothing begins by itself with a key without a budget: no wake-up, and a follow-up only with a login', async () => {
  const {
    plan,
    task,
    has,
    key,
    say,
    startsOf,
    restart,
    data,
    project,
    decisions,
    asked,
    answer,
    clock,
    inputs,
    nameOf,
  } = await withKey({ fullPermission: false })
  await restart(() => withoutBudget(data))
  /** What is asked next, which the user answers so. */
  const asks = async (said: string) => {
    const [first] = await asked()
    await answer(said)
    return first?.title
  }
  plan.tasks.set('Split', does(tool('new_task', { project: project.name, name: 'Part', task: 'First part' })))
  const lead = await task('Lead')
  await say(lead.id, 'Split')
  // It asks how much the task may spend, as before, and then as any agent whether it may start the other one.
  const spend = 'Use the API key "Key" for this task, up to $5?'
  expect(await asks('$2')).toBe(spend)
  expect(await asks(PERMISSION.once)).toContain('Start a new task with Key')
  // The other one works with the same key, so it asks for itself: a yes for one task is none for another.
  expect(await asks('$1')).toBe(spend)
  await has('Part', 'finished')
  await has('Lead', 'finished')
  await settled()
  expect(await startsOf(lead.id)).toHaveLength(1)

  const at = new Date(Date.now() + 2 * DAY)
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  await say(lead.id, tool('follow_up', { when: local, title: 'Look again', task: 'Look at the logs', changes: false }))
  await vi.waitFor(async () => expect(await startsOf(lead.id)).toHaveLength(2), PATIENTLY)
  await has('Lead', 'finished')
  const before = inputs.length
  clock.ahead += 2 * DAY + 60_000
  await vi.waitFor(async () => expect(await startsOf(lead.id)).toHaveLength(3), PATIENTLY)
  const { lastTurn } = await has('Lead', 'finished')
  expect(lastTurn.text).toBe('Look at the logs')
  expect(['Saya', 'YEC']).toContain(nameOf(lastTurn.accountId))
  expect(inputs.slice(before).every(({ account: { id } }) => id !== key)).toBe(true)
  expect(await decisions()).toEqual([])
})

test('many tasks that an agent splits off never pass the budget together, and their main chat hears of them once there is more', async () => {
  const { plan, task, has, client, key, say, asksForMoney, account, startsOf, project } = await withKey({ budget: 10 })
  const parts = ['Part A', 'Part B', 'Part C']
  plan.tasks.set(
    'Split',
    does(tool('new_tasks', { project: project.name, tasks: parts.map((name) => ({ name, task: `Spend ${name}` })) })),
  )
  plan.tasks.set('Spend', spends(1, 30))
  // One that waited while what is left was held for the others goes on with these words.
  plan.tasks.set('You were cut off', spends(1, 30))
  const lead = await task('Lead')
  await say(lead.id, 'Split')
  for (const name of parts) expect((await has(name, 'failed')).lastTurn).toMatchObject({ accountId: key })
  const { spent, budgetTold } = await account()
  expect(spent).toBeLessThanOrEqual(10)
  expect(spent).toBeGreaterThanOrEqual(8)
  expect(budgetTold).toMatchObject({ part: 100 })
  expect(await asksForMoney()).toEqual([])
  // The main chat works with the same key: it is not woken while nothing is left, and what happened is not forgotten.
  await settled()
  expect(await startsOf(lead.id)).toHaveLength(1)
  await client().request('account.change', { id: key, budget: 40 })
  await vi.waitFor(async () => expect(await startsOf(lead.id)).toHaveLength(2), PATIENTLY)
  const [, woke] = await startsOf(lead.id)
  expect(woke?.type === 'turn.started' && woke.woke?.tasks.map(({ name }) => name).toSorted()).toEqual(parts)
  expect((await has('Lead', 'finished')).lastTurn).toMatchObject({ accountId: key })
})

test.each([{ since: false }, { since: true }])(
  'a long conversation from a login begins with a key only where its budget has room for it, another agent worked there since: $since',
  async ({ since }) => {
    const { world, plan, task, client, key, say, eventsOf, account, inputs, idOf, login } = await withKey({ budget: 3 })
    const [one, two] = [await task('One'), await task('Two')]
    /** An agent whose conversation has this name and this length. */
    const talks = (nativeSessionId: string, usedTokens: number): Script =>
      async function* () {
        yield { type: 'session.started', nativeSessionId }
        yield { type: 'context.updated', usedTokens, windowTokens: 1_000_000 }
        yield { type: 'turn.finished' }
      }
    plan.tasks.set('Read', talks('long', 200_000))
    plan.tasks.set('Look', talks('short', 20_000))
    plan.tasks.set('Small', spends(0.5))
    let turns = 0
    const ended = () => afterTurns(world, one.id, ++turns)
    const writes = async (accountId: string, text: string) => {
      const { info } = (await client().request('account.list', {})).find(({ id }) => id === accountId) ?? {}
      const model = info?.models[0]?.id ?? ''
      await client().request('turn.start', { id: randomUUID(), chatId: one.id, accountId, model, text })
      await ended()
    }
    await writes(idOf('Saya'), 'Read')
    // One of another family has a short conversation of its own there, which says nothing of the long one.
    if (since) await writes(await login('ChatGPT', 'codex'), 'Look')
    await say(two.id, 'Small')
    await afterTurns(world, two.id, 1)
    const runs = () => inputs.filter((input) => input.account.id === key).length
    await say(one.id, 'Go on')
    await ended()
    const failed = (await eventsOf(one.id)).findLast(({ event }) => event.type === 'turn.failed')?.event
    expect(failed).toMatchObject({ reason: 'limit', message: expect.stringContaining('This conversation is so long') })
    expect(runs()).toBe(1)
    // Others still go on with the key, so nobody hears that its budget is used up.
    expect((await account()).budgetTold ?? null).toBeNull()
    await say(two.id, 'Small')
    await afterTurns(world, two.id, 2)
    expect(runs()).toBe(2)
    // With room for all of it, it goes on with the same conversation.
    await client().request('account.change', { id: key, budget: 10 })
    await say(one.id, 'Go on')
    await ended()
    expect(inputs.at(-1)).toMatchObject({ account: { id: key }, session: { id: 'long' } })
  },
)
