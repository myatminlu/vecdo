import { randomUUID } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { does, PATIENTLY, settled, setup, tool, works } from './vecdo-bot-setup.ts'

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
