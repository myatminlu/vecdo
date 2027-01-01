import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { terminalSigner } from '../src/device-key.ts'
import { LetDo } from '../src/let-do.ts'
import { connect, writeDatabase } from './helpers.ts'
import {
  afterTurns,
  aside,
  DAY,
  decide,
  does,
  fails,
  hands,
  LET,
  linesOf,
  listOf,
  MINUTE,
  outsideGuard,
  PATIENTLY,
  RAN,
  rowOf,
  type Script,
  SET_ASIDE,
  settled,
  setup,
  stateOf,
  times,
  tool,
  unasked,
  uses,
  wordsOf,
  works,
} from './vecdo-bot-setup.ts'

// What the user decides of the list of what was set aside for them, as the owner chose on 2026-12-24. "Do it" lets its
// task do exactly that, once, and "Drop" is their no. And what it must never become: a yes to anything else, to the same
// a second time, to what changed meanwhile, or from anybody but an app of theirs.

const posix = test.skipIf(process.platform === 'win32')

const RELEASE = 'gh release create v1'
const DEPLOY = 'vercel deploy --prod'

test('what the user lets a task do from their list it does exactly once, and then it is asked again', async () => {
  const world = await unasked()
  const { plan, log, inputs, eventsOf, get, botInputs } = world
  const shop = await aside(world, 'Shop', DEPLOY)
  expect(shop.row).toMatchObject({ detail: DEPLOY, asks: false, times: 1, also: [], consequence: null, backup: null })
  plan.tasks.set(LET, uses(`run ${DEPLOY}`, `run ${DEPLOY}`, 'The rest.'))
  const { aside: yes } = await decide(world, shop.row)
  expect(yes).toMatchObject({ state: 'allowed', letAt: expect.any(Number) })
  expect(yes).not.toHaveProperty('until')
  const said = await afterTurns(world, shop.id, 2)
  expect(times(said, RAN)).toBe(1)
  expect(times(said, SET_ASIDE)).toBe(2)
  expect(said.indexOf(RAN)).toBeLessThan(said.lastIndexOf(SET_ASIDE))
  expect(await stateOf(world, shop.row)).toMatchObject({ state: 'used' })
  // The second one stands on the list anew: what they allowed was one time.
  expect(await listOf(world)).toMatchObject([{ detail: DEPLOY, times: 1 }])
  expect((await listOf(world))[0]?.decisionId).not.toBe(shop.row.decisionId)

  // Its agent hears it from Vecdo, with only its own words quoted, and nothing else with it.
  const told = inputs.findLast(({ text }) => text.includes(LET))?.text ?? ''
  expect(told).toContain(`> ${DEPLOY}`)
  expect(told).toContain('exactly this, once, before you end this answer')
  expect(told).not.toContain('The user writes')
  // For everybody else it is a line of Vecdo, and no word of the user.
  const events = (await eventsOf(shop.id)).map(({ event }) => event)
  const letDo = { decisionId: shop.row.decisionId, what: DEPLOY, asks: false }
  expect(events.filter(({ type }) => type === 'turn.started')[1]).toMatchObject({ byVecdo: true, letDo })
  const answers = events.flatMap((event) => (event.type === 'decision.answered' ? [event] : []))
  expect(answers.map(({ answer, byBot, instead }) => [answer, byBot, instead])).toEqual([
    [PERMISSION.no, true, 'aside'],
    [PERMISSION.once, undefined, 'let'],
    [PERMISSION.no, true, 'aside'],
  ])
  expect((await log('letDo')).map(({ text }) => text)).toEqual([`You let "Shop" do this, once: ${DEPLOY}`])
  expect((await log('done')).map(({ text }) => text)).toEqual([`Runs now, as you let it, in "Shop": ${DEPLOY}`])
  // Nobody learns from it, and the bot was never asked.
  expect((await get()).learned?.rules).toEqual([])
  expect(botInputs().filter(({ text }) => text.includes(DEPLOY))).toEqual([])
})

test('how it ended is what the engine saw, and one that failed is not done again without a new yes', async () => {
  const world = await unasked()
  const { plan, client } = world
  const endsOf = async (line: string) =>
    (await client().request('decision.list', {}))
      .filter(({ detail, aside }) => detail === line && aside?.state === 'used')
      .map(({ aside }) => aside?.ended ?? null)
  const lets = async (name: string, line: string, ...then: string[]) => {
    const { row, id } = await aside(world, name, line)
    plan.tasks.set(LET, uses(...then, 'It is done, all went well.'))
    await decide(world, row)
    return { row, said: await afterTurns(world, id, 2) }
  }
  // What its agent says of it counts nowhere, and the same line is asked again after it failed.
  const failed = await lets('Shop', DEPLOY, `run ${DEPLOY} — fails: Error: no such project`, `run ${DEPLOY}`)
  expect(times(failed.said, RAN)).toBe(1)
  expect(times(failed.said, SET_ASIDE)).toBe(2)
  expect(await stateOf(world, failed.row)).toMatchObject({ state: 'used', ended: 'failed' })
  // That of the list, and the one that its task came to.
  expect(await endsOf(DEPLOY)).toEqual(['failed', 'failed'])
  expect(await listOf(world)).toMatchObject([{ detail: DEPLOY, times: 1 }])
  await settled()
  expect(times(await wordsOf(world, failed.row.chatId), RAN)).toBe(1)

  const well = await lets('Blog', RELEASE, `run ${RELEASE}`)
  expect(await stateOf(world, well.row)).toMatchObject({ state: 'used', ended: 'well' })
  // The end of a line that hides how one of its programs ended says nothing of it.
  const hides = `${RELEASE} | tail -1`
  const hidden = await lets('Docs', hides, `run ${hides}`)
  expect(await stateOf(world, hidden.row)).toMatchObject({ state: 'used' })
  expect(await endsOf(hides)).toEqual([null, null])
})

posix('outside the guard, where Vecdo runs it itself, it knows how it ended too', async () => {
  const world = await unasked()
  const { plan, has } = world
  for (const [name, line, ended] of [
    ['Shop', 'ls ./nothing-of-that-name', 'failed'],
    ['Blog', 'ls .', 'well'],
  ] as const) {
    plan.tasks.set(name, outsideGuard(line))
    const made = await world.task(name, name)
    await has(name, 'finished')
    const row = await rowOf(world, line)
    plan.tasks.set(LET, outsideGuard(line))
    await decide(world, row)
    await afterTurns(world, made.id, 2)
    expect([line, await stateOf(world, row)]).toMatchObject([line, { state: 'used', ended }])
  }
})

test('only an app of the user lets a task do something: not the bot, a terminal, or a line in the database', async () => {
  const world = await unasked()
  const { data, engine, tell, restart, start, plan, decisions } = world
  const shop = await aside(world, 'Shop', DEPLOY)
  const { decisionId: id } = shop.row
  const answers = tool('answer_task', { decision: id.slice(0, 8), answer: 'Allow once', why: 'They want it.' })
  expect(await tell('Go', answers)).toContain('answered or dropped meanwhile')
  const terminal = await connect(engine(), terminalSigner(data))
  await expect(terminal.request('decision.answer', { id, answer: PERMISSION.once })).rejects.toMatchObject({
    code: 'unauthorized',
  })
  // With the key of the engine alone nobody even answers.
  const reader = await connect(engine(), null)
  for (const answer of [PERMISSION.once, PERMISSION.no])
    await expect(reader.request('decision.answer', { id, answer })).rejects.toThrow()
  expect(await stateOf(world, shop.row)).toMatchObject({ state: 'open' })

  // Written beside the engine, it lets nothing pass, because no app signed it.
  const allowed = JSON.stringify({ state: 'allowed', at: Date.now(), times: 1, until: Date.now() + DAY })
  await restart(() =>
    writeDatabase(data, (db) => db.prepare('UPDATE decision SET aside = ? WHERE id = ?').run(allowed, id)),
  )
  await start(shop.id, `run ${DEPLOY}`)
  expect(times(await afterTurns(world, shop.id, 2), RAN)).toBe(0)
  // The line of the database is closed with the answer of its task, and what that wanted now stands there once.
  await vi.waitFor(async () => expect(await stateOf(world, shop.row)).toMatchObject({ state: 'closed' }), PATIENTLY)
  expect(await linesOf(world)).toEqual([DEPLOY])
  expect(await decisions()).toEqual([])

  // A signature is of one answer to one decision: with that of another one it does not pass either.
  const other = await aside(world, 'Other', RELEASE)
  plan.tasks.set(LET, works)
  await decide(world, other.row)
  await restart(() =>
    writeDatabase(data, (db) => {
      db.prepare('UPDATE decision SET aside = ? WHERE id = ?').run(allowed, id)
      db.prepare('UPDATE granted SET what = ? WHERE what = ?').run(`answer ${id}`, `answer ${other.row.decisionId}`)
    }),
  )
  await start(shop.id, `run ${DEPLOY}`)
  expect(times(await afterTurns(world, shop.id, 3), RAN)).toBe(0)
  // From a terminal it can be dropped, which allows nothing.
  const row = await rowOf(world, DEPLOY)
  const again = await connect(engine(), terminalSigner(data))
  await again.request('decision.answer', { id: row.decisionId, answer: PERMISSION.no })
  expect(await linesOf(world)).not.toContain(DEPLOY)
})

test('it is answered with these two only, and grants nothing that lasts', async () => {
  const world = await unasked()
  const { client, plan, start, project } = world
  const shop = await aside(world, 'Shop', RELEASE)
  const { decisionId: id } = shop.row
  for (const answer of [PERMISSION.forTask, PERMISSION.always, PERMISSION.everything, 'Yes, and all the others too'])
    await expect(decide(world, shop.row, answer)).rejects.toMatchObject({ code: 'invalid' })
  const grants = [{ what: `access ${project.id}`, value: 'full' }]
  await expect(client().request('decision.answer', { id, answer: PERMISSION.once, grants })).rejects.toMatchObject({
    code: 'invalid',
  })
  expect(await stateOf(world, shop.row)).toMatchObject({ state: 'open' })
  await start(shop.id, `run ${RELEASE}`)
  expect(times(await afterTurns(world, shop.id, 2), RAN)).toBe(0)

  // Pressed twice at once, it begins one turn and lets one pass.
  plan.tasks.set(LET, uses(`run ${RELEASE}`))
  const both = await Promise.allSettled([decide(world, shop.row), decide(world, shop.row)])
  expect(both.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected'])
  expect(times(await afterTurns(world, shop.id, 3), RAN)).toBe(1)
  await expect(decide(world, shop.row)).rejects.toThrow()
  await settled()
  expect(times(await afterTurns(world, shop.id, 3), RAN)).toBe(1)
  expect(await listOf(world)).toEqual([])
})

/** Does these lines, and has more to do in the same turn. */
const going = (...lines: string[]): Script =>
  async function* (input, stopped) {
    for await (const event of uses(...lines)(input, stopped)) if (event.type !== 'turn.finished') yield event
  }

test('nothing else goes with it: no other line, folder or task, and not the same inside a longer line', async () => {
  const world = await unasked()
  const { plan, has, task } = world
  const shop = await aside(world, 'Shop', DEPLOY)
  await aside(world, 'Other', DEPLOY)
  plan.tasks.set('Try', uses(`run ${DEPLOY}`))
  plan.tasks.set(LET, async function* (input, stopped) {
    mkdirSync(join(input.cwd, 'blog'), { recursive: true })
    const lines = [`${DEPLOY} --force`, `${DEPLOY} — in: blog`, `${DEPLOY} && echo done`, 'vercel deploy']
    yield* going(...lines.map((line) => `run ${line}`))(input, stopped)
    // Meanwhile another task that wants the same gets nothing of it.
    await task('Third', 'Try')
    await has('Third', 'finished')
    yield* uses(`run ${DEPLOY}`)(input, stopped)
  })
  await decide(world, shop.row)
  const said = await afterTurns(world, shop.id, 2)
  expect(times(said, RAN)).toBe(1)
  expect(said).toMatch(new RegExp(`${RAN}: ${DEPLOY}$`))
  const rows = (await listOf(world)).map(({ name, detail, folder }) => [name, detail, folder])
  expect(rows).toHaveLength(6)
  expect(rows).toEqual(
    expect.arrayContaining([
      ['Other', DEPLOY, undefined],
      ['Third', DEPLOY, undefined],
      ['Shop', `${DEPLOY} --force`, undefined],
      ['Shop', DEPLOY, 'blog'],
      ['Shop', `${DEPLOY} && echo done`, undefined],
      ['Shop', 'vercel deploy', undefined],
    ]),
  )
})

test('what it ends its answer without is closed, what was stopped comes back, and no time ends it', async () => {
  const world = await unasked()
  const { plan, clock, client, has, log, decisions, inputs } = world
  const shop = await aside(world, 'Shop', DEPLOY)
  plan.tasks.set(LET, does('It is not needed any more.'))
  await decide(world, shop.row)
  await afterTurns(world, shop.id, 2)
  const why = 'Its task ended its answer without doing this, although you let it. Its chat says why.'
  await vi.waitFor(
    async () => expect(await stateOf(world, shop.row)).toMatchObject({ state: 'closed', why }),
    PATIENTLY,
  )
  await settled()
  expect(await listOf(world)).toEqual([])
  expect((await log('closed')).map(({ text }) => text)).toEqual([`Closed, from "Shop". ${why} It was: ${DEPLOY}`])
  expect(await log('notDone')).toEqual([])
  // Their yes went with it: when its task still wants it, that is a new step, which nobody has let it do.
  await world.start(shop.id, `run ${DEPLOY}`)
  expect(times(await afterTurns(world, shop.id, 3), RAN)).toBe(0)
  const wanted = await rowOf(world, DEPLOY)
  expect(wanted).toMatchObject({ times: 1 })
  expect(wanted.decisionId).not.toBe(shop.row.decisionId)

  // Stopped by the user, before its agent said a word.
  plan.tasks.set(LET, async function* (_, stopped) {
    await stopped
    yield { type: 'turn.finished' }
  })
  await decide(world, wanted)
  await has('Shop', 'running')
  expect(await listOf(world)).toEqual([])
  const { lastTurn } = await has('Shop', 'running')
  await client().request('turn.stop', { id: lastTurn.id })
  await vi.waitFor(async () => expect(await linesOf(world)).toEqual([DEPLOY]), PATIENTLY)
  expect((await log('notDone')).map(({ text }) => text)).toEqual([
    `Not done, and on your list again, from "Shop": ${DEPLOY}`,
  ])

  // Its signature went with it, and so it is not told again that they let it.
  await world.start(shop.id, `run ${DEPLOY}`)
  await has('Shop', 'finished')
  expect(times(await wordsOf(world, shop.id), RAN)).toBe(0)
  expect(inputs.findLast(({ onlyHub }) => !onlyHub)?.text).not.toContain(LET)

  // A turn that failed goes on later, and does it then, however long that takes.
  plan.tasks.set(LET, fails)
  await decide(world, await rowOf(world, DEPLOY))
  await has('Shop', 'failed')
  clock.ahead += 3 * DAY
  await settled()
  expect(await listOf(world)).toEqual([])
  await world.start(shop.id, `run ${DEPLOY}`)
  await has('Shop', 'finished')
  expect(inputs.findLast(({ onlyHub }) => !onlyHub)?.text).toContain(LET)
  expect(times(await wordsOf(world, shop.id), RAN)).toBe(1)
  expect(await listOf(world)).toEqual([])
  expect(await decisions()).toEqual([])
})

test('what an older version let for a day stands on the list again after it', async () => {
  const world = await unasked()
  const { plan, clock, data, has, restart } = world
  const shop = await aside(world, 'Shop', DEPLOY)
  plan.tasks.set(LET, fails)
  await decide(world, shop.row)
  await has('Shop', 'failed')
  const until = Date.now() + DAY
  await restart(() =>
    writeDatabase(data, (db) =>
      db
        .prepare("UPDATE decision SET aside = json_set(aside, '$.until', ?) WHERE id = ?")
        .run(until, shop.row.decisionId),
    ),
  )
  expect(await listOf(world)).toEqual([])
  clock.ahead += DAY + MINUTE
  await vi.waitFor(async () => expect(await linesOf(world)).toEqual([DEPLOY]), PATIENTLY)
  expect((await listOf(world))[0]?.why).toContain('A day went by')
})

test('a step that is not needed any more does not come back again and again, and says why in the log', async () => {
  const world = await unasked()
  const { plan, log, client } = world
  const NOT_NEEDED = 'Closed. Nobody is asked about it any more'

  // Its agent says so itself, once the user lets it do the step. Before that it has nothing to close.
  const shop = await aside(world, 'Shop', DEPLOY)
  const why = 'The preview was enough.'
  plan.tasks.set(LET, uses(tool('step_not_needed', { why })))
  await decide(world, shop.row)
  expect(times(await afterTurns(world, shop.id, 2), NOT_NEEDED)).toBe(1)
  expect(await listOf(world)).toEqual([])
  expect(await stateOf(world, shop.row)).toMatchObject({
    ...{ state: 'closed', why: `Its task says that it is not needed any more: ${why}` },
  })
  expect((await log('closed')).map(({ text }) => text)).toEqual([
    `Closed, from "Shop". Its task says that it is not needed any more: ${why} It was: ${DEPLOY}`,
  ])
  // Nothing of what the user let it do is left: the same line is a new question, which nobody answers.
  await world.start(shop.id, `run ${DEPLOY}`)
  expect(times(await afterTurns(world, shop.id, 3), RAN)).toBe(0)

  // One whose agent only says it in words, or nothing at all, does not come back either.
  const other = await aside(world, 'Other', RELEASE)
  plan.tasks.set(LET, does('Something else is done.'))
  await decide(world, other.row)
  await afterTurns(world, other.id, 2)
  await vi.waitFor(async () => expect(await stateOf(world, other.row)).toMatchObject({ state: 'closed' }), PATIENTLY)
  expect((await stateOf(world, other.row))?.why).toContain('ended its answer without doing this')
  // Nobody can let a closed one go, and it teaches the bot nothing.
  for (const { row } of [shop, other]) await expect(decide(world, row)).rejects.toThrow('This was already answered')
  expect(await linesOf(world)).toEqual([DEPLOY])
  expect((await client().request('passed.list', { chatId: other.id })).passed).toEqual([])
})

test('a restart of the engine keeps it, and a paused task is let go on first', async () => {
  const world = await unasked()
  const { plan, has, restart, client, working } = world
  const shop = await aside(world, 'Shop', DEPLOY)
  plan.tasks.set(LET, works)
  await decide(world, shop.row)
  await vi.waitFor(() => expect(working.size).toBe(1), PATIENTLY)
  plan.tasks.set('Go on where you stopped', uses(`run ${DEPLOY}`))
  working.clear()
  await restart()
  await vi.waitFor(async () => expect(times(await wordsOf(world, shop.id), RAN)).toBe(1), PATIENTLY)
  await has('Shop', 'finished')
  expect(await listOf(world)).toEqual([])

  const other = await aside(world, 'Other', RELEASE)
  plan.tasks.set('Wait', works)
  await world.start(other.id, 'Wait')
  await vi.waitFor(() => expect(working.size).toBe(1), PATIENTLY)
  await client().request('pause.start', { id: randomUUID(), chatIds: [other.id] })
  await has('Other', 'paused')
  await expect(decide(world, other.row)).rejects.toThrow('Its task is paused')
  expect(await listOf(world)).toMatchObject([{ detail: RELEASE, decisionId: other.row.decisionId }])
  // The try left no signature behind.
  working.clear()
  plan.tasks.set('Go on where you stopped', uses(`run ${RELEASE}`))
  await client().request('pause.resume', { id: randomUUID(), chatIds: [other.id] })
  await has('Other', 'finished')
  expect(times(await wordsOf(world, other.id), RAN)).toBe(0)
})

test('a task that works gets it as a message of Vecdo, and two of them are two', async () => {
  const world = await unasked()
  const { plan, has, eventsOf } = world
  plan.tasks.set('Go on', uses(`run ${DEPLOY}`, `run ${RELEASE}`))
  const shop = await world.task('Shop', 'Go on')
  await has('Shop', 'finished')
  const first = await rowOf(world, DEPLOY)
  const second = await rowOf(world, RELEASE)
  // Its agent takes in the message at the end, and does both then.
  await world.start(shop.id, 'work 20')
  await has('Shop', 'running')
  plan.tasks.set(LET, uses(`run ${RELEASE}`, `run ${DEPLOY}`))
  await decide(world, first)
  await decide(world, second)
  const events = (await eventsOf(shop.id)).map(({ event }) => event)
  const added = events.filter(({ type }) => type === 'message.added')
  expect(added).toMatchObject([
    { byVecdo: true, byTask: true, letDo: { what: DEPLOY } },
    { byVecdo: true, byTask: true, letDo: { what: RELEASE } },
  ])
  // This agent heard of both and only repeats it, so both are closed when its answer ends.
  await has('Shop', 'finished')
  for (const row of [first, second])
    await vi.waitFor(async () => expect(await stateOf(world, row)).toMatchObject({ state: 'closed' }), PATIENTLY)
  expect(await listOf(world)).toEqual([])
  // It wants both again. Only the one that they let it do this time runs.
  await world.start(shop.id, 'Go on')
  await afterTurns(world, shop.id, 3)
  await decide(world, await rowOf(world, DEPLOY))
  expect(times(await afterTurns(world, shop.id, 4), RAN)).toBe(1)
  expect((await listOf(world)).map(({ detail, times }) => [detail, times])).toEqual([[RELEASE, 2]])
})

test('only what a task heard of is closed when its answer ends: the rest is still the decision of the user', () => {
  const step = (id: string) => ({
    id,
    chatId: 'shop',
    status: 'answered',
    title: id,
    detail: id,
    aside: { state: 'allowed' },
  })
  const steps = [step('heard'), step('not heard'), { ...step('asked now'), status: 'waiting' }]
  const became: unknown[][] = []
  const store = {
    listLetDo: (chatId?: string) => (chatId === 'other' ? [] : steps),
    readTurn: () => [
      { type: 'turn.started', letDo: { decisionId: 'heard' } },
      { type: 'message.added', id: 'm', letDo: { decisionId: 'not heard' } },
    ],
    changeAside: (id: string, { state, why }: { state: string; why: string }) => became.push([id, state, why]),
    ledByBot: () => false,
  }
  const letDo = new LetDo({ store, bot: {} } as unknown as ConstructorParameters<typeof LetDo>[0])
  const ends = (chatId: string) => letDo.heard({ chatId, turnId: 't', seq: 1, at: 0, event: { type: 'turn.finished' } })
  ends('other')
  expect(became).toEqual([])
  ends('shop')
  expect(became).toEqual([
    ['not heard', 'open', expect.stringContaining('before it heard')],
    ['heard', 'closed', expect.stringContaining('ended its answer without doing this')],
  ])
})

test('what an end of the work closed waits for them again once they take that back, but not what was only left out', () => {
  const became: unknown[][] = []
  const store = {
    findDecision: (id: string) => ({ id, chatId: 'shop', title: id, detail: id, aside: { state: 'closed' } }),
    changeAside: (id: string, aside: { state: string }) => {
      became.push([id, aside.state])
      return { aside }
    },
    ledByBot: () => false,
  }
  const letDo = new LetDo({ store, bot: {} } as unknown as ConstructorParameters<typeof LetDo>[0])
  // They had full permission on when it was left out, and turned it off since: nothing comes onto their list by that.
  const states = ['open', 'left', 'allowed'] as const
  letDo.openAgain(states.map((state) => ({ id: state, aside: { state, at: 1, times: 1 } })))
  expect(became).toEqual([
    ['open', 'open'],
    ['left', 'left'],
    ['allowed', 'open'],
  ])
})

test.skipIf(process.platform === 'win32')('what is not as they read it any more is not done', async () => {
  // Deleting in a temporary folder is never asked.
  const place = fileURLToPath(new URL('../node_modules', import.meta.url))
  const repository = realpathSync(mkdtempSync(join(place, '.let-')))
  onTestFinished(() => rmSync(repository, { recursive: true, force: true, maxRetries: 5 }))
  const world = await setup({ answers: true, repository })
  const { plan, client, project } = world
  await client().request('project.access', { id: project.id, access: 'full' })
  await hands(world).handEverything(true)
  const file = join(project.path, 'notes.txt')
  writeFileSync(file, 'What nobody else has.')
  const shop = await aside(world, 'Shop', `rm ${file}`)
  expect(shop.row).toMatchObject({ category: 'data', asks: false, times: 1, backup: { kept: true } })
  // Vecdo can keep nothing of it first any more.
  plan.tasks.set(LET, async function* (input, stopped) {
    rmSync(file)
    yield* uses(`run rm ${file}`)(input, stopped)
  })
  await decide(world, shop.row)
  expect(times(await afterTurns(world, shop.id, 2), RAN)).toBe(0)
  const [now] = await listOf(world)
  expect(now).toMatchObject({
    times: 2,
    backup: { kept: false },
    why: expect.stringContaining('not the same any more'),
  })
  expect(now?.decisionId).not.toBe(shop.row.decisionId)
  // What they read before is decided by that one, and lets nothing pass any more.
  await expect(decide(world, shop.row)).rejects.toThrow()
  expect(await stateOf(world, shop.row)).toMatchObject({ state: 'same', of: now?.decisionId })
  // Let once more, it is done, and what is there then is kept first.
  writeFileSync(file, 'Something new.')
  plan.tasks.set(LET, uses(`run rm ${file}`))
  if (now) await decide(world, now)
  expect(times(await afterTurns(world, shop.id, 3), RAN)).toBe(1)
  expect(await listOf(world)).toEqual([])
  const [kept] = await client().request('backup.list', {})
  rmSync(file)
  await client().request('backup.undo', { id: kept?.id ?? '' })
  expect(readFileSync(file, 'utf8')).toBe('Something new.')
})
