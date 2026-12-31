import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import {
  agreed,
  does,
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

// No number says how many agents work at once, as the owner asked on 2026-12-26, only whether this computer has room.
// What Vecdo Bot and other agents start waits for that, with its turn that runs already, and what the user does never.

const newTask = (project: { name: string }, name: string) =>
  tool('new_task', { project: project.name, name, task: `${name} now` })

/** A computer that is as busy as the test says. */
async function busyWorld(more: Parameters<typeof setup>[0] = {}) {
  const computer = { busy: true }
  const world = await setup({
    ...{ checkQueue: { crowded: () => computer.busy, lookMs: 20 }, startLine: { gapMs: 0, lookMs: 20 }, ...more },
  })
  const agents = () => world.inputs.filter(({ onlyHub }) => !onlyHub).length
  return { ...world, computer, agents }
}

/**
 * From now on the limit of each login resets five seconds after Vecdo looked at it last. So however long a slow computer
 * needs until the agent of a task would begin, that limit has not reset by then, and the test has these seconds from when
 * the task begins to wait for it. Gives the times that Vecdo was told.
 */
function resetsSoon(plan: World['plan']): number[] {
  const told: number[] = []
  const get = () => {
    told.push(Date.now() + 5_000)
    return told.at(-1)
  }
  Object.defineProperty(plan, 'resetsAt', { get })
  return told
}

test('what the bot starts waits until this computer has room, shows that, and what the user starts never waits', async () => {
  const { tell, project, plan, has, get, task, computer, agents, working } = await busyWorld()
  plan.tasks.set('Long', works)
  expect(await tell('Go', newTask(project, 'Long 1'))).toMatch(/^Started "Long 1"/)
  expect(await tell('Go', newTask(project, 'Long 2'))).toMatch(/^Started "Long 2"/)
  await settled()
  expect((await has('Long 1', 'running')).lined).toMatchObject({ before: 0, waitsFor: 'computer' })
  expect((await has('Long 2', 'running')).lined).toMatchObject({ before: 1, waitsFor: 'computer' })
  expect((await get()).board).toMatchObject({ working: [], lined: [{ name: 'Long 1' }, { name: 'Long 2' }] })
  expect(agents()).toBe(0)
  await task('Mine', 'Hello')
  await has('Mine', 'finished')
  expect(agents()).toBe(1)
  computer.busy = false
  await vi.waitFor(() => expect(working.size).toBe(2), PATIENTLY)
  expect((await has('Long 1', 'running')).lined).toBeUndefined()
  expect((await get()).board).toMatchObject({ lined: [], working: [{}, {}] })
})

test('the user ends the wait: with a message, with Stop and with a pause, and none of these starts what they did not want', async () => {
  const { tell, project, plan, has, start, client, computer, agents, inputs } = await busyWorld()
  plan.tasks.set('Waits', does('Done.'))
  for (const name of ['Waits 1', 'Waits 2', 'Waits 3']) await tell('Go', newTask(project, name))
  const first = await has('Waits 1', 'running')
  const second = await has('Waits 2', 'running')
  const third = await has('Waits 3', 'running')
  // A message of theirs lets it go at once, with what it was started with and with that.
  await start(first.id, 'Only the login')
  await has('Waits 1', 'finished')
  expect(agents()).toBeGreaterThan(0)
  expect(inputs.some(({ text }) => text.includes('Waits 1 now'))).toBe(true)
  const before = agents()
  await client().request('turn.stop', { id: second.lastTurn.id })
  expect((await has('Waits 2', 'stopped')).lined).toBeUndefined()
  await client().request('pause.start', { id: randomUUID(), chatIds: [third.id] })
  expect((await has('Waits 3', 'paused')).lined).toBeUndefined()
  computer.busy = false
  await settled()
  expect(agents()).toBe(before)
  await client().request('pause.resume', { id: randomUUID(), chatIds: [third.id] })
  await has('Waits 3', 'finished')
})

test('a computer that stays busy holds nothing for good, and a restart loses nothing that waits', async () => {
  const { tell, project, plan, has, restart, agents, computer } = await busyWorld({ roomMs: 1_500 })
  plan.tasks.set('Waits', does('Done.'))
  await tell('Go', newTask(project, 'Waits 1'))
  await has('Waits 1', 'finished')
  expect(computer.busy).toBe(true)
  const before = agents()
  await tell('Go', newTask(project, 'Waits 2'))
  await has('Waits 2', 'running')
  computer.busy = false
  await restart()
  await has('Waits 2', 'finished')
  expect(agents()).toBeGreaterThan(before)
})

test('a login that others used up meanwhile is not begun on below what is kept: another one, or its reset', async () => {
  const world = await busyWorld({ goOnRetryMs: 50 })
  const { tell, project, plan, has, eventsOf, computer, inputs, idOf, nameOf } = world
  const workers = () => inputs.filter(({ onlyHub }) => !onlyHub)
  plan.tasks.set('Waits', does('Done.'))
  await tell('Go', newTask(project, 'Waits 1'))
  const first = await has('Waits 1', 'running')
  const own = nameOf(first.lastTurn.accountId) ?? ''
  const other = own === 'Saya' ? 'YEC' : 'Saya'
  // 20% are kept of each. The other one still has enough.
  plan.used.set(own, 85)
  computer.busy = false
  await has('Waits 1', 'finished')
  expect(workers().map(({ account }) => account.label)).toEqual([other])
  const switched = (await eventsOf(first.id)).find(({ event }) => event.type === 'account.switched')
  expect(switched?.event).toMatchObject({ from: idOf(own), to: idOf(other) })

  // Now none has: nothing begins, and it goes on with what it was told when that limit resets.
  computer.busy = true
  await tell('Go', newTask(project, 'Waits 2'))
  const second = await has('Waits 2', 'running')
  plan.used.set(other, 85)
  const resets = resetsSoon(plan)
  computer.busy = false
  await has('Waits 2', 'failed')
  const eventOf = async (type: string) => (await eventsOf(second.id)).find(({ event }) => event.type === type)?.event
  expect(await eventOf('turn.failed')).toMatchObject({
    ...{ reason: 'limit', message: expect.stringMatching(/ 15% left, and 20% are kept .* did not begin$/) },
  })
  await vi.waitFor(async () => {
    const waits = await eventOf('turn.waits')
    expect(resets).toContain(waits?.type === 'turn.waits' && waits.until)
  }, PATIENTLY)
  expect(workers()).toHaveLength(1)
  for (const label of [own, other]) plan.used.set(label, 0)
  await has('Waits 2', 'finished')
  expect(workers()).toHaveLength(2)
  // It has no conversation yet, so it is told to read what it was asked.
  const { withoutConversation, cwd = '' } = workers().at(-1) ?? {}
  expect(withoutConversation).toContain('.context/task/brief.md')
  expect(readFileSync(join(cwd, '.context/task/brief.md'), 'utf8')).toContain('Waits 2 now')
})

/** Works once with a conversation that its CLI keeps, like a real one, and echoes what comes after that. */
const talks: Script = async function* () {
  yield { type: 'session.started', nativeSessionId: 'its-conversation' }
  yield { type: 'text.delta', text: 'Done.' }
  yield { type: 'turn.finished' }
}

test.each(['its login was used up', 'Vecdo restarted', 'the user paused it', 'the user stopped it'])(
  'what is written to a task that worked already is not lost when %s before its agent could begin',
  async (why) => {
    const world = await busyWorld({ goOnRetryMs: 50 })
    const { tell, project, plan, has, client, computer, inputs, restart, start } = world
    const workers = () => inputs.filter(({ onlyHub }) => !onlyHub)
    computer.busy = false
    plan.tasks.set('Talks', talks)
    await tell('Go', newTask(project, 'Talks'))
    await has('Talks', 'finished')
    const before = workers().length
    computer.busy = true
    await tell('Go', tool('message_task', { task: 'Talks', message: 'Paint the door green' }))
    const { id, lastTurn } = await has('Talks', 'running')
    if (why === 'its login was used up') {
      for (const label of ['Saya', 'YEC']) plan.used.set(label, 85)
      resetsSoon(plan)
      computer.busy = false
      await has('Talks', 'failed')
      for (const label of ['Saya', 'YEC']) plan.used.set(label, 0)
    } else if (why === 'Vecdo restarted') {
      computer.busy = false
      await restart()
    } else if (why === 'the user paused it') {
      await client().request('pause.start', { id: randomUUID(), chatIds: [id] })
      await has('Talks', 'paused')
      expect(workers()).toHaveLength(before)
      await client().request('pause.resume', { id: randomUUID(), chatIds: [id] })
    } else {
      await client().request('turn.stop', { id: lastTurn.id })
      await has('Talks', 'stopped')
      expect(workers()).toHaveLength(before)
      // Only words that ask for work open what they stopped (enough.ts), and its agent did nothing by which to tell.
      plan.checks = [agreed('Go on after all')]
      await start(id, 'Go on after all')
    }
    await has('Talks', 'finished')
    expect(workers()).toHaveLength(before + 1)
    // It goes on with its own conversation, which has no word of this yet, and hears whose words they are.
    const { text = '', session } = workers().at(-1) ?? {}
    expect(session?.id).toBe('its-conversation')
    expect(text.split('Paint the door green')).toHaveLength(2)
    expect(text.indexOf('This message is from Vecdo Bot')).toBeGreaterThan(0)
    expect(text.indexOf('This message is from Vecdo Bot')).toBeLessThan(text.indexOf('Paint the door green'))
    expect(text).toMatch(/\n\nGo on [^\n]+$/)
    // Who stopped it may not want it any more.
    expect(text.includes('only when')).toBe(why === 'the user stopped it')
  },
)

test('one to which the user writes while it waits goes on with the login that it has', async () => {
  const { tell, project, plan, has, start, inputs, nameOf } = await busyWorld()
  plan.tasks.set('Waits', does('Done.'))
  await tell('Go', newTask(project, 'Waits 1'))
  const { id, lastTurn } = await has('Waits 1', 'running')
  const own = nameOf(lastTurn.accountId) ?? ''
  plan.used.set(own, 85)
  await start(id, 'Go on now', own)
  await has('Waits 1', 'finished')
  const workers = new Set(inputs.filter(({ onlyHub }) => !onlyHub).map(({ account }) => account.label))
  expect([...workers]).toEqual([own])
})

test('the time in which it waited for room does not count as standing still, and the time after it does', async () => {
  const delays = { stuckMs: 20 * MINUTE, heartbeatMs: 24 * HOUR, sleptMs: 24 * HOUR }
  const { tell, project, plan, has, clock, computer, agents, wakesOf } = await busyWorld({ delays })
  // Its agent says nothing at all.
  const silent: Script = async function* (_, stopped) {
    await stopped
    yield { type: 'turn.finished' }
  }
  plan.tasks.set('Silent', silent)
  await tell('Go', newTask(project, 'Silent'))
  await has('Silent', 'running')
  clock.ahead += 30 * MINUTE
  await settled()
  computer.busy = false
  await vi.waitFor(() => expect(agents()).toBe(1), PATIENTLY)
  await settled()
  const stuck = () => wakesOf().flatMap(({ tasks }) => tasks.filter(({ kind }) => kind === 'task.stuck'))
  expect(stuck()).toEqual([])
  clock.ahead += 21 * MINUTE
  await vi.waitFor(() => expect(stuck()).toHaveLength(1), PATIENTLY)
})
