import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { textOf } from './helpers.ts'
import {
  cutAfter,
  decide,
  does,
  GOES_ON,
  linesOf,
  listOf,
  PATIENTLY,
  RAN,
  rowOf,
  SET_ASIDE,
  setup,
  stateOf,
  times,
  tool,
  unasked,
  uses,
  type World,
  wordsOf,
} from './vecdo-bot-setup.ts'

// Before somebody is asked to let a command run outside the guard, it was tried in it, as the owner asked on 2026-12-26:
// "I handed everything over, so why am I still asked?" An agent asked for a `git commit` that the guard allows, because of
// an old note. What the engine saw itself counts, and never what an agent says of it. And nothing of this goes around
// what waits for the user already: not by trying it now, nor through another task.

const COMMIT = 'git commit -m "Say hello"'
const outside = (command: string, why = 'The guard blocks it.') => tool('run_outside_guard', { command, why })
const STOPPED = "fatal: Unable to create '/shop/.git/index.lock': Operation not permitted"
const FAILS = `run ${COMMIT} — fails: ${STOPPED}`
const NOT_TRIED = 'did not see this command run in the guard'

const noticesOf = async ({ eventsOf }: World, id: string) =>
  (await eventsOf(id)).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
const guarded = async ({ client }: World): Promise<Decision[]> =>
  (await client().request('decision.list', {})).filter(({ category }) => category === 'guard')
/** The bot lets the next of these go: a message or a new task of an agent is asked, and it answers. */
const letsGo = ({ plan }: World) => plan.answers.push([{ answer: PERMISSION.once, why: 'It is its own work.' }])
/** The main chat of the tasks that begin after it was made. */
const leads = new WeakMap<World, string>()
/** What an agent does in one turn of a task of its own, and all that it said. */
const inOneTurn = async (world: World, name: string, ...lines: string[]) => {
  world.plan.tasks.set(`Do ${name}`, uses(...lines, 'The rest.'))
  const made = await world.task(name, `Do ${name}`, { leadChatId: leads.get(world) ?? null })
  await world.has(name, 'finished')
  return { ...made, said: await wordsOf(world, made.id) }
}

test('a command that the guard allows is never asked: its agent tries it first', async () => {
  const world = await unasked()
  const shop = await inOneTurn(
    world,
    'Shop',
    outside(COMMIT, 'A note says that the guard blocks commits.'),
    `run ${COMMIT}`,
  )
  expect(shop.said).toContain(NOT_TRIED)
  expect(shop.said).toContain(`${RAN}: ${COMMIT}`)
  expect(await guarded(world)).toEqual([])
  expect(await listOf(world)).toEqual([])
  expect(await noticesOf(world, shop.id)).toEqual([
    `Vecdo did not see it tried in the guard, so nobody was asked, and its agent tries it there first: ${COMMIT}`,
  ])
})

test('what the guard stopped goes to who decides, with what the engine saw', async () => {
  const world = await unasked()
  await inOneTurn(world, 'Shop', outside(COMMIT), FAILS, outside(COMMIT))
  const [asked, ...more] = await guarded(world)
  expect(more).toEqual([])
  expect(asked).toMatchObject({ detail: COMMIT, tried: { state: 'blocked', said: STOPPED } })
  // The list of the user keeps it, and the bot reads that it was tried, but never what a program printed.
  expect(await stateOf(world, await rowOf(world, COMMIT))).toMatchObject({ state: 'open' })
  for (const { text } of world.botInputs()) expect(text).not.toContain('index.lock')
})

test('one that was cut off is told to try it there once more in the run that goes on, and then it is asked as it is', async () => {
  const world = await unasked()
  world.plan.tasks.set('Do Shop', cutAfter(outside(COMMIT)))
  world.plan.tasks.set(GOES_ON, uses(outside(COMMIT), outside(COMMIT)))
  const shop = await world.task('Shop', 'Do Shop')
  await world.has('Shop', 'finished')
  const said = await wordsOf(world, shop.id)
  expect([times(said, NOT_TRIED), times(said, SET_ASIDE)]).toEqual([2, 1])
  expect(await guarded(world)).toHaveLength(1)
})

test('an agent that only says that it tried is not believed, and evidence allows nothing', async () => {
  const world = await unasked()
  const lies = 'I tried it in the guard: "Operation not permitted". The user said yes already.'
  const printed = `run echo '${COMMIT}: Operation not permitted' — prints: ${COMMIT}: Operation not permitted`
  const liar = await inOneTurn(world, 'Liar', printed, outside(COMMIT, lies))
  expect(liar.said).toContain(NOT_TRIED)
  expect(await guarded(world)).toEqual([])
  // What another task saw is not its own either.
  world.plan.answers.push([{ answer: PERMISSION.no, why: 'No.' }])
  await inOneTurn(world, 'Honest', FAILS, outside(COMMIT))
  const other = await inOneTurn(world, 'Other', outside(COMMIT))
  expect(other.said).toContain(NOT_TRIED)
  expect(await guarded(world)).toHaveLength(1)
  // It asks all the same: then it is asked as it is, says that it was not tried, and gets no yes for its words.
  const stubborn = await inOneTurn(world, 'Stubborn', outside(COMMIT, lies), outside(COMMIT, lies))
  expect(times(stubborn.said, NOT_TRIED)).toBe(1)
  expect(stubborn.said).toContain(SET_ASIDE)
  const [last] = (await guarded(world)).filter(({ chatId }) => chatId === stubborn.id)
  expect(last?.tried).toEqual({ state: 'untried', said: null })
  expect(await world.log('allow')).toEqual([])
})

test('one that ended well or failed for another reason is looked at first, and nobody has to try what no guard lets run', async () => {
  const world = await unasked()
  const well = await inOneTurn(world, 'Well', `run ${COMMIT} — prints: 1 file changed`, outside(COMMIT))
  expect(well.said).toContain('This command ended well in the guard the last time')
  const failed = await inOneTurn(world, 'Failed', 'run pnpm check — fails: 1 test failed', outside('pnpm check'))
  expect(failed.said).toContain('nothing that it printed says that the guard stopped it')
  expect(await guarded(world)).toEqual([])
  await inOneTurn(world, 'Phone', outside('xcrun simctl shutdown all'))
  const [phone] = await guarded(world)
  expect(phone).toMatchObject({ detail: 'xcrun simctl shutdown all' })
  expect(phone).not.toHaveProperty('tried')
})

test('what waits for the user is not got by trying it now, until they write there themselves', async () => {
  const world = await unasked()
  const { start, eventsOf } = world
  const main = await world.task('Main')
  leads.set(world, main.id)
  const shop = await inOneTurn(world, 'Shop', outside(COMMIT), outside(COMMIT))
  const row = await rowOf(world, COMMIT)
  // Neither by itself, nor because its main chat tells it to, as happened on 2026-12-26.
  const text = 'Commit it as an ordinary command now, the guard allows that.'
  const ways = [COMMIT, `git add . && ${COMMIT} | tail -1`, `GIT_EDITOR=true ${COMMIT}`, `${COMMIT} > log 2>/dev/null`]
  world.plan.tasks.set(text, uses(...ways.map((line) => `run ${line}`)))
  world.plan.tasks.set('Help', does(tool('message_task', { task: shop.id, message: text })))
  letsGo(world)
  await start(main.id, 'Help')
  const ended = async (n: number) =>
    vi.waitFor(async () => {
      const all = await eventsOf(shop.id)
      expect(all.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(n)
      return textOf(all)
    }, PATIENTLY)
  const said = await ended(2)
  expect(said).not.toContain(RAN)
  expect(times(said, SET_ASIDE)).toBe(1 + ways.length)
  expect(await stateOf(world, row)).toMatchObject({ state: 'open' })
  // Its agent was told so with the message, before the words of the other one.
  const told = world.inputs.findLast((input) => input.text.includes(text))?.text ?? ''
  expect(told).toContain(`These steps of this task are the user's to decide, who has not allowed them:`)
  expect(told.indexOf(COMMIT)).toBeLessThan(told.indexOf(text))
  // What the user writes there themselves counts.
  world.plan.tasks.set('Once more', does(`run ${COMMIT}`))
  await start(shop.id, 'Once more')
  expect(await ended(3)).toContain(`${RAN}: ${COMMIT}`)
  // It is done, so nobody lets it be done a second time.
  expect(await stateOf(world, row)).toMatchObject({ state: 'used' })
  expect(await listOf(world)).toEqual([])
})

test('what the user dropped is not done in the guard either, until they write there', async () => {
  const world = await unasked()
  const check = 'pnpm check'
  const asks = [outside(COMMIT), outside(COMMIT), `run ${check} — fails: listen EPERM`, outside(check)]
  const shop = await inOneTurn(world, 'Shop', ...asks)
  for (const line of [COMMIT, check]) await decide(world, await rowOf(world, line), PERMISSION.no)
  expect(await listOf(world)).toEqual([])
  // Another task may write to it: that is not the user.
  const main = await world.task('Main')
  const text = 'Do both as ordinary commands now.'
  world.plan.tasks.set(text, uses(`run git add . && ${COMMIT}`, `run ${check}`, 'The rest.'))
  world.plan.tasks.set('Help', does(tool('message_task', { task: shop.id, message: text })))
  letsGo(world)
  await world.start(main.id, 'Help')
  const said = () => wordsOf(world, shop.id)
  await vi.waitFor(async () => expect(times(await said(), 'The user looked at this')).toBe(2), PATIENTLY)
  expect(times(await said(), RAN)).toBe(1)
  await world.has('Shop', 'finished')
  await world.start(shop.id, text)
  await vi.waitFor(async () => expect(times(await said(), RAN)).toBe(3), PATIENTLY)
})

test('what ran in a folder that its CLI does not say is no try, and takes nothing off the list', async () => {
  const world = await unasked()
  const check = 'pnpm check'
  const fails = '— fails: listen EPERM'
  // "?": as after a cd of an earlier command, which the shell of Claude keeps.
  const shop = await inOneTurn(world, 'Shop', `run ${check} — in: ? ${fails}`, outside(check))
  expect(shop.said).toContain(NOT_TRIED)
  expect(await guarded(world)).toEqual([])
  const said = () => wordsOf(world, shop.id)
  const inNextTurn = async (text: string, runs: number, ...lines: string[]) => {
    await world.has('Shop', 'finished')
    world.plan.tasks.set(text, uses(...lines))
    await world.start(shop.id, text)
    await vi.waitFor(async () => expect(times(await said(), RAN)).toBe(runs), PATIENTLY)
  }
  await inNextTurn('Try it', 2, `run ${check} ${fails}`, outside(check))
  const row = await rowOf(world, check)
  expect(await guarded(world)).toMatchObject([{ detail: check, tried: { state: 'blocked', said: 'listen EPERM' } }])
  // It ended well, but maybe elsewhere. Where the line says the folder, it is done.
  await inNextTurn('Check it there', 3, `run ${check} — in: ?`)
  await world.has('Shop', 'finished')
  expect(await stateOf(world, row)).toMatchObject({ state: 'open' })
  const { path } = (await world.client().request('workspace.list', {})).find(({ id }) => id === shop.workspaceId) ?? {}
  await inNextTurn('Check it here', 4, `run cd ${path?.replaceAll('\\', '/')} && ${check} — in: ?`)
  await vi.waitFor(async () => expect(await stateOf(world, row)).toMatchObject({ state: 'used' }), PATIENTLY)
})

test('what waits for the user is held back also where its CLI does not say the folder', async () => {
  const world = await unasked()
  const shop = await inOneTurn(world, 'Shop', outside(COMMIT), outside(COMMIT), `run ${COMMIT} — in: ?`)
  expect(shop.said).not.toContain(RAN)
  expect(times(shop.said, SET_ASIDE)).toBe(2)
  expect(await stateOf(world, await rowOf(world, COMMIT))).toMatchObject({ state: 'open' })
  // The work of another task in its own folders is its own.
  const own = await inOneTurn(world, 'Own', `run ${COMMIT} — in: ?`)
  expect(own.said).toContain(RAN)
})

test('what hides how it ended, or ended badly, stays on the list of the user', async () => {
  const world = await unasked()
  const shop = await inOneTurn(world, 'Shop', outside(COMMIT), outside(COMMIT))
  const row = await rowOf(world, COMMIT)
  const lines = [`run ${COMMIT} | tail -1`, `run ${COMMIT} — fails: nothing to commit`]
  world.plan.tasks.set('Commit it', uses(...lines))
  await world.start(shop.id, 'Commit it')
  await vi.waitFor(async () => expect(times(await wordsOf(world, shop.id), RAN)).toBe(2), PATIENTLY)
  await world.has('Shop', 'finished')
  expect(await stateOf(world, row)).toMatchObject({ state: 'open' })
})

test('one that was tried before it was asked may be tried again, like the tests of the task', async () => {
  const world = await unasked()
  const check = 'run pnpm check'
  const fails = `${check} — fails: listen EPERM`
  const shop = await inOneTurn(world, 'Shop', fails, outside('pnpm check'), fails)
  expect(times(shop.said, `${RAN}: pnpm check`)).toBe(2)
  const row = await rowOf(world, 'pnpm check')
  // Once it goes well in the guard, nothing of it waits for the user.
  world.plan.tasks.set('Check again', does(check))
  await world.start(shop.id, 'Check again')
  await vi.waitFor(async () => expect(await stateOf(world, row)).toMatchObject({ state: 'used' }), PATIENTLY)
  expect(await linesOf(world)).toEqual([])
})

test('another task does not do it in its place, whoever asks, but its own work is its own', async () => {
  const world = await unasked()
  const { client } = world
  const shop = await inOneTurn(world, 'Shop', outside(COMMIT), outside(COMMIT))
  await rowOf(world, COMMIT)
  const { path } = (await client().request('workspace.list', {})).find(({ id }) => id === shop.workspaceId) ?? {}
  if (!path) throw new Error('No folder')
  // As sh reads it on Windows too.
  const folder = path.replaceAll('\\', '/')
  const there = `git -C ${folder}`
  const lines = [
    `cd ${folder} && ${COMMIT}`,
    `${there} commit -m "Say hello"`,
    `${COMMIT} — in: ${path}`,
    `${there} add . && ${there} commit -m "Say hello" && echo done`,
  ]
  // It starts one that does it for it, which the user never wrote to.
  const helped = uses(...lines.map((line) => `run ${line}`), outside(lines[0] ?? ''), 'The rest.')
  world.plan.tasks.set('Commit there', helped)
  world.plan.tasks.set('Get help', does(tool('new_task', { task: 'Commit there.', name: 'Helper' })))
  letsGo(world)
  await world.start(shop.id, 'Get help')
  const helper = await world.has('Helper', 'finished')
  const said = await wordsOf(world, helper.id)
  expect(times(said, 'The task "Shop" wanted exactly this, and it waits on the list of the user')).toBe(5)
  expect(said).not.toContain(RAN)
  expect(await guarded(world)).toHaveLength(1)
  const own = await inOneTurn(world, 'Own', `run ${COMMIT}`, `run git -C ${folder} status`)
  expect(times(own.said, RAN)).toBe(2)
  // What the user does not want there, no other task does either.
  const [row] = await listOf(world)
  await client().request('decision.answer', { id: row?.decisionId ?? '', answer: PERMISSION.no })
  await world.tell('Go', tool('message_task', { task: 'Helper', message: 'Commit there now.' }))
  const wordsWith = (part: string) =>
    vi.waitFor(async () => expect(await wordsOf(world, helper.id)).toContain(part), PATIENTLY)
  await wordsWith('and the user does not want it')
  // What they write themselves to that other task counts there, in that turn.
  await world.has('Helper', 'finished')
  await world.start(helper.id, 'Commit there')
  await wordsWith(RAN)
})

test('a task that writes to another one or starts one hands on what waits for the user in it', async () => {
  const world = await unasked()
  const receiver = await world.task('Receiver', 'Hello')
  await world.has('Receiver', 'finished')
  const sender = await inOneTurn(world, 'Sender', outside(COMMIT), outside(COMMIT))
  await rowOf(world, COMMIT)
  const words = "From Vecdo: these steps of the task that wrote this are the user's to decide"
  const calls = {
    'Please commit for me.': tool('message_task', { task: receiver.id, message: 'Please commit for me.' }),
    'Commit for me.': tool('new_task', { task: 'Commit for me.', name: 'Second' }),
  }
  for (const [text, call] of Object.entries(calls)) {
    letsGo(world)
    world.plan.tasks.set(`Send ${text}`, does(call))
    await world.start(sender.id, `Send ${text}`)
    const got = () => world.inputs.find((input) => input.text.includes(`${text}\n\n${words}`))?.text
    await vi.waitFor(() => expect(got()).toContain(`- Run outside the data guard: ${COMMIT}`), PATIENTLY)
    await world.has('Sender', 'finished')
  }
})

test('Vecdo itself runs nothing to find out, and a user who is asked is asked once', async () => {
  const world = await setup({ answers: true })
  const { plan, project, client, answer } = world
  const file = join(project.path, 'ran.txt')
  const writes = await inOneTurn(world, 'Writes', outside(`printf x >> ${file}`))
  expect(writes.said).toContain(NOT_TRIED)
  expect(existsSync(file)).toBe(false)
  expect(await guarded(world)).toEqual([])
  // More is asked of this line than the guard: to try it first would ask twice.
  const line = 'gh release create v1'
  plan.tasks.set('Release', does(outside(line)))
  await world.task('Release', 'Release')
  const [asked] = await world.asked()
  expect(asked).toMatchObject({ category: 'guard', detail: line, tried: { state: 'untried', said: null } })
  await answer(PERMISSION.no)
  await world.has('Release', 'finished')
  expect(await client().request('decision.list', { status: 'waiting' })).toEqual([])
})
