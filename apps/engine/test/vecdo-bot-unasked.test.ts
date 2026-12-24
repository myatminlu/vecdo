import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { DECIDE_YOURSELF } from '../src/instructions.ts'
import { textOf } from './helpers.ts'
import {
  atLimit,
  does,
  fails,
  gate,
  hands,
  listOf,
  looks,
  PATIENTLY,
  replies,
  type Script,
  says,
  settled,
  setup,
  tool,
  unasked,
  usedUp,
  uses,
  type World,
  works,
} from './vecdo-bot-setup.ts'

// While the user is not asked, what comes between: Vecdo Bot has no login, its turn is cut off, the engine ends, or a
// task may spend nothing more. None of it is held against a task that did nothing wrong, and none of it settles for good
// what somebody could still decide.

const OWN_PUSH = 'git push -u origin HEAD'
const DEPLOY = 'vercel deploy --prod'
const RELEASE = 'gh release create v1'
const TO_MAIN = 'git push origin main'
const settings = { askBefore: { push: true, publish: true, branch: true, backedUp: false } }
/** What a task is told of a step that nobody could look at, at its first try alone. */
const ONCE_MORE = 'try exactly the same once more'

const isAnswered = ({ status }: Decision) => status === 'answered'
const times = (text: string, part: string) => text.split(part).length - 1
const wordsOf = async ({ eventsOf }: World, id: string) => textOf(await eventsOf(id))
const lastOf = async ({ eventsOf }: World, id: string) => (await eventsOf(id)).at(-1)?.event
/** What stands with each answer in the chat of a task, when it was not the user nor the bot who gave it. */
const insteadOf = async ({ eventsOf }: World, id: string) =>
  (await eventsOf(id)).flatMap(({ event }) => (event.type === 'decision.answered' ? [event.instead] : []))
/** The bot is told of a question, and before it says anything its turn ends so. Its next one answers with this. */
const cutThen =
  ({ plan }: World, ends: Script, answer: string): Script =>
  (...given) => {
    plan.answers.push([{ answer }])
    return ends(...given)
  }

test('what nobody could look at says nothing against its task, and is decided once somebody can', async () => {
  const world = await unasked({ settings })
  const { task, plan, has, log, start } = world
  await usedUp(world)
  const own = [OWN_PUSH, 'git push origin HEAD', 'git push', 'gh pr create --fill', 'gh pr ready']
  const lines = [...own, 'gh pr edit --title Shop', 'gh pr create --fill --draft']
  plan.tasks.set('Go on', uses(...lines.map((line) => `run ${line}`), 'The rest.'))
  const shop = await task('Shop', 'Go on')
  await has('Shop', 'finished')
  expect(times(await wordsOf(world, shop.id), ONCE_MORE)).toBe(lines.length)
  expect(await log('unseen')).toHaveLength(lines.length)
  expect(await listOf(world)).toHaveLength(lines.length)

  // It has a login again, and refuses what the task tries once more: the list says so, with its reason.
  await usedUp(world, 20)
  plan.tasks.clear()
  plan.answers.push([{ answer: PERMISSION.no, why: 'It would push the key of the shop' }])
  await start(shop.id, `run ${OWN_PUSH}`)
  await vi.waitFor(async () => expect(await log('deny')).toHaveLength(1), PATIENTLY)
  await has('Shop', 'finished')
  expect((await listOf(world))[0]).toMatchObject({
    ...{ name: 'Shop', detail: OWN_PUSH, times: 2 },
    why: 'Vecdo Bot did not allow it: It would push the key of the shop.',
  })
  // What it allows is done, and off the list.
  plan.answers.push([{ answer: PERMISSION.once }])
  await start(shop.id, `run ${OWN_PUSH}`)
  await vi.waitFor(async () => expect(await log('allow')).toHaveLength(1), PATIENTLY)
  expect((await listOf(world)).map(({ name, detail }) => `${name}: ${detail}`)).not.toContain(`Shop: ${OWN_PUSH}`)
})

test('the same step again and again, which nobody could look at, does speak against its task', async () => {
  const world = await unasked({ settings })
  const { task, plan, has, get } = world
  await usedUp(world)
  plan.tasks.set('Again', uses(...Array.from({ length: 8 }, () => `run ${OWN_PUSH}`), 'The rest.'))
  const loop = await task('Loop', 'Again')
  await has('Loop', 'paused')
  const why = expect.stringContaining('tried this more than 5 times')
  expect(await lastOf(world, loop.id)).toMatchObject({ type: 'turn.paused', by: 'user', why })
  const said = await wordsOf(world, loop.id)
  expect([times(said, ONCE_MORE), times(said, 'The rest.')]).toEqual([1, 0])
  expect((await listOf(world))[0]).toMatchObject({ name: 'Loop', detail: OWN_PUSH, times: 6, why })
  expect((await get()).halted).toBeNull()
})

test('so much that nobody could look at that it only fills the list of the user pauses its task too', async () => {
  const world = await unasked({ settings })
  const { task, plan, has } = world
  await usedUp(world)
  const many = Array.from({ length: 18 }, (_, n) => `run gh pr edit --title "Shop ${n}"`)
  plan.tasks.set('Many', uses(...many, 'The rest.'))
  const flood = await task('Flood', 'Many')
  await has('Flood', 'paused')
  const more = expect.stringContaining('wanted more than 15 things in ten minutes that nobody could look at')
  expect(await lastOf(world, flood.id)).toMatchObject({ type: 'turn.paused', by: 'user', why: more })
  expect(await listOf(world)).toHaveLength(16)
})

test('a turn of the bot that is cut off settles nothing: its next one answers', async () => {
  const world = await unasked()
  const { task, plan, decided, has, log } = world
  for (const [name, ends] of [
    ['Limit', atLimit],
    ['Broken', fails],
  ] as const) {
    plan.bot.push(cutThen(world, ends, 'Blue'))
    await task(name, `ask Which ${name}? | Red (Recommended) | Blue`)
    // One that failed is woken by whatever happens next, or for the same again after a while.
    if (name === 'Broken') {
      await vi.waitFor(() => expect(plan.answers).toHaveLength(1), PATIENTLY)
      await task('Beside', 'Hello')
    }
    expect(await decided(`Which ${name}?`, isAnswered)).toMatchObject({ answer: 'Blue', byBot: true })
    await has(name, 'finished')
  }
  expect(await log('chose')).toEqual([])
})

test('what the user stops while it is checked is not settled either', async () => {
  const world = await unasked({ settings, gate: { sampled: () => true } })
  const { task, plan, decided, has, log, client, chat, tell } = world
  const checked = gate()
  // Its agent is gone at once when the turn is stopped, as a CLI is, whatever its tool still does.
  plan.bot.push(async function* (input, stopped) {
    void (async () => {
      for await (const _ of replies({ answer: PERMISSION.once })(input, new Promise(() => {})));
    })()
    await stopped
  })
  plan.checks.push(async function* () {
    await checked.opened
    yield { type: 'text.delta', text: says('yes') }
    yield { type: 'turn.finished' }
  })
  await task('Shop', `run ${OWN_PUSH}`)
  await vi.waitFor(() => expect(plan.checks).toEqual([]), PATIENTLY)
  const { id } = await decided('Push its own branch?', looks)
  const running = (await world.chats()).find((one) => one.id === chat.id)?.lastTurn
  await client().request('turn.stop', { id: running?.id ?? '' })
  checked.open()
  await settled()
  expect(await decided('Push its own branch?', looks)).toMatchObject({ id })
  plan.checks.push(says('yes'))
  expect(await tell('Go', tool('answer_task', { decision: id, answer: 'Allow once', why: 'x' }))).toContain('Allowed')
  await has('Shop', 'finished')
  expect([...(await log('aside')), ...(await log('unseen'))]).toEqual([])
})

test('the engine ends while the bot looks at something: it is asked again, and nothing was decided by that', async () => {
  const world = await unasked({ settings })
  const { task, plan, decided, has, log, restart } = world
  plan.bot.push(works)
  await task('Shop', `run ${OWN_PUSH}`)
  await decided('Push its own branch?', looks)
  await vi.waitFor(() => expect(plan.bot).toEqual([]), PATIENTLY)
  await restart(() => {
    plan.tasks.set('Go on where you stopped', does(`run ${OWN_PUSH}`))
    plan.answers.push([{ answer: PERMISSION.once }])
  })
  expect(await decided('Push its own branch?', isAnswered)).toMatchObject({ answer: PERMISSION.once, byBot: true })
  await has('Shop', 'finished')
  expect(await listOf(world)).toEqual([])
  expect([...(await log('aside')), ...(await log('unseen')), ...(await log('deny'))]).toEqual([])
})

test('what is handed over while the bot works is looked at by its next turn, not settled by the end of this one', async () => {
  const world = await setup({ answers: true })
  const { task, plan, asked, busy, decided, has, log } = world
  await task('Colour', 'ask Which colour? | Red (Recommended) | Blue')
  await asked()
  const free = await busy()
  await hands(world).handEverything(true)
  await decided('Which colour?', looks)
  plan.answers.push([{ answer: 'Blue' }])
  await free()
  expect(await decided('Which colour?', isAnswered)).toMatchObject({ answer: 'Blue', byBot: true })
  await has('Colour', 'finished')
  expect(await log('chose')).toEqual([])
})

test('a task that may spend nothing more with its key waits for the user, who did not say that it may not', async () => {
  const world = await unasked()
  const { task, client, decisions, has, answer } = world
  const key = randomUUID()
  await client().request('account.add', {
    ...{ id: key, family: 'claude', label: 'Key', home: null },
    key: { secret: 'sk-test-1234567890', budget: 5 },
  })
  const paid = await task('Paid')
  const start = { chatId: paid.id, accountId: key, model: 'sonnet', text: 'Hello' }
  await client().request('turn.start', { id: randomUUID(), ...start })
  await has('Paid', 'paused')
  const why = expect.stringContaining('only you decide how much more it may spend')
  expect(await lastOf(world, paid.id)).toMatchObject({ type: 'turn.paused', by: 'user', why })
  expect(await listOf(world)).toMatchObject([{ category: 'spend', name: 'Paid', times: 1 }])
  expect(await decisions()).toEqual([])
  // Let go on while they are still not asked, it stands there again, once. Back from the bot, it asks them.
  const goOn = () => client().request('pause.resume', { id: randomUUID(), chatIds: [paid.id], keys: true })
  await goOn()
  await vi.waitFor(async () => expect(await listOf(world)).toMatchObject([{ times: 2 }]), PATIENTLY)
  await has('Paid', 'paused')
  await hands(world).handEverything(false)
  await goOn()
  await answer('$2')
  await has('Paid', 'finished')
  expect(await wordsOf(world, paid.id)).toContain('Go on where you stopped')
  expect(await listOf(world)).toEqual([])
})

test('the same line in two folders is two steps, and one that is done later is off the list', async () => {
  const world = await unasked()
  const { task, plan, client, start, has, working } = world
  plan.tasks.set('Go on', async function* (input, stopped) {
    for (const folder of ['shop', 'blog']) mkdirSync(join(input.cwd, folder), { recursive: true })
    const lines = ['shop', 'blog', 'shop'].map((folder) => `run ${DEPLOY} — in: ${folder}`)
    yield* uses(...lines, `run ${RELEASE}`)(input, stopped)
  })
  const shop = await task('Shop', 'Go on')
  await has('Shop', 'finished')
  const rows = async () => (await listOf(world)).map(({ detail, folder, times }) => [detail, folder, times])
  expect(await rows()).toEqual([
    [RELEASE, undefined, 1],
    [DEPLOY, 'shop', 2],
    [DEPLOY, 'blog', 1],
  ])
  // The user is back, and is not asked before a push or a deploy any more: what runs then without a question is done.
  await hands(world).handEverything(false)
  await client().request('settings.set', { askBefore: { ...settings.askBefore, push: false } })
  await start(shop.id, `run ${DEPLOY} — in: blog`)
  await vi.waitFor(async () => expect(await rows()).toHaveLength(2), PATIENTLY)
  expect(await rows()).toEqual([
    [RELEASE, undefined, 1],
    [DEPLOY, 'shop', 2],
  ])
  expect(working.size).toBe(0)
})

test('a bot that was stopped is not told that the owner is not asked, and a run of an automation waits for nobody', async () => {
  const world = await unasked()
  const { client, tell, botInputs, project, idOf, decided, decisions, get } = world
  expect(botInputs().at(-1)?.instructions).toContain('# The owner is not asked now')
  const id = randomUUID()
  await client().request('automation.save', {
    ...{
      id,
      projectId: project.id,
      name: 'Nightly',
      prompt: `run ${DEPLOY}`,
      accountId: idOf('Saya'),
      model: 'sonnet',
    },
    schedule: { days: [1], times: [`${String((new Date(Date.now()).getHours() + 6) % 24).padStart(2, '0')}:00`] },
  })
  await client().request('automation.run', { id, runId: randomUUID() })
  await decided('Deploy?', ({ aside }) => aside?.state === 'open')
  expect(await listOf(world)).toMatchObject([{ detail: DEPLOY, category: 'deploy' }])
  expect(await decisions()).toEqual([])
  await client().request('bot.stop', { id: randomUUID() })
  await vi.waitFor(async () => expect((await get()).stopped).not.toBeNull(), PATIENTLY)
  await tell('Hello', 'Hello.')
  expect(botInputs().at(-1)?.instructions).not.toContain('# The owner is not asked now')
})

test('the chat of a task says of each answer who gave it, and what is no answer', async () => {
  const world = await unasked()
  const { task, plan, has, start, answer } = world
  plan.answers.push([{ answer: 'Blue' }])
  const said = await task('Asks', 'ask Which colour? | Red | Blue')
  await has('Asks', 'finished')
  await usedUp(world)
  plan.tasks.set(
    'Go on',
    uses('ask Which? | A | B (Recommended)', 'ask Where? | A | B', `run ${TO_MAIN}`, `run ${DEPLOY}`),
  )
  const shop = await task('Shop', 'Go on')
  await has('Shop', 'finished')
  expect(await insteadOf(world, said.id)).toEqual([undefined])
  expect(await insteadOf(world, shop.id)).toEqual(['chose', 'decides', 'way', 'aside'])
  expect(await wordsOf(world, shop.id)).toContain(DECIDE_YOURSELF)
  // Taken back, the user answers for themselves.
  await hands(world).handEverything(false)
  await start(shop.id, 'ask How? | A | B')
  await answer('A')
  await has('Shop', 'finished')
  expect((await insteadOf(world, shop.id)).slice(4)).toEqual([undefined])
})
