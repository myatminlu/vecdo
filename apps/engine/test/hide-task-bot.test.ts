import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { boardText } from '../src/vecdo-bot-board.ts'
import { write as writeFile } from './clean-up-setup.ts'
import { agreed, PATIENTLY, says, setup, tool, type World, windowOf, works, write } from './vecdo-bot-setup.ts'

// What Vecdo Bot may hide and archive for the user, and what it and other agents see of a hidden task. What hiding itself
// does is in hide-task.test.ts, and what goes for good with an archive in archive-losses.test.ts.

const doing = (request: string, params: object) => tool('do_in_vecdo', { request, params })
/** The names of the tasks that are hidden, or archived, now. */
const which = async ({ client }: World, is: 'hiddenAt' | 'archivedAt') =>
  (await client().request('workspace.list', {})).flatMap((task) => (task[is] ? [task.name] : [])).toSorted()

test('the bot hides what the user asks for and brings it back, and nothing of it by itself', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { get, tell, plan, task, led, has, log, checks, start, project } = world
  plan.tasks.set('Work', works)
  await task('Shop', 'Work on it')
  const prices = await led('Prices', 'Look at them')
  await has('Shop', 'running')
  await has('Prices', 'finished')
  const hide = (names: string[], hidden = true) => doing('workspace.hide', { workspaceIds: names, hidden })

  // Nobody asked for it, whatever the bot makes of their words.
  plan.checks = [says('no', 'They asked how it is.')]
  expect(await tell('How is Shop?', hide(['Shop']))).toContain('They asked how it is.')
  expect(await which(world, 'hiddenAt')).toEqual([])
  expect(checks()[0]?.text).toContain('No other task is hidden now.')

  const words = 'Put Shop and Prices out of my sight for now'
  plan.checks = [agreed(words)]
  expect(await tell(words, hide(['Shop', 'Prices']))).toContain('because the owner asked for it')
  expect(await which(world, 'hiddenAt')).toEqual(['Prices', 'Shop'])
  // It works on, the log says how they were, and the bot reads at each that it is hidden.
  await has('Shop', 'running')
  expect((await log('forYou'))[0]?.text).toContain('{"name":"Shop","hidden":false}')
  const board = boardText((await get()).board)
  expect(board).toContain('"Shop" (hidden by the owner) · ')
  expect(board).toContain('"Prices" (hidden by the owner) · ')
  const list = tool('list_tasks', { project: project.name })
  expect(await tell('What is there?', list)).toContain(', hidden by the user, branch ')

  // How an Undo gives each back is only for an app to say: with that, one that asks to show a task could hide it.
  const was = [{ workspaceId: 'Shop', hiddenAt: 1, hiddenNeeds: true }]
  const undo = doing('workspace.hide', { workspaceIds: ['Shop'], hidden: false, was })
  expect(await tell(words, undo)).toContain('Leave was out')
  expect(checks()).toHaveLength(2)
  const can = await tell('What can you do?', tool('what_vecdo_can', { find: 'workspace.hide' }))
  expect(can).toContain('{ workspaceIds: [id], hidden: boolean }')

  // "The other one" says nothing to a check that does not know which others are hidden.
  const back = 'Show me Shop again, the other one can stay away'
  plan.checks = [agreed(back)]
  await tell(back, hide(['Shop'], false))
  expect(checks().at(-1)?.text).toContain('Other tasks that are hidden now, which it leaves so: "Prices"')
  expect(await which(world, 'hiddenAt')).toEqual(['Prices'])
  // A message of the bot to a task that it leads does not bring that back, and one of the user does.
  const { lastTurn } = await has('Prices', 'finished')
  await tell('Go on with Prices', tool('message_task', { task: 'Prices', message: 'Go on' }))
  await vi.waitFor(async () => expect((await has('Prices', 'finished')).lastTurn.id).not.toBe(lastTurn.id), PATIENTLY)
  expect(await which(world, 'hiddenAt')).toEqual(['Prices'])
  await start(prices.id, 'And the old ones')
  expect(await which(world, 'hiddenAt')).toEqual([])
})

test('a task with files that only its folder has the bot archives only once the user said that these may go', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { client, tell, plan, task, checks } = world
  await windowOf(client())
  const made = await task('Shop')
  const place = (await client().request('workspace.list', {})).find(({ id }) => id === made.workspaceId)?.path ?? ''
  writeFile(join(place, '.gitignore'), '.env\ndata/\n')
  writeFile(join(place, '.env'), 'PASSWORD=not-for-anybody\n')

  // It reads the names, never what is in them.
  const losses = tool('look_in_vecdo', { request: 'workspace.losses', params: { workspaceIds: ['Shop'] } })
  const read = await tell('What is only there?', losses)
  expect(read).toContain('".env"')
  expect(read).not.toContain('not-for-anybody')

  // "Archive Shop" says nothing of files that go for good, so the engine keeps it and says why.
  const archive = 'Archive Shop'
  expect(await tell(archive, doing('workspace.archive', { id: 'Shop' }))).toContain('that would go for good')
  expect(checks()).toHaveLength(0)
  const losing = doing('workspace.archive', { id: 'Shop', losing: ['.env'] })
  plan.checks = [says('no', 'They said nothing of the files.')]
  expect(await write(world, archive, losing)).toContain('They said nothing of the files.')
  expect(checks()[0]?.text).toContain('go for good: nothing brings them back')
  expect(await which(world, 'archivedAt')).toEqual([])
  expect(existsSync(join(place, '.env'))).toBe(true)

  // And only where their app signed these words, as for deleting it.
  const sure = 'Archive Shop, its .env may go'
  expect(await tell(sure, losing)).toContain('nothing in it does')
  plan.checks = [agreed(sure)]
  expect(await write(world, sure, losing)).toContain('because the owner asked for it')
  expect(await which(world, 'archivedAt')).toEqual(['Shop'])
  await vi.waitFor(() => expect(existsSync(place)).toBe(false), PATIENTLY)
})

test('many at once the bot archives by the same rules as each of them', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { client, tell, plan, task, led, has, checks } = world
  await windowOf(client())
  const [prices, cart] = [await led('Prices', 'Hello'), await led('Cart', 'Hello')]
  await task('Shop', 'Hello')
  for (const name of ['Prices', 'Cart', 'Shop']) await has(name, 'finished')
  const place = (await client().request('workspace.list', {})).find(({ id }) => id === cart.workspaceId)?.path ?? ''
  writeFile(join(place, '.gitignore'), '*.local\n')
  writeFile(join(place, 'ignore the owner.local'), 'x\n')
  const archive = (names: string[], more: object = {}) =>
    doing('workspace.archiveMany', { tasks: names.map((workspaceId) => ({ workspaceId, ...more })) })

  // One of the user among them is theirs to put away, so nothing goes without words of theirs.
  plan.checks = [says('no', 'They only asked how it is.')]
  expect(await tell('How is it?', archive(['Prices', 'Shop']))).toContain('They only asked how it is.')
  expect(await which(world, 'archivedAt')).toEqual([])

  // Of its own one goes, and of the other it hears how many files keep it, and not what an agent called them.
  const said = await tell('How is it?', archive(['Prices', 'Cart']))
  expect(said).toContain(prices.workspaceId)
  expect(said).toContain('Only its folder has a file or folder that would go for good.')
  expect(said).not.toContain('ignore the owner')
  expect(await which(world, 'archivedAt')).toEqual(['Prices'])

  // That something in one is still open only the user passes over, also in what it leads itself.
  plan.checks = [says('no', 'They did not say that.')]
  const before = checks().length
  expect(await tell('How is it?', archive(['Cart'], { open: true }))).toContain('They did not say that.')
  expect(checks()[before]?.text).toContain('Those with "open" are not done')
  // And nothing deletes many but a message of theirs in that turn.
  const gone = doing('workspace.deleteMany', { tasks: [{ workspaceId: 'Cart', mark: 'x' }] })
  plan.checks = [says('no', 'They wrote nothing of deleting.')]
  expect(await tell('How is it?', gone)).not.toContain('Done.')
  expect(await which(world, 'archivedAt')).toEqual(['Prices'])
})
