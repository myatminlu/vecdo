import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { hasMinimumGuard } from '../src/guard.ts'
import {
  askedOf,
  DEPLOY,
  folderOf,
  free,
  logOf,
  MERGE,
  ofType,
  outsideAgain,
  RELEASE,
  SCRIPT,
  TO_MAIN,
  TOKEN,
} from './full-permission-setup.ts'
import {
  afterTurns,
  cutAfter,
  DAY,
  GOES_ON,
  hands,
  isLeft,
  LEFT_OUT,
  leftOutOf,
  leftRows,
  listOf,
  looks,
  PATIENTLY,
  RAN,
  rests,
  says,
  settled,
  setup,
  times,
  together,
  tool,
  uses,
  type World,
  wordsOf,
} from './vecdo-bot-setup.ts'

// Full permission in the tasks that Vecdo Bot leads: as in those of the user (full-permission-tasks.test.ts), nothing
// that an agent does waits for anybody. What the bot may decide it still decides first, and to what is the user's it
// never says yes: that is left out, whether the bot answers or not.

const OWN_PUSH = 'git push -u origin HEAD'
/** A world with Vecdo Bot, which answers unless a test says otherwise, whose user gave full permission. */
const withBot = (options: Parameters<typeof setup>[0] = {}) => free({ on: true, answers: true, ...options })
const isAnswered = ({ status }: Decision) => status === 'answered'
/** Of what the bot was woken for. */
const wokenFor = ({ wakesOf }: World) => wakesOf().flatMap(({ tasks }) => tasks.map(({ kind }) => kind))

test('a task of Vecdo Bot goes on until it is done, and nobody sees a card or is woken for one', async () => {
  // Also what the user wants to be asked about without it.
  const askBefore = { push: true, publish: true, branch: true, backedUp: false, unread: true }
  const world = await withBot({ settings: { askBefore } })
  const { client, led, has, log } = world
  const heard: Decision[] = []
  client().onDecision((decision) => heard.push(decision))
  const goOn = [SCRIPT, OWN_PUSH, 'gh pr create --fill']
  const whys = {
    [RELEASE]: 'What is public once cannot be taken back.',
    [DEPLOY]: 'It changes what runs elsewhere, and nothing takes that back.',
    // Without a server nobody can look at what the pull request brings in.
    [MERGE]: 'It merges into what others use. The repository has no remote on GitHub.',
    [TOKEN]: 'Passwords, keys and tokens are never the bot’s.',
  }
  const theirs = Object.keys(whys)
  const shop = await led('Shop', together(...[...goOn, ...theirs].map((line) => `run ${line}`), 'The rest.'))
  await has('Shop', 'finished')
  const said = await wordsOf(world, shop.id)
  expect([times(said, RAN), times(said, LEFT_OUT)]).toEqual([goOn.length, theirs.length])
  expect(said).toMatch(/The rest\.$/)
  // Its agent does not hear that the user handed over everything: they did not.
  expect(said).not.toContain('handed')

  const log1 = await logOf(world, shop.id)
  expect(log1.map(({ detail, by }) => [detail, by])).toEqual(goOn.map((line) => [line, 'fullPermission']))
  expect(await listOf(world)).toEqual([])
  const left = await leftRows(world)
  expect(Object.fromEntries(left.map(({ detail, why }) => [detail, why]))).toEqual(whys)
  // The apps hear of each of them, and never as one that waits for the user: for a moment it is the bot's, which no app
  // shows as a card.
  expect(new Set(heard.map(({ detail }) => detail))).toEqual(new Set(theirs))
  expect(heard.filter(({ status, bot }) => status === 'waiting' && bot?.did !== 'looks')).toEqual([])
  expect(await askedOf(world, shop.id)).toMatchObject(
    theirs.map((detail) => ({ detail, answer: PERMISSION.no, byBot: true, aside: { state: 'left' } })),
  )
  expect((await log('aside')).map(({ text }) => text)).toContain(`Left out, from "Shop": ${DEPLOY}`)
  expect([...(await log('allow')), ...(await log('refused'))]).toEqual([])
  // Until it rests: its chat says that a turn began a while before its agent is given what it reads there.
  await rests(world, () => expect(wokenFor(world)).toEqual(['task.handed', 'task.finished']))
  // It reads that something was left out, of which kind, and no word of its agent.
  const told = world.botInputs().at(-1)?.text
  expect(told).toMatch(new RegExp(`Left out this week, .* \\(${theirs.length}\\)\\.`))
  expect(told).not.toContain(RELEASE)
})

test('what the user leads is none of its business: it neither reads of it nor answers it', async () => {
  const world = await withBot()
  const own = await world.task('Own', together(`run ${RELEASE}`, 'The rest.'))
  await world.has('Own', 'finished')
  expect(await leftRows(world)).toMatchObject([{ detail: RELEASE }])
  const [row] = await askedOf(world, own.id)
  expect(row).toMatchObject({ byVecdo: true, byBot: false, bot: null })
  expect((await world.log()).filter(({ chatId }) => chatId === own.id)).toEqual([])
  const asked = tool('answer_task', { decision: row?.id ?? '', answer: PERMISSION.once, why: 'x' })
  expect(await world.tell('Go', asked)).toContain('You do not lead the task that asks this')
  // It reads that one was left out there, because the owner asks it about all their tasks, and nothing of what it was.
  const told = world.botInputs().at(-1)?.text
  expect(told).toContain('of the kind "publish", in a task of their own')
  expect(told).not.toContain(RELEASE)
  expect(await leftRows(world)).toHaveLength(1)
})

test('it never says yes to what is the user’s, also not later', async () => {
  const world = await withBot()
  const { led, has, tell, log } = world
  const shop = await led('Shop', `run ${DEPLOY}`)
  await has('Shop', 'finished')
  const [row] = await leftOutOf(world)
  for (const answer of [PERMISSION.once, 'Allow'])
    expect(await tell('Go', tool('answer_task', { decision: row?.id ?? '', answer, why: 'x' }))).toContain(
      'answered or dropped meanwhile',
    )
  expect(await log('allow')).toEqual([])
  expect(await leftOutOf(world)).toHaveLength(1)
  expect(times(await wordsOf(world, shop.id), RAN)).toBe(0)
})

test('what it may decide it decides first, yes or no, and what it leaves is left out', async () => {
  const world = await withBot()
  const { client, plan, led, has, decided, log } = world
  const command = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']
  const id = randomUUID()
  await client().request('mcp.add', { id, name: 'notes', command })
  await client().request('mcp.trust', { id, trusted: true })
  // A note, which the bot may allow. Vecdo would leave it out for what is in it.
  const note = tool('notes__add_note', { text: 'Teal.', script: 'DROP TABLE orders' })
  plan.answers.push([{ answer: PERMISSION.once, why: 'It is only a note.' }])
  const first = await led('First', note)
  await has('First', 'finished')
  expect(await decided('Use add_note', isAnswered)).toMatchObject({ byBot: true, answer: PERMISSION.once, aside: null })
  expect(await wordsOf(world, first.id)).toContain('Done')
  expect(await logOf(world, first.id)).toEqual([])
  expect(await log('allow')).toHaveLength(1)

  plan.answers.push([{ answer: PERMISSION.no, why: 'Nobody asked for it' }])
  const second = await led('Second', note)
  await has('Second', 'finished')
  const refused = await wordsOf(world, second.id)
  expect(refused).toContain('Vecdo Bot, which leads this task for the user, did not allow this. It said: Nobody asked')
  expect(refused).not.toContain('Done')
  expect(await leftRows(world)).toEqual([])
  // It says nothing about the third, so that is the user's, and does not wait for them.
  const third = await led('Third', note)
  await has('Third', 'finished')
  expect(await leftRows(world)).toMatchObject([
    { chatId: third.id, category: 'tool', why: 'It changes a database, and Vecdo cannot keep first what goes.' },
  ])
  expect(await world.decisions()).toEqual([])
})

test('nothing waits either while the bot does not answer, or is off', async () => {
  const world = await withBot({ answers: false })
  const { client, led, has, start, idOf } = world
  const shop = await led('Shop', together(`run ${SCRIPT}`, `run ${RELEASE}`, 'The rest.'))
  await has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toMatch(/The rest\.$/)
  expect((await leftRows(world)).map(({ detail }) => detail)).toEqual([RELEASE])
  // Off, it leads nothing, and the user leads the task themselves.
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  await client().request('bot.switch', { on: false, ...places })
  await start(shop.id, `run ${DEPLOY}`)
  await afterTurns(world, shop.id, 2)
  expect((await leftRows(world)).map(({ detail }) => detail)).toEqual([RELEASE, DEPLOY])
  expect(await world.decisions()).toEqual([])
  expect(idOf('Saya')).toBeTruthy()
})

test('a task of its own is told of each step that could be done in another way, and of a few at once', async () => {
  const world = await withBot()
  const lines = [TO_MAIN, 'git push origin main:release', 'git push origin HEAD:main', 'git push origin HEAD:release']
  const shop = await world.led('Shop', together(...lines.map((line) => `run ${line}`)))
  await world.has('Shop', 'finished')
  expect((await askedOf(world, shop.id)).map(({ bot, aside }) => bot?.way ?? aside?.state)).toEqual([
    ...['own', 'own', 'own', 'left'],
  ])
})

test('a task of its own is told once in a turn how one step goes without the user', async () => {
  const world = await withBot()
  const hidden = 'git $(echo push) origin main'
  const shop = await world.led('Shop', together(...[TO_MAIN, TO_MAIN, hidden, hidden].map((line) => `run ${line}`)))
  await world.has('Shop', 'finished')
  const said = await wordsOf(world, shop.id)
  for (const way of ['Push only the branch of this task', 'Do the same with plain commands'])
    expect(times(said, way), way).toBe(1)
  expect(said).not.toContain('handed')
  expect((await askedOf(world, shop.id)).map(({ bot, aside }) => bot?.way ?? aside?.state)).toEqual([
    ...['own', 'left', 'plain', 'left'],
  ])
  expect(await world.log('way')).toHaveLength(2)
})

test('one that was cut off is told it again in the run that goes on, once', async () => {
  const world = await withBot()
  const { plan, led, has } = world
  plan.tasks.set('Push it', cutAfter(`run ${TO_MAIN}`))
  plan.tasks.set(GOES_ON, uses(`run ${TO_MAIN}`, `run ${TO_MAIN}`))
  const shop = await led('Shop', 'Push it')
  await has('Shop', 'finished')
  expect(times(await wordsOf(world, shop.id), 'Push only the branch of this task')).toBe(2)
  expect((await askedOf(world, shop.id)).map(({ bot, aside }) => bot?.way ?? aside?.state)).toEqual([
    ...['own', 'own', 'left'],
  ])
})

test('one that wants too much is paused by itself, and the bot works on with the others', async () => {
  const world = await withBot()
  const { led, plan, has, eventsOf, get, log, decisions } = world
  const lines = [TOKEN, RELEASE, DEPLOY, MERGE, 'eas submit', 'fly deploy', 'npm publish']
  plan.tasks.set('Go on', uses(...lines.map((line) => `run ${line}`), 'The rest.'))
  const loop = await led('Loop', 'Go on')
  await has('Loop', 'paused')
  const why = expect.stringContaining('wanted more than 5 things in ten minutes that it may not do now')
  expect(ofType(await eventsOf(loop.id), 'turn.paused')).toMatchObject([{ by: 'user', why }])
  expect(await decisions()).toEqual([])
  expect(await log('flood')).toHaveLength(1)
  // No trip wire of the bot itself: it did nothing wrong.
  expect((await get()).halted).toBeNull()
  await led('Beside', `run ${SCRIPT}`)
  await has('Beside', 'finished')
})

test('where a project says no to it, the bot and the user are asked as before', async () => {
  const world = await withBot()
  const { client, project, led, decided, plan, busy } = world
  await client().request('project.fullPermission', { project: project.id, on: false })
  const free = await busy()
  const shop = await led('Shop', `run ${RELEASE}`)
  const asked = await decided('Publish a release?', looks)
  expect(asked).toMatchObject({ chatId: shop.id, detail: RELEASE, aside: null })
  plan.answers.push([{ answer: PERMISSION.once, why: 'It is green.', changes: 'v1 is out.', back: 'There is none.' }])
  await free()
  const prepared = await decided('Publish a release?', ({ bot }) => bot?.did === 'prepared')
  expect(prepared).toMatchObject({ status: 'waiting', bot: { left: 'What is public once cannot be taken back.' } })
  expect(await listOf(world)).toEqual([])
})

test('a question of its agent is no permission: the bot answers it, else it waits for the user', async () => {
  const world = await withBot()
  const { led, plan, decided, has } = world
  plan.answers.push([{ answer: 'Blue', why: 'You like blue.' }])
  await led('First', 'ask Which colour? | Red | Blue')
  expect(await decided('Which colour?', isAnswered)).toMatchObject({ answer: 'Blue', byBot: true })
  await has('First', 'finished')
  // The bot says nothing about this one.
  await led('Second', 'ask Which size? | Small | Large')
  expect(await decided('Which size?', isLeft)).toMatchObject({ status: 'waiting', aside: null })
  expect(await listOf(world)).toEqual([])
})

test('taken back while the bot looks at something, it does not wait for the user there either', async () => {
  const world = await withBot()
  const { client, led, has, decided, busy } = world
  const command = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']
  const id = randomUUID()
  await client().request('mcp.add', { id, name: 'notes', command })
  await client().request('mcp.trust', { id, trusted: true })
  const free = await busy()
  const shop = await led('Shop', together(tool('notes__add_note', { text: 'x', script: 'DROP TABLE a' }), 'The rest.'))
  await decided('Use add_note', looks)
  await hands(world).hand(shop.workspaceId, false)
  await has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toMatch(/The rest\.$/)
  expect(await leftRows(world)).toMatchObject([
    {
      chatId: shop.id,
      why: expect.stringMatching(/^Vecdo Bot does not lead this task any more\. It changes a database/),
    },
  ])
  await free()
  expect(await world.decisions()).toEqual([])
})

test('in a project with Full access it gets nothing outside the guard that it works in', async () => {
  // By what this computer can make, as the engine itself goes by it for where the agent works (`accessOf`).
  const world = await withBot({ gate: { minimum: hasMinimumGuard } })
  const { client, project, led, has } = world
  await client().request('project.access', { id: project.id, access: 'full' })
  const command = 'echo made > report.txt'
  const shop = await led('Shop', together(`run ${DEPLOY}`, `run ${TOKEN}`, ...outsideAgain(command), 'The rest.'))
  await has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toMatch(/The rest\.$/)
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: DEPLOY, by: 'fullAccess' }])
  const left = await leftRows(world)
  expect(left.map(({ detail }) => detail)).toEqual([TOKEN, command])
  // On a Mac that is the minimum guard. Elsewhere the data guard, and no guard is there for what that one blocks.
  expect(left.at(-1)?.why).toContain(hasMinimumGuard() ? 'works in the minimum guard already' : 'has no minimum guard')
  expect(existsSync(join(await folderOf(world, shop.workspaceId), 'report.txt'))).toBe(false)
  expect(ofType(await world.eventsOf(shop.id), 'notice')).toMatchObject([
    { text: expect.stringContaining('its agent tries it there first: echo made') },
    {
      steps: [
        { detail: TOKEN, by: 'secret' },
        { detail: command, by: 'terminal' },
      ],
    },
  ])
})

test('what the user handed over to the bot for good counts first, and is checked every time', async () => {
  const world = await setup({ on: true, answers: true })
  const { client, clock, task, led, start, has, tell, get, plan, checks, decided } = world
  const STAGING = 'fly deploy --app shop-staging'
  await tell('Deploy the shop to staging when it is done.', 'Yes.')
  const mine = await task('Mine')
  // Allowed three times on two days, by the user themselves in a task of theirs.
  for (const [day, much] of [
    [0, 2],
    [1, 1],
  ] as const) {
    clock.ahead += day * DAY
    await start(mine.id, together(...Array.from({ length: much }, () => `run ${STAGING}`)))
    for (let n = 0; n < much; n++) {
      const { id } = await decided('Deploy?', ({ status }) => status === 'waiting')
      await client().request('decision.answer', { id, answer: PERMISSION.once })
      await vi.waitFor(
        async () => expect((await world.decisions()).some((one) => one.id === id)).toBe(false),
        PATIENTLY,
      )
    }
    await has('Mine', 'finished')
  }
  const offered = await vi.waitFor(async () => {
    const found = (await get()).learned?.rules.find(({ rule }) => rule === STAGING)
    if (!found) throw new Error('Not offered yet')
    return found
  }, PATIENTLY)
  const { id, projectId, category, title, rule, covers } = offered
  await client().request('bot.handOver', { id, projectId, category, title, rule, covers })
  await client().request('settings.set', { fullPermission: true })

  plan.checks.push(says('yes', 'They handed it over.'))
  const shop = await led('Shop', `run ${STAGING}`)
  await has('Shop', 'finished')
  expect(checks()).toHaveLength(1)
  expect(times(await wordsOf(world, shop.id), RAN)).toBe(1)
  expect(await leftRows(world)).toEqual([])
  // Without a clear yes of the check it is the user's, and does not wait for them.
  plan.checks.push(says('unsure', 'Why now?'))
  const again = await led('Again', `run ${STAGING}`)
  await has('Again', 'finished')
  expect(await leftRows(world)).toMatchObject([
    { chatId: again.id, detail: STAGING, why: expect.stringContaining('Why now?') },
  ])
  await settled()
  expect(await world.decisions()).toEqual([])
})
