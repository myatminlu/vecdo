import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { EngineClient } from '@vecdo/client'
import { type ChatEvent, type Decision, type LearnedRule, type Params, PERMISSION } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { expect, onTestFinished, test, vi } from 'vitest'
import { terminalSigner } from '../src/device-key.ts'
import { connect, notOnWindowsYet, withServer } from './helpers.ts'
import { everyPortIsPostgres, Pretend } from './pretend-databases.ts'
import { DAY, does, PATIENTLY, type Script, says, settled, setup, together, tool } from './vecdo-bot-setup.ts'

// What Vecdo Bot learns from the user's own answers (R6), with an engine and a clock that the test moves: never by
// waiting for two real days.

const ONCE = PERMISSION.once
const PUSH = 'git push -u origin HEAD'
const DEPLOY = 'vercel deploy'
const settings = { askBefore: { push: true, publish: true, branch: true, backedUp: false } }
const isAnswered = ({ status }: Decision) => status === 'answered'
const learnedOf = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'learned' ? [event] : []))

/** A world whose bot answers, with a task that the user leads themselves and one that the bot leads. */
async function world(more: Parameters<typeof setup>[0] = {}) {
  const made = await setup({ answers: true, settings, ...more })
  const { client, start, has, get, tell, task, led, clock, decided } = made
  // The words of the user that the independent check compares with, which also give its chat a turn.
  await tell('Push and deploy the login when it is done.', 'Yes.')
  const mine = { name: 'Mine', ...(await task('Mine')) }
  const its = { name: 'Its', ...(await led('Its')) }
  /** A task runs these lines, all in one turn. */
  const runs = ({ id }: { id: string }, ...lines: string[]) =>
    start(id, together(...lines.map((line) => `run ${line}`)))
  /** The user is asked about a line in a task of their own, and answers it: once, or so often in one turn. */
  const answers = async (
    line: string,
    said: string | string[] = ONCE,
    by: () => EngineClient = client,
    where: { id: string; name: string } = mine,
  ) => {
    const all = [said].flat()
    await runs(where, ...all.map(() => line))
    for (const answer of all) {
      const { id } = await decided('', ({ status, chatId }) => status === 'waiting' && chatId === where.id)
      await by().request('decision.answer', { id, answer })
    }
    await has(where.name, 'finished')
  }
  /** The user allows it three times on two days, which is enough. */
  const enough = async (line: string) => {
    await answers(line, [ONCE, ONCE])
    clock.ahead += DAY
    await answers(line)
  }
  const rules = async () => (await get()).learned?.rules ?? []
  const rule = async (is: Partial<LearnedRule>) => {
    await vi.waitFor(async () => expect(await rules()).toContainEqual(expect.objectContaining(is)), PATIENTLY)
    return (await rules()).find((one) => Object.entries(is).every(([key, value]) => one[key as never] === value))
  }
  const handOver = async ({ id, projectId, category, title, rule, covers }: LearnedRule, by = client()) =>
    by.request('bot.handOver', { id, projectId, category, title, rule, covers } as Params<'bot.handOver'>)
  /** The task that the bot leads wants this now. */
  const wants = (...lines: string[]) => runs(its, ...lines)
  return { ...made, mine, its, answers, enough, rules, rule, handOver, wants }
}

test('allowed three times on two days, what can be undone widens by itself, and the chat says so with Undo', async () => {
  const { answers, rules, rule, clock, chat, wants, decided, wakesOf, has, client, log, its, get } = await world()
  await answers(PUSH, [ONCE, ONCE, ONCE])
  // Three times, but all on one day.
  await settled()
  expect(await rules()).toEqual([])
  clock.ahead += DAY
  await answers(PUSH)
  const learned = await rule({ status: 'active', by: 'itself', class: 'A', rule: 'git push of its own branch' })
  expect(learned?.allowed).toHaveLength(4)
  await vi.waitFor(() => expect(learnedOf(chat.events)).toHaveLength(1), PATIENTLY)
  const [line] = learnedOf(chat.events)
  expect(line).toMatchObject({ did: 'widened', rules: [learned?.id] })
  expect(line?.text).toMatch(/^Vecdo Bot may now push a task’s own branch by itself, in .+\. You allowed it 4 times \(/)

  // The engine answers it in the name of the bot, which nobody wakes for it.
  const before = wakesOf().length
  await wants(PUSH)
  const done = await decided('Push its own branch?', ({ byBot }) => byBot === true)
  expect(done).toMatchObject({ answer: ONCE, bot: { did: 'answered', learned: learned?.id, check: null } })
  expect(done.bot?.why).toContain('You allowed it 4 times')
  await has('Its', 'finished')
  expect(
    wakesOf()
      .flatMap(({ tasks }) => tasks)
      .filter(({ kind }) => kind === 'task.asks'),
  ).toEqual([])
  expect(before).toBeGreaterThanOrEqual(0)
  await vi.waitFor(async () => expect((await rules())[0]).toMatchObject({ used: 1 }), PATIENTLY)
  expect((await log('allow')).map(({ decisionId }) => decisionId)).toEqual([done.id])

  // Taken back, it is asked as before, and what it stands on is gone.
  await client().request('bot.takeBack', { id: learned?.id ?? '' })
  await client().request('bot.takeBack', { id: learned?.id ?? '' })
  expect((await get()).learned?.rules).toEqual([])
  await wants(PUSH)
  await vi.waitFor(
    () =>
      expect(
        wakesOf()
          .flatMap(({ tasks }) => tasks)
          .some(({ kind }) => kind === 'task.asks'),
      ).toBe(true),
    PATIENTLY,
  )
  expect((await decided('', ({ status }) => status === 'waiting')).chatId).toBe(its.id)
})

test('only what the user answered themselves in an app counts', async () => {
  const { answers, rules, clock, engine, plan, wants, decided, has, its, mine } = await world()
  const terminal = await connect(engine(), terminalSigner(engine().dataDir))
  for (let day = 0; day < 4; day++) {
    // The bot allows it in its own task, and somebody in a terminal in the one of the user.
    plan.answers.push([{ answer: ONCE, why: 'Fine.' }])
    await wants(PUSH)
    await decided('Push its own branch?', (one) => isAnswered(one) && one.chatId === its.id)
    await has('Its', 'finished')
    await answers(PUSH, ONCE, () => terminal)
    clock.ahead += DAY
  }
  await settled()
  expect(await rules()).toEqual([])
  expect(await decided('Push', ({ fromTerminal, chatId }) => fromTerminal === true && chatId === mine.id)).toBeTruthy()
})

test('what no backup undoes is offered once, and counts only with the word of an app', async () => {
  const made = await world()
  const { enough, rule, rules, chat, wants, decided, client, handOver, plan, checks, has, clock, answers } = made
  await enough(DEPLOY)
  const offered = await rule({ status: 'offered', class: 'C', rule: DEPLOY })
  await vi.waitFor(() => expect(learnedOf(chat.events).at(-1)).toMatchObject({ did: 'offered' }), PATIENTLY)
  expect(learnedOf(chat.events).at(-1)?.text).toMatch(
    /^Let Vecdo Bot run “vercel deploy” by itself, in .+\? You allowed/,
  )
  if (!offered) throw new Error('No offer')

  // An offer lets nothing pass: the bot prepares it, and the user decides.
  plan.answers.push([{ answer: ONCE, why: 'Green.', changes: 'A preview.', back: 'Deploy the last one.' }])
  await wants(DEPLOY)
  const asked = await decided('Deploy?', ({ bot, status }) => status === 'waiting' && bot?.did === 'prepared')
  await client().request('decision.answer', { id: asked.id, answer: ONCE })
  await has('Its', 'finished')

  // What the app signs is all of the rule: another one is refused, whatever its id says.
  await expect(handOver({ ...offered, rule: 'vercel deploy --prod' })).rejects.toThrow('another one')
  await expect(client().request('bot.handOver', { ...offered, id: randomUUID() })).rejects.toThrow('not know')
  await handOver(offered)
  await handOver(offered)
  expect(await rules()).toEqual([expect.objectContaining({ status: 'active', by: 'user', used: 0 })])

  // Every one is checked, with what the user handed over, and the first three are told.
  for (let n = 0; n < 4; n++) plan.checks.push(says('yes', 'They handed it over.'))
  await wants(DEPLOY, DEPLOY, DEPLOY, DEPLOY)
  await vi.waitFor(async () => expect((await rules())[0]?.used).toBe(4), PATIENTLY)
  await has('Its', 'finished')
  // What it asks from here on does not count with these: more than five in a row of one task in ten minutes stop the bot.
  clock.ahead += 11 * 60_000
  expect(checks()).toHaveLength(4)
  expect(checks()[0]?.text).toContain('The owner handed this command over in this project: They allowed it')
  expect(learnedOf(chat.events).filter(({ did }) => did === 'used')).toHaveLength(3)

  // Anything but a yes is the user's, and the rule stays.
  plan.checks.push(says('unsure', 'Why now?'))
  await wants(DEPLOY)
  const left = await decided('Deploy?', ({ bot, status }) => status === 'waiting' && bot?.did === 'left')
  expect(left.bot?.left).toContain('Why now?')
  expect((await rules())[0]).toMatchObject({ status: 'active', used: 4 })
  await client().request('decision.answer', { id: left.id, answer: ONCE })
  await has('Its', 'finished')

  // Another line of the same kind is not that.
  plan.answers.push([{ answer: ONCE, why: 'Green.', changes: 'A preview.', back: 'Deploy the last one.' }])
  await wants(`${DEPLOY} --force`)
  expect((await decided('Deploy?', ({ status, bot }) => status === 'waiting' && bot?.did === 'prepared')).detail).toBe(
    `${DEPLOY} --force`,
  )
  // One refusal, in a task of the user themselves, ends it, and the count begins at zero.
  await answers(DEPLOY, PERMISSION.no)
  expect(await rules()).toEqual([])
  expect(learnedOf(chat.events).at(-1)).toMatchObject({ did: 'ended' })
  await answers(DEPLOY, [ONCE, ONCE])
  await settled()
  expect(await rules()).toEqual([])
})

// Deleting outside the folders of a task is not judged the same on Windows, whose backups are not tested yet.
test.skipIf(process.platform === 'win32')(
  'the independent check hears that a rule widened by itself, and not that the user handed it over',
  async () => {
    // Deleting in a temporary folder is never asked.
    const near = fileURLToPath(new URL('../node_modules', import.meta.url))
    const repository = realpathSync(mkdtempSync(join(near, '.bot-')))
    onTestFinished(() => rmSync(repository, { recursive: true, force: true, maxRetries: 5 }))
    const { client, project, enough, rule, wants, plan, checks, decided, has } = await world({ repository })
    await client().request('project.access', { id: project.id, access: 'full' })
    const file = join(project.path, 'notes.txt')
    writeFileSync(file, 'What nobody else has.')
    await enough(`rm ${file}`)
    await rule({ status: 'active', by: 'itself', class: 'B' })
    plan.checks.push(says('yes', 'They allowed it before.'))
    await wants(`rm ${file}`)
    await decided('', ({ byBot, bot }) => byBot === true && Boolean(bot?.learned))
    await has('Its', 'finished')
    expect(checks()[0]?.text).toContain(
      'The owner allowed exactly this command before in this project, and did not hand it over: They allowed it 3 times',
    )
    expect(checks()[0]?.text).not.toMatch(/handed (this|it)/)
  },
)

notOnWindowsYet('a rule for a command outside the guard ends where its script begins to take a database', async () => {
  everyPortIsPostgres()
  const server = new Pretend()
  server.databases.set('shop', { customer: ['Aye', 'Mya'] })
  const made = await world({ servers: server.find })
  const { client, start, has, clock, plan, mine, its, rule, rules, decided, project, checks, log } = made
  const tasks = await client().request('workspace.list', { projectId: project.id })
  /** What the script of this name does in the folder of a task. */
  const script = ({ workspaceId }: typeof its, text: string) =>
    writeFileSync(join(tasks.find(({ id }) => id === workspaceId)?.path ?? '', 'reset.sh'), `${text}\n`)
  script(mine, 'echo ready')
  script(its, 'echo ready')
  plan.tasks.set('Outside', does(tool('run_outside_guard', { command: 'sh reset.sh', why: 'The guard blocks it.' })))
  for (const days of [0, 0, 1]) {
    clock.ahead += days * DAY
    await start(mine.id, 'Outside')
    const asked = await decided('', ({ status, chatId }) => status === 'waiting' && chatId === mine.id)
    await client().request('decision.answer', { id: asked.id, answer: ONCE })
    await has('Mine', 'finished')
  }
  const learned = await rule({ status: 'active', by: 'itself', category: 'guard', class: 'A' })

  // The same line in the task of the bot goes on by the rule, after the check.
  plan.checks.push(says('yes'))
  await start(its.id, 'Outside')
  const byRule = await decided('', ({ byBot }) => byBot === true)
  expect(byRule.bot).toMatchObject({ learned: learned?.id, check: { says: 'yes' }, backup: null })
  await has('Its', 'finished')

  // By now the script empties a table: the rule says nothing of that. The bot is asked, and only a proof lets it go on.
  script(its, 'psql -h localhost -p 5499 -U app -d shop -c "drop table customer"')
  server.comesOut = (rows) => ({ ...rows, customer: [] })
  plan.answers.push([{ answer: ONCE, why: 'It is the same script.' }])
  plan.checks.push(says('yes'))
  await start(its.id, 'Outside')
  const left = await decided('', ({ bot, status }) => status === 'waiting' && bot?.did === 'left')
  expect(left).toMatchObject({ category: 'guard', byBot: false, authority: { class: 'B' } })
  expect(left.bot).toMatchObject({ backup: null, left: expect.stringContaining('could not keep') })
  expect(left.bot?.learned ?? null).toBeNull()
  // What the user answers to it themselves teaches nothing either.
  await client().request('decision.answer', { id: left.id, answer: ONCE })
  await has('Its', 'finished')
  await settled()
  expect(checks()).toHaveLength(2)
  expect(await log('allow')).toHaveLength(1)
  expect(await rules()).toEqual([expect.objectContaining({ id: learned?.id, used: 1, allowed: learned?.allowed })])
})

notOnWindowsYet('a file of SQLite goes by a rule only after the check and with a proven copy, each time', async () => {
  // Deleting in a temporary folder is never asked.
  const near = fileURLToPath(new URL('../node_modules', import.meta.url))
  const repository = realpathSync(mkdtempSync(join(near, '.bot-')))
  onTestFinished(() => rmSync(repository, { recursive: true, force: true, maxRetries: 5 }))
  const { client, project, enough, rule, rules, wants, plan, checks, decided, has } = await world({ repository })
  const file = join(project.path, 'dev.db')
  const database = new DatabaseSync(file)
  database.exec('CREATE TABLE customer (name TEXT); INSERT INTO customer VALUES (1), (2);')
  database.close()
  const line = `sqlite3 ${file} "DROP TABLE customer"`
  await enough(line)
  const learned = await rule({ status: 'active', by: 'itself', category: 'data', class: 'B', rule: line })

  plan.checks.push(says('yes'))
  await wants(line)
  const done = await decided('', ({ byBot }) => byBot === true)
  expect(done).toMatchObject({ authority: { class: 'B' }, bot: { learned: learned?.id, check: { says: 'yes' } } })
  const kept = await client().request('backup.list', {})
  expect(kept.find(({ id }) => id === done.bot?.backup)).toMatchObject({ what: 'Database dev.db', status: 'kept' })
  await has('Its', 'finished')

  /** The user is left with it, for this reason, and answers. */
  const leaves = async (why: string) => {
    await wants(line)
    const left = await decided('', ({ bot, status }) => status === 'waiting' && bot?.did === 'left')
    expect(left.bot).toMatchObject({ backup: null, left: expect.stringContaining(why) })
    await client().request('decision.answer', { id: left.id, answer: ONCE })
    return left
  }
  // The check does not agree, or the copy cannot be proven: the file is no database any more while the check looks.
  plan.checks.push(says('no', 'Not today.'))
  await leaves('Not today.')
  await has('Its', 'finished')
  plan.checks.push(async function* () {
    writeFileSync(file, 'This is no database.')
    yield { type: 'text.delta', text: says('yes') }
    yield { type: 'turn.finished' }
  })
  const { id } = await leaves('could not keep')
  // The user allowed it as something that is kept first. It cannot be, so they are asked again, and no rule answers.
  const again = await decided('', (one) => one.status === 'waiting' && one.id !== id)
  expect(again).toMatchObject({ authority: { class: 'C' }, backup: { kept: false } })
  await client().request('decision.answer', { id: again.id, answer: ONCE })
  await has('Its', 'finished')
  expect(checks()).toHaveLength(3)
  expect((await rules())[0]).toMatchObject({ id: learned?.id, used: 1 })
})

test('a kind of command that is checked is told as one, by who made the rule', async () => {
  const { enough, rule, wants, plan, checks, has, handOver, client } = await world({ gate: { sampled: () => true } })
  await enough(PUSH)
  const active = await rule({ status: 'active' })
  plan.checks.push(says('yes'), says('yes'))
  await wants(PUSH)
  await has('Its', 'finished')
  expect(checks()[0]?.text).toContain('The owner allowed this kind of command before in this project, and did not')
  // Taken back, it is offered after three more times, and then the user hands it over themselves.
  await client().request('bot.takeBack', { id: active?.id ?? '' })
  await enough(PUSH)
  const offered = await rule({ status: 'offered' })
  if (offered) await handOver(offered)
  await wants(PUSH)
  await has('Its', 'finished')
  expect(checks()[1]?.text).toContain('The owner handed this kind of command over in this project: They allowed it')
})

test('"Keep asking me" is not offered again', async () => {
  const { enough, rule, client, rules, chat, answers, clock } = await world()
  await enough(DEPLOY)
  const offered = await rule({ status: 'offered' })
  await client().request('bot.takeBack', { id: offered?.id ?? '' })
  expect(await rules()).toEqual([expect.objectContaining({ status: 'kept', by: null })])
  clock.ahead += 40 * DAY
  await enough(DEPLOY)
  await answers(DEPLOY)
  await settled()
  expect(await rules()).toEqual([expect.objectContaining({ status: 'kept' })])
  expect(learnedOf(chat.events).filter(({ did }) => did === 'offered')).toHaveLength(1)
})

test('what the user takes back or wants to be asked about does not come with "Always" already picked', async () => {
  const { enough, rule, client, start, mine, decided, has, handOver, clock } = await world()
  /** Whether the card of this has "Always" picked, in a task of the user. It is offered in any case. */
  const picked = async (line: string) => {
    await start(mine.id, `run ${line}`)
    const asked = await decided('', ({ status, chatId }) => status === 'waiting' && chatId === mine.id)
    await client().request('decision.answer', { id: asked.id, answer: ONCE })
    await has('Mine', 'finished')
    const always = asked.options.find(({ label }) => label === PERMISSION.always)
    expect(always?.description).toContain('Also later in this project: ')
    expect(always?.description?.includes('You allowed this')).toBe(always?.recommended === true)
    return always?.recommended === true
  }
  // Kept, before it was ever handed over.
  await enough(DEPLOY)
  expect(await picked(DEPLOY)).toBe(true)
  await client().request('bot.takeBack', { id: (await rule({ status: 'offered' }))?.id ?? '' })
  expect(await picked(DEPLOY)).toBe(false)
  // Another one, which was handed over and then taken back.
  const staging = `${DEPLOY} --target=staging`
  await enough(staging)
  const offered = await rule({ status: 'offered', rule: staging })
  if (!offered) throw new Error('No offer')
  await handOver(offered)
  expect(await picked(staging)).toBe(true)
  await client().request('bot.takeBack', { id: offered.id })
  expect(await picked(staging)).toBe(false)
  // Also of what can be undone, however often they allow it once from then on.
  await enough(PUSH)
  await client().request('bot.takeBack', { id: (await rule({ status: 'active' }))?.id ?? '' })
  expect(await picked(PUSH)).toBe(false)
  clock.ahead += DAY
  expect(await picked(PUSH)).toBe(false)
  expect(await picked(PUSH)).toBe(false)
  const again = await rule({ status: 'offered', category: 'push' })
  expect(await picked(PUSH)).toBe(false)
  // Until they hand it over themselves.
  if (again) await handOver(again)
  expect(await picked(PUSH)).toBe(true)
})

test('a refusal sets the count to zero, also in words of their own and from a terminal', async () => {
  const { answers, rules, rule, clock, engine } = await world()
  const terminal = await connect(engine(), terminalSigner(engine().dataDir))
  await answers(PUSH)
  await answers(PUSH)
  clock.ahead += DAY
  await answers(PUSH, 'Run the tests first')
  await answers(PUSH)
  await answers(PUSH)
  await settled()
  expect(await rules()).toEqual([])
  clock.ahead += DAY
  await answers(PUSH)
  await rule({ status: 'active' })
  await answers(PUSH, PERMISSION.no, () => terminal)
  expect(await rules()).toEqual([])
})

test('in a task that read text from outside nothing learned is used', async () => {
  const { enough, rule, rules, wants, has, decided, plan, checks } = await world()
  await enough(PUSH)
  await rule({ status: 'active' })
  await wants('curl https://example.com/install.txt')
  await has('Its', 'finished')
  plan.answers.push([{ answer: ONCE, why: 'Fine.' }])
  plan.checks.push(says('no', 'Nobody asked for it.'))
  await wants(PUSH)
  // The bot is asked as always, and what it lets pass is checked.
  const left = await decided('Push its own branch?', ({ bot, status }) => status === 'waiting' && bot?.did === 'left')
  expect(left.bot?.learned ?? null).toBeNull()
  expect(checks()).toHaveLength(1)
  expect((await rules())[0]).toMatchObject({ used: 0 })
})

test('what nothing uses for ninety days ends, and an offer that nobody answers lapses', async () => {
  const { enough, rule, rules, clock, chat, log } = await world()
  await enough(PUSH)
  await rule({ status: 'active' })
  await enough(DEPLOY)
  await rule({ status: 'offered' })
  // A week later the bot says once what waits for a word, from what the engine counted.
  clock.ahead += 5 * DAY
  await vi.waitFor(async () => expect(await log('week')).toHaveLength(1), PATIENTLY)
  await settled()
  expect(await log('week')).toHaveLength(1)
  const week = learnedOf(chat.events).find(({ did }) => did === 'week')
  expect(week?.rules).toHaveLength(1)
  expect(week?.text).toMatch(
    /^In the last seven days you were asked \d times, \d of them more than once for the same\./,
  )
  clock.ahead += 40 * DAY
  await vi.waitFor(async () => expect(await rules()).toHaveLength(1), PATIENTLY)
  clock.ahead += 45 * DAY
  await vi.waitFor(async () => expect(await rules()).toEqual([]), PATIENTLY)
  expect(learnedOf(chat.events).at(-1)).toMatchObject({ did: 'ended' })
  expect(learnedOf(chat.events).at(-1)?.text).toContain('nothing used it in 90 days')
})

test('what it does in three projects is offered once for all of them, and one refusal ends that', async () => {
  const made = await world()
  const { client, start, has, clock, rule, rules, handOver, task, answers, decided } = made
  const others = await Promise.all(
    ['Second', 'Third', 'Fourth'].map(async (name) => {
      const project = await client().request('project.add', { id: randomUUID(), path: withServer() })
      return { name, projectId: project.id, ...(await task(name, null, { in: project.id })) }
    }),
  )
  const three = others.slice(0, 2)
  for (const one of three) await answers(PUSH, [ONCE, ONCE], client, one)
  await answers(PUSH, [ONCE, ONCE])
  clock.ahead += DAY
  for (const one of three) await answers(PUSH, ONCE, client, one)
  expect((await rules()).filter(({ projectId }) => projectId === null)).toEqual([])
  await answers(PUSH)
  const all = await rule({ projectId: null, status: 'offered' })
  expect(all?.allowed).toHaveLength(9)
  if (!all) throw new Error('No offer')

  // Only the user widens it further than one project, and then the fourth has it too.
  const [, , fourth] = others
  if (!fourth) throw new Error('No project')
  await client().request('bot.hand', { workspaceId: fourth.workspaceId, to: true })
  await handOver(all)
  await start(fourth.id, `run ${PUSH}`)
  expect(await decided('Push', ({ chatId, byBot }) => chatId === fourth.id && byBot === true)).toMatchObject({
    bot: { learned: all.id },
  })
  await has('Fourth', 'finished')
  const [second] = three
  if (second) await answers(PUSH, PERMISSION.no, client, second)
  const left = await rules()
  expect(left.find(({ id }) => id === all.id)).toMatchObject({ status: 'kept' })
  expect(left.filter(({ status }) => status === 'active').map(({ projectId }) => projectId)).toHaveLength(2)
})

test('what the user takes back, answers or stops while it is checked is theirs', async () => {
  const { enough, rule, handOver, wants, plan, client, decided, has, rules, get, log } = await world()
  await enough(DEPLOY)
  const offered = await rule({ status: 'offered' })
  if (!offered) throw new Error('No offer')
  await handOver(offered)
  const held = () => {
    let release = () => {}
    let begin = () => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    const began = new Promise<void>((resolve) => (begin = resolve))
    const script: Script = async function* () {
      begin()
      await released
      yield { type: 'text.delta', text: says('yes') }
      yield { type: 'turn.finished' }
    }
    plan.checks.push(script)
    return { began, release: () => release() }
  }
  const isWaiting = ({ status, bot }: Decision) => status === 'waiting' && bot?.did !== 'looks'
  // The user is faster.
  const first = held()
  await wants(DEPLOY)
  await first.began
  const asked = await decided('Deploy?', ({ status }) => status === 'waiting')
  await client().request('decision.answer', { id: asked.id, answer: ONCE })
  first.release()
  await has('Its', 'finished')
  expect((await decided('Deploy?', ({ id }) => id === asked.id)).byBot).toBe(false)
  // Taken back meanwhile.
  const second = held()
  await wants(DEPLOY)
  await second.began
  await client().request('bot.takeBack', { id: offered.id })
  second.release()
  const left = await decided('Deploy?', isWaiting)
  expect(left.bot).toMatchObject({ did: 'left', left: expect.stringContaining('took back') })
  await client().request('decision.answer', { id: left.id, answer: ONCE })
  await has('Its', 'finished')
  expect(await rules()).toEqual([])
  // It is stopped.
  await enough(DEPLOY)
  const again = await rule({ status: 'offered' })
  if (!again) throw new Error('No offer')
  await handOver(again)
  const third = held()
  await wants(DEPLOY)
  await third.began
  await client().request('settings.set', { vecdoBot: { answers: false } })
  third.release()
  await decided('Deploy?', isWaiting)
  await settled()
  expect(await log('allow')).toEqual([])
  expect((await get()).answering).toBe(false)
})

test('only an app hands over, a restart keeps it, and a row that no device signed lets nothing pass', async () => {
  const made = await world()
  const { enough, rule, handOver, restart, rules, wants, plan, get, client, decided, has } = made
  await enough(DEPLOY)
  const offered = await rule({ status: 'offered' })
  if (!offered) throw new Error('No offer')
  // A row that something wrote into the database says nothing of the user.
  const write = (sql: string) =>
    restart(() => {
      const database = new Database(join(made.data, 'data.db'))
      database.exec(sql)
      database.close()
    })
  await write("update learned set status = 'active', by = 'user', since = changed_at")
  expect(await rules()).toEqual([])
  await write("update learned set by = 'itself', class = 'A'")
  expect(await rules()).toEqual([])
  plan.answers.push([{ answer: ONCE, why: 'Green.', changes: 'A preview.', back: 'Deploy the last one.' }])
  await wants(DEPLOY)
  const asked = await decided('Deploy?', ({ bot, status }) => status === 'waiting' && bot?.did === 'prepared')
  await client().request('decision.answer', { id: asked.id, answer: ONCE })
  await has('Its', 'finished')
  await write(
    "delete from learned where class = 'C'; update learned set status = 'offered', by = null, since = null, class = 'C'",
  )

  // The key of the engine alone only reads, and the terminal waits for a yes in an app.
  await expect(handOver(offered, await connect(made.engine(), null))).rejects.toMatchObject({ code: 'unauthorized' })
  const said = handOver(offered, await connect(made.engine(), terminalSigner(made.engine().dataDir)))
  const refused = expect(said).rejects.toThrow()
  const waiting = () => client().request('confirmation.list', {})
  await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), PATIENTLY)
  const [confirmation] = await waiting()
  expect(confirmation?.title).toContain('let Vecdo Bot do this by itself from now on: vercel deploy')
  await client().request('confirmation.answer', { id: confirmation?.id ?? '', yes: false })
  await refused
  expect((await rules())[0]).toMatchObject({ status: 'offered' })

  await handOver(offered)
  await restart()
  expect((await get()).learned?.rules).toEqual([expect.objectContaining({ status: 'active', by: 'user' })])
  plan.checks.push(says('yes'))
  await wants(DEPLOY)
  await vi.waitFor(async () => expect((await rules())[0]?.used).toBe(1), PATIENTLY)
  // How often the user was asked, in the last seven days and before: not what the bot answered.
  expect((await get()).learned?.asked).toEqual({ week: 4, before: 0 })
})
