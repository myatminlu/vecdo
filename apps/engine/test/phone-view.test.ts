import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  type BotBoard,
  type Decision,
  DecisionCategory,
  DONT_SPEND,
  PERMISSION,
  type PhoneCard,
  TurnEvent,
} from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { phoneCards, phoneEvent, phoneTasks } from '../src/phone-view.ts'
import type { Store } from '../src/store.ts'
import { TO_MAIN } from './full-permission-setup.ts'
import { temporaryRepository, withoutBudget } from './helpers.ts'
import { answerOf, botWithPhone, kindsOf, looksAndAnswers, sees, tells } from './phone-setup.ts'
import {
  atLimit,
  does,
  gate,
  HOUR,
  hands,
  listOf,
  PATIENTLY,
  rests,
  settled,
  tool,
  uses,
  works,
} from './vecdo-bot-setup.ts'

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

test('what is set aside while everything is handed over never waits on a phone, and is not told there', async () => {
  const world = await botWithPhone({ answers: true })
  const { comes, plan, tell, task, has } = world
  await tell('Build the shop while I sleep.', 'Yes.')
  await hands(world).handEverything(true)
  const line = await comes()
  plan.tasks.set('Go on', uses('run gh release create v1', 'The rest.'))
  await task('Shop', 'Go on')
  await has('Shop', 'finished')
  expect(await listOf(world)).toMatchObject([{ category: 'publish', detail: 'gh release create v1', name: 'Shop' }])
  await sees(line, { cards: [], tasks: [{ name: 'Shop', led: true }] })
  await settled()
  expect(line.of('view').filter(({ cards }) => cards?.length)).toEqual([])
  expect(line.frames.join('\n')).not.toContain('gh release')
})

// Of the questions that wait for the user here only one of an agent: those of the engine itself have a test of their own.
test('no login, limit, folder, setting or word of the engine for the bot reaches a phone', async () => {
  const world = await botWithPhone()
  const { comes, plan, tell, led, task, idOf, data, engine, client, chat, asked, answer, wakesOf } = world
  const line = await comes()
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4)}`.slice(0, 40)
  await tell(`The token is ${secret}`, looksAndAnswers)
  // Tasks that end in every way, of which the bot is told with what is left of its logins.
  plan.tasks.set('Limit', atLimit)
  await led('Limit it', 'Limit it')
  await led('Finish it', 'Finish it')
  // Both are told before the owner writes, so that no wake-up takes in what they write then.
  const ofTasks = () => wakesOf().flatMap(({ tasks }) => tasks.map(({ name }) => name))
  await rests(world, () => expect(ofTasks()).toEqual(expect.arrayContaining(['Limit it', 'Finish it'])))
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

  const told = (what: string) => tells(line.frames, what)
  expect(told('Finish it')).toBe(true)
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
  for (const [what, value] of Object.entries(secrets)) expect([what, told(value)]).toEqual([what, false])
  // While the computer has it all, so that this test would see it.
  const known = JSON.stringify(chat.events)
  expect(known).toContain('hit your limit')
  expect(known).toContain('What does the owner want?')
})

// The engine writes the words of these questions itself. Each time the computer is told all of it, so that the test
// would see it on the phone.
test('a login, a key, money or a folder in a question of the engine is told on the computer, never on a phone', async () => {
  const figma = { mcpLogin: async () => {}, mcpSignedIn: async () => ({ figma: false }) }
  const world = await botWithPhone({ cli: figma })
  const { comes, client, plan, task, start, idOf, project, asked, answer, has, data, restart } = world
  // A key without a budget for a month, as an older Vecdo may have saved one: only such a one still asks.
  const accountId = randomUUID()
  await client().request('account.add', {
    ...{ id: accountId, family: 'claude', label: 'Firm key' },
    key: { secret: 'sk-test-1234567890', budget: 37 },
  })
  await restart(() => withoutBudget(data))
  const line = await comes()
  const boss = await task('Boss')
  const workspaces = await client().request('workspace.list', { projectId: project.id })
  const path = workspaces.find(({ id }) => id === boss.workspaceId)?.path ?? ''
  /** A task asks: `names` is what only the computer says, and `card` what the phone does. */
  const says = async (names: string[], card: Partial<PhoneCard>, said: string = PERMISSION.no) => {
    const [question] = await asked()
    const words = [question?.title, question?.detail, question?.consequence].join('\n')
    for (const name of names) expect(words).toContain(name)
    await sees(line, { cards: [{ about: null, consequence: null, options: [], ...card }] })
    await answer(said)
    await sees(line, { cards: [] })
  }
  const asks = async (text: string, ...told: Parameters<typeof says>) => {
    await start(boss.id, text)
    await says(...told)
    await has('Boss', 'finished')
  }
  const login = 'Your computer says with which account.'

  await client().request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  const signIn = {
    kind: 'signIn',
    title: 'An account has to sign in to Figma',
    rest: 'Your computer says which account.',
  }
  await asks(
    tool('sign_in', { server: 'figma' }),
    ['the account Saya'],
    { ...signIn, detail: null },
    'Go on without Figma',
  )

  // The key, before the task spends anything, and again when what was allowed is spent.
  plan.tasks.set('Costs', async function* () {
    yield { type: 'text.delta', text: 'Built.' }
    yield { type: 'cost', usd: 1 }
    yield { type: 'turn.finished' }
  })
  const paid = await task('Paid')
  const pays = () =>
    client().request('turn.start', {
      ...{ id: randomUUID(), chatId: paid.id },
      accountId,
      model: 'sonnet',
      text: 'Costs',
    })
  const spend = { kind: 'spend', detail: null, rest: 'Your computer says which key and how much.' }
  await pays()
  const first = { ...spend, title: 'Use an API key for this task, which costs money?' }
  await says(['"Firm key"', 'up to $5'], first, 'Spend up to $1')
  await has('Paid', 'finished')
  await pays()
  const more = { ...spend, title: 'This task has spent what you allowed with an API key. May it spend more?' }
  await says(['"Firm key"', 'the $1 allowed', '$5 more'], more, DONT_SPEND)

  // The tools for tasks: with which login, how much another has left, and where something is.
  await start(boss.id, tool('show_artifact', { title: 'The plan', name: 'plan', markdown: '# Plan' }))
  await has('Boss', 'finished')
  await asks(
    tool('new_task', { task: 'Write the report', name: 'Report', artifacts: ['plan'] }),
    ['Saya · Sonnet 5.5', join('artifacts', 'plan.md')],
    {
      ...{ kind: 'tool', title: 'Start a new task', rest: login },
      detail: `"Report" in ${project.name}:\n\nWrite the report\n\nIt reads these artifacts first: plan`,
    },
  )
  const two = [
    { task: 'Do one', name: 'One' },
    { task: 'Do two', name: 'Two' },
  ]
  await asks(tool('new_tasks', { tasks: two }), ['Saya · Sonnet 5.5'], {
    ...{ title: `Start 2 tasks in ${project.name}`, detail: '1. "One": Do one\n2. "Two": Do two', rest: login },
  })
  await task('Old', 'Hello', { account: 'YEC' })
  await has('Old', 'finished')
  await client().request('account.pause', { id: idOf('YEC'), pause: { from: Date.now(), until: null } })
  const message = tool('message_task', { task: 'Old', message: 'Go on' })
  await asks(message, ['with Saya, because YEC has nothing left or is paused'], {
    ...{ title: 'Send a message to the task "Old"', detail: 'Go on', rest: login },
  })
  plan.tasks.set('Build', works)
  await task('Busy', 'Build it, now with Saya')
  await has('Busy', 'running')
  await asks(tool('stop_task', { task: 'Busy' }), ['now with Saya'], {
    ...{ title: 'Stop the task "Busy"', detail: null, rest: 'Your computer says what it works on.' },
  })
  const url = 'https://example.com/shop/tools.git'
  await asks(tool('add_project', { url }), [join(dirname(project.path), 'tools')], {
    ...{ title: 'Clone a repository', detail: url, rest: 'Your computer says into which folder.' },
  })
  const other = await client().request('project.add', { id: randomUUID(), path: temporaryRepository() })
  await asks(tool('change_repository', { repository: other.name }), [other.path], {
    ...{ title: `Change ${other.name} too`, rest: 'Your computer says where it is.' },
    detail: expect.stringMatching(/^This task gets a folder of it on a branch of its own/),
  })
  const skill = join(path, 'drafts', 'notes')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: notes\ndescription: Writes the notes.\n---\n\nWrite them.\n')
  await asks(tool('add_skill', { folder: 'drafts/notes' }), [skill], {
    ...{ title: 'Add the skill notes for every project', detail: 'Writes the notes.' },
    rest: 'Every agent then reads it. Your computer says where it is.',
  })
  // A worktree that the agent names from its own folder.
  const { askBefore } = await client().request('settings.get', {})
  await client().request('settings.set', { askBefore: { ...askBefore, backedUp: true } })
  execFileSync('git', ['-C', path, 'worktree', 'add', '-q', '--detach', '../beside'])
  writeFileSync(join(path, '..', 'beside', 'mine.txt'), 'mine')
  const command = 'git worktree remove --force ../beside'
  // git writes / also on Windows.
  await asks(`run ${command}`, [`${basename(dirname(path))}/beside`], {
    ...{ kind: 'data', title: 'Delete a worktree?', detail: command, rest: 'Your computer says where the folder is.' },
    consequence: expect.stringMatching(
      /^Deletes the folder beside\b.* 1 file not committed would be lost: mine\.txt\./,
    ),
  })

  const secrets = ['Saya', 'YEC', 'Firm key', '$', 'nothing left', 'Sonnet', data, 'workspaces', dirname(project.path)]
  expect(secrets.filter((secret) => tells(line.frames, secret))).toEqual([])
})

test('which page of a site an agent wants to open is told on the computer, because its address may name the user', async () => {
  const { comes, client, task, asked, answer } = await botWithPhone()
  await client().request('browser.host', {})
  const line = await comes()
  const url = 'https://accounts.example.com/sign-in?login_hint=saya@example.com'
  await task('Shop', tool('browser_open', { url }))
  const [question] = await asked()
  expect(question?.detail).toContain('login_hint=saya@example.com')
  await sees(line, {
    cards: [
      {
        ...{ kind: 'tool', title: 'Use accounts.example.com in the browser', detail: null, about: null },
        consequence: 'Its agent may then use this site until its answer ends, with your sign-ins there.',
        rest: 'Your computer says which page and for what.',
      },
    ],
  })
  expect(line.frames.join('\n')).not.toMatch(/login_hint|saya@/)
  await answer(PERMISSION.no)
  await sees(line, { cards: [] })
})

test('a task that the owner hid is out of sight on a phone too, until it newly needs them', async () => {
  const { comes, client, plan, task, asked, has } = await botWithPhone()
  const line = await comes()
  const door = gate()
  plan.tasks.set('Build', async function* (input, stopped) {
    await door.opened
    yield* does('ask Which colour? | Red | Blue')(input, stopped)
  })
  const { workspaceId } = await task('Shop', 'Build it')
  await sees(line, { tasks: [{ name: 'Shop', status: 'running' }], cards: [], more: { cards: 0, tasks: 0 } })
  const hide = (hidden: boolean) => client().request('workspace.hide', { workspaceIds: [workspaceId], hidden })
  await hide(true)
  await sees(line, { tasks: [], more: { tasks: 0 } })

  // Its agent would wait for nobody.
  door.open()
  await asked()
  await sees(line, { tasks: [{ name: 'Shop', status: 'waiting' }], cards: [{ task: 'Shop', title: 'Which colour?' }] })
  // They hide it once more: that it asks they know now.
  await hide(false)
  await hide(true)
  await sees(line, { tasks: [], cards: [], more: { cards: 0, tasks: 0 } })
  await has('Shop', 'waiting')
  await hide(false)
  await sees(line, { tasks: [{ name: 'Shop' }], cards: [{ title: 'Which colour?' }] })
})

test('that the owner keeps a kind of step for themselves is told on a phone, and not how they set it', async () => {
  const { comes, client, task, asked, answer, has } = await botWithPhone()
  await client().request('settings.set', { fullAccess: { merge: 'all' } })
  const line = await comes()
  await task('Shop', `run ${TO_MAIN}`)
  const [question] = await asked()
  expect(question?.consequence).toContain('You keep merging into the main branch for yourself, in every project.')
  const rest = 'You keep this kind of step for yourself. Your computer says why.'
  await sees(line, { cards: [{ id: question?.id, detail: TO_MAIN, rest }] })
  expect(line.frames.join('\n')).not.toMatch(/You keep merging|in every project/)
  await answer(PERMISSION.no)
  await has('Shop', 'finished')
})

test('a question about which nobody said what a phone is told says only what it is about, unless an agent wrote it', () => {
  const secret = 'Saya has 12% left in /home/saya'
  const cardOf = (category: Decision['category'], more: Partial<Decision> = {}) => {
    const words = { title: secret, detail: secret, about: secret, consequence: secret, also: [], options: [] }
    const decision = { id: 'one', chatId: 'chat', category, ...words, createdAt: 1, ...more }
    const store = {
      ...{ listDecisions: () => [decision], onPhoneOf: () => null, quoted: (_: string, said: unknown) => said },
      ...{ getChat: () => ({ workspaceId: 'task' }), getWorkspace: () => ({ name: 'Task', projectId: 'shop' }) },
      getProject: () => ({ name: 'shop' }),
    }
    const [card] = phoneCards(store as unknown as Store, () => false).cards
    if (!card) throw new Error('No card')
    return card
  }
  const quiet = DecisionCategory.options.filter((category) => !JSON.stringify(cardOf(category)).includes(secret))
  expect(quiet).toEqual(['tool', 'spend', 'signIn'])
  for (const category of quiet) {
    const only = { detail: null, about: null, consequence: null, rest: expect.stringMatching(/^Your computer says/) }
    expect(cardOf(category)).toMatchObject(only)
  }
  // Why nothing is kept of what a command takes away may be what the system said.
  const failed = { kept: false, text: 'Vecdo could not keep it (EACCES: permission denied, open /home/saya/x).' }
  expect(cardOf('data', { backup: failed }).backup).toBe('Vecdo keeps nothing of it first. Your computer says why.')
  const kept = { kept: true, text: 'Folder dist: 3 files, 2 KB. Undo puts it back, for 7 days.' }
  expect(cardOf('data', { backup: kept }).backup).toBe(kept.text)
})

/** What a phone hears of an event of the chat of the bot. */
const heard = (event: object) => phoneEvent({ chatId: 'bot', turnId: 'turn', seq: 1, at: 1, event } as never)?.event

test('of every kind of event only a few bring words to a phone, and none of the others can name a login or a price', () => {
  const SECRET = 'Saya has $12 left of 5 hours in /home/saya'
  const kinds = TurnEvent.options.map(({ shape }) => shape.type.value)
  const brings = kinds.filter((type) => {
    if (type === 'turn.started' || type === 'message.added') return false
    // Whatever a kind has now or gets later says this, but for what is no words: ids, and why an answer broke off.
    const event = new Proxy(
      { type },
      { get: (_, key) => ({ type, id: 'one', ok: true, reason: 'limit' })[String(key)] ?? SECRET },
    )
    return JSON.stringify(heard(event) ?? null).includes(SECRET)
  })
  // The answer of the bot itself, and what Vecdo says in words that name neither, see the next test.
  expect(brings.toSorted()).toEqual(['goal', 'handed', 'tasks.renamed', 'text.delta'])
})

test('what is new in the chat of the bot is told on a phone without a login, a price, a setting or a place', () => {
  const day = 'What happened in the last 9 h: 3 tasks finished, $4.10 spent with “Firm key”.'
  expect(heard({ type: 'handed', did: 'day', text: day })).toEqual({ type: 'elsewhere', what: 'day' })
  const left = 'Full permission is on now, so 3 steps that waited for you were left out.'
  expect(heard({ type: 'handed', did: 'left', text: left })).toEqual({ type: 'elsewhere', what: 'left' })
  const over = 'The time is over for which you handed everything to Vecdo Bot.'
  expect(heard({ type: 'handed', did: 'ended', text: over })).toEqual({ type: 'note', line: over })
  // Why nothing goes on names what is wrong with a login.
  const goal = { type: 'goal', goalId: 'one', title: 'The shop' }
  const stuck = heard({
    ...goal,
    did: 'stuck',
    text: 'Nothing has gone on here for 2 h. YEC is at its limit until 5 PM.',
  })
  expect(stuck).toEqual({
    ...{ type: 'note', line: 'The shop: Nothing goes on there by itself any more. Your computer says why.' },
  })
  const done = heard({ ...goal, did: 'done', text: 'All 4 steps are over.' })
  expect(done).toEqual({ type: 'note', line: 'The shop: All 4 steps are over.' })
  const switched = {
    id: 'one',
    text: 'Switched 2 tasks to YEC (Claude) · Opus.',
    warning: '5% is left there',
    moved: [],
  }
  expect(heard({ type: 'tasks.switched', ...switched })).toEqual({ type: 'elsewhere', what: 'switched' })
  const asked = { id: 'one', ask: { do: 'settings', settings: { theme: 'dark' } }, text: 'In your app: theme dark.' }
  expect(heard({ type: 'app.asked', ...asked })).toEqual({ type: 'elsewhere', what: 'app' })
  expect(heard({ type: 'card.asked', id: 'one', kind: 'default-model', title: 'Start with YEC' })).toEqual({
    ...{ type: 'elsewhere', what: 'card' },
  })
  // What went on without a question is a command of a task.
  expect(heard({ type: 'passed', ids: ['one'], text: 'rm -rf dist' })).toBeUndefined()
  // Of a step that was left out they hear only that something waits for them there, once a yes in the app lets it go on.
  const step = { id: 'step', chatId: 'one', title: 'Deploy?', detail: 'vercel deploy --prod', why: 'Production.' }
  const steps = { type: 'notice', text: 'Left out in “Shop”: vercel deploy --prod', steps: [step] }
  expect(heard({ ...steps, asks: ['step'] })).toEqual({ type: 'elsewhere', what: 'notice' })
  expect(heard({ ...steps, asks: [] })).toBeUndefined()
})

test('a phone sees how each task stands, also which goes on at its turn, is only watched, on hold or asks the bot', () => {
  const task = (name: string, more: object = {}) => ({
    ...{ chatId: name, workspaceId: name, name, project: 'Shop', status: 'running', led: true, at: 1 },
    ...{ login: 'Saya', why: 'YEC is at its limit', ...more },
  })
  // Its turn ended, and what is open says how it stands (task-states.ts).
  const stands = (is: string, status = 'finished') => ({
    ...{ status, state: { is, what: 'Checks run on #12', detail: 'YEC is signed out', at: 1 } },
  })
  const board = {
    ...{ waiting: [task('Asks', { status: 'waiting', asksBot: true }), task('Waits', { status: 'waiting' })] },
    ...{ working: [task('Works')], lined: [task('Lined', { status: 'interrupted', lined: { behind: 2 } })] },
    ...{ watching: [task('Watches', stands('watches')), task('Builds', stands('watches', 'running'))] },
    ...{ paused: [task('Paused', { status: 'paused' })], finished: [task('Done', stands('done'))] },
    failed: [task('Cut off', stands('problem', 'interrupted')), task('Has conflicts', stands('problem'))],
  }
  board.waiting.push(task('Left open', stands('needs')))
  // Its tasks wait for somebody, so nobody watches it, and the Decider looks at what the other one asks.
  board.watching.unshift(task('Main', { status: 'finished', state: { ...stands('watches').state, rests: true } }))
  board.working.push(task('Thinks', { state: { ...stands('works').state, waitsFor: 'decider' } }))
  const { tasks, more } = phoneTasks(board as unknown as BotBoard, () => false)
  expect(tasks.map(({ name, status }) => [name, status])).toEqual([
    ['Asks', 'asks'],
    ['Waits', 'waiting'],
    ['Left open', 'waiting'],
    ['Works', 'running'],
    ['Thinks', 'looks'],
    ['Lined', 'lined'],
    ['Watches', 'watching'],
    ['Builds', 'watching'],
    ['Main', 'holds'],
    ['Paused', 'paused'],
    ['Cut off', 'interrupted'],
    ['Has conflicts', 'problem'],
    ['Done', 'finished'],
  ])
  expect(more).toBe(0)
  expect(JSON.stringify(tasks)).not.toMatch(/YEC|Saya|#12/)
  for (const one of tasks) expect(Object.keys(one).toSorted()).toEqual(['at', 'id', 'led', 'name', 'project', 'status'])
})
