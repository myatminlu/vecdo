import { PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { clock } from '../src/vecdo-bot-board.ts'
import { writeDatabase } from './helpers.ts'
import {
  another,
  BROKE,
  DAY,
  gate,
  HOUR,
  hands,
  isLeft,
  looks,
  MINUTE,
  PATIENTLY,
  saidOf,
  says,
  settled,
  setup,
  tool,
  waits,
} from './vecdo-bot-setup.ts'

// Everything at once, as the owner chose on 2026-12-24: every project with what begins there later, until a time or
// until they take it back. And what that must never become: more than they signed, longer than they said, something that
// comes back by itself, or a way around what they take back meanwhile.

test('everything is every task of every project, also what begins later, but never a chat of This computer', async () => {
  const world = await setup()
  const { task, has, woken, wakesOf, log, get, botInputs, tell } = world
  const { handEverything, led } = hands(world)
  const other = await another(world)
  const { projectId } = await get()
  await task('Mine', 'Hello')
  await task('Beside', 'Hello', { in: other.id })
  await task('Here', 'Hello', { in: projectId ?? '' })
  for (const name of ['Mine', 'Beside', 'Here']) await has(name, 'finished')
  expect([await led(), (await get()).everything]).toEqual([[], null])

  const handed = { at: expect.any(Number), until: null, kept: [] }
  expect(await handEverything(true)).toMatchObject({ everything: handed })
  // Asked again, like by a client whose connection broke, it is handed over once.
  expect(await handEverything(true, null)).toMatchObject({ everything: handed })
  await woken(1)
  expect((await log('handed')).map(({ text }) => text)).toEqual([
    'You handed over everything, and are not asked meanwhile.',
  ])
  expect(wakesOf()).toEqual([{ tasks: [], everything: true }])
  expect((await log('wake')).map(({ text }) => text)).toEqual(['Vecdo woke it: everything was handed over.'])
  const told = botInputs().at(-1)?.text
  expect(told).toContain('handed you everything at once, 2 tasks in 2 projects now, until they take it back.')
  expect(told).toContain('- The owner handed you everything, in every project until they take it back.')
  expect(await led()).toEqual(['Beside', 'Mine'])

  // In a project that came later, and split off by a task that it leads.
  const late = await another(world)
  const top = await task('Late', 'Hello', { in: late.id })
  await task('Split off', 'Hello', { in: projectId ?? '', leadChatId: top.id })
  await task('Here again', 'Hello', { in: projectId ?? '' })
  for (const name of ['Late', 'Split off', 'Here again']) await has(name, 'finished')
  expect(await led()).toEqual(['Beside', 'Late', 'Mine', 'Split off'])
  // What it leads already needs no card.
  expect(await tell('Lead it.', tool('ask_to_lead', { projects: [late.id], tasks: ['Mine'] }))).toMatch(
    /You lead ".+", "Mine" already\./,
  )
})

test('what the owner takes back meanwhile is theirs, and what they kept before counts again when it is over', async () => {
  const world = await setup({ answers: true })
  const { task, start, has, client, decided, log, get, tell } = world
  const { handEverything, handProject, hand, led } = hands(world)
  const other = await another(world)
  const before = await task('Kept before', 'Hello')
  await task('One', 'Hello')
  const two = await task('Two', 'Hello')
  const below = await task('Two of it', 'Hello', { leadChatId: two.id })
  await task('Far', 'Hello', { in: other.id })
  for (const name of ['Kept before', 'One', 'Two', 'Two of it', 'Far']) await has(name, 'finished')
  await handProject(true)
  await hand(before.workspaceId, false)
  expect(await led()).toEqual(['One', 'Two', 'Two of it'])

  await handEverything(true)
  expect(await led()).toEqual(['Far', 'Kept before', 'One', 'Two', 'Two of it'])
  expect(await hand(two.workspaceId, false)).toMatchObject({ handedAt: null, keptAt: expect.any(Number) })
  expect((await get()).everything).toMatchObject({ kept: [two.workspaceId] })
  expect(await led()).toEqual(['Far', 'Kept before', 'One'])
  // What it split off asks the owner at once, and the bot reaches neither of them.
  await start(below.id, 'ask Which? | A | B')
  expect((await decided('Which?', waits)).bot).toBeNull()
  expect(await tell('Go', tool('message_task', { task: 'Two', message: 'Go on' }))).toContain('You do not lead "Two"')
  // Another time says nothing new about it.
  await handEverything(true, Date.now() + DAY)
  expect(await led()).toEqual(['Far', 'Kept before', 'One'])

  // A whole project that was not handed over by itself, with what begins there later.
  expect(await handProject(false, null, other.id)).toMatchObject({ handedAt: null })
  await handProject(false, null, other.id)
  expect((await log('taken')).map(({ text }) => text)).toHaveLength(3)
  const later = await task('Far too', 'Hello', { in: other.id })
  await has('Far too', 'finished')
  expect(await led()).toEqual(['Kept before', 'One'])
  // Handed over by itself again, it is all of it, and so is the first project.
  await handProject(true, null, other.id)
  await hand(later.workspaceId, false)
  await handProject(true, Date.now() + HOUR, other.id)
  expect(await led()).toEqual(['Far', 'Kept before', 'One'])
  await client().request('decision.answer', { id: (await decided('Which?', waits)).id, answer: 'A' })
  await handProject(false)
  expect(await led()).toEqual(['Far'])
  await handProject(true)
  expect(await led()).toEqual(['Far', 'Kept before', 'One', 'Two', 'Two of it'])
})

test('all of it goes back at once, also what was handed over one by one, but not what the bot started', async () => {
  const world = await setup({ answers: true, gate: { sampled: () => true } })
  const { task, start, has, log, tell, decided, plan, project, client, get, asked } = world
  const { handEverything, handProject, hand, led, now } = hands(world)
  const other = await another(world)
  await tell('Go', tool('new_task', { project: project.name, name: 'Started', task: 'Hello' }))
  const [single, asks, waiting] = [await task('Single', 'Hello'), await task('Asks'), await task('Waits', null)]
  await task('Far', 'Hello', { in: other.id })
  for (const name of ['Started', 'Single', 'Far']) await has(name, 'finished')
  await hand(single.workspaceId, true, Date.now() + HOUR)
  await handProject(true, null, other.id)
  await handEverything(true, Date.now() + DAY)

  // Taken back while the independent check looks at what the bot answered, that answer counts no more.
  const [began, release] = [gate(), gate()]
  plan.answers.push([{ answer: PERMISSION.once }])
  plan.checks.push(async function* () {
    began.open()
    await release.opened
    yield { type: 'text.delta', text: says('yes') }
    yield { type: 'turn.finished' }
  })
  await client().request('settings.set', { askBefore: { push: true, publish: true, branch: true, backedUp: false } })
  await start(asks.id, 'run git push -u origin HEAD')
  await began.opened
  await start(waiting.id, 'ask Which? | A | B')
  await asked(2)
  expect(await led()).toEqual(['Asks', 'Far', 'Single', 'Started', 'Waits'])
  expect(await handEverything(false)).toMatchObject({ everything: null })
  release.open()
  expect((await decided('Which?', isLeft)).bot?.left).toContain('does not lead')
  expect((await decided('Push', isLeft)).bot?.left).toContain('does not lead the task any more')
  expect(await log('allow')).toEqual([])
  expect(await led()).toEqual(['Started'])
  expect([(await now())?.handedAt, (await get()).everything]).toEqual([null, null])
  // Once more, with nothing to take back.
  await handEverything(false)
  expect((await log('taken')).map(({ text }) => text)).toEqual(['You took everything back.'])
})

test('its chat says when the time is nearly over and when it is, and what was handed over by itself goes on', async () => {
  const world = await setup({ answers: true })
  const { task, start, has, clock: time, busy, decided, chat, log, tell, get } = world
  const { handEverything, hand, led } = hands(world)
  await tell('Hello', 'Hi')
  const [mine, single] = [await task('Mine', BROKE), await task('Single', BROKE)]
  for (const name of ['Mine', 'Single']) await has(name, 'failed')
  await hand(single.workspaceId, true)
  const until = Date.now() + DAY
  expect(await handEverything(true, until)).toMatchObject({ everything: { until, kept: [] } })
  time.ahead += 22 * HOUR
  await settled()
  expect(saidOf(chat.events)).toEqual([])
  time.ahead += HOUR + MINUTE
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(1), PATIENTLY)
  await settled()
  const all = { type: 'handed', projectIds: [], workspaceIds: [], everything: true }
  const nearly = (end: number) => ({
    ...{ ...all, did: 'soon' },
    text: `Everything that you handed over is yours again at ${clock(end)}, and asks you again then.`,
  })
  expect(saidOf(chat.events)).toEqual([nearly(until)])
  // It goes on for longer, as the same: since the first time, and it is said once more near the new end.
  const { at } = (await get()).everything ?? {}
  const next = until + DAY
  expect(await handEverything(true, next)).toMatchObject({ everything: { at, until: next } })
  time.ahead += DAY
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(2), PATIENTLY)
  expect(saidOf(chat.events)[1]).toEqual(nearly(next))

  const free = await busy()
  await start(mine.id, 'ask Which? | A | B')
  await decided('Which?', looks)
  time.ahead += HOUR
  expect((await decided('Which?', isLeft)).bot?.left).toContain('does not lead')
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(3), PATIENTLY)
  expect(saidOf(chat.events)[2]).toEqual({
    ...{ ...all, did: 'ended' },
    text: 'The time is over for which you handed everything to Vecdo Bot. All of it is yours again, and asks you again. It still leads 1 task that it started or that came one by one.',
  })
  expect([await led(), (await get()).everything]).toEqual([['Single'], null])
  expect([(await log('soon')).length, (await log('ended')).length]).toEqual([2, 1])
  await free()

  // For so little that it would be said at once, only the end is said. What ended by itself meanwhile is still the bot's.
  await hand(single.workspaceId, true, Date.now() + 10 * MINUTE)
  await handEverything(true, Date.now() + HOUR)
  time.ahead += 20 * MINUTE
  await settled()
  expect([await led(), saidOf(chat.events).length]).toEqual([['Mine', 'Single'], 3])
  time.ahead += HOUR
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(4), PATIENTLY)
  expect(await led()).toEqual([])
})

test('its chat says every seven days that everything is still handed over, in one line for all of it', async () => {
  const world = await setup()
  const { tell, clock: time, chat, task, has } = world
  const { handEverything, handProject } = hands(world)
  await tell('Hello', 'Hi')
  await task('Mine', 'Hello')
  await has('Mine', 'finished')
  await handProject(true)
  await handEverything(true)
  time.ahead += 7 * DAY + MINUTE
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(1), PATIENTLY)
  await settled()
  expect(saidOf(chat.events)).toEqual([
    {
      ...{ type: 'handed', did: 'week', projectIds: [], workspaceIds: [], everything: true },
      text: expect.stringMatching(
        /^Vecdo Bot still leads everything for you, until you take it back: since .+, with 1 task in 1 project now, and none of them asks you\.$/,
      ),
    },
  ])
})

test('turning the bot off ends it for good, and it never comes back by itself', async () => {
  const world = await setup()
  const { task, has, client, get, turnOn, log, restart, data } = world
  const { handEverything, handProject, led } = hands(world)
  await task('Mine', 'Hello')
  await has('Mine', 'finished')
  await handEverything(true)
  const { projectId, workspaceId, chatId } = await get()
  const places = { projectId: projectId ?? '', workspaceId: workspaceId ?? '', chatId: chatId ?? '' }
  // Only the engine began anew: it goes on.
  await restart()
  expect([await led(), (await get()).everything]).toMatchObject([['Mine'], { until: null }])
  await client().request('bot.switch', { on: false, ...places })
  expect((await log('off')).map(({ text }) => text)).toEqual(['You turned it off, and took everything back with that.'])
  await expect(handEverything(true)).rejects.toThrow('Vecdo Bot is off')
  await turnOn()
  expect([await led(), (await get()).everything]).toEqual([[], null])
  // Nor when something writes the row again: its signature is gone.
  const write = (everything: object | null) =>
    restart(() =>
      writeDatabase(data, (db) => {
        const { changes } = db
          .prepare(
            "update setting set value = json_set(value, '$.everything', json(?)) where json_extract(value, '$.chatId') is not null",
          )
          .run(JSON.stringify(everything))
        expect(changes).toBe(1)
      }),
    )
  await write({ at: 1, until: null, kept: [] })
  expect([await led(), (await get()).everything]).toEqual([[], null])

  // A signature counts for exactly its time, and one for a project never for everything.
  const until = Date.now() + HOUR
  await handProject(true, until)
  await write({ at: 1, until, kept: [] })
  expect((await get()).everything).toBeNull()
  await handEverything(true, until)
  expect((await get()).everything).toMatchObject({ until })
  for (const other of [until + DAY, null]) {
    await write({ at: 1, until: other, kept: [] })
    expect((await get()).everything).toBeNull()
  }
})

test('at most seven days and never a time that is over, and what was refused changes nothing', async () => {
  const world = await setup()
  const { get, task, has } = world
  const { handEverything, led } = hands(world)
  await task('Mine', 'Hello')
  await has('Mine', 'finished')
  const start = Date.now()
  for (const until of [start - 1, 0, -DAY]) {
    await expect(handEverything(true, until)).rejects.toThrow('That time is over already')
  }
  await expect(handEverything(true, start + 8 * DAY)).rejects.toThrow('At most seven days')
  expect([await led(), (await get()).everything]).toEqual([[], null])
  await handEverything(true, start + HOUR)
  await expect(handEverything(true, start + 8 * DAY)).rejects.toThrow('At most seven days')
  expect((await get()).everything).toMatchObject({ until: start + HOUR, kept: [] })
  expect(await led()).toEqual(['Mine'])
})
