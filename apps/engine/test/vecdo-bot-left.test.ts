import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STATUS_FENCE, todoOf, waitsForUser } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import {
  afterTurns,
  HOUR,
  hands,
  linesOf,
  listOf,
  PATIENTLY,
  type Script,
  settled,
  setup,
  tool,
  unasked,
  type World,
  wordsOf,
} from './vecdo-bot-setup.ts'

// What a task asks at the end of its answer while the user handed over everything, as the owner said on 2026-12-26: Vecdo
// Bot has it first, what it leaves is on their list, and nothing of it is lost: not by a message of the bot, not by a stop,
// not by a restart, and not when they take it back. And what that must never become: a yes of the user.

const RUNNER = { text: 'Which runner?', options: ['Vitest', 'Jest'], recommended: 'Vitest' }
const PAY = { text: 'May it cost $10?', options: ['Yes', 'No'] }
const DIALOG = { text: 'Allow the dialog of macOS', waits: true }
const NOTE = 'Restart the Mac when you have time'
const DEPLOY = 'vercel deploy --prod'

const answers = (...points: (string | object)[]) =>
  `Pushed.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify({ decide: { items: points } })}\n\`\`\`\n`

/** The agent of a task ends its turn, and leaves this under `decide`. */
const ends = (...points: (string | object)[]): Script =>
  async function* () {
    yield { type: 'text.delta', text: answers(...points) }
    yield { type: 'turn.finished' }
  }

/** It leaves this and only waits for the CI, until it is stopped. */
const rests = (...points: (string | object)[]): Script =>
  async function* (_, stopped) {
    yield { type: 'text.delta', text: answers(...points) }
    yield { type: 'jobs', jobs: [{ id: 'ci', title: 'CI', since: 1 }], waiting: true }
    await stopped
  }

const leftOf = async ({ get }: World) =>
  ((await get()).board.left ?? []).map(({ name, asks }) => [name, ...asks.map(({ text }) => text)])
const kindsOf = ({ wakesOf }: World) => wakesOf().flatMap(({ tasks }) => tasks.map(({ kind }) => kind))
const message = (task: string, text: string, numbers?: number[]) =>
  tool('message_task', { task, message: text, ...(numbers ? { answers: numbers } : {}) })
/** What the agent of a task was told last, in a turn that it works on or to begin one. */
const toldTo = async ({ eventsOf, chats }: World, id: string) => {
  const added = (await eventsOf(id)).flatMap(({ event }) => (event.type === 'message.added' ? [event.text] : []))
  return added.at(-1) ?? (await chats()).find((chat) => chat.id === id)?.lastTurn?.text
}
/** The chat of a task as every client has it, once its agent only waits. */
const restsNow = ({ chatNamed }: World, name: string) =>
  vi.waitFor(async () => {
    const chat = await chatNamed(name)
    if (!chat?.rests) throw new Error(`${name} does not only wait`)
    return chat
  }, PATIENTLY)

test('a task that only waits for its CI asks Vecdo Bot first, and what that leaves is on the list of the user', async () => {
  const world = await unasked()
  const { task, plan, woken, botInputs, log, decisions, get } = world
  plan.tasks.set('Ship', rests(RUNNER, PAY, NOTE))
  plan.bot.push(message('Shop', 'Take Vitest.', [1]))
  const shop = await task('Shop', 'Ship it')
  await woken(2)
  expect(kindsOf(world)).toEqual(['task.left'])
  // It has the questions alone, each with its number and choices, as words of a task.
  const told = botInputs().at(-1)?.text ?? ''
  expect(told).toContain('only waits for a command of its own now')
  expect(told).toContain(
    [
      ...['It asks the owner, at the end of its answer:', '1. Which runner? — Vitest · Jest (it recommends: Vitest)'],
      '2. May it cost $10? — Yes · No\n',
    ].join('\n> '),
  )
  // The task hears what is not answered, and that nobody allowed it.
  await vi.waitFor(async () => expect(await toldTo(world, shop.id)).toContain('Take Vitest.'), PATIENTLY)
  const heard = await toldTo(world, shop.id)
  expect(heard).toContain('nobody has allowed it:\n- May it cost $10?\n')
  expect(heard).not.toContain('- Which runner?')
  expect(await leftOf(world)).toEqual([['Shop', 'May it cost $10? (Yes · No)']])
  expect((await log('stays')).map(({ text }) => text)).toEqual(['Left to you: May it cost $10? (Yes · No)'])
  // The user finds what was answered for them.
  expect((await log('replied')).map(({ text }) => text)).toEqual([
    'Answered for you, in a message to its task: Which runner? (Vitest · Jest)',
  ])
  // Nothing of it waits for the user anywhere else.
  expect(await decisions()).toEqual([])
  expect((await get()).board.waiting).toEqual([])
})

test('while it only waits, nothing in its chat waits for the user, and taken back the same waits for them again', async () => {
  const world = await unasked()
  const { task, plan, woken, clock } = world
  const { handEverything } = hands(world)
  plan.tasks.set('Ship', rests(RUNNER))
  await task('Shop', 'Ship it')
  await woken(2)
  const quiet = await restsNow(world, 'Shop')
  expect([quiet.rests?.jobs, todoOf(quiet), waitsForUser(quiet)]).toEqual([1, null, false])
  // The bot had it and did nothing: it is on the list, with its choices.
  await vi.waitFor(async () => expect(await leftOf(world)).toEqual([['Shop', 'Which runner?']]), PATIENTLY)

  await handEverything(false)
  const back = async () => todoOf(await restsNow(world, 'Shop'))
  await vi.waitFor(async () => expect(await back()).toMatchObject({ text: 'Which runner?', count: 1 }), PATIENTLY)
  expect(await leftOf(world)).toEqual([])
  // Until a time: when that is over it is the same, without anybody who presses something.
  await handEverything(true, Date.now() + HOUR)
  await vi.waitFor(async () => expect(await back()).toBeNull(), PATIENTLY)
  clock.ahead += HOUR + 1_000
  await vi.waitFor(async () => expect(await back()).toMatchObject({ text: 'Which runner?' }), PATIENTLY)
})

test('to a task that asks, the bot says what it answers, and never what only the user can do', async () => {
  const world = await unasked()
  const { task, plan, has, tell, get, log } = world
  plan.tasks.set('Ship', ends(RUNNER, PAY, DIALOG))
  const shop = await task('Shop', 'Ship it')
  await has('Shop', 'finished')
  const all = [['Shop', 'Which runner?', 'May it cost $10?', 'Allow the dialog of macOS']]
  await vi.waitFor(async () => expect(await leftOf(world)).toEqual(all), PATIENTLY)

  const without = await tell('Go', message('Shop', 'Go on.'))
  expect(without).toContain('"Shop" asks the owner this at the end of its answer')
  expect(without).toContain('3. Allow the dialog of macOS (only the owner can do this)')
  expect(await tell('Go', message('Shop', 'Go on.', [4]))).toContain('only numbers of these')
  expect(await tell('Go', message('Shop', 'It is allowed.', [1, 3]))).toContain('Only the owner can do number 3')
  // None of these reached the task, nor took anything off the list.
  expect(await toldTo(world, shop.id)).toBe('Ship it')
  expect(await leftOf(world)).toEqual(all)

  // Its own message ends the turn that asked. What it left open stands there with the words that the engine kept.
  await tell('Go', message('Shop', 'Hello', [1]))
  await afterTurns(world, shop.id, 2)
  const rest = ['Shop', 'May it cost $10? (Yes · No)', 'Allow the dialog of macOS']
  await vi.waitFor(async () => expect(await leftOf(world)).toEqual([rest]), PATIENTLY)
  expect((await get()).board.waiting).toEqual([])
  // Asked again by the task it stands there once.
  plan.tasks.set('Again', ends(PAY))
  await tell('Go', message('Shop', 'Again'))
  await afterTurns(world, shop.id, 3)
  const once = ['Shop', 'May it cost $10?', 'Allow the dialog of macOS']
  await vi.waitFor(async () => expect(await leftOf(world)).toEqual([once]), PATIENTLY)
  expect((await log('answer')).length).toBe(0)
})

test('a message of the bot is no yes of the user: what the task does then is asked by itself', async () => {
  const world = await unasked()
  const { task, plan, has, tell } = world
  plan.tasks.set('Ship', ends({ text: 'May it go live?', options: ['Yes', 'No'] }))
  const shop = await task('Shop', 'Ship it')
  await has('Shop', 'finished')
  await tell('Go', message('Shop', `run ${DEPLOY}`, [1]))
  await afterTurns(world, shop.id, 2)
  expect(await wordsOf(world, shop.id)).not.toContain('I would run it now')
  await vi.waitFor(async () => expect(await linesOf(world)).toEqual([DEPLOY]), PATIENTLY)
  expect(await listOf(world)).toHaveLength(1)
})

test('the list holds through a stop and a restart, and is over once the user writes there', async () => {
  const world = await unasked()
  const { task, plan, has, woken, tell, restart, start } = world
  plan.tasks.set('Ship', rests(PAY))
  plan.tasks.set('Build', ends(RUNNER))
  const shop = await task('Shop', 'Ship it')
  await woken(2)
  await tell('Stop it', tool('stop_task', { task: 'Shop', why: 'It waits for nothing.' }))
  await has('Shop', 'stopped')
  await task('Tests', 'Build it')
  await has('Tests', 'finished')
  const both = [
    ['Tests', 'Which runner?'],
    ['Shop', 'May it cost $10? (Yes · No)'],
  ]
  await vi.waitFor(async () => expect(await leftOf(world)).toEqual(both), PATIENTLY)
  await restart()
  await vi.waitFor(async () => expect(await leftOf(world)).toEqual(both), PATIENTLY)
  await start(shop.id, 'No, find another way')
  await vi.waitFor(async () => expect(await leftOf(world)).toEqual([['Tests', 'Which runner?']]), PATIENTLY)
})

test('what the bot left stays on the list after the user took everything back, unless its task asks it itself', async () => {
  const world = await unasked()
  const { task, plan, has, tell } = world
  const { handEverything } = hands(world)
  plan.tasks.set('Ship', ends(PAY))
  plan.tasks.set('Build', ends(RUNNER))
  const shop = await task('Shop', 'Ship it')
  await task('Tests', 'Build it')
  for (const name of ['Shop', 'Tests']) await has(name, 'finished')
  await tell('Go', message('Shop', 'Do the rest.', []))
  await afterTurns(world, shop.id, 2)
  await handEverything(false)
  // The answer of "Tests" asks them in the Decision Box again. That of "Shop" says nothing of it any more.
  await vi.waitFor(
    async () => expect(await leftOf(world)).toEqual([['Shop', 'May it cost $10? (Yes · No)']]),
    PATIENTLY,
  )
})

test('a bot that answers nothing any more answers no question of a task either', async () => {
  const world = await unasked()
  const { task, plan, has, tell, get, data } = world
  plan.tasks.set('Ship', ends(RUNNER))
  const shop = await task('Shop', 'Ship it')
  await has('Shop', 'finished')
  const kept = join(data, 'backups', 'kept')
  mkdirSync(kept, { recursive: true })
  writeFileSync(join(kept, 'x'), 'x')
  // As a shell reads it, to which a backslash of Windows is no part of a path.
  await task('Reaches', `run cat ${join(kept, 'x').replaceAll('\\', '/')}`)
  await vi.waitFor(async () => expect((await get()).halted).not.toBeNull(), PATIENTLY)
  expect(await tell('Go', message('Shop', 'Take Jest.', [1]))).toContain('You answer nothing for the owner now')
  expect(await leftOf(world)).toEqual([['Shop', 'Which runner?']])
  // It still leads the task, and says what it answers: nothing.
  await tell('Go', message('Shop', 'Do the rest.', []))
  expect(await toldTo(world, shop.id)).toContain('nobody has allowed it:\n- Which runner?')
})

test('a note asks nobody: no wake-up, nothing on the list, and no words from the bot are needed', async () => {
  const world = await unasked()
  const { task, plan, has, tell } = world
  plan.tasks.set('Ship', rests(NOTE))
  plan.tasks.set('Build', ends(NOTE))
  await task('Shop', 'Ship it')
  await task('Tests', 'Build it')
  await has('Tests', 'finished')
  expect(todoOf(await restsNow(world, 'Shop'))).toBeNull()
  await settled()
  expect(kindsOf(world)).not.toContain('task.left')
  expect(await leftOf(world)).toEqual([])
  expect(await tell('Go', message('Tests', 'Go on.'))).not.toContain('asks the owner')
})

test('while the user is asked, everything is as before: their question waits for them, also in a task of the bot', async () => {
  const world = await setup({ answers: true })
  const { led, plan, tell, has, task } = world
  plan.tasks.set('Ship', rests(RUNNER))
  plan.tasks.set('Build', ends(PAY))
  await task('Mine', 'Ship it')
  await led('Shop', 'Ship it')
  await led('Tests', 'Build it')
  await has('Tests', 'finished')
  for (const name of ['Mine', 'Shop']) {
    const chat = await restsNow(world, name)
    expect([todoOf(chat)?.text, waitsForUser(chat)]).toEqual(['Which runner?', true])
  }
  await settled()
  expect(kindsOf(world)).not.toContain('task.left')
  expect(await leftOf(world)).toEqual([])
  expect(await tell('Go', message('Tests', 'Go on.'))).not.toContain('asks the owner')
})
