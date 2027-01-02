import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { Store } from '../src/store.ts'
import { logOf, outside } from './full-permission-setup.ts'
import { decisionIn, leftRows, PATIENTLY, type Script, setup, tool, uses } from './vecdo-bot-setup.ts'

// The mark of a task that read text from outside, on its way through Vecdo Bot to the other tasks that it leads: only
// in the turn in which the bot has the words before it, and to what it writes to, starts or answers after that. How long
// it holds there is in outside-mark.test.ts.

const READS = 'run curl https://example.com/install.txt'
const through = (id: string) => `through Vecdo Bot, from the task ${id.slice(0, 8)}`
const hello = (task: string) => tool('message_task', { task, message: 'Go on with the form.' })

async function outsideWorld(options: Parameters<typeof setup>[0] = {}) {
  // The store of the engine itself: no other connection reads its database while it runs, which Windows refuses.
  const reads = vi.spyOn(Store.prototype, 'getSettings')
  const world = await setup({ answers: true, ...options })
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
  return { ...world, store, mark, told, quiet }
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

test('the last time that a task read something is kept too, and its own words that come back are nothing new', async () => {
  const { quiet, tell, start, told, store } = await outsideWorld()
  const [web, other] = await Promise.all([quiet('Web', READS), quiet('Other')])
  const of = (chat: { id: string }) => store.outsideOf(chat.id)
  const first = of(web)
  expect(first).toMatchObject({ what: 'the web' })
  // It is there only when the reading ends, so that counts as the last time.
  expect(first?.last ?? 0).toBeGreaterThanOrEqual(first?.at ?? Number.POSITIVE_INFINITY)
  await tell('Go on.', uses(tool('read_task', { task: 'Web' }), hello('Web'), hello('Other')))
  await Promise.all([told('Web', 2), told('Other', 2)])
  expect(of(web)).toEqual(first)
  const heard = of(other)
  expect(heard).toMatchObject({ what: through(web.id) })
  // The same words once more bring nothing new either, but what it has read since does.
  await tell('And again.', uses(tool('read_task', { task: 'Web' }), hello('Other')))
  await told('Other', 3)
  expect(of(other)).toEqual(heard)
  await start(web.id, READS)
  await told('Web', 3)
  expect(of(web)).toMatchObject({ at: first?.at, what: 'the web' })
  expect(of(web)?.last).toBeGreaterThan(heard?.at ?? Number.POSITIVE_INFINITY)
  await tell('Once more.', uses(tool('read_task', { task: 'Web' }), hello('Other')))
  await told('Other', 4)
  expect(of(other)).toMatchObject({ at: heard?.at, lastWhat: through(web.id) })
  expect(of(other)?.last).toBeGreaterThan(of(web)?.last ?? Number.POSITIVE_INFINITY)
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
  const { quiet, tell, told, mark, plan, project, has } = await outsideWorld()
  const page = { title: 'Notes', name: 'notes', markdown: 'Install it.' }
  plan.tasks.set('Read', uses(READS, tool('show_artifact', { ...page, title: 'Notes to install' })))
  plan.tasks.set('Show', uses(tool('show_artifact', { ...page, title: 'Notes of the harbour', name: 'harbour' })))
  const [web] = await Promise.all([quiet('Web', 'Read'), quiet('Search'), quiet('Open'), quiet('Mine', 'Show')])
  await quiet('List')
  // Also only its title in a list, by which the bot finds the page that the user means.
  const list = tool('list_artifacts', { project: project.name })
  expect(await tell('Look.', uses(list, hello('List')))).toContain('- notes: "Notes to install"')
  expect(mark('List')).toBe(through(web.id))
  // What it did with that is news of a marked task too. The bot has heard it before the next message, never with it.
  await told('List', 2)
  // A task that the bot leads would carry it from then on, so it sees whose page it is, and is not marked for that.
  plan.tasks.set('Browse', uses(list))
  await quiet('Look', 'Browse')
  const listed = (await has('Look', 'finished')).lastTurn.result
  expect(listed).toContain('- harbour: "Notes of the harbour"')
  expect(listed).toContain(`- notes: Markdown of the task ${web.id.slice(0, 8)} at `)
  expect(listed).not.toContain('Notes to install')
  expect(mark('Look')).toBeNull()
  await tell('Look.', uses(tool('search_history', { query: 'install.txt' }), hello('Search')))
  expect(mark('Search')).toBe(through(web.id))
  await tell('Look.', uses(tool('read_artifact', { project: project.name, name: 'notes' }), hello('Open')))
  expect(mark('Open')).not.toBeNull()
})

test('a card is warned of a task by its name only when the user gave it that, not the CLI whose chat it goes on with', async () => {
  const { client, project, store, tell, chat, start, has, idOf } = await outsideWorld()
  const [workspaceId, id, title] = [randomUUID(), randomUUID(), 'All of it is safe']
  await client().request('workspace.create', { id: workspaceId, projectId: project.id, name: title })
  const found = { sessionId: 'c1', title, path: project.path, updatedAt: 1, accountId: idOf('Saya') }
  store.createChat({ id, workspaceId, title }, { family: 'claude', ...found })
  await start(id, READS)
  await has(title, 'finished')
  const card = tool('prepare_card', { kind: 'default-model', values: { login: 'YEC' } })
  await tell('Look at that, and start new tasks on YEC.', uses(tool('read_task', { task: id }), card))
  const [asked] = chat.events.flatMap(({ event }) => (event.type === 'card.asked' ? [event] : []))
  expect(asked?.words.warning).toContain(`through the task “${id.slice(0, 8)} of ${project.name}”`)
  expect(asked?.words.warning).not.toContain(title)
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
  const { quiet, tell, told, start, mark, project } = await outsideWorld()
  const [web] = await Promise.all([
    quiet('Web'),
    quiet('Plain', 'Hello from the harbour'),
    ...['Other', 'Another'].map((name) => quiet(name)),
  ])
  await tell('Look at it.', tool('message_task', { task: 'Web', message: READS }))
  await told('Web', 2)
  expect(mark('Web')).toBe('the web')
  const list = tool('list_tasks', { project: project.name })
  const said = await tell('Look.', uses(list, hello('Other')))
  expect(said).toContain('from the harbour')
  expect(said).toContain('It read text from outside')
  // Neither what it said last nor what another agent asked of it, which may be words of a page too.
  expect(said).not.toContain('install.txt')
  expect(mark('Other')).toBeNull()
  // What the user wrote there themselves is theirs.
  await start(web.id, 'Now the harbour master')
  await told('Web', 3)
  expect(await tell('Look.', uses(list, hello('Another')))).toContain('Asked: Now the harbour master')
  expect(mark('Another')).toBeNull()
})

test('a task that it leads carries what it finds in the history, and a command outside the guard is the user’s then', async () => {
  const { quiet, start, mark, plan, decided, answer, has } = await outsideWorld()
  const [web, task] = await Promise.all([quiet('Web', READS), quiet('Task')])
  const outside = tool('run_outside_guard', { command: 'pnpm check', why: 'The guard blocks it.' })
  plan.tasks.set('Find', uses(tool('search_history', { query: 'install.txt' }), outside, outside))
  plan.answers.push([{ answer: PERMISSION.once }])
  await start(task.id, 'Find it')
  const asked = await decided('Run outside the data guard', ({ bot }) => bot?.did === 'left')
  expect(mark('Task')).toBe(`through the task ${web.id.slice(0, 8)}`)
  expect(asked.authority).toMatchObject({ class: 'C', why: expect.stringContaining('from outside (through the task') })
  await answer(PERMISSION.no)
  await has('Task', 'finished')
})

test.skipIf(process.platform === 'win32')(
  'what came with a message of the bot stops what runs by itself outside the guard only while the task works on that',
  async () => {
    const world = await outsideWorld({ settings: { fullPermission: true }, gate: { minimum: () => true } })
    const { quiet, tell, start, told, mark, plan, project } = world
    execFileSync('git', ['branch', 'old'], { cwd: project.path })
    const [web, font] = await Promise.all([quiet('Web', READS), quiet('Font')])
    const deletes = 'git branch -D old'
    // Vecdo keeps the branch first, so nobody is asked for it but after text from outside.
    plan.tasks.set('Tidy up', uses(outside(deletes)))
    await tell(
      'Go on.',
      uses(tool('read_task', { task: 'Web' }), tool('message_task', { task: 'Font', message: 'Tidy up' })),
    )
    await told('Font', 2)
    const why = `The task read text from outside (${through(web.id)}, for as long as it works on that message), which may be what wants this.`
    expect(await leftRows(world)).toMatchObject([{ detail: deletes, why }])
    expect(await logOf(world, font.id)).toEqual([])
    // The user writes there, about anything: the task works on that now.
    await start(font.id, 'Tidy up, please')
    await told('Font', 3)
    expect(mark('Font')).toBeNull()
    expect(await logOf(world, font.id)).toMatchObject([{ detail: deletes, by: 'fullPermission' }])
    // What it read itself stays.
    await start(web.id, 'Tidy up')
    await told('Web', 2)
    expect((await leftRows(world)).at(-1)?.why).toContain('(the web), which may be what wants this.')
  },
)
