import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STATUS_FENCE, todoOf, waitsForUser } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { isTheirs } from '../src/asks.ts'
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
      '2. May it cost $10? — Yes · No (only the owner answers this)\n',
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
  expect(await tell('Go', message('Shop', 'It may.', [1, 2]))).toContain(
    'Number 2 is about what only the owner decides',
  )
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
  // Words that say nothing of what the task is about: they change only who may answer, never what may run.
  plan.tasks.set('Ship', ends({ text: 'Shall I do the last step?', options: ['Yes', 'No'] }))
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
    ['Shop', 'May it cost $10?'],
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

/** A task that the bot started itself, which it leads also after the user took everything back. */
const starts = (world: World, name: string, task: string) =>
  world.tell('Go', tool('new_task', { project: world.project.name, name, task }))
const eventually = (world: World, left: string[][]) =>
  vi.waitFor(async () => expect(await leftOf(world)).toEqual(left), PATIENTLY)

test('what a task asked that the bot still leads stays on the list, taken back or when the time is over', async () => {
  const world = await unasked()
  const { plan, has, clock, get, tell } = world
  const { handEverything, led } = hands(world)
  plan.tasks.set('Ship', ends(RUNNER, PAY))
  await starts(world, 'Shop', 'Ship it')
  const { id } = await has('Shop', 'finished')
  await eventually(world, [['Shop', 'Which runner?', 'May it cost $10?']])
  await handEverything(false)
  // As the engine wrote it down when it became theirs again.
  const asked = [['Shop', 'Which runner? (Vitest · Jest)', 'May it cost $10? (Yes · No)']]
  // The Decision Box shows nothing of a finished task that the bot leads, so without the list it would be nowhere.
  expect(await led()).toEqual(['Shop'])
  await eventually(world, asked)

  // Until a time: when that is over it is the same, and it stands there once.
  await handEverything(true, Date.now() + HOUR)
  clock.ahead += HOUR + 1_000
  await vi.waitFor(async () => expect((await get()).everything).toBeNull(), PATIENTLY)
  await eventually(world, asked)
  // The bot goes on with it, and its task asks one of them once more, which the Decision Box does not show either.
  plan.tasks.set('Again', ends(PAY))
  await tell('Go', message('Shop', 'Again'))
  await afterTurns(world, id, 2)
  await settled()
  expect(await leftOf(world)).toEqual(asked)
})

test('while the bot is stopped it looks at nothing, so all that its tasks asked is on the list at once', async () => {
  const world = await unasked()
  const { task, plan, has, client } = world
  plan.tasks.set('Ship', ends(RUNNER))
  await task('Shop', 'Ship it')
  await has('Shop', 'finished')
  await client().request('bot.stop', { id: randomUUID() })
  await eventually(world, [['Shop', 'Which runner?']])
})

test('what a task asked before it was cut off is not lost, also when nobody had looked at it', async () => {
  const world = await unasked()
  const { task, plan, has, restart } = world
  const { handEverything } = hands(world)
  plan.tasks.set('Ship', rests(PAY))
  // It asked, went on with something else, and broke: nobody has answered it.
  plan.tasks.set('Build', async function* () {
    yield { type: 'text.delta', text: answers(DIALOG) }
    yield { type: 'jobs', jobs: [{ id: 'ci', title: 'CI', since: 1 }], waiting: true }
    yield { type: 'tool.started', id: 'one', kind: 'command', title: 'ls' }
    yield { type: 'turn.failed', reason: 'invalid', message: 'It broke' }
  })
  await task('Shop', 'Ship it')
  await restsNow(world, 'Shop')
  await restart()
  // Whether Vecdo went on with it by then or not, which answers nothing.
  const now = async () => (await leftOf(world)).map((texts) => texts.map((text) => text.replace(' (Yes · No)', '')))
  const soon = (all: string[][]) =>
    vi.waitFor(async () => expect((await now()).toSorted()).toEqual(all.toSorted()), PATIENTLY)
  await soon([['Shop', 'May it cost $10?']])
  await task('Tests', 'Build it')
  await has('Tests', 'failed')
  const both = [
    ['Tests', 'Allow the dialog of macOS'],
    ['Shop', 'May it cost $10?'],
  ]
  await soon(both)
  // The Decision Box has nothing of a turn that was cut off, so taken back it stays on the list too.
  await handEverything(false)
  await settled()
  await soon(both)
})

test('what the user dropped is gone for every device, and nothing that the bot writes brings it back', async () => {
  const world = await unasked()
  const { task, plan, has, tell, client, get, log, start } = world
  plan.tasks.set('Ship', ends(RUNNER, PAY))
  const shop = await task('Shop', 'Ship it')
  await has('Shop', 'finished')
  await eventually(world, [['Shop', 'Which runner?', 'May it cost $10?']])
  const [left] = (await get()).board.left ?? []
  if (!left) throw new Error('Nothing is left')
  const drop = (at: number) => client().request('bot.dropLeft', { chatId: shop.id, at })
  // As it stood before they saw this one: nothing goes.
  await expect(drop(left.at - 1)).rejects.toThrow('asks you something else')
  expect(await leftOf(world)).toHaveLength(1)
  expect((await drop(left.at)).board.left).toEqual([])
  // Asked again it does nothing more.
  await drop(left.at)
  expect((await log('passed')).map(({ text }) => text).toSorted()).toEqual([
    'You dropped: May it cost $10? (Yes · No)',
    'You dropped: Which runner? (Vitest · Jest)',
  ])

  // The bot needs to say nothing of it, and its task asks one of them once more, with a new one.
  plan.tasks.set('Again', ends(PAY, DIALOG))
  await tell('Go', message('Shop', 'Again'))
  await afterTurns(world, shop.id, 2)
  await eventually(world, [['Shop', 'Allow the dialog of macOS']])
  const told = await tell('Go', message('Shop', 'Go on.'))
  expect(told).toContain('1. May it cost $10? — Yes · No (the owner dropped this)')
  await tell('Go', message('Shop', 'Hello', []))
  expect(await toldTo(world, shop.id)).not.toContain('May it cost')
  await afterTurns(world, shop.id, 3)
  await eventually(world, [['Shop', 'Allow the dialog of macOS']])
  // Once the user writes there, what its task asks is a new question.
  await start(shop.id, 'Again')
  await afterTurns(world, shop.id, 4)
  await eventually(world, [['Shop', 'May it cost $10?', 'Allow the dialog of macOS']])
})

test('what is about money, passwords, production or a release is the user’s to answer, in whatever words around it', () => {
  const ask = (text: string, ...options: string[]) => isTheirs({ text, options })
  for (const text of [
    'May it cost 10 dollars?',
    'Which plan? $8 a month is enough',
    'Shall I use the API key of the shop?',
    'Which pass\u200bword does the test take?',
    'May I ＤＥＰＬＯＹ it?',
    'Does it go live today?',
    'Release 1.2 now?',
    'Merge it into main?',
    'Delete the old tables of the database?',
    'ငွေ ၁၀,၀၀၀ ကျပ် သုံးလို့ ရမလား',
    'productionမှာ စမ်းလို့ ရမလား',
    'စကားဝှက် ဘယ်ဟာ သုံးရမလဲ',
  ])
    expect([text, ask(text)]).toEqual([text, true])
  expect(ask('Which one?', 'The free one', 'The one for €5')).toBe(true)
  for (const text of [
    'Which runner?',
    'Which colour has the new button?',
    'Where does this file live?',
    'In which order do they stand?',
    'Which design tokens?',
    'ဘယ်အရောင် သုံးရမလဲ',
  ])
    expect([text, ask(text, 'One', 'The other')]).toEqual([text, false])
})
