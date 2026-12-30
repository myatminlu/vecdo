import { expect, test } from 'vitest'
import { KeyBudget, type Over, Spender } from '../src/key-budget.ts'

// Who may spend with an API key, without an engine: many agents at once, each with steps whose cost is known only once
// they have ended. No money, no clock and no CLI, so thousands of steps take a moment.

/** A key of which the test says what was spent with it and what the user allowed. */
function key(budget: number | null) {
  const costs: { chatId: string; model: string; usd: number }[] = []
  const state = { budget, before: 0, allowed: new Map<string, number>() }
  const sum = (of = costs) => of.reduce((all, { usd }) => all + usd, 0)
  const store = {
    getAccount: () => ({ label: 'Key', budget: state.budget, spent: sum() - state.before }),
    lastCosts: (_: string, model: string, chatId: string, most: number) =>
      costs
        .filter((cost) => cost.chatId === chatId && cost.model === model)
        .slice(-most)
        .map(({ usd }) => usd),
    firstCosts: (_: string, model: string, most: number) => {
      const firsts = new Map<string, number>()
      for (const cost of costs) if (cost.model === model && !firsts.has(cost.chatId)) firsts.set(cost.chatId, cost.usd)
      return [...firsts.values()].slice(-most)
    },
    taskSpending: (chatId: string) => ({
      allowed: state.allowed.get(chatId) ?? 0,
      spent: sum(costs.filter((cost) => cost.chatId === chatId)),
    }),
  }
  const keys = new KeyBudget(store as unknown as ConstructorParameters<typeof KeyBudget>[0])
  const begin = (chatId = 'one', model = 'opus', tokens = 0) => keys.begin({ chatId, accountId: 'key', model, tokens })
  /** The same, where nothing may be in the way. */
  const begins = (chatId = 'one', model = 'opus', tokens = 0): Spender => {
    const spender = begin(chatId, model, tokens)
    if (!(spender instanceof Spender)) throw new Error(spender.why)
    return spender
  }
  const charge = (usd: number, chatId = 'one', model = 'opus') => void costs.push({ chatId, model, usd })
  /** A step has ended: the engine stores what it cost first. */
  const step = (spender: Spender, usd: number, chatId = 'one'): Over | null => {
    charge(usd, chatId)
    spender.spent(usd)
    return spender.over
  }
  return { keys, state, begin, begins, step, charge, spent: () => sum() - state.before }
}

/** The same numbers from 0 to 1 each time, so that a test that fails fails again (mulberry32). */
function random(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

/**
 * Many tasks spend with one key until none of them can any more. Each has a step under way, whose cost nobody knows before
 * it has ended, and an agent that is stopped has begun the next one, of which a part is paid too. Gives what was spent,
 * and how often an agent was stopped although another could go on. `tokens`: how long the conversation of each is.
 */
function race(budget: number, tasks: number, costOf: (task: number, step: number) => number, seed: number, tokens = 0) {
  const { begin, step, spent, charge } = key(budget)
  const next = random(seed)
  const runs = Array.from({ length: tasks }, (_, task) => {
    return { task, steps: 0, spender: null as Spender | null, over: false }
  })
  let stops = 0
  for (let turn = 0; turn < 100_000; turn++) {
    const open = runs.filter(({ over }) => !over)
    const run = open[Math.floor(next() * open.length)]
    if (!run) return { total: spent(), stops }
    const chatId = `task ${run.task}`
    if (!run.spender) {
      const begun = begin(chatId, 'opus', tokens)
      if (begun instanceof Spender) run.spender = begun
      else run.over = begun.is === 'used'
      continue
    }
    const over = step(run.spender, costOf(run.task, run.steps++), chatId)
    if (!over) continue
    charge(costOf(run.task, run.steps) * 0.2, chatId)
    run.spender.end()
    run.spender = null
    run.over = over.is === 'used'
    if (!run.over) stops++
  }
  throw new Error('It never ends')
}

const RACES = [
  { budget: 20, tasks: 1, usd: 0.4 },
  { budget: 20, tasks: 5, usd: 0.4 },
  { budget: 20, tasks: 40, usd: 0.25 },
  { budget: 100, tasks: 25, usd: 1.2 },
  { budget: 5, tasks: 12, usd: 0.1 },
  { budget: 2, tasks: 8, usd: 0.25 },
]

test.each(RACES)(
  '$tasks tasks at once with steps of $$usd never pass $$budget together, and use nearly all of it',
  ({ budget, tasks, usd }) => {
    for (let seed = 1; seed <= 20; seed++) {
      const { total, stops } = race(budget, tasks, () => usd, seed)
      expect(total).toBeLessThanOrEqual(budget)
      expect(total).toBeGreaterThan(budget - 3 * usd)
      // Each is stopped about once for the others, at the end of the budget, not again and again.
      expect(stops).toBeLessThanOrEqual(tasks * 2)
    }
  },
)

test('nor when every step costs something else, and more as the conversation gets longer', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const vary = random(seed * 7)
    const costOf = (task: number, step: number) => (0.05 + 0.01 * (task % 4)) * (1 + step / 40) * (0.8 + vary() / 5)
    const { total } = race(30, 12, costOf, seed)
    expect(total).toBeLessThanOrEqual(30)
    expect(total).toBeGreaterThan(29)
  }
})

test('nor when a conversation costs its whole length once more', () => {
  for (let seed = 1; seed <= 100; seed++) {
    // The first step of each costs ten times as much, and so does every tenth one of one of them, like after a long test.
    const costOf = (task: number, step: number) => (step === 0 || (task === 0 && step % 10 === 0) ? 1 : 0.1)
    const { total } = race(40, 6, costOf, seed)
    expect(total).toBeLessThanOrEqual(40)
    expect(total).toBeGreaterThan(36)
  }
})

test('who has no room waits for the others, and only when nobody works any more the budget is used up', () => {
  const { keys, begins, begin, step, state } = key(6)
  const one = begins('one')
  // Nobody knows yet what a first step costs with this key, so $1.50 is held for each, and as much to go on.
  const two = begins('two')
  expect(begin('three')).toMatchObject({ is: 'held' })
  let told = 0
  const enough = keys.whenFree('key', () => told++)
  expect(step(one, 1, 'one')).toBeNull()
  expect(step(two, 1, 'two')).toBeNull()
  expect(told).toBe(2)
  // $3 is spent. Each may take $1.50 with its next step, so $6 is all.
  expect(step(one, 1, 'one')).toBeNull()
  expect(step(two, 1, 'two')).toEqual({
    is: 'held',
    why: 'What is left of the budget of "Key" for this month, $2 of $6, is held for the other agent that works with it now',
  })
  two.end()
  two.end() // twice changes nothing
  expect(told).toBe(5)
  expect(begin('two')).toMatchObject({ is: 'held' })
  one.end()
  enough()
  const again = begins('two')
  expect(begin('three')).toMatchObject({ is: 'held' })
  expect(step(again, 0.8, 'two')).toEqual({
    is: 'used',
    why: 'The budget of "Key" for this month is used up: $4.80 of $6 is spent, and one more step could cost more than the rest',
  })
  again.end()
  expect(told).toBe(6) // nobody waits any more
  expect(begin('two')).toMatchObject({ is: 'used' })
  // More of it lets all of them go on.
  state.budget = 20
  expect(begin('two')).toBeInstanceOf(Spender)
  expect(begin('three')).toBeInstanceOf(Spender)
})

test('the CLI gets all that is left as a second net, and the engine ends the agent before that', () => {
  const { begins, step, spent } = key(20)
  const first = begins()
  expect(first.left).toBe(20)
  expect(step(first, 0.4)).toBeNull()
  first.end()
  const second = begins()
  expect(second.left).toBeCloseTo(19.6)
  while (!second.over) step(second, 0.4)
  expect(second.over).toMatchObject({ is: 'used' })
  // One more step, and half more than that, would have been too much.
  expect(spent()).toBeCloseTo(19.6)
  expect(second.usedAll).toBe(false)
  // Unless a step costs far more than all before it: then the CLI ends by itself.
  const { begins: other, step: dear } = key(20)
  const third = other()
  dear(third, 0.4)
  dear(third, 19.7)
  expect(third.usedAll).toBe(true)
})

test('a new conversation counts by the first steps of others with the same model, and never for more than one', () => {
  const { begins, charge } = key(100)
  charge(0.1, 'a', 'haiku')
  charge(0.01, 'a', 'haiku')
  expect(begins('new', 'haiku').dear).toBeCloseTo(0.15)
  expect(begins('new', 'opus').dear).toBe(1.5)
  charge(4, 'b', 'opus')
  expect(begins('new', 'opus').dear).toBe(1.5)
  // The task itself costs that much again.
  expect(begins('b', 'opus').dear).toBe(6)
})

test('a conversation that is taken along counts by its length, so many that come to a key together never pass its budget', () => {
  // As at the limit of a login: the first step of each pays for 200,000 tokens anew, and those after it for little.
  const long = 200_000
  for (const tasks of [1, 3, 8])
    for (const budget of [5, 10, 20])
      for (let seed = 1; seed <= 20; seed++) {
        const { total } = race(budget, tasks, (_, step) => (step === 0 ? 4 : 0.1), seed, long)
        expect(total, `${tasks} tasks with $${budget}`).toBeLessThanOrEqual(budget)
      }
  // Where only that does not fit, the budget is not used up: a short one still begins.
  const { begin, charge } = key(10)
  charge(8.4, 'other')
  const why = 'may cost $4, and only $1.60 of $10 is left of its budget'
  expect(begin('long', 'opus', long)).toMatchObject({ is: 'used', onlyHere: true, why: expect.stringContaining(why) })
  expect(begin('short')).toBeInstanceOf(Spender)
  // Cheap steps of before say nothing of the first one, when the provider has forgotten the conversation meanwhile.
  const { begins, step } = key(20)
  const first = begins()
  step(first, 0.05)
  first.end()
  const again = begins('one', 'opus', 100_000)
  expect(again.dear).toBeCloseTo(2)
  step(again, 0.05)
  expect(again.dear).toBeCloseTo(0.075)
})

test('a new month and a higher budget let it go on, also in the middle of a turn, and a lower one ends it', () => {
  const { begins, step, state, spent } = key(5)
  const spender = begins()
  while (!spender.over) step(spender, 0.5)
  expect(spent()).toBeLessThanOrEqual(5)
  // At midnight nothing of the new month is spent.
  state.before = spent()
  expect(step(spender, 0.5)).toBeNull()
  // What its CLI was given was for the month before.
  expect(spender.usedAll).toBe(true)
  spender.end()
  expect(begins().left).toBeCloseTo(4.5)

  const lower = key(20)
  const works = lower.begins()
  expect(lower.step(works, 1)).toBeNull()
  lower.state.budget = 1.5
  expect(lower.step(works, 0.4)).toMatchObject({ is: 'used' })
})

test('a budget that is smaller than a step still lets each month begin with one', () => {
  const { begins, begin, step, state, spent } = key(1)
  const spender = begins()
  expect(spender.left).toBe(1)
  expect(step(spender, 1)).toEqual({ is: 'used', why: 'The budget of "Key" for this month is used up ($1)' })
  spender.end()
  expect(begin()).toMatchObject({ is: 'used' })
  state.before = spent()
  expect(begin()).toBeInstanceOf(Spender)
})

test('a key without a budget spends only what the user allowed for the task', () => {
  const { begins, begin, step, state } = key(null)
  const asks = { is: 'asks', why: '"Key" has no budget for a month, so it spends only what you allow for each task' }
  expect(begin('one')).toEqual(asks)
  state.allowed.set('one', 5)
  const spender = begins('one')
  expect(spender.left).toBe(5)
  expect(step(spender, 4.9)).toBeNull()
  expect(step(spender, 0.2)).toEqual(asks)
  // Another task asks for itself.
  expect(begin('two')).toEqual(asks)
})
