import { randomUUID } from 'node:crypto'
import { type ChatEvent, type Decision, PERMISSION, type Project } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { hasMinimumGuard } from '../src/guard.ts'
import { clock } from '../src/vecdo-bot-board.ts'
import { temporaryRepository, writeDatabase } from './helpers.ts'
import {
  DAY,
  does,
  HOUR,
  MINUTE,
  PATIENTLY,
  replies,
  type Script,
  says,
  settled,
  setup,
  tool,
  type World,
} from './vecdo-bot-setup.ts'

// A whole project that the user hands to Vecdo Bot, as the owner chose on 2026-12-23: all its tasks and those that begin
// there later, until a time or until they take it back. And what that must never become: more than they meant, longer
// than they said, or against what they keep for themselves.

const isLeft = ({ status, bot }: Decision) => status === 'waiting' && bot?.did === 'left'
const looks = ({ status, bot }: Decision) => status === 'waiting' && bot?.did === 'looks'
const waits = ({ status }: Decision) => status === 'waiting'

/** What the owner does with whole projects and with tasks, and what the bot leads then. */
function hands({ client, project, get }: World) {
  const until = (time: number | null | undefined) => (time === undefined ? {} : { until: time })
  return {
    handProject: (to: boolean, time?: number | null, projectId = project.id): Promise<Project> =>
      client().request('bot.handProject', { projectId, to, ...until(time) }),
    hand: (workspaceId: string, to: boolean, time?: number | null) =>
      client().request('bot.hand', { workspaceId, to, ...until(time) }),
    /** The project as every client sees it. */
    now: async () => (await client().request('project.list', {})).find(({ id }) => id === project.id),
    task: async (id: string) => (await client().request('workspace.list', {})).find((one) => one.id === id),
    /**
     * The names of the tasks that it leads, of those on its board. What finished is there only on its day, so a test that
     * moves the clock takes tasks that failed.
     */
    led: async () => {
      const { working, waiting, finished, failed } = (await get()).board
      return [...working, ...waiting, ...finished, ...failed]
        .flatMap((task) => (task.led ? [task.name] : []))
        .toSorted()
    },
  }
}

const another = ({ client }: World) =>
  client().request('project.add', { id: randomUUID(), path: temporaryRepository() })

/** What a task is told that fails at once. */
const BROKE = 'fail invalid'

/** The cards that the engine showed for what the owner asked the bot to lead. */
const cardsOf = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'lead.asked' ? [event] : []))
/** A time as the bot writes it, to the minute. */
const minute = (time: number) => Math.ceil(time / MINUTE) * MINUTE

/** What its chat says of what was handed over. */
const saidOf = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'handed' ? [event] : []))

/** Something that a script waits for, until the test lets it go on. */
function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { open: () => open(), opened }
}

test('a project brings all its tasks and those that begin later, whoever starts them, and no other project', async () => {
  const world = await setup()
  const { task, start, has, woken, wakesOf, log, client, idOf, project, botInputs } = world
  const { handProject, led } = hands(world)
  const other = await another(world)
  await task('Mine', 'Hello')
  const beside = await task('Beside', 'Hello', { in: other.id })
  for (const name of ['Mine', 'Beside']) await has(name, 'finished')
  expect(await led()).toEqual([])

  expect(await handProject(true)).toMatchObject({ handedAt: expect.any(Number), handedUntil: null })
  // Asked again, like by a client whose connection broke, it is handed over once.
  await handProject(true)
  await woken(1)
  expect(await log('handed')).toHaveLength(1)
  expect(wakesOf()).toEqual([{ tasks: [], projects: [project.name] }])
  expect((await log('wake')).map(({ text }) => text)).toEqual(['Vecdo woke it: 1 project was handed over.'])
  const told = botInputs().at(-1)?.text
  expect(told).toContain(`handed you the whole project "${project.name}", with 1 task now, until they take it back.`)
  expect(told).toContain(`- The owner handed you the whole project "${project.name}" until they take it back.`)
  expect(await led()).toEqual(['Mine'])

  // A new one of the owner, one of a chat in the other project, and a run of an automation.
  await task('Later', 'Hello')
  await task('From beside', 'Hello', { leadChatId: beside.id })
  const id = randomUUID()
  const later = `${String((new Date(Date.now()).getHours() + 6) % 24).padStart(2, '0')}:00`
  await client().request('automation.save', {
    ...{ id, projectId: project.id, name: 'Nightly', prompt: 'Checked.', accountId: idOf('Saya'), model: 'sonnet' },
    schedule: { days: [1], times: [later] },
  })
  await client().request('automation.run', { id, runId: randomUUID() })
  await vi.waitFor(async () => expect(await led()).toHaveLength(4), PATIENTLY)
  expect(await led()).toEqual(expect.arrayContaining(['From beside', 'Later', 'Mine']))
  await start(beside.id, 'Again')
  await vi.waitFor(() => expect(wakesOf().flatMap(({ tasks }) => tasks)).toHaveLength(2), PATIENTLY)
  await has('Beside', 'finished')
  await settled()
  // It hears of the ends of tasks, but not of a run of an automation that went well, nor of the other project.
  const ends = wakesOf().flatMap(({ tasks }) => tasks.map(({ kind, name }) => `${kind} ${name}`))
  expect(ends.toSorted()).toEqual(['task.finished From beside', 'task.finished Later'])
})

test('what the owner keeps of a project stays theirs with what it split off, until they hand it over anew', async () => {
  const world = await setup({ answers: true })
  const { task, start, has, log, tell, decided } = world
  const { handProject, hand, led, now } = hands(world)
  const kept = await task('Kept', 'Hello')
  const below = await task('Below', 'Hello', { leadChatId: kept.id })
  await task('Other', 'Hello')
  for (const name of ['Kept', 'Below', 'Other']) await has(name, 'finished')
  await handProject(true, Date.now() + HOUR)
  expect(await led()).toEqual(['Below', 'Kept', 'Other'])

  expect(await hand(kept.workspaceId, false)).toMatchObject({ handedAt: null, keptAt: expect.any(Number) })
  await hand(kept.workspaceId, false)
  expect(await log('taken')).toHaveLength(1)
  expect(await led()).toEqual(['Other'])
  // Another time for the project says nothing new about its tasks, nor since when it is handed over.
  const { handedAt } = (await now()) as Project
  expect(await handProject(true, null)).toMatchObject({ handedAt, handedUntil: null })
  expect(await led()).toEqual(['Other'])
  // What they ask is the owner's at once, and the bot reaches neither of them.
  await start(below.id, 'ask Which? | A | B')
  expect((await decided('Which?', waits)).bot).toBeNull()
  const refused = 'You do not lead "Kept": it is the owner\'s own.'
  expect(await tell('Go', tool('message_task', { task: 'Kept', message: 'Go on' }))).toContain(refused)
  expect(await tell('Go', tool('stop_task', { task: 'Below', why: 'It waits' }))).toContain('You do not lead "Below"')

  // This one alone, and then the whole project anew.
  expect(await hand(kept.workspaceId, true)).toMatchObject({ handedAt: expect.any(Number), keptAt: null })
  expect(await led()).toEqual(['Below', 'Kept', 'Other'])
  await hand(kept.workspaceId, false)
  await handProject(false)
  expect(await led()).toEqual([])
  await handProject(true)
  expect(await led()).toEqual(['Below', 'Kept', 'Other'])
})

test('a project that is taken back is all the owner’s at once, also what the bot started and what it checks', async () => {
  const world = await setup({
    ...{ answers: true, gate: { sampled: () => true } },
    settings: { askBefore: { push: true, publish: true, branch: true, backedUp: false } },
  })
  const { task, start, has, log, tell, decided, plan, project, client } = world
  const { handProject, hand, led } = hands(world)
  const other = await another(world)
  const starts = (name: string, where: string) =>
    tell('Go', tool('new_task', { project: where, name, task: `Hello ${name}` }))
  for (const name of ['Started', 'Put away']) await starts(name, project.name)
  await starts('Elsewhere', other.id)
  for (const name of ['Started', 'Put away', 'Elsewhere']) await has(name, 'finished')
  const away = (await has('Put away', 'finished')).workspaceId
  await client().request('workspace.archive', { id: away })
  const own = await task('By itself', 'Hello')
  await hand(own.workspaceId, true)
  const asks = await task('Asks')
  await handProject(true)

  const [began, release] = [gate(), gate()]
  plan.answers.push([{ answer: PERMISSION.once }])
  plan.checks.push(async function* () {
    began.open()
    await release.opened
    yield { type: 'text.delta', text: says('yes') }
    yield { type: 'turn.finished' }
  })
  await start(asks.id, 'run git push -u origin HEAD')
  await began.opened
  expect(await led()).toEqual(['Asks', 'By itself', 'Elsewhere', 'Started'])
  expect(await handProject(false)).toMatchObject({ handedAt: null, handedUntil: null })
  release.open()
  expect((await decided('', isLeft)).bot).toMatchObject({ left: 'Vecdo Bot does not lead the task any more.' })
  expect(await log('allow')).toEqual([])
  expect(await led()).toEqual(['Elsewhere'])
  const all = await client().request('workspace.list', { projectId: project.id })
  expect(all.length).toBeGreaterThan(3)
  for (const one of all) expect(one).toMatchObject({ leadChatId: null, handedAt: null, keptAt: null })
  // Also what was put away, for when it comes back.
  expect(all.find(({ id }) => id === away)?.archivedAt).toEqual(expect.any(Number))
})

test('what is taken back while the bot works on it is no trip wire', async () => {
  const world = await setup({ answers: true })
  const { task, start, asked, plan, get, log, decisions } = world
  const { handProject } = hands(world)
  const names = ['One', 'Two', 'Three', 'Four']
  for (const name of names) await start((await task(name)).id, `ask ${name}? | A | B`)
  await asked(4)
  const [began, release] = [gate(), gate()]
  const late: Script = async function* (input, stopped) {
    began.open()
    await release.opened
    yield* replies(...names.map((name) => ({ to: `${name}?`, answer: 'A' })))(input, stopped)
  }
  plan.bot.push(late)
  await handProject(true)
  await began.opened
  await handProject(false)
  release.open()
  await vi.waitFor(async () => expect((await get()).board.waiting).toHaveLength(4), PATIENTLY)
  await world.woken(1)
  expect(await decisions()).toHaveLength(4)
  expect([await log('refused'), await log('answer'), (await get()).halted]).toEqual([[], [], null])
})

test('when its time is over, what waits for the bot comes to the owner, and its chat says so', async () => {
  const world = await setup({ answers: true })
  const { task, start, has, clock, busy, decided, chat, log, tell, project } = world
  const { handProject, hand, now, led } = hands(world)
  await tell('Go', tool('new_task', { project: project.name, name: 'Started', task: BROKE }))
  const own = await task('Own', BROKE)
  for (const name of ['Started', 'Own']) await has(name, 'failed')
  const asks = await task('Asks')
  const until = Date.now() + 5 * MINUTE
  expect(await handProject(true, until)).toMatchObject({ handedAt: expect.any(Number), handedUntil: until })
  expect(await hand(own.workspaceId, true, until + HOUR)).toMatchObject({ handedUntil: until + HOUR })
  const free = await busy()
  await start(asks.id, 'ask Which? | A | B')
  await decided('Which?', looks)

  clock.ahead += 6 * MINUTE
  const left = 'Vecdo Bot does not lead this task any more.'
  expect((await decided('Which?', isLeft)).bot).toMatchObject({ left })
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(1), PATIENTLY)
  expect(saidOf(chat.events)[0]).toEqual({
    ...{ type: 'handed', did: 'ended', projectIds: [project.id], workspaceIds: [] },
    text: `The time is over for which you handed the project “${project.name}” to Vecdo Bot. It is yours again. It still leads 2 tasks there that it started or that came one by one.`,
  })
  expect(await now()).toMatchObject({ handedAt: null, handedUntil: null })
  expect(await led()).toEqual(['Own', 'Started'])
  await free()

  clock.ahead += HOUR
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(2), PATIENTLY)
  expect(saidOf(chat.events)[1]).toMatchObject({
    ...{ did: 'ended', projectIds: [], workspaceIds: [own.workspaceId] },
    text: 'The time is over for which you handed “Own” to Vecdo Bot. It is yours again.',
  })
  expect(await led()).toEqual(['Started'])
  expect(await log('ended')).toHaveLength(2)
})

test('a task that is handed over only until a time is the owner’s after it, also in a project that stays the bot’s', async () => {
  const world = await setup()
  const { task, has, clock, chat, tell, log } = world
  const { handProject, hand, led } = hands(world)
  await tell('Hello', 'Hi')
  const [first, second] = [await task('First', BROKE), await task('Second', BROKE)]
  await task('First of it', BROKE, { leadChatId: first.id })
  for (const name of ['First', 'Second', 'First of it']) await has(name, 'failed')
  const all = ['First', 'First of it', 'Second']
  await handProject(true)
  await hand(first.workspaceId, false)
  await hand(second.workspaceId, false)
  expect(await led()).toEqual([])
  const until = Date.now() + HOUR
  await hand(first.workspaceId, true, until)
  await hand(second.workspaceId, true, until)
  expect(await led()).toEqual(all)

  clock.ahead += HOUR + MINUTE
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(1), PATIENTLY)
  expect(saidOf(chat.events)[0]).toMatchObject({
    ...{ did: 'ended', projectIds: [], workspaceIds: [first.workspaceId, second.workspaceId] },
    text: 'The time is over for which you handed “First”, “Second” to Vecdo Bot. They are yours again.',
  })
  expect(await led()).toEqual([])

  // The later word counts: handed over with the whole project after that, one stays the bot's and nothing is said of it,
  // unless they give it a time once more.
  const next = Date.now() + HOUR
  await handProject(false)
  await hand(first.workspaceId, true, next)
  await hand(second.workspaceId, true, next)
  await handProject(true)
  await hand(first.workspaceId, true, next)
  const handed = (await log('handed')).length
  // Asked again, like by a client whose connection broke, it is handed over once.
  await hand(first.workspaceId, true, next)
  expect(await log('handed')).toHaveLength(handed)
  expect(await led()).toEqual(all)
  clock.ahead += HOUR + MINUTE
  await vi.waitFor(() => expect(saidOf(chat.events)).toHaveLength(2), PATIENTLY)
  expect(saidOf(chat.events)[1]).toMatchObject({ did: 'ended', workspaceIds: [first.workspaceId] })
  expect(await led()).toEqual(['Second'])
})

test('the time goes on while the bot is off, and taking back works then too', async () => {
  const world = await setup()
  const { task, has, clock, chat, client, get, turnOn, log, tell } = world
  const { handProject, hand, now, led } = hands(world)
  await tell('Hello', 'Hi')
  const mine = await task('Mine', BROKE)
  await has('Mine', 'failed')
  await handProject(true, Date.now() + HOUR)
  const { projectId, workspaceId, chatId } = await get()
  const places = { projectId: projectId ?? '', workspaceId: workspaceId ?? '', chatId: chatId ?? '' }
  const turnOff = () => client().request('bot.switch', { on: false, ...places })
  await turnOff()
  expect(await led()).toEqual([])
  expect(await hand(mine.workspaceId, false)).toMatchObject({ keptAt: expect.any(Number) })
  await turnOn()
  expect(await led()).toEqual([])

  await turnOff()
  clock.ahead += HOUR + MINUTE
  await vi.waitFor(async () => expect(await log('ended')).toHaveLength(1), PATIENTLY)
  expect(await now()).toMatchObject({ handedAt: null, handedUntil: null })
  await turnOn()
  await task('Later', 'Hello')
  await has('Later', 'finished')
  expect(await led()).toEqual([])
  expect(saidOf(chat.events)).toEqual([])
  await expect(turnOff().then(() => handProject(true))).rejects.toThrow('Vecdo Bot is off')
})

test('at most seven days and never a time that is over, and This computer only task by task', async () => {
  const world = await setup()
  const { client, get, project, task } = world
  const { handProject, hand, now } = hands(world)
  const mine = await task('Mine')
  const now0 = Date.now()
  for (const until of [now0 - 1, 0, -DAY]) {
    await expect(handProject(true, until)).rejects.toThrow('That time is over already')
    await expect(hand(mine.workspaceId, true, until)).rejects.toThrow('That time is over already')
  }
  await expect(handProject(true, now0 + 8 * DAY)).rejects.toThrow('At most seven days')
  await expect(hand(mine.workspaceId, true, now0 + 8 * DAY)).rejects.toThrow('At most seven days')
  // What was refused grants nothing, and what was so before stays.
  expect(await now()).toMatchObject({ handedAt: null, handedUntil: null })
  await handProject(true, now0 + DAY)
  await expect(handProject(true, now0 + 8 * DAY)).rejects.toThrow('At most seven days')
  expect(await now()).toMatchObject({ handedUntil: now0 + DAY })

  const { projectId } = await get()
  await expect(handProject(true, null, projectId ?? '')).rejects.toThrow('task by task, not as a whole')
  // Forgotten by Vecdo and added again, it begins anew.
  await client().request('project.remove', { id: project.id })
  const again = await client().request('project.add', { id: project.id, path: project.path })
  expect(again).toMatchObject({ handedAt: null, handedUntil: null })
})

test('its chat says every seven days what is still handed over without an end', async () => {
  const world = await setup()
  const { tell, clock, chat, project, task, has } = world
  const { handProject } = hands(world)
  await tell('Hello', 'Hi')
  await task('Mine', 'Hello')
  await has('Mine', 'finished')
  await handProject(true)
  const weeks = () => saidOf(chat.events).filter(({ did }) => did === 'week')
  clock.ahead += 6 * DAY
  await settled()
  expect(weeks()).toEqual([])
  clock.ahead += DAY + MINUTE
  await vi.waitFor(() => expect(weeks()).toHaveLength(1), PATIENTLY)
  await settled()
  expect(weeks()).toEqual([
    { type: 'handed', did: 'week', text: expect.any(String), projectIds: [project.id], workspaceIds: [] },
  ])
  expect(weeks()[0]?.text).toMatch(
    /^Vecdo Bot still leads for you, until you take it back: “.+” since .+, with 1 task now\.$/,
  )
  clock.ahead += 7 * DAY
  await vi.waitFor(() => expect(weeks()).toHaveLength(2), PATIENTLY)
  // With an end nobody has to be reminded of it.
  await handProject(true, Date.now() + 7 * DAY)
  clock.ahead += 7 * DAY - HOUR
  await settled()
  expect(weeks()).toHaveLength(2)
})

test('a row counts only with the signature of exactly that time', async () => {
  const world = await setup()
  const { task, has, restart, data, project, client } = world
  const { handProject, now, led } = hands(world)
  await task('Mine', 'Hello')
  await has('Mine', 'finished')
  /** Changes the row of the project, like a program that got around the guard. */
  const write = (set: string, ...values: (number | null)[]) =>
    restart(() =>
      writeDatabase(data, (db) => {
        expect(db.prepare(`update project set ${set} where id = ?`).run(...values, project.id).changes).toBe(1)
      }),
    )
  await write('handed_at = 1')
  expect([(await now())?.handedAt, await led()]).toEqual([null, []])

  const until = Date.now() + HOUR
  await handProject(true, until)
  expect(await led()).toEqual(['Mine'])
  // Longer than the user said, or without an end.
  await write('handed_until = ?', until + DAY)
  expect([(await now())?.handedAt, await led()]).toEqual([null, []])
  await write('handed_until = null')
  expect([(await now())?.handedAt, await led()]).toEqual([null, []])
  await write('handed_until = ?', until)
  expect(await led()).toEqual(['Mine'])
  // Taken back, its signature is gone too.
  await handProject(false)
  await write('handed_at = 1, handed_until = ?', until)
  expect([(await now())?.handedAt, await led()]).toEqual([null, []])
  // The signature for one project is none for another, nor one for a task.
  const other = await another(world)
  await client().request('bot.handProject', { projectId: other.id, to: true })
  await write('handed_at = 1, handed_until = null')
  expect(await led()).toEqual([])
})

test('an agent that works without a guard takes no answer from the bot', async () => {
  const world = await setup({ answers: true })
  const { task, start, has, client, project, plan, decided, decisions, inputs, log } = world
  const { handProject } = hands(world)
  await client().request('project.access', { id: project.id, access: 'full' })
  const [goes, first] = [gate(), await task('First')]
  plan.tasks.set('Wait', async function* (input, stopped) {
    await goes.opened
    yield* does('ask After? | A | B')(input, stopped)
  })
  await start(first.id, 'ask Before? | A | B')
  await start((await task('Second')).id, 'Wait')
  expect((await decided('Before?', waits)).bot).toBeNull()
  // Both began as the owner's own, with their Full access. The bot reads the first question, and its answer is only
  // what it would say.
  plan.answers.push([{ to: 'Before?', answer: 'A' }])
  await handProject(true)
  const left = expect.stringContaining('still works without a guard')
  expect((await decided('Before?', isLeft)).bot).toMatchObject({ answer: 'A', left })
  goes.open()
  expect((await decided('After?', isLeft)).bot).toMatchObject({ answer: null, left })
  for (const { id } of await decisions()) await client().request('decision.answer', { id, answer: 'B' })
  await has('Second', 'finished')

  // Its next turn has a guard, and is the bot's.
  plan.answers.push([{ answer: 'A' }])
  await has('First', 'finished')
  await start(first.id, 'ask Next? | A | B')
  expect(await decided('Next?', ({ byBot }) => byBot === true)).toMatchObject({ answer: 'A' })
  expect(inputs.findLast(({ text }) => text.endsWith('ask Next? | A | B'))).toMatchObject({
    ...{ led: true, unguarded: hasMinimumGuard() },
  })
  expect(await log('answer')).toHaveLength(1)
})

test('the bot hears of a task once: through its main chat while that is told, and else itself', async () => {
  const world = await setup({ settings: { wakeLeads: false } })
  const { task, start, has, woken, wakesOf, client } = world
  const { handProject } = hands(world)
  const top = await task('Top', 'Lead')
  await has('Top', 'finished')
  const below = await task('Below', null, { leadChatId: top.id })
  await handProject(true)
  await woken(1)
  await start(below.id, 'Go on')
  await woken(2)
  expect(wakesOf()[1]?.tasks).toMatchObject([{ kind: 'task.finished', name: 'Below' }])
  await client().request('settings.set', { wakeLeads: true })
  await start(below.id, 'Go on')
  await woken(3)
  await settled()
  expect(wakesOf()).toHaveLength(3)
  expect(wakesOf()[2]?.tasks).toMatchObject([{ kind: 'task.finished', name: 'Top' }])
})

test('the owner asks it to lead a whole project until a time: one card says that, and only their press does it', async () => {
  const world = await setup()
  const { tell, task, chat, project } = world
  const { handProject, now, led } = hands(world)
  await task('Mine', BROKE)
  const theirs = await task('Theirs', BROKE, { in: (await another(world)).id })
  const until = minute(Date.now() + DAY)
  const asks = { projects: [project.name.toUpperCase(), project.id], tasks: ['Mine', 'Theirs'], until: clock(until) }
  const said = await tell('Lead the shop and Theirs until tomorrow.', tool('ask_to_lead', asks))
  // Mine comes with its project, so it needs no line of its own.
  expect(cardsOf(chat.events)).toMatchObject([{ projectIds: [project.id], workspaceIds: [theirs.workspaceId], until }])
  const [card] = cardsOf(chat.events)
  expect(card?.text).toContain(
    `until ${clock(until)}? The whole project "${project.name}", "Theirs". Nothing is handed`,
  )
  expect(said).toContain(`It says until ${clock(until)}`)
  expect([await led(), (await now())?.handedAt]).toEqual([[], null])
  await handProject(true, until)
  expect(await led()).toEqual(['Mine'])
  // What it leads already needs no card.
  const again = await tell('Lead the shop.', tool('ask_to_lead', { projects: [project.name], tasks: ['Mine'] }))
  expect(again).toContain(`You lead "${project.name}", "Mine" already.`)
  expect(cardsOf(chat.events)).toHaveLength(1)
  // Without a time of theirs it has no end, which the card and the bot say.
  expect(await tell('And Theirs.', tool('ask_to_lead', { tasks: ['Theirs'] }))).toContain('because you gave no time')
  expect(cardsOf(chat.events).at(-1)).toMatchObject({ projectIds: [], until: null })
})

test('no card says a time that nobody named, or what the owner cannot hand over with it', async () => {
  const world = await setup()
  const { tell, chat, project, get } = world
  const { handProject } = hands(world)
  const asks = (args: Record<string, unknown>) => tell('Lead it.', tool('ask_to_lead', args))
  expect(await asks({ projects: [(await get()).projectId] })).toContain('task by task, not as a whole')
  expect(await asks({ projects: ['Nowhere'] })).toContain('There is no project "Nowhere"')
  expect(await asks({ projects: 'all', tasks: [7] })).toContain('Say which tasks or projects.')
  expect(await asks({ projects: Array(21).fill(project.name) })).toContain('At most 20 tasks and projects')
  const until = (time: string) => asks({ projects: [project.name], until: time })
  expect(await until('2099-12-24')).toContain('the day with its time')
  expect(await until('tomorrow at 8')).toContain('the day with its time')
  expect(await until(clock(Date.now() - HOUR))).toContain('is over already')
  expect(cardsOf(chat.events)).toEqual([])
  // Longer than a week is no choice on the card, so it asks them how long, and the engine takes no such time anyway.
  const long = minute(Date.now() + 14 * DAY)
  expect(await until(clock(long))).toContain('It asks them how long')
  expect(cardsOf(chat.events)).toMatchObject([
    { until: long, text: expect.stringContaining('for at most seven days?') },
  ])
  await expect(handProject(true, long)).rejects.toThrow('At most seven days')
})
