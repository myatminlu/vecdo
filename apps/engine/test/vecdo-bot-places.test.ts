import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { CONTINUE, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { temporaryFolder } from './helpers.ts'
import { MERGE, ran, shop } from './merges-setup.ts'
import { quiet, Run } from './played.ts'
import { does, GOES_ON, isLeft, looks, PATIENTLY, type Script, says, setup, tool, waits } from './vecdo-bot-setup.ts'

// Of the agents that Vecdo Bot leads only those count that really work, as the owner asked on 2027-01-01: that day seven
// worked and eight only waited, and nothing new could begin because as many as they allowed were fifteen. What they
// allowed is never passed by that (bot-places.ts).

const newTask = (project: { name: string }, name: string) =>
  tool('new_task', { project: project.name, name, task: `${name} now` })

/** The agent of this run uses a tool of Vecdo. Gives what that says. */
async function uses({ input }: Run, name: string, args: object): Promise<string> {
  let said = ''
  for await (const event of does(tool(name, args))(input, new Promise(() => {})))
    if (event.type === 'text.delta') said += event.text
  return said
}

/** The bot may have so many agents work at once, which do what the test says, each by the name of its task. */
async function world(agents: number | null, more: Parameters<typeof setup>[0] = {}) {
  const made = await setup({
    ...{ bot: { agents }, botPlaces: { givesUpMs: 50, lookMs: 20 }, checkQueue: { places: 1, lookMs: 20 } },
    ...more,
  })
  const runs: Run[] = []
  const played: Script = (input, stopped) => {
    const run = new Run(input)
    runs.push(run)
    void stopped.then(() => run.play(null))
    return run.events()
  }
  for (const begins of ['Task', CONTINUE, GOES_ON]) made.plan.tasks.set(begins, played)
  const next = async (before: number) => {
    await vi.waitFor(() => expect(runs.length).toBeGreaterThan(before), PATIENTLY)
    return runs[before] as Run
  }
  return {
    ...made,
    ...{ runs, next },
    /** The bot starts a task. Gives the run of its agent. */
    begins: async (name: string) => {
      const before = runs.length
      expect(await made.tell('Go', newTask(made.project, name))).toMatch(new RegExp(`^Started "${name}"`))
      return next(before)
    },
    /** What the bot is told when it wants to start one more. */
    wants: (name: string) => made.tell('Go', newTask(made.project, name)),
    used: async () => (await made.get()).board.brakes.agents.used,
    /** What the bot was woken with because there is room. */
    room: () =>
      made.botInputs().flatMap(({ text }) => text.split('\n').filter((line) => line.startsWith('- There is room for'))),
    heldOf: async (name: string) => (await made.chatNamed(name))?.held,
  }
}

test('one that only waits makes room for another, and runs nothing more until it has a place again', async () => {
  const { begins, wants, used, heldOf, botInputs, get, has } = await world(1)
  const one = await begins('Task 1')
  await one.command('git status').runs()
  expect(await wants('Task 2')).toContain('1 agents work now, and the owner allows 1 at once')
  // It looks whether the checks on GitHub have ended, and does nothing until then.
  one.rests('watches')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  // The bot hears of it once, because it was refused before.
  const told = () => botInputs().filter(({ text }) => text.includes('There is room for another agent now.'))
  await vi.waitFor(() => expect(told()).toHaveLength(1), PATIENTLY)
  const two = await begins('Task 2')
  await two.command('git status').runs()
  const { id: chatId } = await has('Task 2', 'running')
  expect((await get()).board.brakes.agents).toEqual({ used: 1, of: 1, chatIds: [chatId] })

  // What it waited for has come. It may think about that and write, but runs nothing beside the other one.
  one.rests()
  const waiting = one.command('git log')
  await vi.waitFor(
    async () => expect(await heldOf('Task 1')).toMatchObject({ what: null, waitsFor: 'agents' }),
    PATIENTLY,
  )
  await quiet()
  expect(waiting.is.now).toBe('asks')
  expect(await used()).toBe(1)
  // It goes before a new one, also once that other one has ended.
  two.ends()
  await waiting.runs()
  expect(await heldOf('Task 1')).toBeUndefined()
  expect(await wants('Task 3')).toContain('the owner allows 1 at once')
  expect(told()).toHaveLength(1)
})

test('one whose tests run in the background counts, and so does one that an agent of its own works for', async () => {
  const { begins, wants, used } = await world(1)
  const one = await begins('Task 1')
  const tests = one.command('pnpm exec vitest run')
  await tests.runs()
  tests.goesOn('tests')
  one.rests('tests')
  await quiet()
  expect(await used()).toBe(1)
  expect(await wants('Task 2')).toContain('the owner allows 1 at once')
  one.play({ type: 'jobs', jobs: [{ id: 'own', title: 'Looks at it', since: 1, works: true }], waiting: true })
  await quiet()
  expect(await used()).toBe(1)
  // What is left of it is a server, which waits itself.
  one.rests('server')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  await begins('Task 2')
})

test('one that waits for the user makes room, and goes on at once when they answer or write', async () => {
  const { begins, wants, used, client, decided, start, has, heldOf } = await world(1)
  const one = await begins('Task 1')
  const question = one.asks('Which colour?', 'Red', 'Blue')
  const { id } = await decided('Which colour?', waits)
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  const two = await begins('Task 2')
  await two.command('git status').runs()
  await client().request('decision.answer', { id, answer: 'Red' })
  await vi.waitFor(() => expect(question.answer).toBe('Red'), PATIENTLY)
  // That is their own doing, so it waits for nobody, and nothing new begins beside the two.
  await one.command('git status').runs()
  expect(await used()).toBe(2)
  expect(await wants('Task 3')).toContain('2 agents work now, and the owner allows 1 at once')
  two.ends()
  await has('Task 2', 'finished')

  // The same with a message of theirs to one that had given its place away.
  one.rests('watches')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  const three = await begins('Task 3')
  one.rests()
  const waiting = one.command('git log')
  await vi.waitFor(async () => expect(await heldOf('Task 1')).toBeDefined(), PATIENTLY)
  await start((await has('Task 1', 'running')).id, 'Go on')
  await waiting.runs()
  three.ends()
})

test('a command that runs beside an open question counts, and not the question alone', async () => {
  const { begins, used, decided, wants } = await world(1)
  const one = await begins('Task 1')
  const works = one.command('git status')
  await works.runs()
  one.asks('Which colour?', 'Red', 'Blue')
  await decided('Which colour?', waits)
  await quiet()
  expect(await used()).toBe(1)
  expect(await wants('Task 2')).toContain('the owner allows 1 at once')
  works.ends()
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  await begins('Task 2')
})

test('one that thinks or writes beside its own question works, like Codex, which goes on without the answer', async () => {
  const { begins, wants, used, decided, heldOf } = await world(1)
  const one = await begins('Task 1')
  one.asks('Which colour?', 'Red', 'Blue')
  await decided('Which colour?', waits)
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  // More often than what may pass until one that only waits counts no more.
  let type: 'thinking' | 'text.delta' = 'thinking'
  const speaks = setInterval(() => one.play({ type, text: 'What else is there to do? ' }), 10)
  onTestFinished(() => clearInterval(speaks))
  for (const next of ['text.delta', 'thinking'] as const) {
    await vi.waitFor(async () => expect(await used()).toBe(1), PATIENTLY)
    await quiet()
    expect(await wants('Task 2')).toContain('the owner allows 1 at once')
    type = next
  }
  await one.command('git log').runs()
  expect(await heldOf('Task 1')).toBeUndefined()
})

test('what the bot looks at first is soon answered, so only what it leaves to the user makes room', async () => {
  const { begins, used, decided, busy } = await world(1, { answers: true })
  const one = await begins('Task 1')
  const free = await busy()
  one.asks('Which size?', 'Small', 'Large')
  await decided('Which size?', looks)
  await quiet()
  expect(await used()).toBe(1)
  await free()
  await decided('Which size?', isLeft)
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
})

test('a permission that waits for the user makes room too, and a stop ends the wait for a place', async () => {
  const { begins, used, client, decided, has, heldOf } = await world(1)
  const one = await begins('Task 1')
  const asks = one.command('git push --force origin main')
  const { id } = await decided('', waits)
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  const two = await begins('Task 2')
  await client().request('decision.answer', { id, answer: PERMISSION.no })
  await vi.waitFor(() => expect(asks.is.now).toBe('refused'), PATIENTLY)
  two.rests('watches')
  one.rests('watches')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  const three = await begins('Task 3')
  two.rests()
  const waiting = two.command('git log')
  await vi.waitFor(async () => expect(await heldOf('Task 2')).toBeDefined(), PATIENTLY)
  await client().request('turn.stop', { id: (await has('Task 2', 'running')).lastTurn.id })
  expect(waiting.is.now).toBe('over')
  expect(await heldOf('Task 2')).toBeUndefined()
  three.ends()
})

test('a pause counts at once also while a tool of Vecdo waits for the place of its agent', async () => {
  const { begins, used, client, has, heldOf } = await world(1)
  const one = await begins('Task 1')
  one.rests('watches')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  await begins('Task 2')
  one.rests()
  one.play({ type: 'tool.started', id: 'outside', kind: 'other', title: 'run_outside_guard' })
  uses(one, 'run_outside_guard', { command: 'git log', why: 'The guard blocks it.' }).catch(() => {})
  await vi.waitFor(async () => expect(await heldOf('Task 1')).toBeDefined(), PATIENTLY)
  const from = performance.now()
  await client().request('pause.start', { id: randomUUID(), chatIds: [(await has('Task 1', 'running')).id] })
  await has('Task 1', 'paused')
  // Else the pause would have waited a minute for the end of that step (`pauseGraceMs`).
  expect(performance.now() - from).toBeLessThan(30_000)
  expect(await heldOf('Task 1')).toBeUndefined()
})

test('one that waits for the internet makes room, and has no command run after that before it has a place again', async () => {
  const internet = { isThere: true }
  const { begins, used, heldOf, next, runs } = await world(1, { online: async () => internet.isThere })
  const one = await begins('Task 1')
  internet.isThere = false
  one.play({ type: 'turn.failed', reason: 'network', message: 'It lost its connection' }, null)
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  const two = await begins('Task 2')
  await two.command('git status').runs()
  const before = runs.length
  internet.isThere = true
  const waiting = (await next(before)).command('git log')
  await vi.waitFor(async () => expect(await heldOf('Task 1')).toMatchObject({ waitsFor: 'agents' }), PATIENTLY)
  two.ends()
  await waiting.runs()
})

test('one that goes on works before a new one, for which this computer has no room yet', async () => {
  const computer = { isBusy: false }
  const { begins, wants, used, heldOf, chatNamed, next, runs } = await world(1, {
    ...{ checkQueue: { places: 1, lookMs: 20, crowded: () => computer.isBusy } },
    ...{ startLine: { gapMs: 0, lookMs: 20 }, roomMs: 60_000 },
  })
  const one = await begins('Task 1')
  one.rests('watches')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  computer.isBusy = true
  const before = runs.length
  expect(await wants('Task 2')).toMatch(/^Started "Task 2"/)
  const lined = async () => (await chatNamed('Task 2'))?.lined
  await vi.waitFor(async () => expect(await lined()).toMatchObject({ waitsFor: 'computer' }), PATIENTLY)
  // It counts, so that not one more begins. But nothing of it runs yet, so it holds nobody up.
  expect(await used()).toBe(1)
  one.rests()
  await one.command('git log').runs()
  expect(await wants('Task 3')).toContain('the owner allows 1 at once')
  expect(runs).toHaveLength(before)
  // Once it begins, its commands wait for the place of the other one.
  computer.isBusy = false
  const waiting = (await next(before)).command('git status')
  await vi.waitFor(async () => expect(await heldOf('Task 2')).toMatchObject({ waitsFor: 'agents' }), PATIENTLY)
  one.ends()
  await waiting.runs()
})

test('one whose merge waits for GitHub makes room, and no other one', async () => {
  const { github, startOwn, own, cards, get, tell, project, plan, client, has } = await shop({
    ...{ bot: { agents: 1 }, botPlaces: { givesUpMs: 50, lookMs: 20 } },
    merging: { pollMs: 20, waitMs: 60_000, noChecksMs: 60_000 },
  })
  const used = async () => (await get()).board.brakes.agents.used
  // A check of its pull request still runs there.
  github({ checks: [ran('SUCCESS'), ran(null, 'slow')], pr: { rollup: 'PENDING' } })
  plan.checks.push(says('yes'))
  await startOwn(own.id, `run ${MERGE}`)
  const onGitHub = async () => (await cards()).at(-1)?.steps.find(({ kind }) => kind === 'github')?.state
  await vi.waitFor(async () => expect(await onGitHub()).toBe('running'), PATIENTLY)
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  expect(await tell('Go', newTask(project, 'Task 2'))).toMatch(/^Started "Task 2"/)
  await client().request('turn.stop', { id: (await has('Shop', 'running')).lastTurn.id })
})

// Each of the two has what the other one waits for: the budget is held for the one that gave its place away.
test.each([1, null])(
  'a key with little left holds nobody up who waits for a place, with the number %s',
  async (agents) => {
    const { key, led, start, runs, next, eventsOf } = await world(agents)
    await key('Key', 10)
    const [one, two] = [await led('One'), await led('Two')]
    await start(one.id, 'Task 1 now', 'Key')
    const first = await next(0)
    for (let step = 0; step < 7; step++) first.play({ type: 'text.delta', text: 'step ' }, { type: 'cost', usd: 1 })
    const before = first.command('git status')
    await before.runs()
    before.ends()
    first.rests('watches')
    await quiet()
    await start(two.id, 'Task 2 now', 'Key')
    const says = async () =>
      (await eventsOf(two.id)).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : [])).join()
    await vi.waitFor(async () => expect(await says()).toContain('The task waits'), PATIENTLY)
    first.rests()
    await first.command('git log').runs()
    expect(runs).toHaveLength(1)
    first.ends()
    await next(1)
  },
)

test('a main chat that was refused is told of again only once there is room for it and for what it starts', async () => {
  const { begins, client, room, used, has, tell } = await world(2)
  const main = await begins('Task 1')
  const tasks = ['Task 2', 'Task 3'].map((name) => ({ name, task: `${name} now` }))
  expect(await uses(main, 'new_tasks', { tasks })).toContain(
    '1 agents work now, and the owner allows 2 at once. One that only waits does not count, but while its tests run. There is room for 1 more, not for 2. Start 1 and put the rest into the todo list: you are woken when there is room for one more.',
  )
  main.ends()
  const { id } = await has('Task 1', 'finished')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  // It would need one of the two itself, so it would hear the same once more, and again at each of its ends.
  await quiet()
  await quiet()
  await tell('Anything new?', 'say No.')
  expect(room()).toEqual([])
  await client().request('settings.set', { vecdoBot: { agents: 3 } })
  await vi.waitFor(() => expect(room()).toHaveLength(1), PATIENTLY)
  expect(room()[0]).toContain(`It was wanted by the task ${id.slice(0, 8)} "Task 1": tell it.`)
})

test('of several that a main chat wants the rest is told of once one more may begin, and not before', async () => {
  const { begins, room, next, runs } = await world(2, { settings: { fullPermission: true } })
  const main = await begins('Task 1')
  const tasks = ['Task 2', 'Task 3'].map((name) => ({ name, task: `${name} now` }))
  expect(await uses(main, 'new_tasks', { tasks })).toContain('Start 1 and put the rest into the todo list')
  const before = runs.length
  expect(await uses(main, 'new_task', { name: 'Task 2', task: 'Task 2 now' })).toContain('Started the task')
  const two = await next(before)
  await quiet()
  expect(room()).toEqual([])
  two.rests('watches')
  await vi.waitFor(() => expect(room()).toHaveLength(1), PATIENTLY)
  expect(await uses(main, 'new_task', { name: 'Task 3', task: 'Task 3 now' })).toContain('Started the task')
  await quiet()
  expect(room()).toHaveLength(1)
})

test('what was promised to one that was refused is kept also after a restart', async () => {
  const { begins, wants, room, used, restart, next, runs } = await world(1)
  await begins('Task 1')
  expect(await wants('Task 2')).toContain('you are woken when there is room for one more')
  const before = runs.length
  await restart()
  const again = await next(before)
  await again.command('git status').runs()
  await quiet()
  expect(room()).toEqual([])
  again.rests('watches')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  await vi.waitFor(() => expect(room()).toHaveLength(1), PATIENTLY)
})

test('room that others took meanwhile is news once it is there again, and is told once', async () => {
  const { begins, room, used } = await world(2)
  const main = await begins('Task 1')
  const tasks = ['Task 2', 'Task 3'].map((name) => ({ name, task: `${name} now` }))
  expect(await uses(main, 'new_tasks', { tasks })).toContain('There is room for 1 more, not for 2.')
  // The one that was free is taken by another one, so that there is none for a while.
  const other = await begins('Task 4')
  await vi.waitFor(async () => expect(await used()).toBe(2), PATIENTLY)
  await quiet()
  expect(room()).toEqual([])
  other.rests('watches')
  await vi.waitFor(() => expect(room()).toHaveLength(1), PATIENTLY)
  await quiet()
  expect(room()).toHaveLength(1)
})

test.each([
  ['for its place', 1, 'git log', 'agents'],
  ['for the tests of another one', 2, 'pnpm exec vitest run', 'turn'],
])(
  'another account that the user chooses takes over at once where a command only waits %s',
  async (_, agents, line, waitsFor) => {
    const { begins, used, heldOf, client, has, idOf, nameOf, next, runs } = await world(agents)
    const one = await begins('Task 1')
    one.rests('watches')
    await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
    const two = await begins('Task 2')
    await two.command('pnpm exec vitest run').runs()
    one.rests()
    const waiting = one.command(line)
    await vi.waitFor(async () => expect(await heldOf('Task 1')).toMatchObject({ waitsFor }), PATIENTLY)
    const { id, accountId } = (await has('Task 1', 'running')).lastTurn
    const other = idOf(nameOf(accountId) === 'Saya' ? 'YEC' : 'Saya')
    const before = runs.length
    await client().request('turn.switch', { id, accountId: other, model: 'sonnet', effort: null })
    const again = await next(before)
    expect(again.input.account.id).toBe(other)
    expect(waiting.is.now).toBe('over')
    // It is the same turn, so it is in line like before.
    const anew = again.command(line)
    await vi.waitFor(async () => expect(await heldOf('Task 1')).toMatchObject({ waitsFor }), PATIENTLY)
    two.ends()
    await anew.runs()
  },
)

// In PowerShell the same line says something else.
test.skipIf(process.platform === 'win32')(
  'a pause waits for the end of a command outside the guard, also where its agent asks something beside it',
  async () => {
    const { client, project, task, start, has, next, decided } = await world(null)
    await client().request('project.access', { id: project.id, access: 'full' })
    const { id } = await task('Mine')
    await start(id, 'Task 1 now')
    const run = await next(0)
    const [begun, done] = ['begun', 'done'].map((name) => join(temporaryFolder(), name)) as [string, string]
    run.play({ type: 'tool.started', id: 'outside', kind: 'other', title: 'run_outside_guard' })
    const command = `touch '${begun}'; sleep 1; touch '${done}'`
    const ends = uses(run, 'run_outside_guard', { command, why: 'The guard blocks it.' })
    await vi.waitFor(() => expect(existsSync(begun)).toBe(true), PATIENTLY)
    run.asks('Which colour?', 'Red', 'Blue')
    await decided('Which colour?', waits)
    await client().request('pause.start', { id: randomUUID(), chatIds: [id] })
    expect(await ends).toContain('It ended with exit code 0.')
    expect(existsSync(done)).toBe(true)
    run.play({ type: 'tool.finished', id: 'outside', ok: true })
    await has('Mine', 'paused')
  },
)

test('tests that the CLI takes back while their agent waits for its place leave nothing behind', async () => {
  const { begins, used, heldOf } = await world(1)
  const one = await begins('Task 1')
  one.rests('watches')
  await vi.waitFor(async () => expect(await used()).toBe(0), PATIENTLY)
  const two = await begins('Task 2')
  one.rests()
  const taken = one.command('pnpm exec vitest run')
  await vi.waitFor(async () => expect(await heldOf('Task 1')).toBeDefined(), PATIENTLY)
  taken.ends(false)
  two.ends()
  await vi.waitFor(() => expect(taken.is.now).not.toBe('asks'), PATIENTLY)
  // Only one of these runs at once, so the next one would wait for it.
  await one.command('pnpm exec vitest run').runs()
})

test('after a restart no more of them run commands at once than the user allows', async () => {
  const { begins, restart, runs, next } = await world(1)
  const one = await begins('Task 1')
  one.rests('watches')
  const two = await vi.waitFor(() => begins('Task 2'), PATIENTLY)
  await two.command('git status').runs()
  const before = runs.length
  await restart()
  // Both go on by themselves: one that only waited before is none that only waits now.
  const all = [await next(before), await next(before + 1)]
  const [a, b] = all.map((run) => run.command('git log'))
  await vi.waitFor(() => expect([a?.is.now, b?.is.now].toSorted()).toEqual(['asks', 'runs']), PATIENTLY)
  await quiet()
  expect([a?.is.now, b?.is.now].toSorted()).toEqual(['asks', 'runs'])
  all[a?.is.now === 'runs' ? 0 : 1]?.ends()
  await vi.waitFor(() => expect([a?.is.now, b?.is.now]).toEqual(['runs', 'runs']), PATIENTLY)
})
