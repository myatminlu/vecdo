import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ChatEvent, goalStandsLine } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import {
  fails,
  HOUR,
  MINUTE,
  PATIENTLY,
  type Script,
  settled,
  setup,
  tool,
  type World,
  works,
} from './vecdo-bot-setup.ts'

// A goal of the user from their words to its report, through the whole engine: the bot writes its list, a task works, its
// checks run, and the card and the chat say how it goes on. What each step may be told as is in bot-goals.test.ts.

/** It asks about pull requests at once, and the test moves the clock without the computer having slept. */
const delays = { pullsMs: 40, sleptMs: 24 * HOUR }
const GOAL = '# Orders online'
/** An agent that changes something, so that the checks of the project run after it. */
const writes: Script = async function* ({ cwd }) {
  writeFileSync(join(cwd, 'form.txt'), 'A form')
  yield { type: 'text.delta', text: 'It is done, all of it is tested and perfect.' }
  yield { type: 'turn.finished' }
}
const goalsIn = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'goal' ? [event] : []))
const todo = (...lines: string[]) => tool('write_todo', { text: [GOAL, ...lines].join('\n') })

/** A project whose checks pass, and a task of the bot whose agent did this and has ended. */
async function begun(does: Script = writes) {
  const world = await setup({ delays })
  const { client, project, plan, tell, chats } = world
  await client().request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: 'exit 0' }] })
  plan.tasks.set('Write', does)
  await tell('I want orders online.', tool('new_task', { project: project.name, name: 'Form', task: 'Write the form' }))
  const ended = await vi.waitFor(async () => {
    const found = (await chats()).find(({ title }) => title === 'Form')
    expect(['finished', 'failed']).toContain(found?.status)
    return found as NonNullable<typeof found>
  }, PATIENTLY)
  return { ...world, id: ended.id, short: ended.id.slice(0, 8) }
}
const cardOf = async ({ get }: Pick<World, 'get'>) => {
  const { board, goalNews } = await get()
  const [goal] = board.goals
  return { steps: goal?.steps.map(({ now }) => now?.is), ...goal?.now, news: goalNews?.title ?? null }
}
/** The line of the first goal, as every client says it. */
const lineOf = async (world: Pick<World, 'get'>) => {
  const { stands } = await cardOf(world)
  return stands ? goalStandsLine(stands, Date.now()).line : null
}
/** What the bot reads behind a goal in which nothing goes on, while nobody but it could say why. */
const NOT_SAID = `${GOAL} — ENGINE: nothing goes on here, and the owner sees that you have not said why.`
/** A time as an agent writes it, by the clock of this computer. */
const localTime = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16)

test('a goal goes on by itself on its card, and its end is told once with a report, without a word to a model', async () => {
  const world = await begun()
  const { tell, short, chat, inputs, clock, restart, get } = world
  await tell('Go on.', todo(`- [ ] The form (${short})`, '- [ ] The mail'))
  // The task says that it is perfect. The bot has not looked at it yet, so nothing is done.
  expect(await cardOf(world)).toMatchObject({ steps: ['open', 'open'], reported: false, news: null })
  expect(goalsIn(chat.events)).toEqual([])

  await tell('And?', todo(`- [x] The form (${short})`, '- [ ] The mail'))
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(1), PATIENTLY)
  expect(goalsIn(chat.events)[0]).toMatchObject({
    ...{ did: 'step', title: 'Orders online' },
    text: '“The form” is done and tested. 1 of 2 steps are over.',
  })
  expect(await cardOf(world)).toMatchObject({ steps: ['done', 'open'], news: null })

  const asked = inputs.length
  clock.ahead += 5 * MINUTE
  await settled()
  await restart()
  await settled()
  expect([goalsIn(chat.events).length, inputs.length]).toEqual([1, asked])

  await tell('And the mail?', todo(`- [x] The form (${short})`, '- [x] The mail'))
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(2), PATIENTLY)
  const end = goalsIn(chat.events)[1]
  expect(end).toMatchObject({ did: 'done', text: 'All 2 steps are over. 1 of them was not tested.' })
  expect(end?.report?.steps.map(({ text, is }) => [text, is])).toEqual([
    ['The form', 'done'],
    ['The mail', 'untested'],
  ])
  const { goalNews } = await get()
  expect(goalNews).toMatchObject({ title: 'Vecdo Bot: 1 goal done', stuck: false })
  // Nothing of the goal is in what an app shows outside of its window.
  expect(JSON.stringify(goalNews)).not.toMatch(/Orders|form|mail/i)
  expect(await cardOf(world)).toMatchObject({ reported: true })

  await restart()
  clock.ahead += 2 * HOUR
  await settled()
  expect([goalsIn(chat.events).length, (await get()).goalNews]).toEqual([2, goalNews])
  // The bot tidies its list up, which is no news either.
  await tell('Thanks.', tool('write_todo', { text: '' }))
  await settled()
  expect([goalsIn(chat.events).length, (await get()).board.goals]).toEqual([2, []])
})

test('what the bot ticks although its task failed is not done, and the user is called once when nothing goes on', async () => {
  const world = await begun(fails)
  const { tell, short, chat, clock, get, restart } = world
  await tell('Is it done?', todo(`- [x] The form (${short})`))
  await settled()
  const card = await cardOf(world)
  expect(card.steps).not.toContain('done')
  expect(card.steps).not.toContain('untested')
  expect([card.reported, card.news, goalsIn(chat.events)]).toEqual([false, null, []])

  // Nothing goes on because the user wants it so, and the hour begins when they let it.
  await world.client().request('pause.start', { id: randomUUID(), chatIds: null })
  // The apps heard of the pause. From here on only the clock moves.
  await settled()
  clock.ahead += 5 * HOUR
  await settled()
  await world.client().request('pause.resume', { id: randomUUID(), chatIds: null, offline: true })
  await settled()
  expect(goalsIn(chat.events)).toEqual([])

  clock.ahead += 55 * MINUTE
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(1), PATIENTLY)
  expect(goalsIn(chat.events)[0]).toMatchObject({ did: 'stuck', title: 'Orders online' })
  expect((await get()).goalNews).toMatchObject({ title: 'Vecdo Bot: 1 goal needs a look', stuck: true })
  await restart()
  clock.ahead += 3 * HOUR
  await settled()
  expect(goalsIn(chat.events)).toHaveLength(1)
  // A word of the user does not bring it back at once, and a line of it does not bring the next one.
  await tell('What is it?')
  await settled()
  clock.ahead += 5 * MINUTE
  await settled()
  expect(goalsIn(chat.events)).toHaveLength(1)
  clock.ahead += 50 * MINUTE
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(2), PATIENTLY)
  await settled()
  clock.ahead += 5 * MINUTE
  await settled()
  expect(goalsIn(chat.events)).toHaveLength(2)
})

test('a goal that the bot takes off its list too early is told as given up, and one that the user takes off is not', async () => {
  const world = await begun()
  const { client, tell, short, chat, clock, get } = world
  await tell('Go on.', todo(`- [x] The form (${short})`, '- [ ] The mail'))
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(1), PATIENTLY)
  clock.ahead += 15 * MINUTE
  await tell('Tidy up.', tool('write_todo', { text: '# Another one\n- [ ] Begin' }))
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(2), PATIENTLY)
  expect(goalsIn(chat.events)[1]).toMatchObject({
    ...{ did: 'dropped', text: 'Vecdo Bot took it off its list, with 1 of 2 steps over.' },
    report: { steps: [{ is: 'done' }, { is: 'open' }] },
  })
  // They wrote to it in that turn, so they know.
  expect((await get()).goalNews).toBeNull()

  clock.ahead += 15 * MINUTE
  await client().request('bot.note', { name: 'todo', text: '' })
  await settled()
  expect([goalsIn(chat.events).length, (await get()).board.goals]).toEqual([2, []])
})

test('what a step waits for stands on its card and calls nobody, and what has come wakes the bot and is told once', async () => {
  const world = await setup({ delays })
  const { tell, clock, chat, restart, get, wakesOf, botInputs } = world
  // It hears at once what Vecdo cannot read, what is over already, and what nobody looks for.
  const heard = await tell(
    'Plan the sale.',
    todo(
      ...['- [ ] Choose the prices (waits: owner)', '- [ ] Open it (waits: when all is ready)'],
      ...['- [ ] Print the posters (waits: 2020-01-01)', '- [ ] Show them (waits: #41)'],
    ),
  )
  expect(heard).toContain('Vecdo cannot read (waits: when all is ready): it knows only (waits: owner), ')
  expect(heard).toContain('so go on with them: "Print the posters" (Its time has come)')
  expect(heard).toContain('No task here has #41, so Vecdo looks for it only with wake_me_when')
  expect(await lineOf(world)).toBe('Needs you: “Choose the prices” · as Vecdo Bot wrote')
  // Of two steps with the same words nobody can tell which one waits.
  const noon = { at: localTime(Date.now() + 3 * HOUR), why: 'Open it.', step: 'Open the sale' }
  await tell('Twice.', todo('- [ ] Open the sale', '- [ ] Open the sale'))
  expect(await tell('At noon.', tool('wake_me_when', noon))).toContain('Several open steps of your todo list have')
  expect((await get()).board.waits).toEqual([])

  expect(await tell('The prices are fine.', todo('- [ ] Open the sale', '- [ ] Close it (put off)'))).toMatch(
    /with how each step really stands\.$/,
  )
  const at = localTime(Date.now() + 3 * HOUR)
  expect(await tell('At noon.', tool('wake_me_when', { at, why: 'Open it.', step: 'Another one' }))).toContain(
    'No open step of your todo list has the words "Another one"',
  )
  expect((await get()).board.waits).toEqual([])
  expect(await tell('At noon.', tool('wake_me_when', { at, why: 'Open it.', step: 'open the sale' }))).toContain(
    'The owner sees at "Open the sale" that it waits for this',
  )
  const waits = /^“Open the sale” goes on by itself .* · as planned$/
  expect(await lineOf(world)).toMatch(waits)
  clock.ahead += 2 * HOUR
  await settled()
  await restart()
  await settled()
  expect(await lineOf(world)).toMatch(waits)
  expect([goalsIn(chat.events), (await get()).goalNews]).toEqual([[], null])

  // The bot is woken for it, and does nothing.
  clock.ahead += HOUR + MINUTE
  await vi.waitFor(() => expect(wakesOf().flatMap(({ waited = [] }) => waited)).toHaveLength(1), PATIENTLY)
  await settled()
  expect(await lineOf(world)).toBe('Next: “Open the sale” · its time has come')
  expect(goalsIn(chat.events)).toEqual([])
  clock.ahead += 55 * MINUTE
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(1), PATIENTLY)
  const look = 'Needs a look: “Open the sale” · its time has come, and nothing has gone on since'
  expect(goalsIn(chat.events)[0]).toMatchObject({ did: 'stuck', text: expect.stringContaining(look) })
  expect((await get()).goalNews?.title).toBe('Vecdo Bot: 1 goal needs a look')
  // While the bot looks at its tasks, like now and then, it may still go on.
  await vi.waitFor(async () => expect(await lineOf(world)).toBe(look), PATIENTLY)
  await restart()
  clock.ahead += 5 * HOUR
  await settled()
  expect(goalsIn(chat.events)).toHaveLength(1)

  // It reads that nobody knows why, and what the owner has to do calls them once more, in other words.
  await tell('What is it?')
  expect(botInputs().at(-1)?.text).toContain(NOT_SAID)
  await tell('Then I open it myself.', todo('- [ ] Open the sale (waits: owner)', '- [ ] Close it (put off)'))
  expect(await lineOf(world)).toBe('Needs you: “Open the sale” · as Vecdo Bot wrote')
  clock.ahead += 55 * MINUTE
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(2), PATIENTLY)
  expect(goalsIn(chat.events)[1]).toMatchObject({ did: 'stuck', needs: true })
  await vi.waitFor(async () => expect((await get()).goalNews?.title).toBe('Vecdo Bot: 1 goal needs you'), PATIENTLY)
})

test('the bot hears that nobody knows why nothing goes on, and says it before the user is called', async () => {
  const world = await setup({ delays })
  const { tell, clock, chat, plan, botInputs, get, wakesOf, project, has } = world
  // An agent that goes on all the time, so that nothing but the goal is news for the bot.
  let said = 0
  plan.tasks.set('Keep', async function* (_, stopped) {
    let isOver = false
    void stopped.then(() => (isOver = true))
    while (!isOver) {
      yield { type: 'text.delta', text: 'More. ' }
      said++
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  })
  /** So many minutes go by, while that agent goes on: all at once it would have stood still for so long. */
  const pass = async (minutes: number) => {
    for (let left = minutes; left > 0; left -= 10) {
      clock.ahead += Math.min(left, 10) * MINUTE
      const before = said
      await vi.waitFor(() => expect(said).toBeGreaterThan(before + 2), PATIENTLY)
    }
    await settled()
  }
  await tell('Go on there.', tool('new_task', { project: project.name, name: 'Other', task: 'Keep going' }))
  await has('Other', 'running')

  // A list from before the marks. It says nothing at first, and is asked once.
  await tell('Plan the sale.', todo('- [ ] Open it when the prices are in', '- [ ] Tell them'))
  const heard = () => botInputs().filter(({ text }) => text.includes(NOT_SAID)).length
  await pass(25)
  expect([wakesOf(), heard(), goalsIn(chat.events)]).toEqual([[], 0, []])
  await pass(10)
  await vi.waitFor(() => expect(heard()).toBe(1), PATIENTLY)
  await settled()
  expect(goalsIn(chat.events)).toEqual([])
  await pass(20)
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(1), PATIENTLY)
  expect(goalsIn(chat.events)[0]?.text).toContain('not begun yet, and Vecdo Bot has not said why')
  await pass(40)
  expect([wakesOf().length, heard(), goalsIn(chat.events).length]).toEqual([1, 1, 1])

  // The next time that nobody knows why it says so, and nobody calls the user.
  await tell('Another one too.', todo('- [ ] Open it on Friday', '- [ ] Tell them', '- [ ] Close it'))
  // With the words of the user it reads that as well.
  expect(heard()).toBe(2)
  plan.bot.push(todo(`- [ ] Open it (waits: ${localTime(Date.now() + 8 * HOUR)})`, '- [ ] Tell them', '- [ ] Close it'))
  await pass(35)
  await vi.waitFor(() => expect(heard()).toBe(3), PATIENTLY)
  await vi.waitFor(async () => expect(await lineOf(world)).toMatch(/^“Open it” waits until /), PATIENTLY)
  await pass(60)
  expect([goalsIn(chat.events).length, wakesOf().length]).toEqual([1, 2])
  expect((await get()).goalNews?.title).toBe('Vecdo Bot: 1 goal needs a look')
})

test('a clock that was wrong when the engine began calls nobody at the moment that it is put right', async () => {
  const world = await setup({ delays })
  const { tell, clock, chat, restart } = world
  await tell('Plan the sale.', todo('- [ ] Open it (waits: owner)'))
  // The computer was off for a night, and begins with a clock that is ahead by some hours.
  clock.ahead += 12 * HOUR + 6 * HOUR
  await restart()
  await settled()
  clock.ahead -= 6 * HOUR
  await settled()
  expect(await lineOf(world)).toBe('Needs you: “Open it” · as Vecdo Bot wrote')
  expect(goalsIn(chat.events)).toEqual([])
  clock.ahead += 45 * MINUTE
  await settled()
  expect(goalsIn(chat.events)).toEqual([])
  clock.ahead += 10 * MINUTE
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(1), PATIENTLY)
  expect(goalsIn(chat.events)[0]).toMatchObject({ did: 'stuck', needs: true })
})

test('after a sleep the user is not called for what could not go on, also when something changes right then', async () => {
  // Nothing looks at the clock by itself here, as in the first half minute after a sleep.
  const world = await setup({ delays: { ...delays, sleptMs: 90_000, tickMs: HOUR } })
  const { tell, clock, chat, task } = world
  await tell('Plan the sale.', todo('- [ ] Open it (waits: owner)'))
  clock.ahead += 8 * HOUR
  await task('Another one')
  await settled()
  expect(await lineOf(world)).toBe('Needs you: “Open it” · as Vecdo Bot wrote')
  expect(goalsIn(chat.events)).toEqual([])
})

test('the bot reads at a step that the owner stopped its task, and never that there is no such task any more', async () => {
  const { client, project, plan, tell, has, botInputs } = await setup({ delays })
  plan.tasks.set('Write', works)
  await tell('I want orders online.', tool('new_task', { project: project.name, name: 'Form', task: 'Write the form' }))
  const { id, lastTurn } = await has('Form', 'running')
  const step = `- [ ] The form (${id.slice(0, 8)})`
  await tell('Go on.', todo(step))
  await client().request('turn.stop', { id: lastTurn.id })
  await has('Form', 'stopped')
  await tell('And?')
  expect(botInputs().at(-1)?.text).toContain(`${step} — ENGINE: stopped by the owner`)
})

test('a start of the engine is no reason to ask the bot once more why nothing goes on', async () => {
  const { tell, clock, botInputs, wakesOf, restart } = await setup({ delays })
  await tell('Plan the sale.', todo('- [ ] Open it when the prices are in'))
  const heard = () => botInputs().filter(({ text }) => text.includes(NOT_SAID)).length
  clock.ahead += 35 * MINUTE
  await vi.waitFor(() => expect(heard()).toBe(1), PATIENTLY)
  await settled()
  for (let n = 0; n < 3; n++) {
    clock.ahead += 35 * MINUTE
    await restart()
    await settled()
    clock.ahead += 25 * MINUTE
    await settled()
  }
  expect([wakesOf().length, heard()]).toEqual([1, 1])
})
