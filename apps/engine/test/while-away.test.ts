import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type BotPull, type DecisionCategory, PERMISSION, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DECIDE_YOURSELF } from '../src/instructions.ts'
import { type KnownPull, Store } from '../src/store.ts'
import { type KnownNow, whileAway } from '../src/while-away.ts'
import { temporaryFolder } from './helpers.ts'

// What the engine counts for when the user comes back, straight from the database. What the clock and the apps make of it
// is in vecdo-bot-away.test.ts.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** When everything was handed over: at ten in the evening. */
const BEGAN = new Date(2026, 11, 24, 22).getTime()

const FINISHED: TurnEvent = { type: 'turn.finished' }
const failed = (reason: 'limit' | 'checks' | 'invalid', message: string): TurnEvent =>
  ({ type: 'turn.failed', reason, message }) as TurnEvent
const check = (name: string, ok: boolean): TurnEvent => ({ type: 'check.finished', name, ok, seconds: 1, output: '' })
const reviewed = (ok: boolean, more: object = {}): TurnEvent[] => [
  { type: 'review.started', accountId: randomUUID(), model: 'opus', ...more },
  { type: 'review.finished', ok, findings: ok ? '' : '- It is wrong' },
]

function setup() {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  let now = BEGAN - DAY
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void vi.restoreAllMocks())
  /** What the engine knows besides the database. */
  const known: KnownNow = { pulls: { list: [], silent: null }, stands: () => null, stuckMs: 20 * MINUTE, problem: null }
  const project = (name: string, computer = false) =>
    store.addProject({ id: randomUUID(), name, path: `/tmp/${name}`, git: true, branch: 'main', computer } as never).id
  const account = store.addAccount({ id: randomUUID(), family: 'claude', label: 'Saya', home: '/tmp/saya' } as never).id
  const shop = project('shop')
  const task = (name: string, { projectId = shop, leadChatId = null as string | null, automationId = '' } = {}) => {
    const id = randomUUID()
    const place = {
      id,
      projectId,
      name,
      branch: `vecdo/${id}`,
      path: `/tmp/${id}`,
      base: null,
      copy: false,
      leadChatId,
    }
    store.addWorkspace(place)
    if (automationId) store.markRun(id, automationId)
    return { workspaceId: id, chatId: store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id }
  }
  /** A turn in a chat at a time, with what happens in it, one minute after its start. */
  const turn = (chatId: string, at: number, ...events: TurnEvent[]) => turnOf(account, chatId, at, ...events)
  const turnOf = (accountId: string, chatId: string, at: number, ...events: TurnEvent[]) => {
    now = at
    const params = { id: randomUUID(), chatId, accountId, model: 'opus', text: 'Do it' }
    const started = store.startTurn(params as never)
    now = at + MINUTE
    for (const event of events) store.append(started, event)
    return started
  }
  /** A new task with one turn. */
  const did = (name: string, at: number, ...events: TurnEvent[]) => {
    const made = task(name)
    return { ...made, turn: turn(made.chatId, at, ...events) }
  }
  const computer = project('This computer', true)
  const bot = task('Vecdo Bot', { projectId: computer })
  store.changeBot({ chatId: bot.chatId, workspaceId: bot.workspaceId })
  store.switchBot(true, true)
  const handOver = (at = BEGAN, until: number | null = null) => {
    now = at
    store.setEverything({ at, until, kept: [] })
  }
  const pull = (workspaceId: string, state: BotPull['state'], since: number, at = since): KnownPull => {
    const it = { number: 7, title: 'It', url: 'https://github.com/o/shop/pull/7', sha: 'a' }
    const made = { workspaceId, project: 'shop', ...it, state, since, at }
    known.pulls.list.push(made)
    return made
  }
  const look = (at: number, since?: number) => {
    now = at
    return whileAway(store, known, at, since)
  }
  const report = (at: number) => {
    const found = look(at)
    if (!found) throw new Error('There is no such time')
    return found.away
  }
  /** What is told one by one, short. */
  const trouble = (at: number) => report(at).trouble.map(({ tone, name, what }) => `${tone} ${name}: ${what}`)
  return {
    ...{ store, known, account, shop, project, task, turn, turnOf, did, bot, computer, handOver, pull },
    ...{ look, report, trouble },
    at: (time: number) => {
      now = time
    },
  }
}

test('a task that finished counts once, and not where the engine knows something that speaks against it', () => {
  const { store, task, turn, did, handOver, pull, report, trouble, look } = setup()
  did('Before', BEGAN - HOUR, FINISHED)
  handOver()
  expect(look(BEGAN + MINUTE)).toMatchObject({ news: false, away: { finished: 0, open: true, bot: null } })

  const twice = did('Twice', BEGAN + HOUR, FINISHED)
  turn(twice.chatId, BEGAN + 2 * HOUR, FINISHED)
  const green = did('Green', BEGAN + HOUR, check('test', false), check('test', true), ...reviewed(true), FINISHED)
  pull(green.workspaceId, 'green', BEGAN + 2 * HOUR)
  const away = did('Put away', BEGAN + HOUR, FINISHED)
  store.archiveWorkspace(away.workspaceId, BEGAN + 2 * HOUR)
  const again = did('Works again', BEGAN + HOUR, FINISHED)
  turn(again.chatId, BEGAN + 2 * HOUR)
  expect(report(BEGAN + 9 * HOUR)).toMatchObject({ finished: 3, working: 1, trouble: [], pulls: { green: 1, red: 0 } })

  // Each of these says "finished" in the list of tasks.
  const red = did('Red', BEGAN + 3 * HOUR, check('test', true), FINISHED)
  pull(red.workspaceId, 'red', BEGAN + 4 * HOUR)
  did('Unchecked', BEGAN + 3 * HOUR, check('lint', true), check('test', false), FINISHED)
  did('Open', BEGAN + 3 * HOUR + 1, ...reviewed(false), ...reviewed(false, { fixes: true }), FINISHED)
  did('Not looked at', BEGAN + 3 * HOUR + 2, ...reviewed(false), FINISHED)
  const both = task('Both')
  turn(both.chatId, BEGAN + 3 * HOUR + 3, check('test', false), reviewed(false)[0] as TurnEvent, FINISHED)
  expect(trouble(BEGAN + 9 * HOUR)).toEqual([
    'failed Red: Finished, but the checks of its pull request #7 failed',
    'look Both: Finished, but its last checks did not pass, and its review gave no answer',
    'look Not looked at: Finished, but nobody looked again at what its review found',
    'look Open: Finished, but its review still finds problems',
    'look Unchecked: Finished, but its last checks did not pass',
  ])
  expect(report(BEGAN + 9 * HOUR)).toMatchObject({ finished: 3, troubles: { failed: 1, stands: 0, look: 4 } })
  // Since when: the checks failed an hour after the task had finished.
  expect(report(BEGAN + 9 * HOUR).trouble[0]).toMatchObject({ at: BEGAN + 4 * HOUR, workspaceId: red.workspaceId })
})

test('what went wrong or stands still is told with why, until somebody goes on with it', () => {
  const world = setup()
  const { store, known, task, turn, did, handOver, report, trouble, bot } = world
  handOver()
  const key = `sk-ant-api03-${'A1b2C3d4'.repeat(6)}`
  const broke = did('Broke', BEGAN + 20 * MINUTE, failed('invalid', `<b>No</b>\nAuthorization: Bearer ${key}`))
  did('Checks', BEGAN + 21 * MINUTE, failed('checks', 'These checks fail: test'))
  const limited = did('Limit', BEGAN + 22 * MINUTE, failed('limit', 'You have hit your limit'))
  store.append(limited.turn, { type: 'turn.waits', accountId: limited.turn.accountId, until: BEGAN + 10 * HOUR })
  const late = did('Late', BEGAN + 23 * MINUTE, failed('limit', 'You have hit your limit'))
  store.append(late.turn, { type: 'turn.waits', accountId: late.turn.accountId, until: BEGAN + HOUR })
  did('Stays', BEGAN + 24 * MINUTE, failed('limit', 'The budget of this key is used up'))
  const flood = did('Flood', BEGAN + 25 * MINUTE)
  store.pauseTurn(flood.turn, 'user', false, 'It wanted too much that is yours.')
  const login = did('Login', BEGAN + 26 * MINUTE)
  store.pauseTurn(login.turn, 'account', false)
  const mine = did('Mine', BEGAN + 27 * MINUTE)
  store.pauseTurn(mine.turn, 'user', false)
  const stopped = did('Stopped', BEGAN + 28 * MINUTE)
  store.logBot({
    ...{ id: randomUUID(), kind: 'stop', text: 'Stopped "Stopped": It goes in circles', chatId: stopped.chatId },
    at: BEGAN + 28 * MINUTE + 1,
  })
  store.append(stopped.turn, { type: 'turn.stopped', by: 'user' })
  const own = did('Stopped by the user', BEGAN + 29 * MINUTE)
  store.append(own.turn, { type: 'turn.stopped', by: 'user' })
  const hangs = did('Hangs', BEGAN + 30 * MINUTE)
  known.stands = (turnId) => (turnId === hangs.turn.id ? BEGAN + 31 * MINUTE : null)
  const asks = did('Asks', BEGAN + 32 * MINUTE)
  const question = (turn: typeof asks.turn, title: string, did: 'looks' | 'left') => {
    const blank = { answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: 0 }
    const asked = { id: randomUUID(), category: 'question' as const, title, detail: null, options: [], multiple: false }
    store.addDecision(turn, { ...asked, bot: { ...blank, did } })
  }
  question(asks.turn, 'Which colour?', 'left')
  const looked = did('Asks the bot', BEGAN + 33 * MINUTE)
  question(looked.turn, 'Which size?', 'looks')
  const waits = did('Watches', BEGAN + 34 * MINUTE)
  const status = JSON.stringify({ decide: { title: 'Yours', items: ['Sign in to the bank'] } })
  store.append(waits.turn, { type: 'text.delta', text: `Done.\n\n\`\`\`vecdo-status\n${status}\n\`\`\`\n` })
  store.append(waits.turn, { type: 'jobs', jobs: [{ id: 'a', title: 'Watch', since: 1 }], waiting: true })

  const at = BEGAN + 2 * HOUR
  expect(trouble(at)).toEqual([
    'failed Checks: Stopped, because its checks still fail',
    'failed Broke: Failed',
    'stands Watches: Waits for something that only you can do',
    'stands Asks: Waits for your answer',
    'stands Hangs: Works, but nothing moves in it',
    'stands Stopped: Stopped by Vecdo Bot',
    'stands Mine: Paused by you, until you resume it',
    'stands Login: Paused with its login',
    'stands Flood: Paused by Vecdo, until you let it go on',
    'stands Stays: Stopped at a limit, and does not go on by itself',
    'stands Late: Still waits at a limit that should have reset',
    'stands Limit: Waits until its limit resets',
  ])
  const found = report(at)
  expect(found).toMatchObject({ finished: 0, working: 1, troubles: { failed: 2, stands: 10, look: 0 } })
  const of = (name: string) => found.trouble.find((one) => one.name === name)
  // In one line, as content, and without what looks like a key.
  expect(of('Broke')?.detail).toContain('<b>No</b> Authorization: Bearer')
  expect(JSON.stringify(found)).not.toContain(key)
  expect(of('Stopped')?.detail).toBe('It goes in circles')
  expect([of('Asks')?.detail, of('Watches')?.detail]).toEqual(['Which colour?', 'Sign in to the bank'])
  expect([of('Limit')?.until, of('Late')?.until]).toEqual([BEGAN + 10 * HOUR, null])

  // Somebody went on with it, or put it away: it is not as it was any more.
  turn(broke.chatId, at)
  store.archiveWorkspace(mine.workspaceId, at)
  expect(trouble(at + MINUTE).filter((line) => /Broke|Mine/.test(line))).toEqual([])
  expect(report(at + MINUTE).working).toBe(2)

  // What the stop of the bot or "Pause all" paused is one line, about the bot itself.
  store.changeBot({ stopped: { at, by: 'user', chatIds: [flood.chatId, login.chatId] } })
  expect(report(at + MINUTE).bot).toEqual({
    ...{ what: 'You stopped Vecdo Bot, with the tasks that it led', detail: null, at },
  })
  expect(trouble(at + MINUTE).filter((line) => /Flood|Login/.test(line))).toEqual([])
  store.changeBot({ stopped: null })
  expect(trouble(at + MINUTE).filter((line) => /Flood|Login/.test(line))).toHaveLength(2)
  const all = task('With all')
  const paused = turn(all.chatId, at + 2 * MINUTE)
  store.setPause({ all: at + 2 * MINUTE, pausing: {} })
  store.pauseTurn(paused, 'user', false)
  expect(report(at + 5 * MINUTE).bot?.what).toBe('You paused everything, until you resume it')
  expect(trouble(at + 5 * MINUTE).filter((line) => line.includes('With all'))).toEqual([])
  store.setPause({ all: null, pausing: {} })

  // Each way in which the bot itself does nothing.
  known.problem = 'It has no login to work on now: Saya has 0% left.'
  expect(report(at + 5 * MINUTE).bot).toMatchObject({
    what: 'Vecdo Bot has no login to work on',
    detail: known.problem,
  })
  store.changeBot({ halted: { at, why: 'it allowed 15 things within 10 minutes.' } })
  expect(report(at + 5 * MINUTE).bot).toEqual({
    what: 'Vecdo Bot answers nothing any more, because something may be wrong',
    ...{ detail: 'It allowed 15 things within 10 minutes.', at },
  })
  store.changeBot({ halted: null })
  known.problem = null
  turn(bot.chatId, at + 6 * MINUTE, failed('invalid', 'Its login was refused'))
  expect(report(at + 9 * MINUTE).bot).toEqual({
    ...{ what: 'The last turn of Vecdo Bot failed', detail: 'Its login was refused', at: at + 7 * MINUTE },
  })
  turn(bot.chatId, at + 8 * MINUTE, FINISHED)
  expect(report(at + 10 * MINUTE).bot).toBeNull()
})

test('what was wrong before is only a number, and stays told over another day and another time', () => {
  const { store, turn, did, handOver, look, report, trouble } = setup()
  did('Old', BEGAN - HOUR, failed('invalid', 'No'))
  handOver()
  const broke = did('Broke', BEGAN + HOUR, failed('invalid', 'No'))
  did('Done', BEGAN + HOUR, FINISHED)
  expect(report(BEGAN + 3 * HOUR)).toMatchObject({ before: 1, finished: 1, troubles: { failed: 1 } })
  // Since the summary of the last day: nothing new, and what is still wrong is told all the same.
  const next = look(BEGAN + 30 * HOUR, BEGAN + 3 * HOUR)
  expect(next).toMatchObject({ news: false, away: { finished: 0, troubles: { failed: 1 }, before: 1 } })

  // They take it back and never look. Handed over again, it counts anew, but what is wrong is not forgotten.
  store.setEverything(null)
  handOver(BEGAN + 2 * DAY)
  expect(report(BEGAN + 2 * DAY + HOUR)).toMatchObject({ finished: 0, before: 1, open: true })
  expect(trouble(BEGAN + 2 * DAY + HOUR)).toEqual(['failed Broke: Failed'])

  // Put away, it is a number too, until somebody goes on with it.
  const seen = BEGAN + 2 * DAY + HOUR
  store.changeAway({ time: { from: seen, since: seen, to: null, kept: [], off: [] } })
  expect(report(seen + HOUR)).toMatchObject({ before: 2, trouble: [], troubles: { failed: 0 } })
  turn(broke.chatId, seen + HOUR, FINISHED)
  expect(report(seen + 2 * HOUR)).toMatchObject({ before: 1, finished: 1 })
})

test('a task that hangs is news once it hangs, also where the last summary still counted it as working', () => {
  const { known, did, handOver, look } = setup()
  handOver()
  const { turn } = did('Hangs', BEGAN + HOUR)
  const summary = BEGAN + 11 * HOUR
  known.stands = () => null
  expect(look(summary)?.away).toMatchObject({ working: 1, trouble: [] })
  // Something moved ten minutes before that, and nothing since.
  known.stands = (id) => (id === turn.id ? summary - 10 * MINUTE : null)
  expect(look(summary + DAY, summary)).toMatchObject({ news: true, away: { working: 0, troubles: { stands: 1 } } })
  // The day after that nothing is new.
  expect(look(summary + 2 * DAY, summary + DAY)).toMatchObject({ news: false, away: { troubles: { stands: 1 } } })
})

test('only what was handed over with everything counts, also after it is over', () => {
  const { store, project, computer, task, turn, did, handOver, report, trouble, look } = setup()
  const [other, kept] = [project('other'), project('kept')]
  handOver(BEGAN, BEGAN + 8 * HOUR)
  const places = { Shop: did('Shop', BEGAN + HOUR, failed('invalid', 'No')) }
  for (const [name, projectId] of Object.entries({ Other: other, Kept: kept, Here: computer }))
    turn(task(name, { projectId }).chatId, BEGAN + HOUR, failed('invalid', 'No'))
  const mine = task('Taken back')
  turn(mine.chatId, BEGAN + HOUR, FINISHED)
  turn(task('Split off by it', { leadChatId: mine.chatId }).chatId, BEGAN + HOUR, FINISHED)
  store.keepOfEverything(kept, true)
  store.keepOfEverything(mine.workspaceId, true)
  const expected = ['failed Other: Failed', 'failed Shop: Failed']
  expect(trouble(BEGAN + 3 * HOUR).toSorted()).toEqual(expected)
  expect(report(BEGAN + 3 * HOUR)).toMatchObject({ finished: 0, open: true, to: BEGAN + 3 * HOUR })

  // Over by its time, before the engine has looked at the clock and after it: what they had taken back stays theirs.
  const ended = { open: false, to: BEGAN + 8 * HOUR, finished: 0 }
  expect(report(BEGAN + 9 * HOUR)).toMatchObject(ended)
  store.setEverything(null)
  expect(report(BEGAN + 9 * HOUR)).toMatchObject(ended)
  expect(trouble(BEGAN + 9 * HOUR).toSorted()).toEqual(expected)

  // The user goes on themselves: what they do is not among it, and what they went on with is not wrong any more.
  did('Of the user', BEGAN + 10 * HOUR, FINISHED)
  turn(places.Shop.chatId, BEGAN + 10 * HOUR, FINISHED)
  expect(report(BEGAN + 11 * HOUR)).toMatchObject({ finished: 0, working: 0 })
  expect(trouble(BEGAN + 11 * HOUR)).toEqual(['failed Other: Failed'])
  // One that began in that time and ended after it is.
  const long = did('Long', BEGAN + 7 * HOUR)
  expect(report(BEGAN + 11 * HOUR)).toMatchObject({ finished: 0, working: 1 })
  store.append(long.turn, FINISHED)
  expect(report(BEGAN + 12 * HOUR)).toMatchObject({ finished: 1, working: 0 })
  store.changeAway({ time: null })
  expect(look(BEGAN + 12 * HOUR)).toBeNull()
})

test('what the bot allowed and answered is counted from its answers, and Undo only while there is one', () => {
  const { store, shop, did, handOver, report, at } = setup()
  handOver()
  const { chatId, workspaceId, turn } = did('Asks', BEGAN + HOUR)
  /** Something that was asked and answered at a time. */
  const decided = (
    title: string,
    answer: string,
    {
      category = 'question' as DecisionCategory,
      by = 'bot' as 'bot' | 'user' | 'vecdo',
      more = {},
      aside = false,
    } = {},
  ) => {
    const id = randomUUID()
    const options = category === 'question' ? [] : [PERMISSION.once, PERMISSION.no]
    store.addDecision(turn, {
      ...{ id, category, title, detail: title, multiple: false },
      options: options.map((label) => ({ label, description: null })),
    })
    const blank = { left: null, changes: null, back: null, check: null, backup: null, at: Date.now() }
    const said = { did: 'answered' as const, answer, why: 'It is asked for.', ...blank, ...more }
    const kind = category === 'question' ? 'answer' : answer === PERMISSION.once ? 'allow' : aside ? 'aside' : 'deny'
    const log = { id: randomUUID(), kind, text: title, chatId, decisionId: id, at: Date.now() }
    store.answerDecision(id, answer, by, false, by === 'bot' ? { said, log, aside } : null)
    return id
  }
  const keep = (id: string, expiresAt: number, status: 'kept' | 'undone' = 'kept') =>
    store.saveKept({
      ...{ id, projectId: shop, workspaceId, chatId, decisionId: null, kind: 'files', what: 'old', detail: '' },
      ...{ command: 'rm old', where: '/tmp', bytes: 1, status, undoOf: null, createdAt: BEGAN, expiresAt },
      ...{ undoneAt: null, items: [] },
    } as never)
  const data = { category: 'data' as const }
  at(BEGAN + 2 * HOUR)
  for (const name of ['git push', 'git fetch']) decided(name, PERMISSION.once, { category: 'push' })
  const [there, undone, gone] = [randomUUID(), randomUUID(), randomUUID()]
  keep(there, BEGAN + 7 * DAY)
  keep(undone, BEGAN + 7 * DAY, 'undone')
  keep(gone, BEGAN + 3 * HOUR)
  for (const backup of [there, undone, gone]) decided(`rm ${backup}`, PERMISSION.once, { ...data, more: { backup } })
  decided('No to it', PERMISSION.no, { category: 'push' })
  for (const name of ['git push -f', 'rm -rf all']) decided(name, PERMISSION.no, { ...data, aside: true })
  decided('A?', 'Blue')
  decided('B?', DECIDE_YOURSELF, { more: { why: null } })
  decided('C?', 'Red', { by: 'vecdo' })
  // The user answered this one themselves.
  decided('D?', 'Green', { by: 'user' })
  expect(report(BEGAN + 9 * HOUR)).toMatchObject({
    ...{ allowed: { all: 5, kept: 3, undo: 1 }, answered: { bot: 1, itself: 1, late: 1 }, aside: 2 },
  })
  // What was decided before they looked last is not told again, but what is set aside waits for them all the same.
  const seen = BEGAN + 9 * HOUR
  store.changeAway({ time: { from: seen, since: seen, to: null, kept: [], off: [] } })
  expect(report(seen + HOUR)).toMatchObject({ allowed: { all: 0 }, answered: { bot: 0, itself: 0, late: 0 }, aside: 2 })
})

test('what makes no news of its own is looked for: automations, follow-ups and money', () => {
  const { store, account, shop, project, task, turn, turnOf, did, handOver, look, report, trouble, at } = setup()
  const kept = project('kept')
  const automation = (name: string, projectId = shop) => {
    const schedule = { days: [1], times: ['09:00'] }
    const made = { id: randomUUID(), projectId, name, prompt: 'Look', schedule, accountId: account, model: 'opus' }
    return store.saveAutomation({ ...made, branch: null } as never).id
  }
  const [off, on, theirs, before] = [automation('Off'), automation('On'), automation('Theirs', kept), automation('Old')]
  at(BEGAN - HOUR)
  store.stopAutomation(before, 'Its account was removed.')
  handOver()
  store.keepOfEverything(kept, true)
  at(BEGAN + HOUR)
  for (const id of [off, on, theirs]) store.stopAutomation(id, 'The run could not start: no branch')
  store.switchAutomation(on, true)
  expect(report(BEGAN + 2 * HOUR).trouble).toEqual([
    {
      ...{ tone: 'failed', name: 'Off', project: 'shop', detail: 'The run could not start: no branch' },
      what: 'Vecdo turned this automation off, so it does not run any more',
      ...{ at: BEGAN + HOUR, until: null, workspaceId: null },
    },
  ])

  // Its runs that went wrong are one line, and count as one. Those that found nothing are no news.
  const runs = [1, 2, 3].map((n) => {
    const run = task(`Nightly ${n}`, { automationId: on })
    turn(run.chatId, BEGAN + n * HOUR, failed('invalid', 'No'))
    return run
  })
  expect(trouble(BEGAN + 5 * HOUR)).toEqual([
    'failed Nightly 3: Failed. 2 other runs of the same automation went wrong or stand still too',
    'failed Off: Vecdo turned this automation off, so it does not run any more',
  ])
  expect(report(BEGAN + 5 * HOUR).troubles.failed).toBe(2)
  for (const { workspaceId } of runs) store.archiveWorkspace(workspaceId, BEGAN + 5 * HOUR)
  const quiet = task('Quiet', { automationId: on })
  const run = { id: randomUUID(), automationId: on, dueAt: BEGAN, status: 'started' as const, reason: null }
  store.addAutomationRun({ ...run, workspaceId: quiet.workspaceId, chatId: quiet.chatId, turnId: randomUUID() })
  turn(quiet.chatId, BEGAN + 6 * HOUR, FINISHED)
  store.markNothing(run.id)
  expect(look(BEGAN + 7 * HOUR, BEGAN + 5 * HOUR)).toMatchObject({ news: false, away: { runs: 1, finished: 0 } })
  turn(task('Loud', { automationId: on }).chatId, BEGAN + 6 * HOUR, FINISHED)
  expect(look(BEGAN + 7 * HOUR, BEGAN + 5 * HOUR)).toMatchObject({ news: true, away: { runs: 2, finished: 0 } })

  const planned = did('Planned', BEGAN + 6 * HOUR, FINISHED)
  store.addFollowUp({
    ...{ id: randomUUID(), chatId: planned.chatId, title: 'Look at CI', prompt: 'Look', dueAt: BEGAN + 7 * HOUR },
    ...{ onlyReads: true, status: 'failed', reason: 'The account was removed', turnId: randomUUID(), createdAt: BEGAN },
  })
  expect(report(BEGAN + 8 * HOUR).trouble.find(({ name }) => name === 'Planned')).toMatchObject({
    ...{ tone: 'failed', what: 'Did not look at something again, as its agent had planned', at: BEGAN + 7 * HOUR },
    detail: 'Look at CI: The account was removed',
  })

  // A key that spent something, which nobody was told meanwhile. Its budget is told from the last fifth of it on.
  const key = { id: randomUUID(), family: 'claude', label: 'My key', home: null, budget: 10, keyHint: 'abcd' } as const
  store.addAccount(key)
  const ofKey = (hours: number) => report(BEGAN + hours * HOUR).trouble.find(({ name }) => name === 'My key')
  const spends = task('Spends')
  const spend = (hours: number, usd: number) =>
    turnOf(key.id, spends.chatId, BEGAN + hours * HOUR, { type: 'cost', usd } as TurnEvent, FINISHED)
  expect(report(BEGAN + 9 * HOUR).spent).toBe(0)
  spend(9, 7.9)
  expect([report(BEGAN + 10 * HOUR).spent, ofKey(10)]).toEqual([7.9, undefined])
  spend(10, 0.5)
  expect(ofKey(11)).toMatchObject({ tone: 'look', what: '84 % of its budget for this month is used' })
  expect(look(BEGAN + 12 * HOUR, BEGAN + 11 * HOUR)).toMatchObject({ news: false, away: { spent: 0 } })
  spend(12, 1.6)
  expect(ofKey(13)).toMatchObject({ tone: 'stands', what: 'Its budget for this month is used up', project: null })
  expect(look(BEGAN + 13 * HOUR, BEGAN + 11 * HOUR)).toMatchObject({ news: true, away: { spent: 1.6 } })
})

test('a pull request is told as GitHub said it last, with how old that is, and so is a time in which nothing ran', () => {
  const { store, known, did, handOver, pull, report, look, at } = setup()
  const old = did('Old', BEGAN - HOUR, FINISHED)
  handOver()
  pull(old.workspaceId, 'green', BEGAN - HOUR)
  const states: BotPull['state'][] = ['green', 'green', 'none', 'running', 'merged', 'closed']
  for (const [n, state] of states.entries()) {
    const { workspaceId } = did(`Task ${n}`, BEGAN + HOUR, FINISHED)
    pull(workspaceId, state, BEGAN + 2 * HOUR, BEGAN + (state === 'merged' ? 2 : 3 + n) * HOUR)
  }
  expect(report(BEGAN + 9 * HOUR).pulls).toEqual({
    ...{ green: 2, red: 0, running: 1, none: 1, merged: 1, closed: 1 },
    // Of those in which something may still change.
    ...{ at: BEGAN + 3 * HOUR, silent: null },
  })
  known.pulls.silent = BEGAN + 4 * HOUR
  expect(report(BEGAN + 9 * HOUR).pulls.silent).toBe(BEGAN + 4 * HOUR)
  expect(look(BEGAN + 9 * HOUR, BEGAN + 8 * HOUR)).toMatchObject({
    news: false,
    away: { pulls: { green: 0, at: null } },
  })

  // The times in which nothing ran, only as far as they are in what is told.
  at(BEGAN + 9 * HOUR)
  const { time } = store.getAway()
  const off = [
    { from: BEGAN + HOUR, to: BEGAN + 2 * HOUR, why: 'slept' as const },
    { from: BEGAN + 5 * HOUR, to: BEGAN + 7 * HOUR, why: 'off' as const },
  ]
  store.changeAway({ time: time && { ...time, off } })
  expect(report(BEGAN + 9 * HOUR).off).toEqual(off)
  expect(look(BEGAN + 9 * HOUR, BEGAN + 6 * HOUR)?.away.off).toEqual([{ ...off[1], from: BEGAN + 6 * HOUR }])
})
