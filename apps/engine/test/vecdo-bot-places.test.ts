import { CONTINUE, PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { quiet, Run } from './played.ts'
import { isLeft, looks, PATIENTLY, type Script, setup, tool, waits } from './vecdo-bot-setup.ts'

// Of the agents that Vecdo Bot leads only those count that really work, as the owner asked on 2027-01-01: that day seven
// worked and eight only waited, and nothing new could begin because as many as they allowed were fifteen. What they
// allowed is never passed by that (agent-places.ts).

const newTask = (project: { name: string }, name: string) =>
  tool('new_task', { project: project.name, name, task: `${name} now` })

/** The bot may have so many agents work at once, which do what the test says, each by the name of its task. */
async function world(agents: number, more: Parameters<typeof setup>[0] = {}) {
  const made = await setup({
    ...{ bot: { agents }, agentPlaces: { givesUpMs: 50, lookMs: 20 }, checkQueue: { places: 1, lookMs: 20 } },
    ...more,
  })
  const runs: Run[] = []
  const played: Script = (input, stopped) => {
    const run = new Run(input)
    runs.push(run)
    void stopped.then(() => run.play(null))
    return run.events()
  }
  made.plan.tasks.set('Task', played)
  made.plan.tasks.set(CONTINUE, played)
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
    heldOf: async (name: string) => (await made.chatNamed(name))?.held,
  }
}

test('one that only waits makes room for another, and runs nothing more until it has a place again', async () => {
  const { begins, wants, used, heldOf, botInputs, get } = await world(1)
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
  expect((await get()).board.brakes.agents).toEqual({ used: 1, of: 1 })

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
