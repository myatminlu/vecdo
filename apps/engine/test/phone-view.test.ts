import { randomUUID } from 'node:crypto'
import { PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { answerOf, botWithPhone, kindsOf, looksAndAnswers, sees } from './phone-setup.ts'
import { atLimit, HOUR, PATIENTLY, settled, works } from './vecdo-bot-setup.ts'

// What a phone of the user is told of the engine beside the chat (`phone-view.ts`): what waits for them, how the tasks
// stand and how the bot is, with the button that stops it, and nothing else.

test('the button on the phone stops the bot and all that it started, once', async () => {
  const { comes, plan, led, get, client, has, working } = await botWithPhone()
  const line = await comes()
  plan.tasks.set('Build', works)
  await led('Build it', 'Build it')
  await has('Build it', 'running')
  await vi.waitFor(() => expect(working.size).toBe(1), PATIENTLY)
  await sees(line, { tasks: [{ name: 'Build it', status: 'running', led: true }] })
  const id = randomUUID()
  await line.ask('phone.stop', { id })
  expect((await get()).stopped).toMatchObject({ by: 'user' })
  await has('Build it', 'paused')
  await sees(line, { bot: { stopped: { tasks: 1 } }, tasks: [{ name: 'Build it', status: 'paused' }] })
  // It still answers, and only answers.
  plan.owner = ['I am stopped.']
  await line.ask('phone.say', { id: randomUUID(), text: 'Are you there?' })
  await vi.waitFor(() => expect(answerOf(line)).toContain('I am stopped.'), PATIENTLY)
  await has('Build it', 'paused')

  // Going on is said on the computer. The same press, which comes once more after that, stops nothing again.
  await client().request('bot.resume', { id: randomUUID() })
  await has('Build it', 'running')
  await sees(line, { bot: { stopped: null } })
  await line.ask('phone.stop', { id })
  expect((await get()).stopped).toBeNull()
})

test('what was handed over until a time is the owner’s again after it, and the phone says so', async () => {
  const { comes, plan, task, has, tell, client, clock } = await botWithPhone()
  await tell('Hello', looksAndAnswers)
  const line = await comes()
  // One that works on, so that it stands among the tasks at any time of the day.
  plan.tasks.set('Build', works)
  const { workspaceId } = await task('Build it', 'Build it')
  await has('Build it', 'running')
  await client().request('bot.hand', { workspaceId, to: true, until: Date.now() + HOUR })
  await sees(line, { tasks: [{ name: 'Build it', led: true }] })
  clock.ahead += 2 * HOUR
  const notes = () => line.news().flatMap(({ event }) => (event.type === 'note' ? [event.line] : []))
  await vi.waitFor(() => expect(notes()).toHaveLength(1), PATIENTLY)
  expect(notes()[0]).toContain('The time is over for which you handed “Build it” to Vecdo Bot. It is yours again.')
  await sees(line, { tasks: [{ name: 'Build it', led: false }] })
})

test('while the bot is off a phone is told so, and nothing it sends is lost without a word', async () => {
  const { comes, client, chat } = await botWithPhone()
  const line = await comes()
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  await client().request('bot.switch', { on: false, ...places })
  await sees(line, { bot: { on: false, stuck: false } })
  for (const [method, params] of [
    ['phone.say', { id: randomUUID(), text: 'Hello?' }],
    ['phone.stop', { id: randomUUID() }],
  ] as const) {
    expect(await line.say(method, params)).toMatchObject({
      ...{ type: 'error', code: 'invalid' },
      message: 'Vecdo Bot is off. Turn it on on your computer, in Settings › Vecdo Bot.',
    })
  }
  expect(chat.events.some(({ event }) => event.type === 'turn.started' && event.text === 'Hello?')).toBe(false)
})

test('what waits for the owner is a card on the phone, with the whole command and without a button', async () => {
  const { comes, task, asked, answer, project } = await botWithPhone()
  const line = await comes()
  await task('Runner', 'ask Which runner? | Vitest | Jest')
  await asked()
  await sees(line, {
    cards: [
      {
        ...{
          task: 'Runner',
          project: project.name,
          kind: 'question',
          title: 'Which runner?',
          detail: null,
          cut: false,
        },
        options: [
          { label: 'Vitest', description: null },
          { label: 'Jest', description: null },
        ],
      },
    ],
    tasks: [{ name: 'Runner', project: project.name, status: 'waiting', led: false }],
  })
  await answer('Vitest')
  await sees(line, { cards: [] })

  await task('Push', 'run git push origin main — Sends the work to the server')
  await asked()
  await sees(line, { cards: [{ task: 'Push', kind: 'push', detail: 'git push origin main', options: [] }] })
  const [card] = line.view().cards ?? []
  expect(card?.about).toContain('Sends the work to the server')
  // Neither what an answer would be, like "Always", nor who may give it.
  const frames = line.frames.filter((frame) => frame.includes('git push origin main')).join('\n')
  for (const word of [PERMISSION.once, PERMISSION.forTask, PERMISSION.always, 'lasting']) {
    expect(frames).not.toContain(`"${word}"`)
  }
  await answer(PERMISSION.no)
  await sees(line, { cards: [] })
})

test('a card has the beginning of a command that is too long for a phone, and says that there is more', async () => {
  const { comes, task, asked, answer } = await botWithPhone()
  const line = await comes()
  const long = `git push origin main # ${'word '.repeat(4_000)}`
  await task('Long', `run ${long}`)
  await asked()
  await sees(line, { cards: [{ task: 'Long', cut: true }] })
  const [card] = line.view().cards ?? []
  expect(card?.detail?.length).toBeLessThanOrEqual(8_000)
  expect(card?.detail?.startsWith('git push origin main # word')).toBe(true)
  await answer(PERMISSION.no)
})

test('a question that Vecdo Bot looks at first is no card, until it leaves it to the owner', async () => {
  const { comes, plan, led, decided } = await botWithPhone({ answers: true })
  const line = await comes()
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  plan.bot = [
    async function* () {
      await released
      yield { type: 'text.delta', text: 'That is for you.' }
      yield { type: 'turn.finished' }
    },
  ]
  await led('Colour', 'ask Which colour? | Red | Blue')
  await decided('Which colour?', ({ bot }) => bot?.did === 'looks')
  await sees(line, { tasks: [{ name: 'Colour' }] })
  await settled()
  expect(line.view().cards).toEqual([])
  release()
  await decided('Which colour?', ({ bot, status }) => status === 'waiting' && bot?.did !== 'looks')
  await sees(line, { cards: [{ task: 'Colour', title: 'Which colour?' }] })
  // At no time before.
  expect(line.of('view').filter(({ cards }) => cards?.length)).toHaveLength(1)
})

test('no login, limit, folder, setting or word of the engine for the bot reaches a phone', async () => {
  const world = await botWithPhone()
  const { comes, plan, tell, led, task, idOf, data, engine, client, chat, asked, answer } = world
  const line = await comes()
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4)}`.slice(0, 40)
  await tell(`The token is ${secret}`, looksAndAnswers)
  // Tasks that end in every way, of which the bot is told with what is left of its logins.
  plan.tasks.set('Limit', atLimit)
  await led('Limit it', 'Limit it')
  await led('Finish it', 'Finish it')
  await vi.waitFor(() => expect(kindsOf(line.news())).toContain('woke'), PATIENTLY)
  await task('Ask', `run git push https://${secret}@github.com/a/b.git main`)
  await asked()
  await sees(line, { cards: [{ task: 'Ask' }] })
  await answer(PERMISSION.no)
  // The bot itself runs into the limit of one login and then of the other.
  plan.owner = [atLimit, atLimit]
  await line.ask('phone.say', { id: randomUUID(), text: 'And now?' })
  const switched = () => chat.events.some(({ event }) => event.type === 'account.switched')
  await vi.waitFor(() => expect(switched()).toBe(true), PATIENTLY)
  await vi.waitFor(() => expect(line.news().at(-1)?.event).toMatchObject({ type: 'ended' }), PATIENTLY)
  await settled()
  await client().request('settings.set', { vecdoBot: { logins: [] } })
  await sees(line, { bot: { stuck: true } })
  await settled()

  const told = line.frames.join('\n')
  expect(told).toContain('Finish it')
  const secrets = {
    ...{ secret, token: engine().token, url: engine().url, data, bot: '# ENGINE', owner: '# OWNER' },
    ...{ saya: 'Saya', yec: 'YEC', sayaId: idOf('Saya'), yecId: idOf('YEC') },
    ...{ model: 'opus', other: 'sonnet', percent: 'usedPercent', percents: '%', resets: 'reset', effort: 'effort' },
    ...{
      thinking: 'What does the owner want?',
      path: world.project.path,
      folder: '/workspaces/',
      said: 'hit your limit',
    },
  }
  for (const [what, value] of Object.entries(secrets)) expect([what, told.includes(value)]).toEqual([what, false])
  // While the computer has it all, so that this test would see it.
  const known = JSON.stringify(chat.events)
  expect(known).toContain('hit your limit')
  expect(known).toContain('What does the owner want?')
})
