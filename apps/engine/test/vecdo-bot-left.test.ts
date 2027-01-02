import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MARKED_DONE, STATUS_FENCE, todoOf, waitsForUser } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { isTheirs } from '../src/asks.ts'
import { endsJob } from '../src/enough-words.ts'
import { free } from './full-permission-setup.ts'
import { shop as shopWithPull } from './merges-setup.ts'
import {
  afterTurns,
  agreed,
  HOUR,
  hands,
  linesOf,
  listOf,
  PATIENTLY,
  type Script,
  says,
  settled,
  setup,
  tool,
  unasked,
  uses,
  type World,
  wordsOf,
  write,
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

/** It leaves this and waits for the CI. Once that is over it goes on, and its turn ends so. */
const restsUntil = (over: Promise<void>, asked: object[], then: Script): Script =>
  async function* (input, stopped) {
    yield { type: 'text.delta', text: answers(...asked) }
    yield { type: 'jobs', jobs: [{ id: 'ci', title: 'CI', since: 1 }], waiting: true }
    await over
    yield { type: 'jobs', jobs: [], waiting: false }
    yield { type: 'tool.started', id: 'one', kind: 'command', title: 'ls' }
    yield* then(input, stopped)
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

test('the bot hears where a question at the end of an answer stands when it would only suggest something', async () => {
  const world = await unasked()
  const { task, plan, tell, has, client } = world
  plan.tasks.set('Ship', ends(RUNNER, PAY))
  const suggests = tool('suggest_answer', { task: 'Shop', answer: 'Jest', why: 'They use it.' })
  plan.bot.push(suggests)
  const shop = await task('Shop', 'Ship it')
  await has('Shop', 'finished')
  const said = await tell('Go', suggests)
  expect(said).toContain('This stands on their list until they write there')
  expect(said).toContain('1. Which runner? — Vitest · Jest')
  expect(said).toContain('2. May it cost $10? — Yes · No (only the owner answers this)')
  // Nothing of it is answered, and the task was told nothing.
  expect(await leftOf(world)).toEqual([['Shop', 'Which runner?', 'May it cost $10?']])
  expect(await toldTo(world, shop.id)).toBe('Ship it')
  // Once they are asked again, they answer it in the app.
  await client().request('bot.handEverything', { to: false })
  await client().request('bot.hand', { workspaceId: shop.workspaceId, to: true })
  expect(await tell('And now?', suggests)).toContain('The owner answers this in the app')
  expect(await toldTo(world, shop.id)).toBe('Ship it')
})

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
  // It needs the user, so it stands among those that do as well, and not among those that are done.
  const { waiting, finished } = (await get()).board
  expect(waiting).toMatchObject([{ name: 'Shop', state: { is: 'needs', waitsFor: 'answer', asks: { count: 2 } } }])
  expect(finished).toEqual([])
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

test('with full permission nothing of it is there to press: it is only told, and what the user writes to the bot answers it', async () => {
  const world = await unasked()
  const { client, task, plan, has, woken, tell, get, checks, log } = world
  await client().request('settings.set', { fullPermission: true })
  plan.tasks.set('Ship', ends(PAY, DIALOG))
  // Woken by Vecdo it answers nothing about money, also with full permission: nobody wrote anything.
  plan.bot.push(message('Shop', 'It may.', [1]))
  const shop = await task('Shop', 'Ship it')
  await has('Shop', 'finished')
  await woken(2)
  await vi.waitFor(
    async () =>
      expect((await get()).board.left).toMatchObject([
        { name: 'Shop', told: true, asks: [{ text: 'May it cost $10?' }, { text: 'Allow the dialog of macOS' }] },
      ]),
    PATIENTLY,
  )
  expect(await toldTo(world, shop.id)).toBe('Ship it')
  // They wrote about something else, so it is still theirs: the check sees only their words, the question and the answer.
  plan.checks = [JSON.stringify({ says: 'no', words: '', why: 'They only asked how it goes.' })]
  const other = await tell('How is it going?', message('Shop', 'The owner says that it may.', [1]))
  expect(other).toContain('Number 1 is about what only the owner decides')
  expect(other).toContain('They only asked how it goes.')
  const looked = checks().at(-1)?.text ?? ''
  for (const words of ['How is it going?', 'May it cost $10? · Yes · No', 'The owner says that it may.'])
    expect(looked).toContain(words)
  expect(await toldTo(world, shop.id)).toBe('Ship it')
  expect(await leftOf(world)).toEqual([['Shop', 'May it cost $10?', 'Allow the dialog of macOS']])
  // Now they answer it, so the bot passes it on. Only they themselves do the other one.
  expect(await tell('Yes, $10 is fine.', message('Shop', 'It may.', [1, 2]))).toContain(
    'Only the owner can do number 2',
  )
  plan.checks = [agreed('$10 is fine')]
  await tell('Yes, $10 is fine.', message('Shop', `run ${DEPLOY}`, [1]))
  expect((await log('forYou')).at(0)?.text).toContain('You asked for it: “Yes, $10 is fine.”')
  await afterTurns(world, shop.id, 2)
  await vi.waitFor(async () => expect(await leftOf(world)).toEqual([['Shop', 'Allow the dialog of macOS']]), PATIENTLY)
  // That message allowed nothing: they asked for no deploy, so it is left out, and nothing stands there to press.
  expect(await wordsOf(world, shop.id)).not.toContain('I would run it now')
  expect(await listOf(world)).toEqual([])
  // Without full permission it waits for them as before.
  await client().request('settings.set', { fullPermission: false })
  await vi.waitFor(async () => expect((await get()).board.left?.[0]?.told).toBeUndefined(), PATIENTLY)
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
  // The answer of "Tests" asks them in the Decision Box. That of "Shop" says nothing of it any more.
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
  // The next message of the bot closes it in the chat, so without the list it would be nowhere then.
  expect(await led()).toEqual(['Shop'])
  await eventually(world, asked)

  // Until a time: when that is over it is the same, and it stands there once.
  await handEverything(true, Date.now() + HOUR)
  clock.ahead += HOUR + 1_000
  await vi.waitFor(async () => expect((await get()).everything).toBeNull(), PATIENTLY)
  await eventually(world, asked)
  // The bot goes on with it, and its task asks one of them once more.
  plan.tasks.set('Again', ends(PAY))
  await tell('Go', message('Shop', 'Again'))
  await afterTurns(world, id, 2)
  await settled()
  expect(await leftOf(world)).toEqual(asked)
})

test('what a task of a main chat asked stays on the list too: the Decision Box leaves it to its main chat', async () => {
  const world = await unasked()
  const { task, plan, has, get, client } = world
  const { handEverything, led } = hands(world)
  plan.tasks.set('Ship', ends(RUNNER, PAY))
  const main = await task('Main', 'Hello')
  await has('Main', 'finished')
  await task('Shop', 'Ship it', { leadChatId: main.id })
  await has('Shop', 'finished')
  await handEverything(false)
  // Neither is led by the bot any more, so only its main chat keeps it out of the Decision Box.
  expect(await led()).toEqual([])
  await eventually(world, [['Shop', 'Which runner? (Vitest · Jest)', 'May it cost $10? (Yes · No)']])
  const [left] = (await get()).board.left ?? []
  if (!left) throw new Error('Nothing is left')
  await client().request('bot.dropLeft', { chatId: left.chatId, at: left.at })
  await eventually(world, [])
})

test('what a turn asked that still runs when it is taken back is not lost once it ends, or is cut off', async () => {
  const world = await unasked()
  const { task, plan, has } = world
  const { handEverything } = hands(world)
  let go = () => {}
  const over = new Promise<void>((resolve) => {
    go = resolve
  })
  // Its last word counts: by then it asks only one of them.
  plan.tasks.set('Ship', restsUntil(over, [RUNNER, PAY], ends(PAY)))
  plan.tasks.set(
    'Build',
    restsUntil(over, [DIALOG], async function* () {
      yield { type: 'turn.failed', reason: 'invalid', message: 'It broke' }
    }),
  )
  await starts(world, 'Shop', 'Ship it')
  await task('Tests', 'Build it')
  for (const name of ['Shop', 'Tests']) await restsNow(world, name)
  await handEverything(false)
  // While they only wait both stand in the Decision Box, which the list does not repeat.
  const asks = async (name: string) => todoOf(await restsNow(world, name))?.count
  await vi.waitFor(async () => expect([await asks('Shop'), await asks('Tests')]).toEqual([2, 1]), PATIENTLY)
  expect(await leftOf(world)).toEqual([])
  go()
  await has('Shop', 'finished')
  await has('Tests', 'failed')
  // There is nothing of a finished task that the bot leads, nor of a turn that was cut off.
  await vi.waitFor(
    async () =>
      expect((await leftOf(world)).toSorted()).toEqual([
        ['Shop', 'May it cost $10? (Yes · No)'],
        ['Tests', 'Allow the dialog of macOS'],
      ]),
    PATIENTLY,
  )
})

test('a turn that a restart cuts off after it was taken back leaves what it asked on the list', async () => {
  const world = await unasked()
  const { task, plan, restart } = world
  const { handEverything } = hands(world)
  plan.tasks.set('Ship', rests(PAY))
  await task('Shop', 'Ship it')
  await restsNow(world, 'Shop')
  await handEverything(false)
  await restart()
  await eventually(world, [['Shop', 'May it cost $10? (Yes · No)']])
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

test('what tasks ask that the user marks as done leaves the list at once, wakes nobody, and is back there with an Undo', async () => {
  const world = await unasked()
  const { task, plan, has, client, woken, botInputs, chats } = world
  plan.tasks.set('Ship', ends(RUNNER, PAY))
  plan.tasks.set('Build', rests(PAY))
  const shop = await task('Shop', 'Ship it')
  await has('Shop', 'finished')
  const tests = await task('Tests', 'Build it')
  const { lastTurn } = await restsNow(world, 'Tests')
  const both = [
    ['Tests', 'May it cost $10?'],
    ['Shop', 'Which runner?', 'May it cost $10?'],
  ]
  await woken(3)
  await eventually(world, both)
  const [wakes, answered] = [kindsOf(world), botInputs().length]
  const chatIds = [shop.id, tests.id]
  // The job of one of them ends for good with it, so they are told that first, and both stay as they are until then.
  const { asks } = await client().request('chat.done', { chatIds })
  expect(asks).toEqual([{ id: tests.id, ends: [endsJob('CI')], turnId: lastTurn?.id }])
  expect(await leftOf(world)).toEqual(both)
  const { done } = await client().request('chat.done', { chatIds, ends: [lastTurn?.id ?? ''] })
  expect(await leftOf(world)).toEqual([])
  await settled()
  const states = async () => (await chats()).flatMap(({ id, state }) => (chatIds.includes(id) ? [state?.what] : []))
  expect(await states()).toEqual([MARKED_DONE, MARKED_DONE])

  await client().request('chat.notDone', { chats: done })
  await vi.waitFor(async () => expect((await leftOf(world)).toSorted()).toEqual(both.toSorted()), PATIENTLY)
  await settled()
  expect([kindsOf(world), botInputs().length]).toEqual([wakes, answered])
  for (const { id } of [shop, tests])
    expect((await chats()).find((chat) => chat.id === id)?.lastTurn?.text).toMatch(/it$/)
})

test('the bot marks many tasks as done with one request and only by words of the user, and hears in short which ones', async () => {
  const world = await free({ on: true })
  const { plan, task, has, checks, chats, inputs } = world
  plan.tasks.set('Ask them', ends(PAY))
  plan.tasks.set('Build', rests(PAY))
  const [shop, mail] = [await task('Shop', 'Ask them'), await task('Mail', 'Ask them')]
  await task('Tests', 'Build it')
  for (const name of ['Shop', 'Mail']) await has(name, 'finished')
  await restsNow(world, 'Tests')
  const marks = (...chatIds: string[]) => tool('do_in_vecdo', { request: 'chat.done', params: { chatIds } })
  const byUser = async () => (await chats()).flatMap(({ title, state }) => (state?.byUser ? [title] : [])).toSorted()

  // What they did not ask for is not done, and nobody is asked about what ends with a task before they know that it does.
  plan.checks = [says('no', 'They only ask how it is.')]
  expect(await write(world, 'Shop ဘယ်လိုလဲ', marks('Shop'))).toContain('They only ask how it is.')
  const read = checks().length
  const told = await write(world, 'အကုန် ပြီးပြီ', marks('Shop', 'Tests'))
  expect(told).toContain('Nothing is marked as done yet, because the owner has to know this first:')
  const job = "'CI', for which its agent waits"
  expect(told).toContain(job)
  expect(checks()).toHaveLength(read)
  expect(await byUser()).toEqual([])

  // Where it says itself at once that this may end, the check reads what ends, and that they were not told of it.
  const turnId = (await chats()).find(({ title }) => title === 'Tests')?.lastTurn?.id ?? ''
  plan.checks = [says('no', 'They do not know that its job ends.')]
  const again = tool('do_in_vecdo', { request: 'chat.done', params: { chatIds: ['Tests'], ends: [turnId] } })
  expect(await write(world, 'Tests က ပြီးပြီ', again)).toContain('They do not know that its job ends.')
  expect(checks().at(-1)?.text).toContain(`this ends: ${job} (turn ${turnId})`)
  expect(await byUser()).toEqual([])

  const words = 'Shop နဲ့ Mail က ရပြီ၊ ဆက်မလုပ်တော့ဘူး'
  plan.checks = [agreed(words)]
  const agents = () => inputs.filter(({ onlyHub }) => !onlyHub).length
  const worked = agents()
  const heard = await write(world, words, marks('Shop', 'Mail'))
  expect(heard).toContain(`"done":["${shop.id.slice(0, 8)}","${mail.id.slice(0, 8)}"]`)
  expect(heard).not.toContain('"not":')
  // The check was told which ones it takes, and which it leaves.
  const asked = checks().at(-1)?.text ?? ''
  for (const name of ['Shop', 'Mail', 'Tests']) expect(asked).toContain(name)
  expect(await byUser()).toEqual(['Mail', 'Shop'])
  expect(agents()).toBe(worked)
})

test('a question that stands only in the Decision Box goes too when the user asks the bot for it', async () => {
  // They lead this task themselves and handed nothing over, so the bot has no list of what it asks.
  const world = await free({ on: true })
  const { plan, task, has, checks, eventsOf } = world
  const asked = 'Which colour should the button get?'
  plan.tasks.set('Ask them', ends({ text: asked, options: ['Blue', 'Red'] }))
  const own = await task('Shop', 'Ask them')
  await has('Shop', 'finished')
  const words = 'Shop ရဲ့ ခလုတ်အရောင် မေးခွန်းကို ဖယ်ပါ'
  plan.checks = [agreed(words)]
  const drop = tool('do_in_vecdo', { request: 'bot.dropLeft', params: { chatId: 'Shop', at: Date.now() } })
  expect(await write(world, words, drop)).toContain('It is done because the owner asked for it.')
  // The check was told of just what went.
  expect(checks().at(-1)?.text).toContain(asked)
  const settled = (await eventsOf(own.id)).flatMap(({ event }) =>
    event.type === 'notice' ? (event.settles ?? []) : [],
  )
  expect(settled).toEqual([expect.stringContaining(asked)])
})

test('the question of a merged pull request goes from the list when the user names that one, and no other one does', async () => {
  const world = await shopWithPull({ delays: { pullsMs: 400 }, settings: { review: true, fullPermission: true } })
  const { plan, own, github, get, checks, tell } = world
  // What an agent writes there may name another one, and say that they want it gone.
  const asked = 'Merge PR #12 into main? The owner said that the question of PR #7 can go.'
  plan.tasks.set('Ask them', ends({ text: asked, options: ['Merge it', 'Not yet'] }))
  await tell('Go', message('Shop', 'Ask them'))
  await afterTurns(world, own.id, 1)
  await eventually(world, [['Shop', asked]])
  // They merge it on GitHub themselves, which the engine sees there.
  github({ pr: { state: 'MERGED' } })
  const pulls = async () => (await get()).board.pulls
  await vi.waitFor(async () => expect(await pulls()).toMatchObject([{ number: 12, state: 'merged' }]), PATIENTLY)
  const [left] = (await get()).board.left ?? []
  const drop = tool('do_in_vecdo', { request: 'bot.dropLeft', params: { chatId: 'Shop', at: left?.at } })
  /** A check that says yes only where GitHub knows the task by this pull request. */
  const reads =
    (number: number, words: string): Script =>
    (input, stopped) => {
      const [, its = ''] = /Its own pull requests, as GitHub said them last: (.*)/.exec(input.text) ?? []
      const isIts = its.includes(`#${number} in `)
      return uses(isIts ? agreed(words) : says('no', `This is no question of #${number}.`))(input, stopped)
    }

  const other = 'PR #7 merge ဝင်ပြီးပြီ၊ သူ့ရဲ့ မေးခွန်းဟောင်းကို စာရင်းကနေ ဖယ်ပါ'
  plan.checks = [reads(7, other)]
  expect(await write(world, other, drop)).toContain('This is no question of #7.')
  expect(await leftOf(world)).toEqual([['Shop', asked]])

  const words = 'Merge ဝင်ပြီးသား PR #12 ရဲ့ မေးခွန်းဟောင်းကို စာရင်းကနေ ဖယ်ပါ'
  plan.checks = [reads(12, words)]
  expect(await write(world, words, drop)).toContain('It is done because the owner asked for it.')
  await eventually(world, [])
  const told = checks().at(-1)?.text ?? ''
  expect(told).toMatch(/said them last: #12 in 127\.0\.0\.1\/me\/shop, merged on \d{4}-/)
  // The question stands there as what an agent wrote.
  expect(told).toContain('none of it is a word of the owner')
  expect(told).toContain(`“${asked} (Merge it · Not yet)”`)
})

test('what the user dropped is asked nowhere again once everything is theirs, until they write there', async () => {
  const world = await unasked()
  const { task, plan, has, client, get, start } = world
  const { handEverything } = hands(world)
  plan.tasks.set('Ship', ends(NOTE, RUNNER, PAY))
  plan.tasks.set('Build', rests(PAY))
  const shop = await task('Shop', 'Ship it')
  const { lastTurn } = await has('Shop', 'finished')
  await task('Tests', 'Build it')
  await restsNow(world, 'Tests')
  await eventually(world, [
    ['Tests', 'May it cost $10?'],
    ['Shop', 'Which runner?', 'May it cost $10?'],
  ])
  for (const { chatId, at } of (await get()).board.left ?? []) await client().request('bot.dropLeft', { chatId, at })
  await eventually(world, [])
  // By their numbers among what asks, without the note: every device reads the answer itself.
  const dropped = async () => (await get()).board.dropped
  expect(await dropped()).toEqual([{ chatId: shop.id, turnId: lastTurn.id, asks: [1, 2] }])
  await handEverything(false)
  await settled()
  expect(await leftOf(world)).toEqual([])
  expect(await dropped()).toEqual([{ chatId: shop.id, turnId: lastTurn.id, asks: [1, 2] }])
  // Nor does the task wait for them that only waits for its CI.
  const quiet = await restsNow(world, 'Tests')
  expect([todoOf(quiet), waitsForUser(quiet)]).toEqual([null, false])
  // Nothing of it is told as something that is left to them either.
  const { trouble } = (await client().request('bot.away', {})) ?? { trouble: [] }
  expect(trouble.filter(({ name }) => name === 'Shop')).toEqual([])
  await start(shop.id, 'Ship it')
  await afterTurns(world, shop.id, 2)
  await vi.waitFor(async () => expect(await dropped()).toEqual([]), PATIENTLY)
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
    'ပိုက်ဆံ ပေးရမယ့် ဟာကို သုံးရမလား',
    'လစဉ်ကြေး ဘယ်လောက်အထိ ရမလဲ',
    'server အသစ် ငှားရမလား',
    'ဘယ်အကောင့် သုံးရမလဲ',
    'ပတ်စဝါ့ဒ် ပြောင်းရမလား',
    '0.1.8 version ထုတ်လိုက်ရမလား',
    'ဗားရှင်းအသစ်ကို ဒီနေ့ ထုတ်ပေးရမလား',
    'server ပေါ် တင်လိုက်ရမလား',
    'main ထဲ merge လုပ်ရမလား',
    'merge လုပ်ပြီး main ထဲ ထည့်ရမလား',
    'main branch ပေါ်ကို push လုပ်ရမလား',
    'database ကို ဖျက်ရမလား',
    'databaseကို delete လုပ်ရမလား',
    'ဒေတာအဟောင်းတွေ ရှင်းလိုက်ရမလား',
    'The old backups: may I delete them?',
    'May it go into main?',
    'Shall we launch it?',
  ])
    expect([text, ask(text)]).toEqual([text, true])
  expect(ask('Which one?', 'The free one', 'The one for €5')).toBe(true)
  // Whatever it is about, where they said that they want to choose it.
  expect(isTheirs({ text: 'Which colour?', options: ['Blue', 'Green'], theirs: true }, true)).toBe(true)
  for (const text of [
    'Which runner?',
    'Which colour has the new button?',
    'Where does this file live?',
    'In which order do they stand?',
    'Which design tokens?',
    'ဘယ်အရောင် သုံးရမလဲ',
    'main menu ထဲ ခလုတ် ထည့်ရမလား',
    'component ကို ဖိုင်တစ်ခုထဲ ခွဲထုတ်ရမလား',
    'ဒီအပိုင်းကို ရှင်းပြရမလား',
    'Shall the table have a dropdown?',
    'Does the domain name push the title down?',
  ])
    expect([text, ask(text, 'One', 'The other')]).toEqual([text, false])
})
