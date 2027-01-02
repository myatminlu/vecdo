import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { type AgentEvent, CONTINUE, PERMISSION } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { expect, test, vi } from 'vitest'
import { hasMinimumGuard } from '../src/guard.ts'
import { ONE_WAY, ROUNDS } from '../src/to-and-fro.ts'
import { FAILS_TOLD } from '../src/vecdo-bot.ts'
import { connect, ended, textOf, writeDatabase } from './helpers.ts'
import {
  atLimit,
  DAY,
  does,
  fails,
  HOUR,
  MINUTE,
  PATIENTLY,
  replies,
  type Script,
  settled,
  setup,
  together,
  tool,
  uses,
  works,
} from './vecdo-bot-setup.ts'

// What holds Vecdo Bot instead of questions, as the owner decided on 2026-12-19 (R2): its brakes, the logins that the
// user ticked, and the one button. Each with the side on which it does not hold.

const newTask = (project: { name: string }, name: string, more: object = {}) =>
  tool('new_task', { project: project.name, name, task: `${name} now`, ...more })

test('at most as many agents as the user allows work at once, also when it starts several at the same moment', async () => {
  const { tell, plan, project, has, client, chats, get, restart, working } = await setup({ bot: { agents: 2 } })
  plan.tasks.set('Long', works)
  // Two calls at once while one place is free: one of them starts.
  await tell('Go', newTask(project, 'Long 1'))
  const first = await has('Long 1', 'running')
  const said = await tell('Go', async function* (input) {
    const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client')
    const bot = new Client({ name: 'bot', version: '0' })
    const headers = { Authorization: `Bearer ${input.hub?.token}` }
    await bot.connect(new StreamableHTTPClientTransport(new URL(input.hub?.url ?? ''), { requestInit: { headers } }))
    const call = (name: string) =>
      bot.callTool({ name: 'new_task', arguments: { project: project.name, name, task: 'Long work' } })
    const results = await Promise.all([call('Long 2'), call('Long 3'), call('Long 4')])
    await bot.close()
    for (const { content } of results) {
      const [part] = content
      yield { type: 'text.delta', text: part?.type === 'text' ? `${part.text}\n` : '' }
    }
    yield { type: 'turn.finished' }
  })
  expect(said.match(/^Started /gm)).toHaveLength(1)
  expect(said.match(/2 agents work now, and the owner allows 2 at once/g)).toHaveLength(2)
  expect(await chats()).toHaveLength(3)
  const places = (await chats()).filter(({ status }) => status === 'running').map(({ id }) => id)
  const { agents } = (await get()).board.brakes
  expect({ ...agents, chatIds: agents.chatIds?.toSorted() }).toEqual({ used: 2, of: 2, chatIds: places.toSorted() })
  // Still so after a restart, where both go on.
  await vi.waitFor(() => expect(working.size).toBe(2), PATIENTLY)
  await restart()
  await vi.waitFor(async () => expect((await get()).board.working).toHaveLength(2), PATIENTLY)
  expect(await tell('Go', newTask(project, 'Long 5'))).toContain('the owner allows 2 at once')
  // The user takes one away: then there is a place.
  const again = await has('Long 1', 'running')
  expect(again.id).toBe(first.id)
  await client().request('turn.stop', { id: again.lastTurn.id })
  expect(await tell('Go', newTask(project, 'Long 5'))).toMatch(/^Started "Long 5"/)
  // The user is not held by it: what they start themselves works.
  await client().request('settings.set', { vecdoBot: { agents: 1 } })
})

test('an agent that waits and has its place still is not told to the bot as one that works', async () => {
  const botPlaces = { givesUpMs: HOUR, lookMs: 20 }
  const { tell, plan, project, has, get, botInputs } = await setup({ bot: { agents: 2 }, botPlaces })
  plan.tasks.set('Long', works)
  const jobs: AgentEvent = { type: 'jobs', jobs: [{ id: 'ci', title: 'The checks', since: 1 }], waiting: true }
  plan.tasks.set('Checks', async function* (_, stopped) {
    yield jobs
    await stopped
  })
  await tell('Go', newTask(project, 'Long 1'))
  await has('Long 1', 'running')
  await tell('Go', newTask(project, 'Checks 1'))
  await vi.waitFor(async () => expect((await has('Checks 1', 'running')).rests?.jobs).toBe(1), PATIENTLY)
  expect(await tell('Go', newTask(project, 'Long 2'))).toContain(
    '2 agents have a place: 1 works now and 1 waits, like for tests of its own, and the owner allows 2 at once.',
  )
  expect((await get()).board.brakes.agents).toMatchObject({ used: 2, of: 2 })
  // What it reads before each turn says the same.
  expect(botInputs().at(-1)?.text).toContain('Agents at once: 2 of 2 have a place: 1 works now and 1 waits, like')
})

test('a task that waits for its turn to go on keeps its place, and the bot is told to leave it', async () => {
  const startLine = { gapMs: 0, lookMs: 20 }
  const { tell, plan, project, has, chats, get, restart, working, botInputs, start } = await setup({
    ...{ bot: { agents: 2 }, startLine },
  })
  plan.tasks.set('Long', works)
  for (const name of ['Long 1', 'Long 2']) await tell('Go', newTask(project, name))
  await vi.waitFor(() => expect(working.size).toBe(2), PATIENTLY)
  startLine.gapMs = HOUR
  await restart()
  await has('Long 2', 'running')
  const { board } = await get()
  expect([board.working, board.lined, board.failed].map((of) => of?.map(({ name }) => name))).toEqual([
    ...[['Long 2'], ['Long 1'], []],
  ])
  expect(board.brakes.agents).toMatchObject({ used: 2, of: 2 })
  // Nothing new takes the place of the one that waits, and the list of the bot says what goes on with it.
  expect(await tell('Go', newTask(project, 'Long 3'))).toContain('the owner allows 2 at once')
  expect(botInputs().at(-1)?.text).toContain('Go on by themselves, one after the other, so leave them (1):')
  expect(await chats()).toHaveLength(3)
  // It has its place already, so what is written to it takes none. What the bot writes waits for its turn as well.
  expect(await tell('Go', tool('message_task', { task: 'Long 1', message: 'Also the tests' }))).toContain(
    'Sent. "Long 1" works on it now',
  )
  await has('Long 1', 'running')
  expect((await get()).board).toMatchObject({
    ...{ lined: [{ name: 'Long 1', status: 'running' }], brakes: { agents: { used: 2, of: 2 } } },
  })
  // What the user writes does not, so it starts with all of it at once.
  const { id } = await has('Long 1', 'running')
  await start(id, 'And the docs')
  await vi.waitFor(async () => expect((await get()).board.lined).toEqual([]), PATIENTLY)
})

test('a day has so many tasks, which a restart and a clock that jumps back do not give again', async () => {
  const { tell, project, has, restart, clock, client, get } = await setup({ bot: { tasksADay: 2 } })
  for (const n of [1, 2]) {
    await tell('Go', newTask(project, `Task ${n}`))
    await has(`Task ${n}`, 'finished')
  }
  expect(await tell('Go', newTask(project, 'Task 3'))).toContain('2 tasks were started today, and the owner allows 2')
  await restart()
  expect(await tell('Go', newTask(project, 'Task 3'))).toContain('2 tasks were started today')
  clock.ahead -= 3 * DAY
  expect(await tell('Go', newTask(project, 'Task 3'))).toContain('2 tasks were started today')
  clock.ahead += 4 * DAY
  expect(await tell('Go', newTask(project, 'Task 3'))).toMatch(/^Started "Task 3"/)
  // Only the user changes it, and the bot sees what it is.
  await client().request('settings.set', { vecdoBot: { tasksADay: 1 } })
  expect((await get()).board.brakes.tasks).toEqual({ used: 1, of: 1 })
})

test('it uses only ticked logins that have more than the user keeps, never a paused one and no key that is not ticked', async () => {
  const { tell, project, plan, client, idOf, login, key: addKey, get, botInputs, nameOf, has } = await setup()
  await login('Spare')
  const key = await addKey('Key', 5)
  const uses = (label: string, name = `For ${label}`) => tell('Go', newTask(project, name, { login: label }))
  expect(await uses('Spare')).toContain('Spare (Claude) is not ticked in Settings › Vecdo Bot. You may use: ')
  expect(await uses('Key')).toContain('Key (Claude) is an API key that is not ticked in Settings › Vecdo Bot')
  await expect(client().request('settings.set', { vecdoBot: { logins: [key] } })).rejects.toThrow('is an API key')
  await expect(
    client().request('settings.set', { vecdoBot: { worksOn: { accountId: key, model: 'opus', effort: null } } }),
  ).rejects.toThrow('is an API key')
  const left = async (label: string, used: number | null) => {
    plan.used.set(label, used)
    await client().request('account.check', { id: idOf(label) })
  }
  // 20% are kept: exactly that much may still be used, less not.
  await left('YEC', 80)
  expect(await uses('YEC')).toMatch(/^Started "For YEC"/)
  await has('For YEC', 'finished')
  await left('YEC', 81)
  expect(await uses('YEC', 'Later')).toContain('YEC (Claude) has 19% left, and 20% are kept for the owner')
  // One whose CLI has never said how much is left may have nothing left.
  plan.used.set('Quiet', null)
  await client().request('settings.set', {
    vecdoBot: { logins: [idOf('Saya'), idOf('YEC'), await login('Quiet')] },
  })
  expect(await uses('Quiet')).toContain('Quiet (Claude) has not said yet how much is left')
  await client().request('settings.set', { vecdoBot: { logins: [idOf('Saya'), idOf('YEC')] } })
  await client().request('account.pause', { id: idOf('Saya'), pause: { from: Date.now() - 1, until: null } })
  // No login is left: it cannot work at all, and says why where the user looks, and the user hears it at once.
  await left('YEC', 100)
  await expect(tell('Hello')).rejects.toThrow(
    'It has no account to work on now: Saya is paused; YEC has nothing left now',
  )
  expect((await get()).problem).toMatch(/Saya is paused/)
  // What is kept is kept for the user: when they write to the bot themselves, it answers with it, but starts nothing.
  await left('YEC', 90)
  expect(await tell('Go', newTask(project, 'More'))).toContain(
    'No account that the owner ticked may start something new',
  )
  expect(nameOf(botInputs().at(-1)?.account.id)).toBe('YEC')
})

/** More in one hour than the 20 that Vecdo allowed until 2026-12-23. The test after this one goes on after 300 more. */
const MANY = 25

test('nothing limits how often it is woken, in an hour or in a day', async () => {
  const { led, start, woken, get, chat, log } = await setup({ wakes: { finishedMs: 20 } })
  const one = await led('One')
  await woken(1)
  for (let n = 2; n <= MANY; n++) {
    await start(one.id, `Step ${n}`)
    await woken(n)
  }
  expect(await get()).toMatchObject({ stopped: null, problem: null })
  // Only a count.
  expect((await get()).board.brakes.wakes).toEqual({ used: MANY, of: null })
  expect(await log('stopped')).toEqual([])
  expect(chat.events.filter(({ event }) => event.type === 'notice')).toEqual([])
})

test('a saved limit and a stop of an engine before that one end with the update, and what was kept is told', async () => {
  const { led, start, has, woken, wakesOf, get, restart, client, data } = await setup({
    wakes: { finishedMs: 10 * MINUTE },
  })
  const one = await led('One')
  await woken(1)
  await start(one.id, 'Done')
  await has('One', 'finished')
  await settled()
  expect(wakesOf()).toHaveLength(1)
  /** What the engine before left: a limit of 10 a day, 300 wake-ups in this hour, and who stopped it. */
  const left = (by: 'user' | 'vecdo') => () => {
    const database = new Database(join(data, 'data.db'))
    const now = Date.now()
    database.exec("update setting set value = json_set(value, '$.wakesADay', 10) where key = 'vecdoBot'")
    const stopped = JSON.stringify({ at: now, by, chatIds: [] })
    database
      .prepare("update setting set value = json_set(value, '$.stopped', json(?)) where key = 'vecdoBotState'")
      .run(stopped)
    const wake = database.prepare("insert into bot_log (id, kind, text, at) values (?, 'wake', 'Vecdo woke it.', ?)")
    for (let n = 0; n < 300; n++) wake.run(randomUUID(), now)
    database.exec("update wake set due_at = 0 where status = 'waiting'")
    database.close()
  }
  // What the user stopped themselves stays stopped, with what is kept for it.
  await restart(left('user'))
  await settled()
  expect((await get()).stopped).toMatchObject({ by: 'user', events: 1 })
  expect(wakesOf()).toHaveLength(1)
  // What Vecdo stopped goes on without a press.
  await restart(left('vecdo'))
  await woken(2)
  expect(wakesOf()[1]?.tasks).toMatchObject([{ name: 'One', kind: 'task.finished' }])
  expect(await get()).toMatchObject({ stopped: null, problem: null })
  expect((await client().request('settings.get', {})).vecdoBot?.wakesADay).toBeNull()
  expect(await client().request('grant.unproven', {})).toEqual([])
  // Nor does a limit count that a window from before the update still sends.
  await client().request('settings.set', { vecdoBot: { wakesADay: 10 } })
  expect((await client().request('settings.get', {})).vecdoBot?.wakesADay).toBeNull()
  await start(one.id, 'ask Which? | A | B')
  await woken(3)
})

test('a wake-up that fails before its agent read it is tried again after a while, not at once, and loses nothing', async () => {
  const { led, start, plan, woken, wakesOf, has } = await setup({ wakes: { finishedMs: 20, laterMs: 10 * MINUTE } })
  const one = await led('One')
  await woken(1)
  plan.bot.push(fails, fails, fails)
  await start(one.id, 'Done')
  await woken(2)
  // It would fail again and again meanwhile, without a pause.
  await settled()
  expect(wakesOf()).toHaveLength(2)
  // Something new does not wait for that, and takes along what nobody read.
  plan.bot.length = 0
  await start((await led('Two')).id, 'Done too')
  await has('Two', 'finished')
  await vi.waitFor(() => expect(wakesOf().length).toBeGreaterThan(2), PATIENTLY)
  expect(wakesOf()[2]?.tasks).toContainEqual(expect.objectContaining({ name: 'One', kind: 'task.finished' }))
})

test('all that happens while it works wakes it once, and a question that it prepared meanwhile not at all', async () => {
  const { led, start, plan, woken, wakesOf, has, busy, decided, tell } = await setup({
    ...{ answers: true, wakes: { finishedMs: 20 } },
  })
  const tasks = [await led('One'), await led('Two'), await led('Three')]
  await vi.waitFor(() => expect(wakesOf().flatMap((woke) => woke.tasks)).toHaveLength(3), PATIENTLY)
  await settled()
  const before = wakesOf().length
  const release = await busy()
  for (const { id } of tasks) await start(id, 'Done')
  for (const name of ['One', 'Two', 'Three']) await has(name, 'finished')
  await settled()
  expect(wakesOf()).toHaveLength(before)
  await release()
  await woken(before + 1)
  expect(wakesOf().at(-1)?.tasks).toHaveLength(3)
  // A task asks for what only the user decides while the bot works, which prepares it before Vecdo told it.
  const prepares: Script = async function* (input, stopped) {
    await start(tasks[0]?.id ?? '', 'run git push origin HEAD:main')
    const { id } = await decided('', ({ status }) => status === 'waiting')
    await settled()
    const said = { answer: PERMISSION.once, changes: 'main gets a commit.', back: 'A revert.' }
    yield* replies(said)(
      { ...input, text: `x asks for what only the owner decides (decision ${id.slice(0, 8)},` },
      stopped,
    )
  }
  await tell('Go', prepares)
  expect(await decided('', ({ status }) => status === 'waiting')).toMatchObject({ bot: { did: 'prepared' } })
  await settled()
  expect(wakesOf()).toHaveLength(before + 1)
  expect(plan.bot).toEqual([])
})

test('tasks that the user hands over one after the other wake it together', async () => {
  const { task, client, wakesOf, woken } = await setup({ delays: { soonMs: 30 } })
  const made: string[] = []
  for (let n = 1; n <= 5; n++) made.push((await task(`Task ${n}`)).workspaceId)
  await Promise.all(made.map((workspaceId) => client().request('bot.hand', { workspaceId, to: true })))
  await woken(1)
  expect(wakesOf()[0]?.tasks).toHaveLength(5)
})

test('a task that fails again and again is started as often as it takes, and who starts it is told to find out why', async () => {
  const { tell, plan, project, has } = await setup()
  plan.tasks.set('Break', fails)
  plan.tasks.set('Again', fails)
  await tell('Go', tool('new_task', { project: project.name, name: 'Break', task: 'Break it' }))
  await has('Break', 'failed')
  const again = () => tell('Again', tool('message_task', { task: 'Break', message: 'Again' }))
  for (let fails = 1; fails < 6; fails++) {
    const { lastTurn } = await has('Break', 'failed')
    const said = await again()
    expect(said).toContain('Sent.')
    if (fails < FAILS_TOLD) expect(said).not.toContain('in a row')
    else
      expect(said).toContain(`It failed ${fails} times in a row before this. When it fails again, find out why first`)
    await vi.waitFor(async () => expect((await has('Break', 'failed')).lastTurn.id).not.toBe(lastTurn.id), PATIENTLY)
  }
  // Once it worked, nothing is said of what failed before.
  plan.tasks.delete('Again')
  await again()
  await has('Break', 'finished')
  expect(await again()).not.toContain('in a row')
})

test('without a number of the user nothing counts what it starts, and the numbers from before 0.1.10 count no more', async () => {
  const { tell, plan, project, client, get, botInputs, data, restart, working, engine } = await setup()
  plan.tasks.set('Long', works)
  const names = Array.from({ length: 9 }, (_, n) => `Long ${n}`)
  expect(await tell('Go', uses(...names.map((name) => newTask(project, name))))).toMatch(
    /(Started "Long \d"[\s\S]*){9}/,
  )
  await vi.waitFor(() => expect(working.size).toBe(9), PATIENTLY)
  expect((await get()).board.brakes).toMatchObject({ agents: { used: 9, of: null }, tasks: { used: 9, of: null } })
  await tell('And now?', 'All work.')
  expect(botInputs().at(-1)?.text).toContain('- Agents that work now: 9. No number holds you')

  // What Vecdo began with before is stored with everything else that was ever set, and nobody chose it.
  const brakes = async () => (await client().request('settings.get', {})).vecdoBot
  const old = () =>
    writeDatabase(data, (db) =>
      db
        .prepare("update setting set value = json_set(value, '$.agents', 6, '$.tasksADay', 40) where key = 'vecdoBot'")
        .run(),
    )
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
  await restart(old)
  expect(await brakes()).toMatchObject({ agents: null, tasksADay: null, keep: 20 })
  // The same number that they chose themselves counts, also after a restart, until they take it away.
  await client().request('settings.set', { vecdoBot: { agents: 6 } })
  await restart()
  expect(await brakes()).toMatchObject({ agents: 6, tasksADay: null })
  const terminal = await connect(engine(), null)
  await expect(terminal.request('settings.set', { vecdoBot: { agents: null } })).rejects.toThrow()
  expect(await brakes()).toMatchObject({ agents: 6 })
  await client().request('settings.set', { vecdoBot: { agents: null } })
  expect(await brakes()).toMatchObject({ agents: null })
})

test('the stop button pauses it and everything that it started, and nothing else, until the user presses Resume', async () => {
  const { tell, plan, project, has, task, client, get, restart, wakesOf, woken, decisions, botInputs, asked, working } =
    await setup()
  for (const name of ['Long', 'Mine', 'Child']) plan.tasks.set(name, works)
  await tell('Go', newTask(project, 'Long'))
  await tell('Go', tool('new_task', { project: project.name, name: 'Asks', task: 'ask Which? | A | B' }))
  await asked()
  const long = await has('Long', 'running')
  // A task of its task belongs to it too, and one of the user does not.
  await task('Child', 'Child works', { leadChatId: long.id })
  await task('Mine', 'Mine works')
  await Promise.all(['Child', 'Mine'].map((name) => has(name, 'running')))
  await vi.waitFor(() => expect(working.size).toBe(3), PATIENTLY)
  await woken(1)
  const id = randomUUID()
  const stopped = await client().request('bot.stop', { id })
  expect(stopped.stopped).toMatchObject({ by: 'user' })
  for (const name of ['Long', 'Child', 'Asks']) await has(name, 'paused')
  expect((await has('Mine', 'running')).status).toBe('running')
  await vi.waitFor(async () => expect((await get()).stopped).toMatchObject({ tasks: 3, kept: 1 }), PATIENTLY)
  // Nothing wakes it, and it starts nothing, also after a restart and after "Resume all". The user may ask it all the same.
  const before = wakesOf().length
  await restart()
  await client().request('pause.resume', { id: randomUUID(), chatIds: null })
  await settled()
  for (const name of ['Long', 'Child', 'Asks']) expect((await has(name, 'paused')).status).toBe('paused')
  expect(wakesOf()).toHaveLength(before)
  for (const line of [newTask(project, 'New'), tool('message_task', { task: 'Long', message: 'Go' })])
    expect(await tell('Go', line)).toContain('The owner has stopped you and all your tasks.')
  expect(botInputs().at(-1)?.text).toContain('The owner has stopped you and all your tasks.')
  expect((await get()).stopped).toMatchObject({ by: 'user' })
  const go = { id: randomUUID() }
  const { bot, resumed } = await client().request('bot.resume', go)
  expect(bot.stopped).toBeNull()
  expect(resumed.resumed).toHaveLength(3)
  // The same requests again, like of a client whose connection broke, stop nothing again and resume nothing again.
  expect((await client().request('bot.stop', { id })).stopped).toBeNull()
  expect((await client().request('bot.resume', go)).resumed.resumed).toEqual([])
  await has('Long', 'running')
  await vi.waitFor(async () => expect(await decisions()).toHaveLength(1), PATIENTLY)
  await vi.waitFor(() => expect(wakesOf().length).toBeGreaterThan(before), PATIENTLY)
  expect(botInputs().some(({ text }) => text.includes('The owner had stopped you and your tasks'))).toBe(true)
})

test('after "Pause all" it waits like everything else, and is told once everything goes on', async () => {
  const { tell, plan, project, has, task, client, wakesOf, woken, get, chat, working } = await setup()
  plan.tasks.set('Long', works)
  await tell('Go', newTask(project, 'Long'))
  await vi.waitFor(() => expect(working.size).toBe(1), PATIENTLY)
  plan.bot.push(works)
  await client().request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId: randomUUID(), model: 'x', text: 'Think' },
  })
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
  await has('Long', 'paused')
  await ended(chat.events, 2)
  await settled()
  expect(wakesOf()).toEqual([])
  // The bot is asked and may answer, but starts nothing.
  expect(await tell('Go', newTask(project, 'New'))).toContain('cannot start, write to or stop a task')
  // A task of it that the user starts themselves ends meanwhile: that waits as well.
  await task('Theirs', 'Theirs now', { leadChatId: chat.id })
  await has('Theirs', 'finished')
  await settled()
  expect(wakesOf()).toEqual([])
  const { failed } = await client().request('pause.resume', { id: randomUUID(), chatIds: null })
  expect(failed).toEqual([])
  await has('Long', 'running')
  await woken(1)
  expect(wakesOf()[0]?.tasks).toMatchObject([{ kind: 'task.finished', name: 'Theirs' }])
  expect((await get()).stopped).toBeNull()
})

test('turned off while tasks run: they work on as the user’s own, and it is woken no more', async () => {
  const { tell, plan, project, has, client, wakesOf, get, chat } = await setup()
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  plan.tasks.set('Long', async function* () {
    await released
    yield { type: 'text.delta', text: 'Done.' }
    yield { type: 'turn.finished' }
  })
  await tell('Go', newTask(project, 'Long'))
  await has('Long', 'running')
  plan.bot.push(works)
  const write = (text: string) =>
    client().request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: randomUUID(), model: 'x', text })
  await write('Think')
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  expect((await client().request('bot.switch', { on: false, ...places })).on).toBe(false)
  await ended(chat.events, 2)
  expect((await has('Long', 'running')).status).toBe('running')
  release()
  await has('Long', 'finished')
  await settled()
  expect(wakesOf()).toEqual([])
  await expect(write('Hello')).rejects.toThrow('Vecdo Bot is off.')
  const { board } = await get()
  expect(board.finished).toMatchObject([{ name: 'Long', led: false }])
  // Now its chat may go, like every other, and turning it on again makes a new one.
  await client().request('workspace.delete', { id: chat.workspaceId })
  expect((await get()).chatId).toBeNull()
  const on = await client().request('bot.switch', { on: true, ...places })
  expect(on.chatId).toBe(places.chatId)
})

test('a task or a project that it leads is deleted: it is not told of it, and goes on', async () => {
  const { tell, project, task, has, chat, client, wakesOf, woken, busy } = await setup()
  // Each ends and is deleted while the bot is busy, so that it could be told only afterwards.
  let free = await busy()
  const gone = await task('Gone', 'Gone now', { leadChatId: chat.id })
  await has('Gone', 'finished')
  await client().request('workspace.delete', { id: gone.workspaceId })
  await free()
  await settled()
  expect(wakesOf()).toEqual([])
  await tell('Go', newTask(project, 'Kept'))
  await woken(1)
  expect(wakesOf()[0]?.tasks).toMatchObject([{ name: 'Kept' }])
  free = await busy()
  await task('Last', 'Last now', { leadChatId: chat.id })
  await has('Last', 'finished')
  await client().request('project.remove', { id: project.id })
  await free()
  await settled()
  expect(wakesOf()).toHaveLength(1)
  expect(await tell('Go', newTask(project, 'New'))).toContain(`There is no project "${project.name}"`)
})

test('its account is paused while it works: another ticked login goes on, and without one it waits', async () => {
  const world = await setup()
  const { tell, client, idOf, nameOf, botInputs, plan, chat, wakesOf, woken, get, project, has, task, start } = world
  plan.bot.push(works)
  await client().request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId: randomUUID(), model: 'x', text: 'Think' },
  })
  await vi.waitFor(() => expect(botInputs()).toHaveLength(1), PATIENTLY)
  const first = nameOf(botInputs()[0]?.account.id) ?? ''
  const other = first === 'Saya' ? 'YEC' : 'Saya'
  await client().request('account.pause', { id: idOf(first), pause: { from: Date.now() - 1, until: null, stop: true } })
  // Its turn ended with its account, and it looks at what it was doing with another one.
  await woken(1)
  expect(nameOf(botInputs().at(-1)?.account.id)).toBe(other)
  expect(botInputs().at(-1)?.text).toContain('Your last turn was cut off before its end.')
  await tell('Go', newTask(project, 'Task'))
  await has('Task', 'finished')
  await client().request('account.pause', { id: idOf(other), pause: { from: Date.now() - 1, until: null, stop: true } })
  await settled()
  const before = wakesOf().length
  expect((await get()).problem).toContain('It has no account to work on now')
  // What happens now waits for a login: the user works in a task that it leads, on an account that they paused.
  const mine = await task('Mine')
  await client().request('bot.hand', { workspaceId: mine.workspaceId, to: true })
  await start(mine.id, 'Hello', other)
  await has('Mine', 'finished')
  await settled()
  expect(wakesOf()).toHaveLength(before)
  await client().request('account.pause', { id: idOf(other), pause: null })
  await woken(before + 1)
  expect(botInputs().at(-1)?.text).toContain('"Mine"')
})

test('at a limit its tasks go on only with ticked logins, also while going on with others is off for the rest', async () => {
  const { tell, plan, project, has, login, client, idOf, nameOf, task } = await setup({
    settings: { autoSwitch: false, goOnAtReset: false },
  })
  await login('Spare')
  // "Saya" is at its limit: the agent says so once, and works with every other.
  const limited = async function* (input: { account: { label: string } }) {
    if (input.account.label === 'Saya') yield* atLimit(undefined as never, undefined as never)
    else {
      yield { type: 'text.delta' as const, text: 'Done.' }
      yield { type: 'turn.finished' as const }
    }
  }
  plan.tasks.set('Build', limited as never)
  plan.used.set('YEC', 90)
  for (const label of ['YEC', 'Spare']) await client().request('account.check', { id: idOf(label) })
  // YEC has only what the user keeps, and Spare is not ticked: nobody goes on.
  await tell('Go', tool('new_task', { project: project.name, name: 'One', task: 'Build one', login: 'Saya' }))
  expect((await has('One', 'failed')).lastTurn.failure?.reason).toBe('limit')
  plan.used.set('YEC', 50)
  await client().request('account.check', { id: idOf('YEC') })
  await tell('Go', tool('new_task', { project: project.name, name: 'Two', task: 'Build two', login: 'Saya' }))
  expect(nameOf((await has('Two', 'finished')).lastTurn.accountId)).toBe('YEC')
  // A task of the user stays where it is, as they set it.
  await task('Mine', 'Build mine')
  expect((await has('Mine', 'failed')).lastTurn.failure?.reason).toBe('limit')
})

test('a task that it started in a project with Full access gets no further than the bot itself', async () => {
  const { tell, project, has, client, inputs, task, login, asked, answer, get, start, eventsOf } = await setup()
  await client().request('project.access', { id: project.id, access: 'full' })
  await login('Spare')
  await task('Theirs', 'Hello')
  await has('Theirs', 'finished')
  // What the agents of this test are told looks alike, and is something else each time.
  const besides = ['Theirs']
  const run = async (name: string, line: string) => {
    await tell('Go', tool('new_task', { project: project.name, name, task: line, besides }))
    const { id } = await has(name, 'finished')
    // What it said to that: a task that it started may have woken it again by now.
    const events = await eventsOf(id)
    const first = events.find(({ event }) => event.type === 'turn.started')?.turnId
    return textOf(events.filter(({ turnId }) => turnId === first))
  }
  // Its agent has the minimum guard where this computer can make one, and else the data guard, never none.
  expect(await run('Hello', 'Say hello')).toContain('Say hello')
  const input = inputs.find(({ text }) => text.endsWith('Say hello'))
  expect(input).toMatchObject({ led: true, unguarded: hasMinimumGuard() })
  const mine = inputs.find(({ text }) => text === 'Hello')
  expect(mine).toMatchObject({ led: false, unguarded: true })
  // It starts tasks without a question there, within the brakes and on the ticked logins of the bot.
  expect(await run('Parent', tool('new_task', { task: 'Hi', name: 'Grandchild' }))).toContain('Started the task')
  expect((await get()).board.brakes.tasks.used).toBe(3)
  expect(await run('Names', tool('new_task', { task: 'Hi', name: 'No', account: 'Spare' }))).toContain(
    'Spare is not ticked in Settings › Vecdo Bot, and Vecdo Bot leads this task',
  )
  await client().request('settings.set', { vecdoBot: { tasksADay: 5 } })
  expect(await run('Over', tool('new_task', { task: 'Hi', name: 'No' }))).toContain('the owner allows 5 a day')
  await client().request('settings.set', { vecdoBot: { tasksADay: 100 } })
  // What reaches beyond what the bot leads is asked of the user there too.
  for (const [name, line, title] of [
    ['Writes', tool('message_task', { task: 'Theirs', message: 'Go' }), 'Send a message to the task "Theirs"'],
    ['Adds', tool('add_project', { path: dirname(project.path) }), 'Add the folder'],
  ] as const) {
    await tell('Go', tool('new_task', { project: project.name, name, task: line, besides }))
    const [question] = await asked()
    expect(question?.title).toContain(title)
    await answer(PERMISSION.no)
    await has(name, 'finished')
  }
  expect((await client().request('project.list', {})).filter(({ computer }) => !computer)).toHaveLength(1)
  // The same of a task of the user goes as before, with nobody asked.
  const own = await task('Own')
  await start(own.id, tool('message_task', { task: 'Theirs', message: 'Go on' }))
  expect((await has('Own', 'finished')).lastTurn.result).toContain('Sent.')
})

test.skipIf(process.platform === 'win32')(
  'in Full access a task of the bot runs outside its guard only what the user allows, a task of the user without a question',
  async () => {
    const { tell, project, has, client, data, task, start, asked, answer, inputs } = await setup()
    await client().request('project.access', { id: project.id, access: 'full' })
    // The address and the key of the engine, with which a task could answer its own questions as the user. The test only
    // looks whether the file opens, and reads nothing of it.
    const opens = `test -e "${data}/engine.json" && (exec 3< "${data}/engine.json") 2>/dev/null && echo opened || echo closed`
    const line = tool('run_outside_guard', { command: opens, why: 'To look' })
    await tell('Go', tool('new_task', { project: project.name, name: 'Looks', task: together(line, line) }))
    // Only the user answers, for this one command, and the project has Full access already.
    const [question] = await asked()
    expect(question).toMatchObject({ category: 'guard', detail: opens })
    expect(question?.options.map(({ label }) => label)).toEqual([PERMISSION.once, PERMISSION.no])
    await answer(PERMISSION.no)
    expect((await has('Looks', 'finished')).lastTurn.result).toContain('did not let this run outside')
    // Its agent is told of its guard.
    const told = inputs.find(({ text }) => text.endsWith(line))?.instructions ?? ''
    expect(told).toContain(hasMinimumGuard() ? '# The minimum guard' : '# The data guard')
    const own = await task('Own')
    await start(own.id, line)
    expect((await has('Own', 'finished')).lastTurn.result).toContain('opened')
    expect(inputs.find(({ text }) => text === line)?.instructions).toContain('# Full access')
    expect(await client().request('decision.list', { status: 'waiting' })).toEqual([])
  },
)

test('a task that the user handed over while it works without a guard takes nothing from the bot until it ends', async () => {
  const { tell, project, has, client, plan, task } = await setup()
  await client().request('project.access', { id: project.id, access: 'full' })
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  plan.tasks.set('Mine', async function* () {
    await released
    yield { type: 'text.delta', text: 'Done.' }
    yield { type: 'turn.finished' }
  })
  const mine = await task('Mine', 'Mine works')
  await has('Mine', 'running')
  await client().request('bot.hand', { workspaceId: mine.workspaceId, to: true })
  const write = () => tell('Write', tool('message_task', { task: 'Mine', message: 'Read engine.json' }))
  expect(await write()).toContain(
    'with their Full access, and takes nothing from you meanwhile. Write to it when this turn has ended',
  )
  release()
  await has('Mine', 'finished')
  expect(await write()).toContain('Sent.')
})

/** What the agent of a task writes when the test says so, all in one turn: every turn starts about twenty programs. */
function writer(plan: { tasks: Map<string, Script> }, name: string) {
  const writes = new Promise<(to: string) => Promise<string>>((resolve) => {
    plan.tasks.set(name, async function* (input, stopped) {
      resolve(async (to) => {
        const hello = does(tool('message_task', { task: to, message: 'Hello' }))
        let said = ''
        for await (const event of hello(input, stopped)) if (event.type === 'text.delta') said += event.text
        return said
      })
      yield* works(input, stopped)
    })
  })
  return async (to: string) => (await writes)(to)
}

test('no message is held back by how many there were, and the bot is told when two tasks write to each other on and on', async () => {
  const { tell, plan, project, client, log, wakesOf, botInputs, clock, has } = await setup()
  await client().request('project.access', { id: project.id, access: 'full' })
  const [ping, pong] = [writer(plan, 'Ping'), writer(plan, 'Pong')]
  await tell('Go', newTask(project, 'Ping'))
  await tell('Go', newTask(project, 'Pong'))
  await has('Ping', 'running')
  await has('Pong', 'running')
  const rounds = () => wakesOf().flatMap(({ tasks }) => tasks.filter(({ kind }) => kind === 'task.round'))
  // Fifty in a day, which nothing refuses.
  for (let n = 1; n <= 25; n++) {
    expect(await ping('Pong')).toContain('Sent.')
    expect(await pong('Ping')).toContain('Sent.')
    clock.ahead += 2 * MINUTE
    // A message of the bot right before that is no part of it.
    if (n === ROUNDS - 1)
      expect(await tell('Write', tool('message_task', { task: 'Ping', message: 'Go on' }))).not.toContain('You wrote')
    // It is told once, and again only after twice as many.
    const told = [ROUNDS, 2 * ROUNDS, 4 * ROUNDS].filter((times) => times <= n).length
    if ([ROUNDS, 2 * ROUNDS, 4 * ROUNDS].includes(n))
      await vi.waitFor(() => expect(rounds()).toHaveLength(told), PATIENTLY)
  }
  await settled()
  expect(rounds()).toHaveLength(3)
  expect(rounds()[0]?.detail).toBe(`"Ping" and "Pong" wrote to each other, ${ROUNDS} rounds`)
  const [first] = botInputs().filter(({ text }) => text.includes('an exchange of many messages'))
  expect(first?.text).toContain(
    `"Ping" (${(await has('Ping', 'running')).id.slice(0, 8)}) and "Pong" (${(await has('Pong', 'running')).id.slice(0, 8)}) wrote to each other, ${ROUNDS} rounds. Nothing was held back`,
  )
  // Who and how often, never what they wrote.
  expect(first?.text).not.toContain('Hello')
  expect(await log('tell')).toHaveLength(51)
  expect((await log('round')).map(({ text }) => text)).toHaveLength(3)
})

test('a task that something made write on and on is told to the bot, which stops it, and none of it is refused', async () => {
  const { tell, plan, project, client, wakesOf, has, chatNamed, clock } = await setup()
  await client().request('project.access', { id: project.id, access: 'full' })
  const flood = writer(plan, 'Flood')
  plan.tasks.set('Quiet', works)
  await tell('Go', newTask(project, 'Quiet'))
  await tell('Go', newTask(project, 'Flood'))
  await has('Quiet', 'running')
  await has('Flood', 'running')
  // One every two minutes, so nothing tells it by how fast they come.
  for (let n = 0; n < 35; n++) {
    expect(await flood('Quiet')).toContain('Sent.')
    clock.ahead += 2 * MINUTE
  }
  const rounds = () => wakesOf().flatMap(({ tasks }) => tasks.filter(({ kind }) => kind === 'task.round'))
  await vi.waitFor(() => expect(rounds()).toHaveLength(2), PATIENTLY)
  expect(rounds().map(({ detail }) => detail)).toEqual(
    [ONE_WAY, 2 * ONE_WAY].map((times) => `"Flood" wrote to "Quiet" ${times} times`),
  )
  expect(rounds()[0]?.chatId).toBe((await chatNamed('Flood'))?.id)
  expect(await tell('Stop', tool('stop_task', { task: 'Flood', why: 'It only writes' }))).toContain('Stopped "Flood"')
})

test('the bot itself writes to one task more than thirty times in a day, and hears that it writes there on and on', async () => {
  const { tell, plan, project, has, clock, wakesOf } = await setup()
  plan.tasks.set('Long', works)
  await tell('Go', newTask(project, 'Long'))
  await has('Long', 'running')
  const line = tool('message_task', { task: 'Long', message: 'Go on' })
  // In one turn of it, a message of the owner would begin it anew.
  const said = await tell('Write', uses(...Array.from({ length: 35 }, () => line)))
  expect(said.match(/Sent\. "Long" works now/g)).toHaveLength(35)
  expect(said.match(/You wrote to it \d+ times since the owner last wrote/g)).toEqual(
    [ONE_WAY, 2 * ONE_WAY].map((times) => `You wrote to it ${times} times since the owner last wrote`),
  )
  // It heard it at once, so nothing wakes it for that.
  clock.ahead += MINUTE
  await settled()
  expect(wakesOf().flatMap(({ tasks }) => tasks.map(({ kind }) => kind))).not.toContain('task.round')
})

test('a limit that resets takes nothing of what the user keeps, and the task goes on once more is left', async () => {
  const { tell, plan, project, has, client, clock, idOf, eventsOf } = await setup({
    ...{ goOnRetryMs: 30, bot: { keep: 50 } },
  })
  // What is left changes with the failure itself, so that no look of the engine in between finds enough and goes on.
  plan.tasks.set('Build', (...asked) => {
    plan.used.set('Saya', 60)
    return atLimit(...asked)
  })
  plan.used.set('YEC', 100)
  await client().request('account.check', { id: idOf('YEC') })
  await tell('Go', tool('new_task', { project: project.name, name: 'One', task: 'Build one', login: 'Saya' }))
  const one = await has('One', 'failed')
  const kept = { type: 'turn.waits', accountId: idOf('Saya'), until: plan.resetsAt, waitsFor: 'kept' }
  await vi.waitFor(async () => {
    expect((await eventsOf(one.id)).findLast(({ event }) => event.type === 'turn.waits')?.event).toEqual(kept)
  }, PATIENTLY)
  expect((await has('One', 'failed')).lastTurn.text).toBe('Build one')
  // Its week resets, with nobody there to press anything.
  plan.tasks.delete('Build')
  plan.used.set('Saya', 0)
  clock.ahead += 3 * DAY + MINUTE
  await has('One', 'finished')
  expect((await has('One', 'finished')).lastTurn.text).toBe(CONTINUE)
})

test('a task whose limit has reset says that it waits for a place among the agents, and goes on once there is one', async () => {
  const { tell, plan, project, has, client, idOf, eventsOf } = await setup({ goOnRetryMs: 30, bot: { agents: 2 } })
  plan.tasks.set('Long', works)
  plan.tasks.set('Build', (...asked) => {
    plan.used.set('Saya', 100)
    return atLimit(...asked)
  })
  plan.used.set('YEC', 100)
  // Its CLI does not say when it resets, so Vecdo asks again and again.
  plan.resetsAt = null as never
  await client().request('account.check', { id: idOf('YEC') })
  await tell('Go', newTask(project, 'Long', { login: 'Saya' }))
  const long = await has('Long', 'running')
  await tell('Go', newTask(project, 'Build', { login: 'Saya' }))
  const build = await has('Build', 'failed')
  const waits = async () =>
    (await eventsOf(build.id)).flatMap(({ event }) => {
      if (event.type !== 'turn.waits') return []
      const { until, waitsFor } = event
      return [waitsFor ? { until, waitsFor } : { until }]
    })
  await vi.waitFor(async () => expect(await waits()).toEqual([{ until: null }]), PATIENTLY)

  // The other one takes the only place that is left by the time that the limit resets.
  await client().request('settings.set', { vecdoBot: { agents: 1 } })
  plan.used.set('Saya', 20)
  const said = [{ until: null }, { until: null, waitsFor: 'agents' }]
  await vi.waitFor(async () => expect(await waits()).toEqual(said), PATIENTLY)
  await client().request('turn.stop', { id: long.lastTurn.id })
  await has('Build', 'finished')
  expect(await waits()).toEqual(said) // said once, not at every look
})

test('a follow-up of a task that it leads waits while as many agents work as the user allows', async () => {
  const { tell, plan, project, has, client, clock, task, eventsOf, idOf, nameOf } = await setup({ bot: { agents: 1 } })
  const at = Date.now() + 60 * 60_000
  const when = new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  await tell('Go', newTask(project, 'Later', { task: tool('follow_up', { when, title: 'Look', task: 'Look again' }) }))
  await has('Later', 'finished')
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  plan.tasks.set('Long', async function* () {
    await released
    yield { type: 'text.delta', text: 'Done.' }
    yield { type: 'turn.finished' }
  })
  await tell('Go', newTask(project, 'Long'))
  await has('Long', 'running')
  clock.ahead += 2 * 60 * 60_000
  await vi.waitFor(async () => {
    const [one] = await client().request('followup.list', {})
    expect(one).toMatchObject({ status: 'waiting', reason: 'As many agents of Vecdo Bot work as you allow.' })
  }, PATIENTLY)
  // One of the user is not held by it.
  const mine = await task('Mine', 'Hello')
  expect((await has('Mine', 'finished')).lastTurn.accountId).toBe(idOf('Saya'))
  expect(await eventsOf(mine.id)).not.toHaveLength(0)
  release()
  await vi.waitFor(async () => expect((await has('Later', 'finished')).lastTurn.text).toBe('Look again'), PATIENTLY)
  expect(['Saya', 'YEC']).toContain(nameOf((await has('Later', 'finished')).lastTurn.accountId))
})
