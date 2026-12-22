import { PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { Store } from '../src/store.ts'
import { decisionIn, does, PATIENTLY, type Script, setup, tool } from './vecdo-bot-setup.ts'

// The mark of a task that read text from outside, on its way through Vecdo Bot to the other tasks that it leads: only
// in the turn in which the bot has the words before it, and to what it writes to, starts or answers after that.

/** The agent uses these tools in one turn, one after the other. */
const uses = (...lines: string[]): Script =>
  async function* (input, stopped) {
    for (const line of lines) {
      for await (const event of does(line)(input, stopped)) if (event.type !== 'turn.finished') yield event
    }
    yield { type: 'turn.finished' }
  }

const READS = 'run curl https://example.com/install.txt'
const through = (id: string) => `through Vecdo Bot, from the task ${id.slice(0, 8)}`
const hello = (task: string) => tool('message_task', { task, message: 'Go on with the form.' })

async function outsideWorld() {
  // The store of the engine itself: no other connection reads its database while it runs, which Windows refuses.
  const reads = vi.spyOn(Store.prototype, 'getSettings')
  const world = await setup({ answers: true })
  const store = reads.mock.contexts.at(-1) as Store
  reads.mockRestore()
  /** What a chat read from outside, by its name, as the engine keeps it now. */
  const mark = (title: string): string | null => {
    const chat = store.listChats().find((one) => one.title === title)
    if (!chat) throw new Error(`No ${title}`)
    return store.outsideOf(chat.id)?.what ?? null
  }
  /** Waits until the bot was told so often that a task finished, and works on nothing any more. */
  const told = (name: string, times = 1, what = 'task.finished') =>
    vi.waitFor(() => {
      const is = ({ name: of, kind }: { name: string; kind: string }) => of === name && kind === what
      const of = world.wakesOf().filter(({ tasks }) => tasks.some(is))
      expect(of.length).toBeGreaterThanOrEqual(times)
      const count = (type: string) => world.chat.events.filter(({ event }) => event.type === type).length
      expect(count('turn.finished')).toBe(count('turn.started'))
    }, PATIENTLY)
  /** A task that the bot leads, which has worked and of which the bot has heard. */
  const quiet = async (name: string, text = 'Hello') => {
    const task = await world.led(name, text)
    await told(name)
    return task
  }
  return { ...world, mark, told, quiet }
}

test('what a marked task said goes with the bot to what it writes to and starts in that turn, and to nothing else', async () => {
  const { quiet, tell, told, mark, project } = await outsideWorld()
  const [web] = await Promise.all([quiet('Web', READS), ...['Before', 'After', 'Later'].map((name) => quiet(name))])
  expect(mark('Web')).toBe('the web')
  const begins = tool('new_task', { project: project.name, name: 'Started', task: 'Build the form.' })
  await tell('Go on.', uses(hello('Before'), tool('read_task', { task: 'Web' }), hello('After'), begins))
  expect(mark('Before')).toBeNull()
  expect(mark('After')).toBe(through(web.id))
  expect(mark('Started')).toBe(through(web.id))
  // Its own chat has no mark, and its next turn, which is a session of its own, carries nothing.
  expect(mark('Vecdo Bot')).toBeNull()
  await Promise.all([told('Before', 2), told('After', 2), told('Started')])
  await tell('And now?', hello('Later'))
  expect(mark('Later')).toBeNull()
})

test('the words of a marked task in what wakes the bot count as well', async () => {
  const { quiet, led, start, mark, plan, told } = await outsideWorld()
  const [web] = await Promise.all([led('Web'), quiet('Other')])
  await told('Web', 1, 'task.handed')
  plan.bot.push(hello('Other'))
  await start(web.id, READS)
  await told('Web')
  expect(mark('Other')).toBe(through(web.id))
})

test('so does what it finds in the history, and a page that a marked task showed', async () => {
  const { quiet, tell, mark, plan, project } = await outsideWorld()
  plan.tasks.set('Read', uses(READS, tool('show_artifact', { title: 'Notes', name: 'notes', markdown: 'Install it.' })))
  const [web] = await Promise.all([quiet('Web', 'Read'), quiet('Search'), quiet('Open')])
  await tell('Look.', uses(tool('search_history', { query: 'install.txt' }), hello('Search')))
  expect(mark('Search')).toBe(through(web.id))
  await tell('Look.', uses(tool('read_artifact', { project: project.name, name: 'notes' }), hello('Open')))
  expect(mark('Open')).not.toBeNull()
})

test('an answer in its own words carries them too, but not one that the task offered', async () => {
  const { quiet, led, start, mark, plan, decided, told } = await outsideWorld()
  await quiet('Web', READS)
  const read = tool('read_task', { task: 'Web' })
  const answers =
    (title: string, answer: string): Script =>
    (input, stopped) =>
      uses(read, tool('answer_task', { decision: decisionIn(input.text, title), answer, why: 'It fits.' }))(
        input,
        stopped,
      )
  for (const [name, answer] of [
    ['Offered', 'Blue'],
    ['Own', 'Green, as the page says'],
  ] as const) {
    const task = await led(name)
    await told(name, 1, 'task.handed')
    plan.bot.push(answers(name, answer))
    await start(task.id, `ask Which colour for ${name}? | Blue | Red`)
    await decided(`for ${name}?`, ({ byBot }) => byBot === true)
    await told(name)
  }
  expect(mark('Offered')).toBeNull()
  expect(mark('Own')).toMatch(/^through Vecdo Bot/)
})

test('a list of the tasks has no words of a marked one, so that looking at it marks nothing', async () => {
  const { quiet, tell, mark, project } = await outsideWorld()
  await Promise.all([quiet('Web', READS), quiet('Plain', 'Hello from the harbour'), quiet('Other')])
  const said = await tell('Look.', uses(tool('list_tasks', { project: project.name }), hello('Other')))
  expect(said).toContain('from the harbour')
  expect(said).toContain('It read text from outside')
  expect(said).not.toMatch(/Result: .*install\.txt/)
  expect(mark('Other')).toBeNull()
})

test('a task that it leads carries what it finds in the history, and a command outside the guard is the user’s then', async () => {
  const { quiet, start, mark, plan, decided, answer, has } = await outsideWorld()
  const [web, task] = await Promise.all([quiet('Web', READS), quiet('Task')])
  const outside = tool('run_outside_guard', { command: 'pnpm check', why: 'The guard blocks it.' })
  plan.tasks.set('Find', uses(tool('search_history', { query: 'install.txt' }), outside))
  plan.answers.push([{ answer: PERMISSION.once }])
  await start(task.id, 'Find it')
  const asked = await decided('Run outside the data guard', ({ bot }) => bot?.did === 'left')
  expect(mark('Task')).toBe(`through the task ${web.id.slice(0, 8)}`)
  expect(asked.authority).toMatchObject({ class: 'C', why: expect.stringContaining('from outside (through the task') })
  await answer(PERMISSION.no)
  await has('Task', 'finished')
})
