import { randomUUID } from 'node:crypto'
import type { ChatEvent, Workspace } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { hasMinimumGuard } from '../src/guard.ts'
import { ONE_WAY } from '../src/to-and-fro.ts'
import { Workspaces } from '../src/workspaces.ts'
import { does, HOUR, PATIENTLY, settled, setup, tool, uses, type World, works } from './vecdo-bot-setup.ts'

// Who manages the tasks of a main chat that Vecdo Bot leads (managing.ts): the main chat first, or the bot, never both.

// Many turns of three chats, one after the other: a busy computer needs more than the 60 s of a test.
vi.setConfig({ testTimeout: 180_000 })

/** What a chat says itself, the notices of Vecdo. */
const noticesOf = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
const wokenIn = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'turn.started' && event.woke ? [event.woke.tasks] : []))

/** A main chat that rests, handed to the bot, by itself or with everything until a time, which was told of that. */
async function family(world: World, { by, everything }: { by?: 'main' | 'bot'; everything?: number | null } = {}) {
  const { task, has, client, woken, eventsOf, get, start } = world
  const top = await task('Top', 'Lead')
  await has('Top', 'finished')
  if (everything === undefined) await client().request('bot.hand', { workspaceId: top.workspaceId, to: true })
  else await client().request('bot.handEverything', { to: true, until: everything })
  await woken(1)
  if (by) await client().request('bot.manage', { workspaceId: top.workspaceId, who: by })
  if (by === 'bot') await woken(2)
  const events = await eventsOf(top.id)
  const below = async (name: string, text: string | null = null) => {
    const made = await task(name, null, { leadChatId: top.id })
    if (text !== null) await start(made.id, text)
    return made
  }
  const onBoard = async () => (await get()).board.families?.find(({ main }) => main.name === 'Top')
  return { ...top, events, below, onBoard }
}
/** A minute in the time of this computer, as an agent names it. */
const minuteOf = (at: Date) => {
  const two = (value: number) => String(value).padStart(2, '0')
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
  return `${day} ${two(at.getHours())}:${two(at.getMinutes())}`
}
const results = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'text.delta' ? [event.text] : [])).join('')

test('the main chat hears of its tasks first, and the bot once, when all of the work is done', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { plan, has, wakesOf, woken } = world
  let end = () => {}
  const ended = new Promise<void>((resolve) => (end = resolve))
  plan.tasks.set('Long', async function* () {
    await ended
    yield { type: 'turn.finished' }
  })
  const top = await family(world)
  const first = await top.below('First', 'Say hello')
  await top.below('Second', 'Long')
  await has('First', 'finished')
  // The main chat is woken for the first of them and ends again, while the second still works: no news for the bot.
  await vi.waitFor(() => expect(wokenIn(top.events)).toHaveLength(1), PATIENTLY)
  expect(wokenIn(top.events)[0]).toMatchObject([{ kind: 'task.finished', chatId: first.id }])
  await has('Top', 'finished')
  await settled()
  expect(wakesOf()).toHaveLength(1)
  expect(await top.onBoard()).toMatchObject({
    ...{ manages: 'main', chosen: false, done: 1, of: 2 },
    tasks: [
      { name: 'First', number: 1, status: 'finished' },
      { name: 'Second', number: 2, status: 'running' },
    ],
  })
  // It ends too: the main chat puts everything together, and then the bot is told once, with how all of it stands.
  end()
  await vi.waitFor(() => expect(wokenIn(top.events)).toHaveLength(2), PATIENTLY)
  await woken(2)
  await settled()
  expect(wakesOf()).toHaveLength(2)
  expect(wakesOf()[1]?.tasks).toMatchObject([{ kind: 'task.finished', name: 'Top' }])
  expect(world.botInputs().at(-1)?.text).toContain('With its 2 tasks: 2 finished.')
})

test('a task that nobody solves for a while reaches the bot, which may then write to it, and the main chat hears of it', async () => {
  const world = await setup({ wakes: { unsolvedMs: 300 } })
  const { plan, has, wakesOf, woken, chatNamed } = world
  plan.tasks.set('Break', async function* () {
    yield { type: 'turn.failed', reason: 'invalid', message: 'It broke' }
  })
  // The main chat hears of it, and works on and on without an end.
  const top = await family(world)
  plan.tasks.set('Think', works)
  const free = await top.below('Fine', 'Say hello')
  await has('Fine', 'finished')
  await vi.waitFor(() => expect(wokenIn(top.events)).toHaveLength(1), PATIENTLY)
  await woken(2)
  await world.start(top.id, 'Think')
  const broken = await top.below('Broken')
  plan.bot.push(tool('message_task', { task: broken.id.slice(0, 8), message: 'Try it in another way' }))
  await world.start(broken.id, 'Break')
  await woken(3)
  expect(wakesOf()[2]?.tasks).toMatchObject([{ kind: 'task.unsolved', name: 'Broken', detail: 'It broke' }])
  await has('Broken', 'finished')
  expect((await chatNamed('Broken'))?.lastTurn?.text).toContain('Try it in another way')
  expect(noticesOf(top.events).join('\n')).toContain('Vecdo Bot wrote to "Broken", a task of this chat, itself.')
  plan.bot.push(tool('message_task', { task: free.id.slice(0, 8), message: 'And you' }))
  await world.client().request('bot.manage', { workspaceId: top.workspaceId, who: 'bot' })
  await vi.waitFor(async () => expect((await chatNamed('Fine'))?.lastTurn?.text).toContain('And you'), PATIENTLY)
})

test('a task that writes to another on and on reaches the bot too, which may then stop it, and the main chat hears of it', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { plan, has, wakesOf, chat, client, project } = world
  await client().request('project.access', { id: project.id, access: 'full' })
  const top = await family(world)
  plan.tasks.set('Listen', works)
  const quiet = await top.below('Quiet', 'Listen')
  await has('Quiet', 'running')
  const lines = Array.from({ length: ONE_WAY }, () => tool('message_task', { task: quiet.id, message: 'Again' }))
  plan.tasks.set('Write', async function* (input, stopped) {
    for await (const event of uses(...lines)(input, stopped)) if (event.type !== 'turn.finished') yield event
    yield* works(input, stopped)
  })
  // Without that it may not, because the main chat manages both.
  plan.bot.push(tool('stop_task', { task: 'Loud', why: 'It only writes' }))
  const loud = await top.below('Loud', 'Write')
  await vi.waitFor(() => expect(wakesOf().at(-1)?.tasks).toMatchObject([{ kind: 'task.round' }]), PATIENTLY)
  expect(wakesOf().at(-1)?.tasks).toMatchObject([
    { name: 'Loud', chatId: loud.id, detail: `"Loud" wrote to "Quiet" ${ONE_WAY} times` },
  ])
  await has('Loud', 'stopped')
  await vi.waitFor(() => expect(results(chat.events)).toContain('Stopped "Loud"'), PATIENTLY)
  await vi.waitFor(() => expect(noticesOf(top.events).join('\n')).toContain('Vecdo Bot stopped "Loud"'), PATIENTLY)
})

test('a main chat that starts its task again each time that it ends is told to the bot, although the task never writes', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { plan, has, wakesOf, botInputs, client, project, log } = world
  await client().request('project.access', { id: project.id, access: 'full' })
  const top = await family(world)
  const times = ONE_WAY + 2
  let wrote = 0
  // Woken with the end of the task, it writes to it once more, which ends again.
  plan.tasks.set('Vecdo woke you.', (input, stopped) =>
    wrote++ < times
      ? does(tool('message_task', { task: below.id, message: 'Again' }))(input, stopped)
      : does('Enough')(input, stopped),
  )
  const below = await top.below('Below', 'Say hello')
  const rounds = () => wakesOf().flatMap(({ tasks }) => tasks.filter(({ kind }) => kind === 'task.round'))
  await vi.waitFor(() => expect(rounds()).toHaveLength(1), PATIENTLY)
  expect(rounds()).toMatchObject([{ name: 'Top', chatId: top.id, detail: `"Top" wrote to "Below" ${ONE_WAY} times` }])
  expect(botInputs().some(({ text }) => text.includes(`"Below" (${below.id.slice(0, 8)}) ${ONE_WAY} times.`))).toBe(
    true,
  )
  // Nothing was refused: it went on for as long as it wanted to.
  await vi.waitFor(() => expect(wrote).toBe(times + 1), PATIENTLY)
  await has('Below', 'finished')
  expect(results(top.events).match(/Sent\./g)).toHaveLength(times)
  expect(await log('round')).toHaveLength(1)
})

test('only one of the two tells a task what to do, and the words of the user go before that', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { plan, has, chat, client, chatNamed, start, tell, log } = world
  const top = await family(world)
  const below = await top.below('Below', 'Say hello')
  await has('Below', 'finished')
  await vi.waitFor(() => expect(wokenIn(top.events)).toHaveLength(1), PATIENTLY)
  await world.woken(2)
  // Woken by Vecdo, the bot may not: the main chat manages it.
  const write = tool('message_task', { task: 'Below', message: 'From the bot' })
  const other = await world.task('Other', 'Say hello')
  await has('Other', 'finished')
  plan.bot.push(write)
  await client().request('bot.hand', { workspaceId: other.workspaceId, to: true })
  await world.woken(3)
  expect(results(chat.events)).toContain('which manages its tasks itself')
  expect((await chatNamed('Below'))?.lastTurn?.text).toBe('Say hello')
  // The owner asks for it, so it may.
  await tell('Tell Below that.', write)
  await vi.waitFor(async () => expect((await chatNamed('Below'))?.lastTurn?.text).toBe('From the bot'), PATIENTLY)
  await has('Below', 'finished')
  await vi.waitFor(() => expect(wokenIn(top.events)).toHaveLength(2), PATIENTLY)
  await has('Top', 'finished')

  // The bot takes the tasks over, which the main chat says, and then its agent gives no orders by itself.
  await tell('Take them.', tool('manage_tasks', { task: 'Below', by: 'you', why: 'It does not get on' }))
  await vi.waitFor(() => expect(noticesOf(top.events).join('\n')).toContain('It does not get on'), PATIENTLY)
  expect((await log('manage')).at(0)?.text).toContain('Took over the tasks of "Top"')
  expect(await top.onBoard()).toMatchObject({ manages: 'bot', chosen: false })
  // In its next turn it is told. The user asks there themselves, so that task may be told.
  await start(top.id, tool('message_task', { task: below.id, message: 'From the main chat' }))
  await world.answer()
  await vi.waitFor(async () => expect((await chatNamed('Below'))?.lastTurn?.text).toBe('From the main chat'), PATIENTLY)
  expect(world.inputs.some(({ text }) => text.includes('manages the tasks of this chat now. It is told'))).toBe(true)
})

test('what the user chose stands, and nothing is told twice or forgotten when it changes', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { has, client, tell, woken, wakesOf, chat } = world
  const top = await family(world, { by: 'bot' })
  const manage = (who: 'main' | 'bot', workspaceId = top.workspaceId) =>
    client().request('bot.manage', { workspaceId, who })
  const below = await top.below('Below', 'Say hello')
  await has('Below', 'finished')
  // The bot is told at once of what ends, and the main chat is not woken.
  await woken(3)
  expect(wakesOf()[2]?.tasks).toMatchObject([{ kind: 'task.finished', name: 'Below' }])
  await settled()
  expect(wokenIn(top.events)).toEqual([])
  await tell('Give them back.', tool('manage_tasks', { task: 'Top', by: 'main chat', why: 'Done' }))
  expect(results(chat.events)).toContain('only they change it')
  expect(await top.onBoard()).toMatchObject({ manages: 'bot', chosen: true })
  await expect(manage('bot', below.workspaceId)).rejects.toThrow('a task of a main chat')

  // The user gives them back: the main chat is told what ended meanwhile, once.
  expect(await manage('main')).toMatchObject({ manager: { who: 'main', by: 'user' } })
  await vi.waitFor(() => expect(wokenIn(top.events)).toHaveLength(1), PATIENTLY)
  expect(wokenIn(top.events)[0]).toMatchObject([{ kind: 'task.finished', name: 'Below' }])
  await manage('main')
  await settled()
  expect(wokenIn(top.events)).toHaveLength(1)

  // Taken back from the bot, nobody has chosen anything there any more, and the main chat hears of its tasks.
  await manage('bot')
  const taken = await client().request('bot.hand', { workspaceId: top.workspaceId, to: false })
  expect(taken).toMatchObject({ handedAt: null, manager: null })
  await expect(manage('bot')).rejects.toThrow('does not lead')
  await world.start(below.id, 'Once more')
  await vi.waitFor(() => expect(wokenIn(top.events)).toHaveLength(2), PATIENTLY)
})

test('a main chat whose tasks the bot managed hears what it was not told when the bot is turned off, and the bot when it is on again', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { plan, has, client, woken, wakesOf, busy, turnOn } = world
  const top = await family(world, { by: 'bot' })
  const asking = await top.below('Asking', 'ask Which one? | A | B')
  await woken(3)
  expect(wakesOf()[2]?.tasks).toMatchObject([{ kind: 'task.asks', name: 'Asking' }])
  const told = await top.below('Told', 'Say hello')
  await woken(4)
  expect(wakesOf()[3]?.tasks).toMatchObject([{ kind: 'task.finished', name: 'Told' }])
  // While it works, one more ends, which still waits for it.
  const release = await busy()
  const late = await top.below('Late', 'Say hello')
  await has('Late', 'finished')
  await settled()
  expect(wokenIn(top.events)).toEqual([])

  // Off: all three are news for the main chat, also the question that the bot was told of and that still waits.
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  await client().request('bot.switch', { on: false, ...places })
  await release()
  const heard = () => wokenIn(top.events).flat()
  await vi.waitFor(() => expect(heard()).toHaveLength(3), PATIENTLY)
  expect(new Map(heard().map(({ chatId, kind }) => [chatId, kind]))).toEqual(
    new Map([
      [asking.id, 'task.asks'],
      [told.id, 'task.finished'],
      [late.id, 'task.finished'],
    ]),
  )
  await has('Top', 'finished')
  await settled()
  expect(heard()).toHaveLength(3)

  // On again, it manages them as before: what still waits for the main chat, which works, is told to the bot instead.
  plan.tasks.set('Long', works)
  await world.start(top.id, 'Long')
  await vi.waitFor(() => expect(world.working.size).toBe(1), PATIENTLY)
  await world.start(late.id, 'Say it again')
  await has('Late', 'finished')
  await settled()
  await turnOn()
  await vi.waitFor(
    () =>
      expect(
        wakesOf()
          .slice(4)
          .flatMap(({ tasks }) => tasks),
      ).toContainEqual(expect.objectContaining({ kind: 'task.finished', chatId: late.id })),
    PATIENTLY,
  )
  expect(heard()).toHaveLength(3)
})

test('a question that the bot was told of is told to the main chat when it manages its tasks again', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { has, client, woken } = world
  const top = await family(world, { by: 'bot' })
  const asking = await top.below('Asking', 'ask Which one? | A | B')
  await woken(3)
  await has('Asking', 'waiting')
  await settled()
  expect(wokenIn(top.events)).toEqual([])
  const manage = (who: 'main' | 'bot') => client().request('bot.manage', { workspaceId: top.workspaceId, who })
  await manage('main')
  await vi.waitFor(() => expect(wokenIn(top.events)).toHaveLength(1), PATIENTLY)
  expect(wokenIn(top.events)[0]).toMatchObject([{ kind: 'task.asks', chatId: asking.id }])
  // Told once, however often the two change.
  await manage('bot')
  await manage('main')
  await has('Top', 'finished')
  await settled()
  expect(wokenIn(top.events)).toHaveLength(1)
})

test('a task that the user takes back alone is told of and managed by its main chat, whoever manages the others', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { client, woken, wakesOf, has, start, chatNamed } = world
  const top = await family(world, { by: 'bot' })
  const kept = await top.below('Kept', 'Say hello')
  await woken(3)
  await top.below('Other', 'Say hello')
  await woken(4)
  expect(wokenIn(top.events)).toEqual([])
  const hand = (to: boolean) => client().request('bot.hand', { workspaceId: kept.workspaceId, to })
  await hand(false)
  // The main chat hears what only the bot was told of it, and of nothing else.
  const heard = () => wokenIn(top.events).flat()
  await vi.waitFor(() => expect(heard()).toMatchObject([{ kind: 'task.finished', chatId: kept.id }]), PATIENTLY)
  await has('Top', 'finished')
  expect(await top.onBoard()).toMatchObject({ manages: 'bot', chosen: true })
  await start(kept.id, 'Once more')
  await vi.waitFor(() => expect(heard()).toHaveLength(2), PATIENTLY)
  await has('Top', 'finished')
  await settled()
  // The bot hears that the main chat ended, which it leads, but nothing more of the task that is the user's.
  const ofBot = (from: number) =>
    wakesOf()
      .slice(from)
      .flatMap(({ tasks }) => tasks.map(({ chatId }) => chatId))
  expect(ofBot(4)).not.toContain(kept.id)

  // Its agent tells it what to do also when it goes on by itself, which it may not with the other one.
  const later = async (task: string, message: string) => {
    const when = minuteOf(new Date(Date.now() + HOUR))
    const write = tool('message_task', { task, message })
    await start(top.id, tool('follow_up', { when, title: message, task: write, changes: true }))
    await world.answer()
    await has('Top', 'finished')
    world.clock.ahead += 2 * HOUR
  }
  await later('Other', 'To the other')
  await vi.waitFor(() => expect(results(top.events)).toContain('only it tells "Other" what to do'), PATIENTLY)
  await has('Top', 'finished')
  await later('Kept', 'To the kept one')
  await vi.waitFor(async () => {
    if ((await world.decisions()).length > 0) await world.answer()
    expect((await chatNamed('Kept'))?.lastTurn?.text).toBe('To the kept one')
  }, PATIENTLY)
  await vi.waitFor(() => expect(heard()).toHaveLength(3), PATIENTLY)
  await has('Top', 'finished')

  // Handed over again, it is the bot's like the others.
  await hand(true)
  const before = wakesOf().length
  await start(kept.id, 'And again')
  await vi.waitFor(() => expect(ofBot(before)).toContain(kept.id), PATIENTLY)
  await settled()
  expect(heard()).toHaveLength(3)
})

const ENDS = [
  'its time is over',
  'its project is taken back',
  'the time of everything is over',
  'everything is taken back',
  'its answering is taken away, which ends everything',
  'the bot is turned off, which ends everything',
]
test.each(ENDS)('a main chat hears what only the bot was told when %s', async (how) => {
  const world = await setup({ answers: how.startsWith('its answering'), wakes: { unsolvedMs: 60_000 } })
  const { client, woken, project, clock, turnOn } = world
  const until = Date.now() + HOUR
  const isOver = how.endsWith('is over')
  const everything = !how.includes('everything') ? undefined : isOver ? until : null
  const top = await family(world, { by: 'bot', ...(everything === undefined ? {} : { everything }) })
  if (how === 'its time is over') {
    expect(await client().request('bot.hand', { workspaceId: top.workspaceId, to: true, until })).toMatchObject({
      ...{ handedUntil: until, manager: { who: 'bot' } },
    })
  }
  const done = await top.below('Done', 'Say hello')
  await woken(3)
  const asking = await top.below('Asking', 'ask Which one? | A | B')
  // With everything nothing waits for an answer: Vecdo gives one when the bot does not, and the task ends.
  const asks = everything === undefined
  await woken(asks ? 4 : 5)
  expect(wokenIn(top.events)).toEqual([])
  if (isOver) clock.ahead += 2 * HOUR
  else if (how === 'its project is taken back')
    await client().request('bot.handProject', { projectId: project.id, to: false })
  else if (how === 'everything is taken back') await client().request('bot.handEverything', { to: false })
  else {
    const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
    const off = how.startsWith('the bot is turned off') ? { on: false } : { on: true, answers: false }
    await client().request('bot.switch', { ...off, ...places })
  }
  const heard = () => wokenIn(top.events).flat()
  await vi.waitFor(() => expect(heard()).toHaveLength(2), PATIENTLY)
  expect(new Map(heard().map(({ chatId, kind }) => [chatId, kind]))).toEqual(
    new Map([
      [done.id, 'task.finished'],
      [asking.id, asks ? 'task.asks' : 'task.finished'],
    ]),
  )
  const mine = async () =>
    (await client().request('workspace.list', { projectId: project.id })).find(({ id }) => id === top.workspaceId)
  expect(await mine()).toMatchObject({ handedAt: null, manager: null })
  if (!how.startsWith('the bot is turned off')) return
  // On again, it leads none of it, and nothing is told once more.
  await turnOn()
  await settled()
  expect(await mine()).toMatchObject({ handedAt: null, manager: null })
  expect(heard()).toHaveLength(2)
})

test('a main chat that Vecdo never wakes leaves its tasks to the bot', async () => {
  const world = await setup({ settings: { wakeLeads: false } })
  const { has, woken, wakesOf, client, chatNamed, start, inputs } = world
  const noted = () => inputs.some(({ text }) => text.includes('manages the tasks of this chat now. It is told'))
  const top = await family(world)
  const below = await top.below('Below', 'Say hello')
  await has('Below', 'finished')
  await woken(2)
  expect(wakesOf()[1]?.tasks).toMatchObject([{ kind: 'task.finished', name: 'Below' }])
  expect(await top.onBoard()).toMatchObject({ manages: 'bot', chosen: false })
  await expect(client().request('bot.manage', { workspaceId: top.workspaceId, who: 'main' })).rejects.toThrow(
    'turned off that Vecdo tells a chat about its tasks',
  )
  // So its agent gives them no orders by itself, like when it goes on with something later, and it is told that before.
  const write = tool('message_task', { task: below.id, message: 'From the main chat' })
  const when = minuteOf(new Date(Date.now() + HOUR))
  await start(top.id, tool('follow_up', { when, title: 'Look again', task: write, changes: true }))
  await world.answer()
  await vi.waitFor(() => expect(results(top.events)).toContain('Vecdo starts it here by itself then'), PATIENTLY)
  world.clock.ahead += 2 * HOUR
  await vi.waitFor(() => expect(results(top.events)).toContain('only it tells "Below" what to do'), PATIENTLY)
  await has('Top', 'finished')
  expect(noted()).toBe(true)
  expect((await chatNamed('Below'))?.lastTurn?.text).toBe('Say hello')
  // The user asks there themselves, so that task may be told.
  await start(top.id, write)
  await world.answer()
  await vi.waitFor(async () => expect((await chatNamed('Below'))?.lastTurn?.text).toBe('From the main chat'), PATIENTLY)
})

test('the bot starts a task under a main chat, within its brakes, and what its own tasks split off stays with them', async () => {
  const world = await setup({ bot: { tasksADay: 2 }, wakes: { unsolvedMs: 60_000 } })
  const { has, tell, chat, client, project, task } = world
  const top = await family(world)
  await top.below('One')
  const under = (name: string, where: string) =>
    tool('new_task', { project: project.id, name, task: `Say ${name}`, under: where })
  // Named by a task of it, it goes under the same main chat.
  await tell('One more.', under('Two', 'One'))
  await has('Two', 'finished')
  expect(results(chat.events)).toContain('It is task 2 of "Top", which hears when it ends.')
  expect(noticesOf(top.events).join('\n')).toContain('Vecdo Bot started "Two" as task 2 of this chat.')
  await vi.waitFor(() => expect(wokenIn(top.events).flat()).toMatchObject([{ name: 'Two' }]), PATIENTLY)
  const workspaces = () => client().request('workspace.list', { projectId: project.id })
  const named = async (name: string) => (await workspaces()).find((one) => one.name === name) as Workspace
  expect((await named('Two')).leadChatId).toBe(top.id)

  // The user's own main chats are not the bot's to add to.
  const mine = await task('Mine')
  await tell('There.', under('Three', 'Mine'))
  expect(results(chat.events)).toContain('You do not lead "Mine"')
  // A task that the bot started keeps what it splits off below itself, not below the bot.
  await tell('And one.', tool('new_task', { project: project.id, name: 'Own', task: 'Say own' }))
  const own = await has('Own', 'finished')
  expect((await named('Own')).leadChatId).toBe(chat.id)
  const split = await task('Split', null, { leadChatId: own.id })
  const deeper = await task('Deeper', null, { leadChatId: split.id })
  expect([(await named('Split')).leadChatId, (await named('Deeper')).leadChatId]).toEqual([own.id, own.id])
  // The brake counts it like every other task.
  await tell('And three.', under('Four', 'Top'))
  expect(results(chat.events)).toContain('the owner allows 2 a day')
  expect(await named('Four')).toBeUndefined()
  expect([mine.id, deeper.id].every(Boolean)).toBe(true)
})

test('a new task is of who leads the task that it comes from, also where someone else leads the main chat above', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { has, tell, chat, client, project, task, startOwn, inputs, eventsOf, get } = world
  await client().request('project.access', { id: project.id, access: 'full' })
  const named = async (name: string) =>
    (await client().request('workspace.list', { projectId: project.id })).find((one) => one.name === name)
  const hand = (workspaceId: string, to: boolean) => client().request('bot.hand', { workspaceId, to })
  /** Whose task this is, and with which guard its agent ran. */
  const ran = async (name: string) => {
    await has(name, 'finished')
    const input = inputs.find(({ text }) => text.endsWith(`Say ${name}`))
    return { under: (await named(name))?.leadChatId, led: input?.led, unguarded: input?.unguarded }
  }
  const ofBot = (under: string) => ({ under, led: true, unguarded: hasMinimumGuard() })
  const ofOwner = (under: string) => ({ under, led: false, unguarded: true })
  const byBot = (name: string, under: string) =>
    tell('One more.', tool('new_task', { project: project.id, name, task: `Say ${name}`, under }))
  const byAgent = (chatId: string, name: string) => startOwn(chatId, tool('new_task', { name, task: `Say ${name}` }))

  // Only one task of the user's own main chat is handed over.
  const top = await task('Top', 'Lead')
  await has('Top', 'finished')
  const below = await task('Below', 'Say hello', { leadChatId: top.id })
  await has('Below', 'finished')
  const events = await eventsOf(top.id)
  await hand(below.workspaceId, true)
  await byBot('First', 'Below')
  expect(await ran('First')).toEqual(ofBot(below.id))
  expect(results(chat.events)).toContain('It is task 1 of "Below"')
  expect((await get()).board.brakes.tasks.used).toBe(1)
  // Its agent splits something off there too, which the brakes count like the task that it comes from.
  await has('Below', 'finished')
  await byAgent(below.id, 'Second')
  expect(await ran('Second')).toEqual(ofBot(below.id))
  expect((await get()).board.brakes.tasks.used).toBe(2)
  // The user's main chat splits off its own ones as before.
  await has('Top', 'finished')
  await byAgent(top.id, 'Theirs')
  expect(await ran('Theirs')).toEqual(ofOwner(top.id))
  expect(noticesOf(events).join('\n')).not.toContain('Vecdo Bot started')

  // The main chat is handed over too and taken back alone, while the task stays the bot's.
  await hand(top.workspaceId, true)
  await hand(top.workspaceId, false)
  await has('Below', 'finished')
  await byBot('Third', 'Below')
  expect(await ran('Third')).toEqual(ofBot(below.id))

  // And the other way round: what a task splits off that the user keeps under a main chat of the bot is the user's.
  await hand(top.workspaceId, true)
  const kept = await task('Kept', null, { leadChatId: top.id })
  await hand(kept.workspaceId, false)
  const used = (await get()).board.brakes.tasks.used
  await byAgent(kept.id, 'Fourth')
  expect(await ran('Fourth')).toEqual(ofOwner(kept.id))
  expect((await get()).board.brakes.tasks.used).toBe(used)
})

test('the bot starts nothing in a main chat that the user takes back while the folder of the task is made', async () => {
  const world = await setup({ wakes: { unsolvedMs: 60_000 } })
  const { tell, chat, client, project, chatNamed, inputs, get } = world
  await client().request('project.access', { id: project.id, access: 'full' })
  const top = await family(world)
  const create = vi.spyOn(Workspaces.prototype, 'create').mockImplementationOnce(async function (
    this: Workspaces,
    params,
  ) {
    const made = await this.create(params)
    await client().request('bot.hand', { workspaceId: top.workspaceId, to: false })
    return made
  })
  onTestFinished(() => create.mockRestore())
  await tell('One.', tool('new_task', { project: project.id, name: 'Late', task: 'Say Late', under: 'Top' }))
  expect(results(chat.events)).toContain('The owner took "Top" back while the task was made, so nothing was started.')
  // Nothing of it stays, and it counts for nothing.
  expect(await chatNamed('Late')).toBeUndefined()
  const names = (await client().request('workspace.list', { projectId: project.id })).map(({ name }) => name)
  expect(names).not.toContain('Late')
  expect(inputs.filter(({ text }) => text.endsWith('Say Late'))).toEqual([])
  expect((await get()).board.brakes.tasks.used).toBe(0)
  expect(noticesOf(top.events).join('\n')).not.toContain('Vecdo Bot started')
})

test('what the bot does with who manages the tasks has an end, and a paused main chat stays as it is', async () => {
  const world = await setup({ wakes: { unsolvedMs: HOUR } })
  const { tell, chat, client, plan, log } = world
  const top = await family(world)
  await tell('Take them.', tool('manage_tasks', { task: 'Top', by: 'you', why: 'So' }))
  expect(results(chat.events)).toContain('"Top" has no tasks of its own')
  await top.below('Below')
  for (const by of ['you', 'main chat', 'you', 'main chat', 'you', 'main chat', 'you'])
    await tell('Change it.', tool('manage_tasks', { task: 'Top', by, why: 'So' }))
  expect(await log('manage')).toHaveLength(6)
  expect(results(chat.events)).toContain('changed 6 times today')
  world.clock.ahead += 25 * HOUR
  plan.tasks.set('Long', works)
  await world.start(top.id, 'Long')
  await vi.waitFor(() => expect(world.working.size).toBe(1), PATIENTLY)
  await client().request('pause.start', { id: randomUUID(), chatIds: [top.id] })
  await world.has('Top', 'paused')
  await tell('Take them.', tool('manage_tasks', { task: 'Top', by: 'you', why: 'So' }))
  expect(results(chat.events)).toContain('"Top" is paused by the owner')
})
