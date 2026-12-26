import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { fails, HOUR, MINUTE, PATIENTLY, type Script, settled, setup, tool, type World } from './vecdo-bot-setup.ts'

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
  expect((await get()).goalNews).toMatchObject({ title: 'Vecdo Bot: 1 goal stuck', stuck: true })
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
