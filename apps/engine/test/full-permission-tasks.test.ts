import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Change, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Backups } from '../src/backups.ts'
import { terminalSigner } from '../src/device-key.ts'
import {
  askedOf,
  DEPLOY,
  free,
  logOf,
  MERGE,
  ofType,
  RELEASE,
  SCRIPT,
  TO_MAIN,
  TOKEN,
} from './full-permission-setup.ts'
import { connect, notOnWindowsYet, writeDatabase } from './helpers.ts'
import { lastingFolder } from './kept-setup.ts'
import { answers } from './merges-setup.ts'
import {
  afterTurns,
  another,
  aside,
  cutAfter,
  cutOff,
  GOES_ON,
  gate,
  LEFT_OUT,
  leftOutOf,
  leftRows,
  listOf,
  PATIENTLY,
  RAN,
  type Script,
  SET_ASIDE,
  says,
  settled,
  setup,
  stateOf,
  times,
  together,
  tool,
  unasked,
  uses,
  wordsOf,
} from './vecdo-bot-setup.ts'

// Full permission in the tasks that the user leads, as the owner decided on 2026-12-25: nothing that an agent does waits
// for them. What each kind of it becomes stands in full-permission.test.ts, what goes outside the data guard in
// full-permission-outside.test.ts, and how it is in the tasks of Vecdo Bot in full-permission-bot.test.ts.

test('nothing that a task does waits: it goes on until it is done, and the log has all of it', async () => {
  // Also what the user wants to be asked about without it: a script that Vecdo cannot read, and the own branch.
  const askBefore = { push: true, publish: true, branch: true, backedUp: false, unread: true }
  const world = await free({ settings: { askBefore } })
  const lines = [SCRIPT, 'git push -u origin HEAD', 'gh pr create --fill', 'gh issue comment 3 --body Done', 'ls']
  const shop = await world.task('Shop', together(...lines.map((line) => `run ${line}`), 'The rest.'))
  await world.has('Shop', 'finished')
  const said = await wordsOf(world, shop.id)
  expect(times(said, RAN)).toBe(lines.length)
  expect(said).toMatch(/The rest\.$/)
  expect(await askedOf(world, shop.id)).toEqual([])
  // Each is a row of the log, but `ls`, of which nobody would have been asked.
  const log = await logOf(world, shop.id)
  const { project } = world
  const whose = { projectId: project.id, workspaceId: shop.workspaceId, chatId: shop.id, accountId: world.idOf('Saya') }
  const every = { ...whose, by: 'fullPermission', folder: null, backupId: null }
  expect(log).toMatchObject([
    { ...every, detail: SCRIPT, unread: true },
    { ...every, detail: lines[1], category: 'push', title: 'Push its own branch?' },
    { ...every, detail: lines[2], title: 'Open a pull request?' },
    { ...every, detail: lines[3], title: 'Change something on GitHub?' },
  ])
  expect(log.map(({ unread }) => unread)).toEqual([true, undefined, undefined, undefined])
  // The chat says the same of each, for one line at the end of the turn, and nothing else of it.
  const events = await world.eventsOf(shop.id)
  expect(ofType(events, 'passed').map(({ id, title, detail, by }) => ({ id, title, detail, by }))).toEqual(
    log.map(({ id, title, detail, by }) => ({ id, title, detail, by })),
  )
  expect([...ofType(events, 'unread.ran'), ...ofType(events, 'notice')]).toEqual([])
})

test.each([null, false])('while it is %s, a task asks as before, and the log has what nobody was asked', async (on) => {
  const world = await setup({ on: false, settings: { fullPermission: on } })
  const shop = await world.task('Shop', together(`run ${SCRIPT}`, `run ${RELEASE}`))
  const [asked] = await world.asked()
  expect(asked).toMatchObject({ title: 'Publish a release?', detail: RELEASE, status: 'waiting', byVecdo: false })
  await world.answer()
  await world.has('Shop', 'finished')
  expect(times(await wordsOf(world, shop.id), RAN)).toBe(2)
  const events = await world.eventsOf(shop.id)
  expect(ofType(events, 'unread.ran')).toMatchObject([{ command: SCRIPT, guarded: true }])
  expect(ofType(events, 'passed')).toEqual([])
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: SCRIPT, by: 'guard', unread: true }])
  expect(await listOf(world)).toEqual([])
})

test('what a project says itself counts there, on or off, until it is as in the settings again', async () => {
  const world = await free()
  const { client, project, task, asked, answer } = world
  const other = await another(world)
  const say = async (on: boolean | null) =>
    (await client().request('project.fullPermission', { project: project.id, on })).fullPermission
  expect(await say(false)).toBe(false)
  const shop = await task('Shop', `run ${RELEASE}`)
  expect(await asked()).toMatchObject([{ chatId: shop.id, detail: RELEASE }])
  await answer(PERMISSION.no)
  // The others are as in the settings.
  const beside = await task('Beside', `run ${RELEASE}`, { in: other.id })
  await world.has('Beside', 'finished')
  expect(await askedOf(world, beside.id)).toMatchObject([{ status: 'answered', aside: { state: 'left' } }])

  // And the other way round: off for all, and on here alone.
  await client().request('settings.set', { fullPermission: false })
  expect(await say(true)).toBe(true)
  await world.start(shop.id, `run ${DEPLOY}`)
  await afterTurns(world, shop.id, 2)
  expect((await askedOf(world, shop.id)).at(-1)).toMatchObject({ detail: DEPLOY, aside: { state: 'left' } })
  await world.start(beside.id, `run ${DEPLOY}`)
  expect(await asked()).toMatchObject([{ chatId: beside.id, detail: DEPLOY }])
  await answer(PERMISSION.no)

  expect(await say(null)).toBeNull()
  await world.start(shop.id, `run ${MERGE}`)
  expect(await asked()).toMatchObject([{ chatId: shop.id, detail: MERGE }])
})

test('This computer asks as before, until the user turns it on there by its own word', async () => {
  const world = await free()
  const { client, task, asked, answer } = world
  const computer = await client().request('project.computer', { id: randomUUID() })
  expect(computer.fullPermission).toBeNull()
  const disk = await task('Disk', `run ${SCRIPT}`, { in: computer.id })
  // Asked there every time, as the owner decided before.
  expect(await asked()).toMatchObject([{ chatId: disk.id, detail: SCRIPT }])
  await answer()
  await world.has('Disk', 'finished')
  expect(ofType(await world.eventsOf(disk.id), 'passed')).toEqual([])
  await client().request('project.fullPermission', { project: computer.id, on: true })
  await world.start(disk.id, together(`run ${SCRIPT}`, `run ${RELEASE}`, 'The rest.'))
  expect(await afterTurns(world, disk.id, 2)).toMatch(/The rest\.$/)
  expect(await logOf(world, disk.id)).toMatchObject([{ detail: SCRIPT, by: 'fullPermission', unread: true }])
  expect((await leftOutOf(world)).map(({ detail }) => detail)).toEqual([RELEASE])
})

test('what only the user decides is left out with why, and the task does the rest', async () => {
  const world = await free()
  const whys = {
    [RELEASE]: 'What is public once cannot be taken back.',
    [DEPLOY]: 'It changes what runs elsewhere, and nothing takes that back.',
    // Without a server nobody can look at what the pull request brings in.
    [MERGE]: 'It merges into what others use. The repository has no remote on GitHub.',
    [TOKEN]: 'It shows a password, a key or a token.',
  }
  const lines = Object.keys(whys)
  const shop = await world.task('Shop', together(...lines.map((line) => `run ${line}`), 'The rest.'))
  await world.has('Shop', 'finished')
  const said = await wordsOf(world, shop.id)
  expect([times(said, RAN), times(said, LEFT_OUT), times(said, SET_ASIDE)]).toEqual([0, 4, 0])
  expect(said).toMatch(/The rest\.$/)
  // Vecdo names no bot that leads it: there is none.
  for (const words of ['Vecdo Bot', 'handed']) expect(said).not.toContain(words)

  // Nothing stands on a list, where the user would have to press something.
  expect(await listOf(world)).toEqual([])
  const left = await leftOutOf(world)
  expect(Object.fromEntries(left.map(({ detail, aside }) => [detail, aside?.why]))).toEqual(whys)
  // It is the no of Vecdo and nobody's answer, and nothing waits or was done.
  expect(await world.decisions()).toEqual([])
  const nobody = {
    status: 'answered',
    answer: PERMISSION.no,
    byVecdo: true,
    byDecider: false,
    aside: { state: 'left', times: 1 },
  }
  const asked = await askedOf(world, shop.id)
  expect(asked).toMatchObject(lines.map((detail) => ({ detail, ...nobody })))
  expect(asked.some(({ byBot, bot }) => byBot || bot)).toBe(false)
  expect(await logOf(world, shop.id)).toEqual([])
  // No client says that the task waits, also not for a moment.
  const events = await world.eventsOf(shop.id)
  expect(ofType(events, 'decision.asked').map(({ unasked }) => unasked)).toEqual([true, true, true, true])
  const answers = ofType(events, 'decision.answered')
  expect(answers.map(({ instead, byBot }) => [instead, byBot])).toEqual(lines.map(() => ['left', undefined]))
  // It teaches nothing: once it is off again, nobody is let or refused anything by it.
  await world.client().request('settings.set', { fullPermission: false })
  await world.start(shop.id, `run ${RELEASE}`)
  expect(await world.asked()).toMatchObject([{ detail: RELEASE, bot: null }])
})

test('what the policy does not know is looked for only with full permission, and is left out', async () => {
  const world = await free()
  const { client, task, has, start } = world
  const cron = "echo '* * * * * /opt/t/agent' | crontab -"
  const lines = ['stripe refunds create --charge ch_1', 'npx semantic-release', 'glab mr merge 3', cron]
  const shop = await task('Shop', together(...lines.map((line) => `run ${line}`), 'run npx eslint .', 'The rest.'))
  await has('Shop', 'finished')
  expect((await leftOutOf(world)).map(({ detail, category }) => [detail, category])).toEqual([
    [lines[0], 'spend'],
    [lines[1], 'publish'],
    [lines[2], 'push'],
    [cron, 'data'],
  ])
  expect(await logOf(world, shop.id)).toEqual([])
  // Without it, they are commands of the project like any other, as before.
  await client().request('settings.set', { fullPermission: false })
  await start(shop.id, together(...lines.map((line) => `run ${line}`)))
  await afterTurns(world, shop.id, 2)
  expect((await askedOf(world, shop.id)).map(({ aside }) => aside?.times)).toEqual([1, 1, 1, 1])
})

test('each step that could be done in another way is told so, and when there are too many at once it is left out', async () => {
  const world = await free()
  const lines = [TO_MAIN, 'git push origin main:release', 'git push origin HEAD:main', 'git push origin HEAD:release']
  const shop = await world.task('Shop', together(...lines.map((line) => `run ${line}`)))
  await world.has('Shop', 'finished')
  expect((await askedOf(world, shop.id)).map(({ detail, way, aside }) => [detail, way ?? aside?.state])).toEqual([
    [lines[0], 'own'],
    [lines[1], 'own'],
    [lines[2], 'own'],
    [lines[3], 'left'],
  ])
})

test('a task is told once in a turn how one step goes without the user, and then it is left out', async () => {
  const world = await free()
  const hidden = 'git $(echo push) origin main'
  const two = 'git stash clear && git branch -D old'
  const lines = [TO_MAIN, TO_MAIN, hidden, hidden, two]
  const shop = await world.task('Shop', together(...lines.map((line) => `run ${line}`)))
  await world.has('Shop', 'finished')
  const said = await wordsOf(world, shop.id)
  for (const way of [
    'Push only the branch of this task',
    'Do the same with plain commands',
    'Do each thing in a line of its own',
  ])
    expect(times(said, way), way).toBe(1)
  expect(said).not.toContain('handed')
  const asked = await askedOf(world, shop.id)
  expect(asked.map(({ detail, way, aside }) => [detail, way ?? aside?.state])).toEqual([
    [TO_MAIN, 'own'],
    [TO_MAIN, 'left'],
    [hidden, 'plain'],
    [hidden, 'left'],
    [two, 'alone'],
  ])
  const answers = ofType(await world.eventsOf(shop.id), 'decision.answered').map(({ instead }) => instead)
  expect(answers).toEqual(['way', 'left', 'way', 'left', 'way'])
  // What it was only told is not left out.
  expect((await leftOutOf(world)).map(({ detail }) => detail)).toEqual([TO_MAIN, hidden])
  // Told again in the next turn, whose agent may not remember it.
  await world.start(shop.id, `run ${TO_MAIN}`)
  await afterTurns(world, shop.id, 2)
  expect((await askedOf(world, shop.id)).at(-1)).toMatchObject({ way: 'own' })
})

test('what a run was told before it was cut off, the one that goes on in the same turn is told as well, once', async () => {
  const world = await free()
  const { plan, task, has } = world
  plan.tasks.set('Push it', cutAfter(`run ${TO_MAIN}`))
  plan.tasks.set(GOES_ON, uses(`run ${TO_MAIN}`, `run ${TO_MAIN}`))
  const shop = await task('Shop', 'Push it')
  await has('Shop', 'finished')
  expect(times(await wordsOf(world, shop.id), 'Push only the branch of this task')).toBe(2)
  expect((await askedOf(world, shop.id)).map(({ way, aside }) => way ?? aside?.state)).toEqual(['own', 'own', 'left'])
})

test('what the check refuses once the run is gone is neither asked nor told, and the next run is told it', async () => {
  const world = await free()
  const { plan, client, task, has, idOf } = world
  const [looks, goesOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const { asked, script } = cutOff(
    () => TO_MAIN,
    () => looks.promise,
  )
  const text = 'Fix the prices, and push it to main once I have seen them.'
  plan.tasks.set(text, script)
  plan.tasks.set(GOES_ON, async function* (input, stopped) {
    goesOn.resolve()
    await asked.heard
    yield* uses(`run ${TO_MAIN}`, `run ${TO_MAIN}`)(input, stopped)
  })
  plan.checks = [
    answers(says('no'), () => {
      looks.resolve()
      return goesOn.promise
    }),
  ]
  const shop = await task('Shop')
  await client().write({ id: randomUUID(), chatId: shop.id, accountId: idOf('Saya'), model: 'sonnet', text })
  await has('Shop', 'finished')
  expect(await asked.heard).toContain('The turn has ended')
  expect((await askedOf(world, shop.id)).map(({ way, aside }) => way ?? aside?.state)).toEqual(['own', 'left'])
})

// Backups pass a question only where they are tested, which Windows is not yet.
notOnWindowsYet('what is kept first for a run that is gone by then is told once, by the one that uses it', async () => {
  const world = await free()
  const { plan, project, task, has, eventsOf } = world
  execFileSync('git', ['branch', 'old'], { cwd: project.path })
  const [keeps, goesOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const { keep } = Backups.prototype
  vi.spyOn(Backups.prototype, 'keep').mockImplementationOnce(async function (this: Backups, ...given) {
    const made = await keep.apply(this, given)
    keeps.resolve()
    await goesOn.promise
    return made
  })
  onTestFinished(() => void vi.restoreAllMocks())
  const line = 'git branch -D old'
  const { asked, script } = cutOff(
    () => line,
    () => keeps.promise,
  )
  plan.tasks.set('Tidy up', script)
  plan.tasks.set(GOES_ON, async function* (input, stopped) {
    goesOn.resolve()
    await asked.heard
    yield* uses(`run ${line}`)(input, stopped)
  })
  const shop = await task('Shop', 'Tidy up')
  await has('Shop', 'finished')
  expect(await asked.heard).toContain('The turn has ended')
  expect(ofType(await eventsOf(shop.id), 'backup')).toMatchObject([{ what: 'Branch old' }])
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: line, backupId: expect.any(String) }])
})

test('there is nothing to press: what was left out is written down once, and no answer lets it happen', async () => {
  const world = await free()
  const { client, start, eventsOf } = world
  const shop = await world.task('Shop', together(`run ${DEPLOY}`, `run ${TOKEN}`, `run ${DEPLOY}`, 'The rest.'))
  await world.has('Shop', 'finished')
  await start(shop.id, `run ${DEPLOY}`)
  expect(times(await afterTurns(world, shop.id, 2), LEFT_OUT)).toBe(4)
  // Often wanted, it is one row, which says how often.
  const left = await leftOutOf(world)
  expect(left.map(({ detail, aside }) => [detail, aside?.times])).toEqual([
    [DEPLOY, 3],
    [TOKEN, 1],
  ])
  expect(await listOf(world)).toEqual([])
  expect(await world.decisions()).toEqual([])
  // Neither an app nor a terminal has anything to answer there, and the task was told nothing.
  const terminal = await connect(world.engine(), terminalSigner(world.data))
  for (const one of left)
    for (const [who, answer] of [
      [client(), PERMISSION.once],
      [client(), PERMISSION.no],
      [terminal, PERMISSION.no],
    ] as const)
      await expect(who.request('decision.answer', { id: one.id, answer })).rejects.toMatchObject({ code: 'invalid' })
  expect(ofType(await eventsOf(shop.id), 'turn.started')).toHaveLength(2)
  // The bot reads what it was, and how often, without a word of its agent.
  expect((await client().request('bot.get', {})).board).toMatchObject({
    aside: [],
    leftOut: [
      { category: 'deploy', name: 'Shop', times: 3, own: true },
      { category: 'secret', name: 'Shop', times: 1, own: true },
    ],
  })
})

test('what stood on the list is left out once full permission is on, and comes back as a question once it is off', async () => {
  const world = await unasked()
  const { client, start, asked } = world
  const shop = await aside(world, 'Shop', DEPLOY)
  await client().request('settings.set', { fullPermission: true })
  await vi.waitFor(async () => expect(await listOf(world)).toEqual([]), PATIENTLY)
  expect(await stateOf(world, shop.row)).toMatchObject({ state: 'left', times: 1 })
  await client().request('settings.set', { fullPermission: false })
  // What was left out stays so: only a new try of its task is a new question.
  expect(await listOf(world)).toEqual([])
  await client().request('bot.handEverything', { to: false })
  await start(shop.id, `run ${DEPLOY}`)
  expect(await asked()).toMatchObject([{ detail: DEPLOY }])
})

test('however many stand on the list, turning it on leaves out all of them, runs none, and says so in one line', async () => {
  const world = await unasked()
  const { client, data, restart, plan, start, task, has, log } = world
  const shop = await aside(world, 'Shop', DEPLOY)
  const other = await aside(world, 'Other', RELEASE)
  // As many as the owner had on 2026-12-27, each another one of the first task.
  await restart(() =>
    writeDatabase(data, (db) => {
      const row = db.prepare('SELECT * FROM decision WHERE id = ?').get(shop.row.decisionId) as Record<string, unknown>
      const names = Object.keys(row)
      const add = db.prepare(`INSERT INTO decision (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
      for (let n = 1; n <= 83; n++)
        add.run(
          ...names.map((name) => (name === 'id' ? randomUUID() : name === 'detail' ? `${DEPLOY} ${n}` : row[name])),
        )
    }),
  )
  expect(await listOf(world)).toHaveLength(85)
  const passed = async () => (await client().request('passed.list', {})).passed
  const turnsOf = async (id: string) => ofType(await world.eventsOf(id), 'turn.started').length
  const turns = await Promise.all([shop, other].map(({ id }) => turnsOf(id)))
  const { chatId: botChat } = await world.get()
  const lines = async () =>
    ofType(await world.eventsOf(botChat ?? ''), 'handed').flatMap(({ did, text }) => (did === 'left' ? [text] : []))

  await client().request('settings.set', { fullPermission: true })
  await vi.waitFor(async () => expect(await listOf(world)).toEqual([]), PATIENTLY)
  await settled()
  const said = [expect.stringContaining('85 steps of 2 tasks that stood on it were left out. None of them has run')]
  expect(await lines()).toEqual(said)
  expect((await log('leftOut')).map(({ text }) => text)).toEqual(said)
  // Nothing of it ran, no agent began, and nobody has answered: all of it is still written down.
  expect(await passed()).toEqual([])
  expect(await Promise.all([shop, other].map(({ id }) => turnsOf(id)))).toEqual(turns)
  const states = (await client().request('decision.list', {})).flatMap(({ aside }) => (aside ? [aside.state] : []))
  expect(states).toEqual(Array.from({ length: 85 }, () => 'left'))
  await expect(
    client().request('decision.answer', { id: shop.row.decisionId, answer: PERMISSION.once }),
  ).rejects.toMatchObject({ code: 'invalid' })

  // What only they decide and comes after that is left out as well: nothing runs, nothing is listed, no second line.
  await start(shop.id, `run ${DEPLOY}`)
  expect(times(await afterTurns(world, shop.id, 2), LEFT_OUT)).toBe(1)
  await task('Money', together(`run ${MERGE}`, `run ${TOKEN}`, 'The rest.'))
  await has('Money', 'finished')
  expect(await listOf(world)).toEqual([])
  expect(await world.decisions()).toEqual([])
  expect(await passed()).toEqual([])
  expect(await lines()).toHaveLength(1)

  // Turned off, what is left out does not come back by itself. Turned on again there is nothing to say.
  await client().request('settings.set', { fullPermission: false })
  await settled()
  expect(await listOf(world)).toEqual([])
  await client().request('settings.set', { fullPermission: true })
  await settled()
  expect(await lines()).toHaveLength(1)
  plan.tasks.clear()
})

test('while it is on nothing is listed in a project that asks first either, and nothing goes on there by that', async () => {
  const world = await unasked()
  const { client, project, start, asked } = world
  await client().request('project.fullPermission', { project: project.id, on: false })
  const shop = await aside(world, 'Shop', DEPLOY)
  expect(await stateOf(world, shop.row)).toMatchObject({ state: 'open' })
  // The one of all other projects ends the list, also what this project had on it.
  await client().request('settings.set', { fullPermission: true })
  await vi.waitFor(async () => expect(await listOf(world)).toEqual([]), PATIENTLY)
  expect(await stateOf(world, shop.row)).toMatchObject({ state: 'left' })
  await start(shop.id, together(`run ${DEPLOY}`, `run ${RELEASE}`))
  const said = await afterTurns(world, shop.id, 2)
  expect([times(said, RAN), times(said, LEFT_OUT)]).toEqual([0, 2])
  // Its agent hears that it may ask again, and not that words of the user let it: here only their answer does.
  expect(said).toContain('this task can ask for it once they are asked again')
  expect(said).not.toContain('Vecdo itself shows them this step once')
  expect(await listOf(world)).toEqual([])
  expect((await client().request('passed.list', {})).passed).toEqual([])
  // Once they are asked again, this project asks as they chose for it.
  await client().request('bot.handEverything', { to: false })
  await start(shop.id, `run ${DEPLOY}`)
  expect(await asked()).toMatchObject([{ detail: DEPLOY }])
})

/** Makes a database what Vecdo 0.1.9 left, from before full permission: without its columns, its log and its settings. */
function asBefore(data: string): void {
  writeDatabase(data, (db) => {
    for (const sql of [
      'ALTER TABLE decision DROP COLUMN way',
      'ALTER TABLE project DROP COLUMN full_permission',
      'DROP TABLE passed',
      // What a later version added, also to the table that is gone here, comes again with it.
      'ALTER TABLE project DROP COLUMN kept_guarded',
      'ALTER TABLE chat DROP COLUMN outside_by_bot',
      "DELETE FROM setting WHERE key IN ('fullPermission', 'answerAfter')",
    ])
      db.prepare(sql).run()
    const names = ['full-permission', 'passed-words', 'own-words']
    const which = names.map((name) => `name LIKE '%_${name}'`).join(' OR ')
    expect(db.prepare(`DELETE FROM __drizzle_migrations WHERE ${which}`).run().changes).toBe(names.length)
  })
}

test('the engine turns nothing on after an update, keeps every setting, and lets nothing go that stood on the list', async () => {
  const world = await unasked()
  const { client, data, restart, start, project, asked, answer } = world
  // Stricter than Vecdo starts with.
  const strict = { push: true, publish: true, branch: true, backedUp: true, unread: true }
  await client().request('settings.set', { askBefore: strict, goOnAtReset: false })
  const shop = await aside(world, 'Shop', DEPLOY)
  const other = await aside(world, 'Other', RELEASE)
  const settings = () => client().request('settings.get', {})
  const before = await settings()

  await restart(() => asBefore(data))
  expect(await settings()).toEqual({ ...before, fullPermission: null, answerAfter: null })
  expect((await settings()).askBefore).toMatchObject(strict)
  expect((await client().request('project.list', {})).find(({ id }) => id === project.id)?.fullPermission).toBeNull()
  // The list is as it was, and nobody pressed anything.
  expect((await listOf(world)).map(({ detail }) => detail).toSorted()).toEqual([RELEASE, DEPLOY].toSorted())
  const passed = async () => (await client().request('passed.list', {})).passed
  expect(await passed()).toEqual([])

  // Turned on by the app itself, they are left out: not one of them runs, and no agent is told to go on with it.
  const turnsOf = async (id: string) => ofType(await world.eventsOf(id), 'turn.started').length
  const turns = await Promise.all([shop, other].map(({ id }) => turnsOf(id)))
  await client().request('permission.begin', { answerAfter: 15 })
  await vi.waitFor(async () => expect(await listOf(world)).toEqual([]), PATIENTLY)
  await settled()
  for (const { row } of [shop, other]) expect(await stateOf(world, row)).toMatchObject({ state: 'left', times: 1 })
  expect(await passed()).toEqual([])
  expect(await Promise.all([shop, other].map(({ id }) => turnsOf(id)))).toEqual(turns)

  // Turned off again, the user is asked as strictly as they had it.
  await client().request('settings.set', { fullPermission: false })
  await client().request('bot.handEverything', { to: false })
  expect((await settings()).askBefore).toMatchObject(strict)
  await start(shop.id, `run ${SCRIPT}`)
  expect(await asked()).toMatchObject([{ detail: SCRIPT }])
  await answer(PERMISSION.no)
})

test('a step that is not needed any more its task closes itself, with why, and only its own', async () => {
  const world = await free()
  const { task, has, client } = world
  const other = await task('Other', `run ${DEPLOY}`)
  await has('Other', 'finished')
  const why = 'The preview was enough.'
  const shop = await task(
    'Shop',
    together(
      `run ${DEPLOY}`,
      `run ${RELEASE}`,
      // Which one, it has to say, and with why.
      tool('step_not_needed', { why }),
      tool('step_not_needed', { step: DEPLOY }),
      tool('step_not_needed', { step: MERGE, why }),
      tool('step_not_needed', { step: DEPLOY, why }),
      tool('step_not_needed', { step: DEPLOY, why }),
    ),
  )
  await has('Shop', 'finished')
  expect(times(await wordsOf(world, shop.id), 'Closed. Nobody is asked about it any more')).toBe(1)
  const all = await askedOf(world, shop.id)
  expect(all.map(({ detail, aside }) => [detail, aside?.state])).toEqual([
    [DEPLOY, 'closed'],
    [RELEASE, 'left'],
  ])
  expect(all[0]?.aside?.why).toBe(`Its task says that it is not needed any more: ${why}`)
  expect((await askedOf(world, other.id)).map(({ aside }) => aside?.state)).toEqual(['left'])
  expect((await client().request('bot.get', {})).board?.leftOut?.map(({ name }) => name).toSorted()).toEqual([
    'Other',
    'Shop',
  ])
})

test('a tool of an MCP server goes on, but one that says that it deletes is left out', async () => {
  const world = await free()
  const { client, has, task } = world
  const command = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']
  await client().request('mcp.add', { id: randomUUID(), name: 'notes', command })
  const add = tool('notes__add_note', { text: 'The launch is on Friday.' })
  const notes = await task('Notes', together(add, tool('notes__delete_notes'), tool('notes__read_notes')))
  await has('Notes', 'finished')
  // It was added, and none was deleted.
  expect(await wordsOf(world, notes.id)).toContain('The launch colour is teal.\nThe launch is on Friday.')
  const log = await logOf(world, notes.id)
  expect(log).toMatchObject([
    { category: 'tool', title: 'Use add_note of notes', by: 'fullPermission' },
    { category: 'tool', title: 'Use read_notes of notes', by: 'fullPermission' },
  ])
  // Which server and which tool it was, and then what it was given.
  expect(log[0]?.detail).toBe('notes: add_note\n{\n  "text": "The launch is on Friday."\n}')
  const why = 'The tool says that it may delete or overwrite something.'
  expect(await leftOutOf(world)).toMatchObject([{ category: 'tool', aside: { why } }])
  // Nothing trusts the server by that: the user was not there.
  expect((await client().request('mcp.list', {})).map(({ trusted }) => trusted)).toEqual([false])
})

test('so does a tool of a server that the CLI of a login connects to itself, like Figma', async () => {
  const world = await free()
  const told: string[] = []
  const draws: Script = async function* ({ useTool }) {
    for (const [name, args] of [
      ['create_new_file', { name: 'Shop' }],
      ['delete_file', { key: 'k1' }],
    ] as const) {
      const permission = await useTool('figma', name, args)
      told.push(permission.allowed ? 'yes' : permission.message)
    }
    yield { type: 'turn.finished' }
  }
  world.plan.tasks.set('Draw', draws)
  const design = await world.task('Design', 'Draw')
  await world.has('Design', 'finished')
  expect(told).toEqual(['yes', expect.stringContaining(LEFT_OUT)])
  expect(await logOf(world, design.id)).toMatchObject([
    { title: 'Use create_new_file of figma', detail: 'figma: create_new_file\n{\n  "name": "Shop"\n}' },
  ])
  const why = 'By its name this tool takes something away, and Vecdo cannot keep it first.'
  expect(await leftOutOf(world)).toMatchObject([{ category: 'tool', aside: { why } }])
})

test('what an agent does in Vecdo goes on too: new tasks, messages, and a look later that may change something', async () => {
  const world = await free()
  const { client, task, project, has, chats, inputs } = world
  const when = new Date(Date.now() + 2 * 24 * 3_600_000).toISOString()
  const later = { when, title: 'Look at the deploy', task: 'Look, and fix what broke.', changes: true }
  await task('Other', 'Hello')
  await has('Other', 'finished')
  const lead = await task(
    'Lead',
    together(
      tool('new_task', { project: project.name, name: 'Split', task: 'Build the form.' }),
      tool('message_task', { task: 'Other', message: 'Use teal.' }),
      tool('follow_up', later),
    ),
  )
  await has('Lead', 'finished')
  await has('Split', 'finished')
  expect(await askedOf(world, lead.id)).toEqual([])
  const log = await logOf(world, lead.id)
  expect(log.map(({ category, by }) => [category, by])).toEqual(log.map(() => ['tool', 'fullPermission']))
  expect(log.map(({ title }) => title)).toEqual([
    expect.stringMatching(/^Start a new task with Saya/),
    'Send a message to the task "Other"',
    expect.stringMatching(/^Plan a follow-up for .* that may change something$/),
  ])
  expect(log[2]?.detail).toContain('Look at the deploy')
  expect((await chats()).map(({ title }) => title)).toContain('Split')
  await vi.waitFor(() => expect(inputs.some(({ text }) => text.includes('Use teal.'))).toBe(true), PATIENTLY)
  expect(await client().request('followup.list', {})).toMatchObject([{ title: 'Look at the deploy' }])
})

test('what the user set for a key each month is spent without a question', async () => {
  const world = await free()
  const { client, task, has, eventsOf } = world
  const key = randomUUID()
  await client().request('account.add', {
    ...{ id: key, family: 'claude', label: 'Key', home: null },
    key: { secret: 'sk-test-1234567890', budget: 5 },
  })
  const paid = await task('Paid')
  const say = (text: string) =>
    client().request('turn.start', { id: randomUUID(), chatId: paid.id, accountId: key, model: 'sonnet', text })
  await say('Hello')
  await has('Paid', 'finished')
  expect(await askedOf(world, paid.id)).toEqual([])
  const [spent] = await logOf(world, paid.id)
  expect(spent).toMatchObject({
    category: 'spend',
    title: 'Work with the API key "Key"?',
    by: 'budget',
    accountId: key,
  })
  expect(spent?.detail).toContain('$5 of $5 is left for this month')
  expect(ofType(await eventsOf(paid.id), 'passed')).toHaveLength(1)
  // It is written down once in a month for each task, not again with each message.
  await say('And now?')
  await afterTurns(world, paid.id, 2)
  expect(await logOf(world, paid.id)).toHaveLength(1)
})

test('it counts at once in a turn that runs, on or off', async () => {
  const world = await free()
  const { client, plan, asked, answer, has, task } = world
  const steps = [gate(), gate()]
  const works: Script = async function* (input) {
    for (const [n, line] of [RELEASE, DEPLOY, MERGE].entries()) {
      const permission = await input.permit(line, undefined, null, 'sh', randomUUID())
      yield { type: 'text.delta', text: permission.allowed ? `${RAN} ` : 'No. ' }
      await steps[n]?.opened
    }
    yield { type: 'turn.finished' }
  }
  plan.tasks.set('Work', works)
  const shop = await task('Shop', 'Work')
  const left = async () => (await leftOutOf(world)).map(({ detail }) => detail)
  await vi.waitFor(async () => expect(await left()).toEqual([RELEASE]), PATIENTLY)
  await client().request('settings.set', { fullPermission: false })
  steps[0]?.open()
  expect(await asked()).toMatchObject([{ detail: DEPLOY }])
  await answer()
  await vi.waitFor(async () => expect(await wordsOf(world, shop.id)).toContain(RAN), PATIENTLY)
  await client().request('settings.set', { fullPermission: true })
  steps[1]?.open()
  await has('Shop', 'finished')
  expect(await left()).toEqual([RELEASE, MERGE])
})

test('an agent that began without the data guard is judged as one that nothing holds, also once its project has the guard again', async () => {
  const world = await free()
  const { client, plan, asked, answer, has, task } = world
  // Files of the user in no folder of the project, so Vecdo cannot keep them first. In the guard nothing could delete them.
  const [first = '', second = ''] = ['notes.txt', 'plan.txt'].map((name) => {
    const file = join(lastingFolder(), name)
    writeFileSync(file, 'mine\n')
    return `rm ${file.replaceAll('\\', '/')}`
  })
  const steps = [gate(), gate()]
  const works: Script = async function* (input) {
    for (const [n, line] of [first, second].entries()) {
      await steps[n]?.opened
      const permission = await input.permit(line, undefined, null, 'sh', randomUUID())
      yield { type: 'text.delta', text: permission.allowed ? `${RAN} ` : 'No. ' }
    }
    yield { type: 'turn.finished' }
  }
  plan.tasks.set('Work', works)
  await client().request('settings.set', { fullAccess: { all: true } })
  const shop = await task('Shop', 'Work')
  await client().request('settings.set', { fullAccess: { all: false } })
  steps[0]?.open()
  await vi.waitFor(async () => expect(await leftOutOf(world)).toMatchObject([{ detail: first }]), PATIENTLY)
  await client().request('settings.set', { fullPermission: false })
  steps[1]?.open()
  expect(await asked()).toMatchObject([{ title: 'Delete files?', detail: second }])
  await answer(PERMISSION.no)
  await has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toBe('No. No. ')
})

test('a task that wants too much of what is the user’s is paused by itself, and only they let it go on', async () => {
  const world = await free()
  const { task, plan, has, eventsOf, decisions, client, get } = world
  const lines = [TOKEN, RELEASE, DEPLOY, MERGE, 'eas submit', 'fly deploy', 'npm publish']
  plan.tasks.set('Go on', uses(...lines.map((line) => `run ${line}`), 'The rest.'))
  const loop = await task('Loop', 'Go on')
  await has('Loop', 'paused')
  const why = expect.stringContaining('wanted more than 5 things in ten minutes that it may not do now')
  expect(ofType(await eventsOf(loop.id), 'turn.paused')).toMatchObject([{ by: 'user', why }])
  expect(await wordsOf(world, loop.id)).not.toContain('The rest.')
  // Nothing of it is lost, and nothing waits.
  const left = await leftOutOf(world)
  expect(left).toHaveLength(6)
  expect(left.at(-1)).toMatchObject({ detail: 'fly deploy', aside: { why } })
  expect(await decisions()).toEqual([])
  // Vecdo Bot, which is off, has nothing to do with it, and its log says nothing of a task of the user.
  expect(await get()).toMatchObject({ halted: null })
  expect(await world.log()).toEqual([])
  // Another task works on meanwhile.
  await task('Beside', `run ${SCRIPT}`)
  await has('Beside', 'finished')
  plan.tasks.clear()
  await client().request('pause.resume', { id: randomUUID(), chatIds: [loop.id] })
  await has('Loop', 'finished')
})

test('the same step again and again pauses its task too, while work of which nobody is asked never does', async () => {
  const world = await free()
  const { task, has, eventsOf } = world
  const same = Array.from({ length: 8 }, () => `run ${DEPLOY}`)
  const loop = await task('Loop', together(...same, 'The rest.'))
  await has('Loop', 'paused')
  const why = expect.stringContaining('more than 5 times')
  expect(ofType(await eventsOf(loop.id), 'turn.paused')).toMatchObject([{ by: 'user', why }])
  expect(await leftOutOf(world)).toMatchObject([{ detail: DEPLOY }])
  const many = Array.from({ length: 20 }, (_, n) => `run ${SCRIPT} --part ${n}`)
  await task('Busy', together(...many, 'The rest.'))
  await has('Busy', 'finished')
})

test('the apps hear of what was left out while Vecdo Bot is off', async () => {
  const world = await free()
  const changes: Change[] = []
  await world.client().watchEngine((change) => changes.push(change))
  await world.task('Shop', `run ${RELEASE}`)
  await world.has('Shop', 'finished')
  const last = () => changes.flatMap((change) => (change.kind === 'bot' ? [change.bot.board] : [])).at(-1)
  await vi.waitFor(() => expect(last()).toMatchObject({ aside: [], leftOut: [{ category: 'publish' }] }), PATIENTLY)
})

test('only an app of the user turns it on: not a terminal beside an app, and not a line in the database', async () => {
  const world = await setup({ on: false })
  const { data, engine, client, project, restart, task, asked, answer } = world
  const isOn = async () => ({
    settings: (await client().request('settings.get', {})).fullPermission,
    project: (await client().request('project.list', {})).find(({ id }) => id === project.id)?.fullPermission,
  })
  const unauthorized = { code: 'unauthorized' }
  const terminal = await connect(engine(), terminalSigner(data))
  const reader = await connect(engine(), null)
  const asks = [
    { method: 'settings.set', params: { fullPermission: true } },
    { method: 'project.fullPermission', params: { project: project.id, on: true } },
  ] as const
  for (const { method, params } of asks) {
    await expect(reader.request(method, params as never)).rejects.toMatchObject(unauthorized)
    // It waits for a yes in the app, which nobody gives.
    const refused = expect(terminal.request(method, params as never)).rejects.toThrow('You said no in the Vecdo app')
    const [waiting] = await vi.waitFor(async () => {
      const all = await client().request('confirmation.list', {})
      expect(all).toHaveLength(1)
      return all
    }, PATIENTLY)
    expect(waiting).toMatchObject({ method, proven: true, title: expect.stringMatching(/full permission/i) })
    await client().request('confirmation.answer', { id: waiting?.id ?? '', yes: false })
    await refused
  }
  expect(await isOn()).toEqual({ settings: null, project: null })

  // Written beside the engine, it counts for nothing.
  await restart(() =>
    writeDatabase(data, (db) => {
      db.prepare('UPDATE project SET full_permission = 1').run()
      db.prepare("INSERT OR REPLACE INTO setting (key, value) VALUES ('fullPermission', 'true')").run()
    }),
  )
  await task('Shop', `run ${RELEASE}`)
  expect(await asked()).toMatchObject([{ detail: RELEASE }])
  await answer(PERMISSION.no)
  expect(await isOn()).toEqual({ settings: null, project: null })
  // Nor does an app take it for a Vecdo in which nobody has said anything yet.
  await expect(client().request('permission.begin', {})).rejects.toThrow('The user has said already')
})

test('turning it off needs no yes in an app: it grants nothing', async () => {
  const world = await free()
  const { data, engine, client, project } = world
  await client().request('project.fullPermission', { project: project.id, on: true })
  const terminal = await connect(engine(), terminalSigner(data))
  const off = await terminal.request('project.fullPermission', { project: project.id, on: false })
  expect(off).toMatchObject({ fullPermission: false })
  expect(await client().request('confirmation.list', {})).toEqual([])
  await world.task('Shop', `run ${RELEASE}`)
  expect(await world.asked()).toMatchObject([{ detail: RELEASE }])
})

test('no agent turns it on or decides what is set aside: it has no tool for it, and `vecdo` is the user’s', async () => {
  const world = await free()
  const { client, task, has, project } = world
  await client().request('project.fullPermission', { project: project.id, on: false })
  await task('Tools', 'tools')
  const names = (await has('Tools', 'finished')).lastTurn.result?.split(' ') ?? []
  expect(names).toContain('run_outside_guard')
  expect(names.filter((name) => /permission|setting|passed|aside|deci|answer/.test(name))).toEqual([])
  // As the user in a terminal: asked without full permission, and set aside with it.
  const lines = ['vecdo ask full on', 'vecdo aside do 1a2b3c4d', 'vecdo answer Shop yes']
  await task('Asks', `run ${lines[0]}`)
  expect(await world.asked()).toMatchObject([{ title: 'Answer or decide as you, through vecdo?' }])
  await world.answer(PERMISSION.no)
  await client().request('project.fullPermission', { project: project.id, on: null })
  const shop = await task('Shop', together(...lines.map((line) => `run ${line}`)))
  await has('Shop', 'finished')
  expect(times(await wordsOf(world, shop.id), RAN)).toBe(0)
  const left = await leftRows(world)
  expect(left.map(({ detail }) => detail)).toEqual(lines)
  expect(left.map(({ why }) => why)).toEqual(lines.map(() => 'It would decide something as you.'))
})

test('in a project with Full access nothing is asked either: what it let through goes on, and the rest is the user’s', async () => {
  const world = await free()
  const { client, project, task, has } = world
  await client().request('project.access', { id: project.id, access: 'full' })
  const history = 'git reflog expire --expire=now --all'
  const lines = [DEPLOY, TO_MAIN, SCRIPT, TOKEN, history]
  const shop = await task('Shop', together(...lines.map((line) => `run ${line}`), 'The rest.'))
  await has('Shop', 'finished')
  expect(await world.decisions()).toEqual([])
  expect((await logOf(world, shop.id)).map(({ detail, by }) => [detail, by])).toEqual([
    [DEPLOY, 'fullAccess'],
    [TO_MAIN, 'fullAccess'],
    [SCRIPT, 'fullPermission'],
  ])
  // Without full permission these two are asked there: showing a key, and history that no Undo brings back.
  expect((await leftRows(world)).map(({ detail }) => detail)).toEqual([TOKEN, history])
  // The chat says once what was not done, with what gets it done, and nothing of what went on.
  expect(ofType(await world.eventsOf(shop.id), 'notice').map(({ steps }) => steps)).toMatchObject([
    [
      { detail: TOKEN, by: 'secret' },
      { detail: history, by: 'words' },
    ],
  ])
})

// The agent of these tests runs nothing itself: it only says that it would.
test.runIf(process.platform === 'darwin')(
  'what would stop more programs than its agent means does not run with full permission either',
  async () => {
    const world = await free()
    const { task, has, project, client } = world
    const line = 'pkill -f vite -u 501'
    const says = async (name: string) => {
      const chat = await task(name, together(`run ${line}`, 'The rest.'))
      await has(name, 'finished')
      const words = await wordsOf(world, chat.id)
      expect(words).toContain('Put all options before the pattern')
      expect(words).not.toContain(RAN)
      expect(words).toContain('The rest.')
    }
    await says('Shop')
    await client().request('project.access', { id: project.id, access: 'full' })
    await says('Shop with Full access')
    // It is a mistake that the agent mends itself, so it is nothing that the user decides.
    expect(await leftRows(world)).toEqual([])
    expect(await world.decisions()).toEqual([])
  },
)
