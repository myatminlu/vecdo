import { randomUUID } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { DAY, PATIENTLY, type Script, setup, type World, works } from './vecdo-bot-setup.ts'

// What "Resume all" and "Resume the bot" say of every task that does not work after them (2026-12-26): a task that is
// left out without a word looks like a button that does nothing.

const pauseAll = ({ client }: World) => client().request('pause.start', { id: randomUUID(), chatIds: null })
const resumeAll = ({ client }: World) => client().request('pause.resume', { id: randomUUID(), chatIds: null })
const stopBot = ({ client }: World) => client().request('bot.stop', { id: randomUUID() })
const resumeBot = ({ client }: World) => client().request('bot.resume', { id: randomUUID() })

test('Resume all says what each task still waits for, and why the others do not go on', async () => {
  const world = await setup({ settings: { goOnAtReset: true, autoSwitch: false } })
  const { client, plan, task, led, has, login, idOf, working, start } = world
  await login('Third')
  for (const name of ['Free', 'Limited', 'Away', 'Led']) plan.tasks.set(name, works)
  const tasks = {
    free: await task('Free', 'Free'),
    limited: await task('Limited', 'Limited', { account: 'Third' }),
    away: await task('Away', 'Away', { account: 'YEC' }),
    led: await led('Led', 'Led'),
    asks: await task('Asks'),
  }
  await start(tasks.asks.id, 'ask Which one? | Red | Blue')
  await has('Asks', 'waiting')
  await vi.waitFor(() => expect(working.size).toBe(4), PATIENTLY)

  await stopBot(world)
  await pauseAll(world)
  for (const name of ['Free', 'Limited', 'Away', 'Led', 'Asks']) await has(name, 'paused')
  // Meanwhile one login is used up, and another is paused until tomorrow.
  plan.used.set('Third', 100)
  await client().request('account.check', { id: idOf('Third') })
  const until = Date.now() + DAY
  await client().request('account.pause', { id: idOf('YEC'), pause: { from: Date.now(), until } })

  const resumed = await resumeAll(world)
  expect(resumed.resumed.toSorted()).toEqual([tasks.free.id, tasks.limited.id, tasks.asks.id].toSorted())
  const about = (id: string, title: string, reason: string, why: string | RegExp) => ({
    ...{ chatId: id, title, reason },
    why: typeof why === 'string' ? expect.stringContaining(why) : expect.stringMatching(why),
  })
  expect(resumed.waits).toHaveLength(2)
  expect(resumed.waits).toEqual(
    expect.arrayContaining([
      { ...about(tasks.limited.id, 'Limited', 'limit', 'Third is at its limit'), until: plan.resetsAt },
      about(tasks.asks.id, 'Asks', 'card', 'your answer'),
    ]),
  )
  expect(resumed.failed).toHaveLength(2)
  expect(resumed.failed).toEqual(
    expect.arrayContaining([
      { ...about(tasks.away.id, 'Away', 'login', /^YEC is paused, and going on with another account is off/), until },
      about(tasks.led.id, 'Led', 'bot', 'It goes on with "Resume the bot".'),
    ]),
  )
  expect(resumed.pause.all).toBeNull()
  for (const name of ['Away', 'Led']) expect((await has(name, 'paused')).status).toBe('paused')
  // The bot stays as the owner stopped it: "Resume all" is not its button, and that one brings its task back.
  expect((await world.get()).stopped).toMatchObject({ by: 'user' })
  expect((await resumeBot(world)).resumed).toMatchObject({ resumed: [tasks.led.id], failed: [] })
  await has('Led', 'running')
})

test('the bot resumed under Pause all names its tasks as held by that, until Resume all', async () => {
  const world = await setup()
  const { plan, led, has, get, working } = world
  plan.tasks.set('Led', works)
  const own = await led('Led', 'Led')
  await vi.waitFor(() => expect(working.size).toBe(1), PATIENTLY)
  await stopBot(world)
  await has('Led', 'paused')
  await pauseAll(world)

  const { bot, resumed } = await resumeBot(world)
  expect(bot.stopped).toBeNull()
  expect(resumed).toMatchObject({
    resumed: [],
    failed: [
      { chatId: own.id, title: 'Led', reason: 'all', why: 'Everything is paused. It goes on with "Resume all".' },
    ],
    pause: { all: expect.any(Number) },
  })
  expect((await has('Led', 'paused')).status).toBe('paused')
  expect((await get()).stopped).toBeNull()
  expect(await resumeAll(world)).toMatchObject({ resumed: [own.id], failed: [], pause: { all: null } })
  await has('Led', 'running')
})

test('Stop the bot always counts, also for a task that still ends its step while its resume looks for the internet', async () => {
  let looks = 0
  let looking = Promise.resolve()
  const online = () => {
    looks++
    return looking.then(() => true)
  }
  const world = await setup({ online })
  const { plan, led, has, get, eventsOf } = world
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  const building: Script = async function* (_, stopped) {
    yield { type: 'tool.started', id: 's1', kind: 'command', title: 'pnpm build' }
    await released
    yield { type: 'tool.finished', id: 's1', ok: true }
    await stopped
  }
  plan.tasks.set('Build', building)
  const build = await led('Build', 'Build')
  await vi.waitFor(async () => {
    expect((await eventsOf(build.id)).some(({ event }) => event.type === 'tool.started')).toBe(true)
  }, PATIENTLY)
  await stopBot(world)

  let look = () => {}
  looking = new Promise((resolve) => (look = resolve))
  const before = looks
  const resuming = resumeBot(world)
  await vi.waitFor(() => expect(looks).toBeGreaterThan(before), PATIENTLY)
  await stopBot(world)
  look()
  const { bot, resumed } = await resuming
  expect(bot.stopped).toMatchObject({ by: 'user' })
  expect(resumed).toMatchObject({ resumed: [], workOn: [], failed: [{ chatId: build.id, reason: 'again' }] })
  // Its step ends, and it is paused, as they pressed.
  release()
  await has('Build', 'paused')
  expect((await get()).stopped).toMatchObject({ by: 'user' })
})

test('Stop the bot always counts, also while its resume waits for an agent that does not end', async () => {
  const world = await setup()
  const { client, plan, led, has, get, working, eventsOf } = world
  let end = () => {}
  const over = new Promise<void>((resolve) => (end = resolve))
  const deaf: Script = async function* () {
    yield { type: 'text.delta', text: 'I wait for the CI.\n' }
    await over
  }
  plan.tasks.set('Good', works)
  plan.tasks.set('Deaf', deaf)
  const good = await led('Good', 'Good')
  const hanging = await led('Deaf', 'Deaf')
  await vi.waitFor(() => expect(working.size).toBe(1), PATIENTLY)
  await vi.waitFor(async () => {
    expect((await eventsOf(hanging.id)).some(({ event }) => event.type === 'text.delta')).toBe(true)
  }, PATIENTLY)
  await stopBot(world)
  await has('Good', 'paused')

  const resuming = resumeBot(world)
  await has('Good', 'running')
  await stopBot(world)
  await has('Good', 'paused')
  plan.tasks.set('Deaf', works)
  end()
  const { bot, resumed } = await resuming
  expect(bot.stopped).toMatchObject({ by: 'user' })
  expect(resumed).toMatchObject({ resumed: [good.id], failed: [{ chatId: hanging.id, reason: 'again' }] })
  expect((await get()).stopped).toMatchObject({ by: 'user' })
  for (const name of ['Good', 'Deaf']) await has(name, 'paused')

  // Pressed again, both go on, and the bot with them.
  const again = await resumeBot(world)
  expect(again.bot.stopped).toBeNull()
  expect(again.resumed.resumed.toSorted()).toEqual([good.id, hanging.id].toSorted())
  expect(await client().request('pause.get', {})).toMatchObject({ all: null, pausing: [] })
})
