import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type BotPull, type Chat, type DecisionCategory, PERMISSION, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DECIDE_YOURSELF } from '../src/instructions.ts'
import { type KnownPull, type KnownPulls, Store } from '../src/store.ts'
import { TaskStates } from '../src/task-states.ts'
import { inOrder } from '../src/vecdo-bot-pulls.ts'
import { whileAway } from '../src/while-away.ts'
import type { Left } from '../src/work-left.ts'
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
/** One that failed because a service of the project was not there, which says nothing of the code. */
const lacks = (name: string, needs = 'shop-db on port 5432, where nobody answers'): TurnEvent =>
  ({ ...check(name, false), needs }) as TurnEvent
/** An answer that asks the user these things, each of which only they can do. */
const leaves = (...things: string[]): TurnEvent => {
  const items = things.map((text) => ({ text, waits: true }))
  const status = JSON.stringify({ done: { items: ['It is built'] }, decide: { title: 'Yours', items } })
  return { type: 'text.delta', text: `Done.\n\n\`\`\`vecdo-status\n${status}\n\`\`\`\n` }
}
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
  /** What the engine knows besides the database, also since when nothing moves in a turn and what did not go in. */
  const known = {
    pulls: { list: [], silent: null } as KnownPulls,
    stands: (_turnId: string): number | null => null,
    left: (_chat: Chat): Left | null => null,
    problem: null as string | null,
  }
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
  /** "Got it", for all until then. */
  const putAway = (seen: number) => {
    now = seen
    const { time } = store.getAway()
    if (time) store.changeAway({ time: { ...time, from: seen, since: seen } })
  }
  const pull = (workspaceId: string, state: BotPull['state'], since: number, at = since): KnownPull => {
    const it = { number: 7, title: 'It', url: 'https://github.com/o/shop/pull/7', sha: 'a' }
    const made = { workspaceId, project: 'shop', ...it, state, since, at }
    known.pulls.list.push(made)
    return made
  }
  const pullsOf = (id: string) => inOrder(known.pulls.list.filter(({ workspaceId }) => workspaceId === id))
  const left = (chat: Chat) => known.left(chat)
  // The same that every list shows, so that the card never says something else.
  const states = new TaskStates({
    ...{ store, stands: (turnId) => known.stands(turnId), goesOn: () => 'no', left: { of: left } },
    pulls: {
      ...{
        known: () => known.pulls,
        of: pullsOf,
        askedAt: () => null,
        isOnGitHub: () => false,
        hasPushed: () => false,
      },
      ...{ finds: async () => {}, lookAt: async () => {} },
    },
  })
  onTestFinished(() => states.close())
  const look = (at: number, since?: number, until?: number) => {
    now = at
    states.look()
    const { pulls, problem } = known
    return whileAway(store, { pulls, pullsOf, stateOf: (chat) => states.of(chat), left, problem }, at, since, until)
  }
  const report = (at: number) => {
    const found = look(at)
    if (!found) throw new Error('There is no such time')
    return found.away
  }
  /** What is told one by one, short. */
  const trouble = (at: number) => report(at).trouble.map(({ tone, name, what }) => `${tone} ${name}: ${what}`)
  return {
    ...{ store, known, account, shop, project, task, turn, turnOf, did, bot, computer, handOver, putAway, pull },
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
  expect(report(BEGAN + 9 * HOUR)).toMatchObject({ finished: 3, working: 1, pulls: { green: 1, red: 0 } })
  // Nobody but they merge that one, so it is told as theirs, and it has finished all the same.
  const merge = 'yours Green: Finished, and leaves this to you: merge #7'
  expect(trouble(BEGAN + 9 * HOUR)).toEqual([merge])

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
    merge,
  ])
  expect(report(BEGAN + 9 * HOUR)).toMatchObject({ finished: 3, troubles: { failed: 1, stands: 0, look: 4, yours: 1 } })
  // Since when: the checks failed an hour after the task had finished.
  expect(report(BEGAN + 9 * HOUR).trouble[0]).toMatchObject({ at: BEGAN + 4 * HOUR, workspaceId: red.workspaceId })
})

test('the numbers are of when they were away last, and stay while they work on, but what went wrong goes on', () => {
  const { turn, did, pull, handOver, putAway, look } = setup()
  handOver()
  // They were there until midnight, and came back at eight in the morning.
  const [left, back] = [BEGAN + 2 * HOUR, BEGAN + 10 * HOUR]
  const away = (now: number) => look(now, left, back)?.away
  did('In the evening', BEGAN + HOUR, FINISHED)
  const merged = did('At night', BEGAN + 3 * HOUR, { type: 'cost', usd: 2 } as TurnEvent, FINISHED)
  pull(merged.workspaceId, 'merged', BEGAN + 4 * HOUR)
  const goesOn = did('They go on with it', BEGAN + 5 * HOUR, FINISHED)
  const unfit = did('Its checks failed', BEGAN + 6 * HOUR, check('test', false), FINISHED)
  const long = did('Ends after they are back', back - 1, FINISHED)
  const night = { finished: 2, pulls: { merged: 1, red: 0 }, spent: 2, from: left, to: back, since: BEGAN, open: true }
  expect(away(back)).toMatchObject({ ...night, at: back, troubles: { failed: 0, stands: 0, look: 1 } })

  // In the morning: two of them work again, one of which was no good news at night, and another one fails.
  turn(goesOn.chatId, back + HOUR)
  turn(unfit.chatId, back + HOUR)
  turn(long.chatId, back + HOUR, { type: 'cost', usd: 5 } as TurnEvent, FINISHED)
  const red = did('Fails while they are there', back + HOUR, FINISHED)
  pull(red.workspaceId, 'red', back + 2 * HOUR)
  did('By day', back + HOUR, FINISHED)
  const noon = away(back + 4 * HOUR)
  expect(noon).toMatchObject({ ...night, at: back + 4 * HOUR, working: 2, troubles: { failed: 1, look: 0 } })
  expect(noon?.trouble.map(({ name }) => name)).toEqual(['Fails while they are there'])
  // "Got it" puts away all of what stood there, also what went wrong after they came back.
  putAway(back + 4 * HOUR)
  expect(away(back + 5 * HOUR)).toMatchObject({ finished: 0, trouble: [], troubles: { failed: 0 }, before: 1 })
})

test('away after it was over, or before it began, is no time of which there are numbers', () => {
  const { store, did, handOver, at, look } = setup()
  const away = (now: number, left: number, back: number) => look(now, left, back)?.away
  // Until two in the morning.
  const over = BEGAN + 4 * HOUR
  handOver(BEGAN, over)
  did('In it', BEGAN + 3 * HOUR, FINISHED)
  did('After it', BEGAN + 5 * HOUR, FINISHED)
  const morning = BEGAN + 10 * HOUR
  at(over)
  store.setEverything(null, over)
  expect(away(morning, BEGAN + 2 * HOUR, morning)).toMatchObject({ open: false, to: over, at: over, finished: 1 })
  const asked = away(morning, BEGAN + 9 * HOUR, morning)
  expect([asked?.finished, (asked?.to ?? 0) - (asked?.from ?? 0)]).toEqual([0, 0])
  const before = away(morning, BEGAN - 5 * HOUR, BEGAN - HOUR)
  expect([before?.finished, before?.from, before?.to]).toEqual([0, BEGAN, BEGAN])
})

test('a check that lacked a service of the project is told with what it needs, and not as one that failed', () => {
  const { did, handOver, pull, trouble } = setup()
  handOver()
  did('Lacks', BEGAN + HOUR, check('lint', true), lacks('test'), FINISHED)
  did('Same', BEGAN + HOUR - 1, lacks('test'), lacks('e2e'), FINISHED)
  did('Two', BEGAN + HOUR + 1, lacks('test'), lacks('e2e', 'Docker, which is closed'), FINISHED)
  did('Came back', BEGAN + HOUR + 2, lacks('test'), check('test', true), FINISHED)
  const green = did('Green', BEGAN + HOUR + 3, lacks('test'), FINISHED)
  Object.assign(pull(green.workspaceId, 'green', BEGAN + 2 * HOUR), { passed: true, covers: green.turn.id })
  // What GitHub said of an older commit says nothing of this one.
  const older = did('Older', BEGAN + HOUR + 4, lacks('test'), FINISHED)
  Object.assign(pull(older.workspaceId, 'green', BEGAN + 2 * HOUR), { passed: true, covers: 'another turn' })
  const needs = 'needs shop-db on port 5432, where nobody answers'
  expect(trouble(BEGAN + 9 * HOUR)).toEqual([
    `look Older: Finished, but its check test ${needs}`,
    `look Two: Finished, but its check test ${needs}; its check e2e needs Docker, which is closed`,
    `look Lacks: Finished, but its check test ${needs}`,
    'look Same: Finished, but its checks test and e2e need shop-db on port 5432, where nobody answers',
    'yours Green: Finished, and leaves this to you: merge #7',
  ])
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
  const place = did('Place', BEGAN + 23 * MINUTE + 1, failed('limit', 'You have hit your limit'))
  for (const more of [{ until: BEGAN + HOUR }, { until: null, waitsFor: 'agents' as const }])
    store.append(place.turn, { type: 'turn.waits', accountId: place.turn.accountId, ...more })
  did('Stays', BEGAN + 24 * MINUTE, failed('limit', 'The budget of this key is used up'))
  const week = did('Week', BEGAN + 24 * MINUTE + 1, failed('limit', 'You have hit your limit'))
  const kept = { accountId: week.turn.accountId, until: BEGAN + 40 * HOUR, waitsFor: 'kept' as const }
  store.append(week.turn, { type: 'turn.waits', ...kept })
  const out = did('Signed out', BEGAN + 24 * MINUTE + 2, failed('limit', 'You have hit your limit'))
  store.append(out.turn, { type: 'turn.waits', ...kept, until: null, waitsFor: 'signIn' })
  // It waited, until the user turned that off.
  const no = did('No more', BEGAN + 24 * MINUTE + 3, failed('limit', 'You have hit your limit'))
  store.append(no.turn, { type: 'turn.waits', accountId: no.turn.accountId, until: BEGAN + 10 * HOUR })
  const why = 'Going on after a limit is turned off in Settings, so this chat waits for you.'
  store.append(no.turn, { type: 'notice', text: why, needsYou: true, stays: true })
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
  store.append(stopped.turn, { type: 'turn.stopped', by: 'user', byTask: true, byBot: true })
  const own = did('Stopped by the user', BEGAN + 29 * MINUTE)
  store.append(own.turn, { type: 'turn.stopped', by: 'user' })
  // Its main chat stopped this one, which stands still like the others, although the row of the bot is of another turn.
  const other = did('Stopped by a task', BEGAN + 29 * MINUTE)
  store.append(other.turn, { type: 'turn.stopped', by: 'user', byTask: true })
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
  store.append(waits.turn, leaves('Sign in to the bank'))
  store.append(waits.turn, { type: 'jobs', jobs: [{ id: 'a', title: 'Watch', since: 1 }], waiting: true })

  // One in which nothing moves may be at a long command, so it stands still only after a while, as in every list.
  expect(trouble(BEGAN + 2 * HOUR).filter((line) => /Hangs/.test(line))).toEqual([])
  expect(report(BEGAN + 2 * HOUR)).toMatchObject({ working: 2, troubles: { stands: 14 } })
  const at = BEGAN + 3 * HOUR
  expect(trouble(at)).toEqual([
    'failed Checks: Stopped, because its checks still fail',
    'failed Broke: Failed',
    'stands Watches: Waits for something that only you can do',
    'stands Asks: Waits for your answer',
    'stands Hangs: Nothing moves in it any more',
    'stands Stopped by a task: Stopped by the agent of another task',
    'stands Stopped: Stopped by Vecdo Bot',
    'stands Mine: Paused by you, until you resume it',
    'stands Login: Paused with its account',
    'stands Flood: Paused by Vecdo, until you let it go on',
    'stands No more: Stopped at a limit, and does not go on by itself',
    'stands Signed out: Stopped at a limit, and its account is signed out now',
    'stands Week: Waits, because its account has only left what you keep for yourself',
    'stands Stays: Stopped at a limit, and does not go on by itself',
    // Its limit has reset, and that is not what it waits for any more.
    'stands Place: Waits for a place among the agents of Vecdo Bot',
    'stands Late: Still waits at a limit that should have reset',
    'stands Limit: Waits until its limit resets',
  ])
  const found = report(at)
  expect(found).toMatchObject({ finished: 0, working: 1, troubles: { failed: 2, stands: 15, look: 0, yours: 0 } })
  const of = (name: string) => found.trouble.find((one) => one.name === name)
  // In one line, as content, and without what looks like a key.
  expect(of('Broke')?.detail).toContain('<b>No</b> Authorization: Bearer')
  expect(JSON.stringify(found)).not.toContain(key)
  expect([of('Stopped')?.detail, of('Stopped by a task')?.detail]).toEqual(['It goes in circles', null])
  expect([of('Asks')?.detail, of('Watches')?.detail]).toEqual(['Which colour?', 'Sign in to the bank'])
  expect([of('Limit')?.until, of('Late')?.until]).toEqual([BEGAN + 10 * HOUR, null])
  expect([of('Week')?.until, of('Signed out')?.until]).toEqual([BEGAN + 40 * HOUR, null])

  // It waits for its turn to go on by itself: nothing is wrong with it for now.
  store.setLined(broke.chatId, { since: at, before: 0, waitsFor: 'computer' })
  expect(trouble(at).filter((line) => /Broke/.test(line))).toEqual([])
  expect(report(at).working).toBe(2)
  store.setLined(broke.chatId, null)
  expect(trouble(at).filter((line) => /Broke/.test(line))).toHaveLength(1)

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
  known.problem = 'It has no account to work on now: Saya has 0% left.'
  expect(report(at + 5 * MINUTE).bot).toMatchObject({
    what: 'Vecdo Bot has no account to work on',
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

// The six things of 2027-01-01 that the owner asked about: "what are they?" Most of them needed nothing any more.
test('what became of the work after its turn counts, and what nobody can prove stays told with what is not known', () => {
  const { store, known, did, handOver, pull, report, trouble } = setup()
  handOver()
  const IN: Left = { commits: 0, files: 0, read: true, asked: false }
  const work = new Map<string, Left>()
  known.left = ({ id }) => work.get(id) ?? null
  const byBot: TurnEvent = { type: 'turn.stopped', by: 'user', byTask: true, byBot: true }
  const noAnswer = reviewed(false)[0] as TurnEvent
  const over = BEGAN + 3 * HOUR
  // Merged after a review that gave no answer, like #385, and also with checks that had failed: who let it in saw that.
  const merged = did('Merged', BEGAN + HOUR, noAnswer, FINISHED)
  const red = did('Merged red', BEGAN + HOUR, check('test', false), ...reviewed(false), FINISHED)
  for (const { workspaceId } of [merged, red]) pull(workspaceId, 'merged', over)
  // Closed, with a review that still found something, like #334, and stopped after it was merged, like #326.
  const closed = did('Closed', BEGAN + HOUR, ...reviewed(false), ...reviewed(false, { fixes: true }), FINISHED)
  const stopped = did('Stopped', BEGAN + 2 * HOUR, byBot)
  const half = did('Half', BEGAN + 2 * HOUR - 1, byBot)
  const broke = did('Broke', BEGAN + HOUR, failed('invalid', 'No'))
  pull(stopped.workspaceId, 'merged', BEGAN + HOUR)
  pull(half.workspaceId, 'closed', BEGAN + HOUR)
  pull(closed.workspaceId, 'closed', over)
  pull(broke.workspaceId, 'merged', over)
  // Its fixes of what the review found nobody has looked at, and nothing became of it since. It stays as it is.
  did('Fixed', BEGAN + HOUR, ...reviewed(false), FINISHED)
  // What came after the merge is in no pull request, so that one settles nothing of it.
  const after = did('After it', BEGAN + 4 * HOUR, check('test', false), FINISHED)
  pull(after.workspaceId, 'merged', over)

  // As long as nobody has looked into their folders, each stays, with what is known of it.
  expect(trouble(BEGAN + 5 * HOUR)).toEqual([
    'failed Broke: Failed',
    'stands Stopped: Stopped by Vecdo Bot. #7 was merged',
    'stands Half: Stopped by Vecdo Bot. #7 was closed without being merged',
    'look After it: Finished, but its last checks did not pass',
    'look Closed: Finished, but its review still finds problems. #7 was closed without being merged',
    'look Fixed: Finished, but nobody looked again at what its review found',
  ])
  for (const { chatId } of [merged, red, closed, stopped, broke]) work.set(chatId, IN)
  work.set(half.chatId, { ...IN, files: 7 })
  expect(trouble(BEGAN + 5 * HOUR)).toEqual([
    'stands Half: Stopped by Vecdo Bot. #7 was closed without being merged, and 7 files are not committed',
    'look After it: Finished, but its last checks did not pass',
    'look Fixed: Finished, but nobody looked again at what its review found',
  ])
  expect(report(BEGAN + 5 * HOUR)).toMatchObject({ finished: 3, troubles: { failed: 0, stands: 1, look: 2, yours: 0 } })
  // Nobody can read one of its folders, or something was asked of it after the merge: that is no proof either.
  work.set(stopped.chatId, { ...IN, read: false })
  work.set(broke.chatId, { ...IN, asked: true })
  expect(trouble(BEGAN + 5 * HOUR).filter((line) => /Stopped:|Broke/.test(line))).toEqual([
    'failed Broke: Failed',
    'stands Stopped: Stopped by Vecdo Bot. #7 was merged, and not all of its folders can be read',
  ])
  expect(store.getAway().time).not.toBeNull()
})

test('one that waits for what comes by itself does not stand still, and is counted as that', () => {
  const { store, known, task, turn, did, handOver, pull, report, trouble, look } = setup()
  handOver()
  // Like the one that watched the checks of the main branch after a merge, which say nothing for an hour.
  const watches = did('Watches', BEGAN + HOUR)
  const jobs = [{ id: 'a', title: 'Waits for the CI of main', since: 1 }]
  store.append(watches.turn, { type: 'jobs', jobs, waiting: true })
  known.stands = (turnId) => (turnId === watches.turn.id ? BEGAN + HOUR + MINUTE : null)
  pull(did('Checks run', BEGAN + HOUR, FINISHED).workspaceId, 'running', BEGAN + 2 * HOUR)
  const plans = did('Looks again', BEGAN + HOUR, FINISHED)
  const plan = { id: randomUUID(), chatId: plans.chatId, title: 'The numbers', prompt: 'Look', dueAt: BEGAN + DAY }
  const waits = { status: 'waiting' as const, reason: null, turnId: plans.turn.id, createdAt: BEGAN + HOUR }
  store.addFollowUp({ ...plan, onlyReads: true, ...waits })
  // A main chat is not done before its tasks are.
  const main = task('Main')
  turn(main.chatId, BEGAN + HOUR, FINISHED)
  turn(task('Part', { leadChatId: main.chatId }).chatId, BEGAN + 2 * HOUR)
  expect(trouble(BEGAN + 2 * HOUR + MINUTE)).toEqual([])
  expect(report(BEGAN + 2 * HOUR + MINUTE)).toMatchObject({ finished: 0, working: 1, watched: 4 })
  // That one waits is no news of a day.
  expect(look(BEGAN + 2 * HOUR + MINUTE, BEGAN + 2 * HOUR + 1)?.news).toBe(false)

  // Its command says nothing for so long that somebody has to look.
  expect(trouble(BEGAN + 3 * HOUR + MINUTE)).toEqual(['stands Watches: Its command says nothing any more'])
  expect(report(BEGAN + 3 * HOUR + MINUTE)).toMatchObject({ working: 1, watched: 3 })
  expect(report(BEGAN + 3 * HOUR + MINUTE).trouble[0]?.detail).toBe('Waits for the CI of main')
})

test('a question is told once, of the task that asks it, and its main chat goes on meanwhile', () => {
  const { store, task, turn, handOver, report, trouble } = setup()
  handOver()
  const main = task('Main')
  const its = turn(main.chatId, BEGAN + HOUR)
  const part = turn(task('Part', { leadChatId: main.chatId }).chatId, BEGAN + HOUR + 1)
  const asks = { category: 'question' as const, title: 'Which colour?', detail: null, options: [], multiple: false }
  store.addDecision(part, { id: randomUUID(), ...asks })
  // Every list shows the question at both, because it is answered in either, and it is one thing that stands still.
  expect(trouble(BEGAN + 2 * HOUR)).toEqual(['stands Part: Waits for your answer'])
  expect(report(BEGAN + 2 * HOUR)).toMatchObject({ working: 1, watched: 0, troubles: { stands: 1 } })
  // It works no more than that its command runs.
  const jobs = [{ id: 'a', title: 'The tests', since: BEGAN + HOUR }]
  store.append(its, { type: 'jobs', jobs, waiting: true })
  expect(trouble(BEGAN + 2 * HOUR)).toEqual(['stands Part: Waits for your answer'])
  expect(report(BEGAN + 2 * HOUR)).toMatchObject({ working: 0, watched: 1, troubles: { stands: 1 } })
  // What it asks itself is told of it.
  store.addDecision(its, { id: randomUUID(), ...asks, title: 'Which size?' })
  expect(trouble(BEGAN + 2 * HOUR)).toEqual([
    'stands Main: Waits for your answer',
    'stands Part: Waits for your answer',
  ])
})

test('a pull request that nobody brings on by itself is told as what there is to do with it', () => {
  const { did, handOver, pull, report, trouble } = setup()
  handOver()
  const made = (name: string, state: BotPull['state'], more: Partial<KnownPull> = {}) =>
    Object.assign(pull(did(name, BEGAN + HOUR, FINISHED).workspaceId, state, BEGAN + 2 * HOUR), more)
  made('Conflicts', 'green', { conflicts: true })
  made('Draft', 'green', { draft: true })
  made('Unchecked', 'none')
  made('Asked', 'green', { review: 'asked' })
  // It does not count as finished, whatever its agent said: its pull request cannot go in as it is.
  expect(trouble(BEGAN + 3 * HOUR).toSorted()).toEqual([
    'look Conflicts: Finished, but #7 has conflicts',
    'yours Draft: Finished, and leaves this to you: #7 is a draft',
    'yours Unchecked: Finished, and leaves this to you: merge #7',
  ])
  expect(report(BEGAN + 3 * HOUR)).toMatchObject({ finished: 2, watched: 1, troubles: { look: 1, yours: 2 } })
})

test('one that finished and leaves something to the user says so, and still counts as finished', () => {
  const { store, bot, task, turn, did, handOver, putAway, pull, report, trouble } = setup()
  store.changeSettings({ wakeLeads: true })
  handOver()
  const key = `sk-ant-api03-${'A1b2C3d4'.repeat(6)}`
  const one = did('One', BEGAN + HOUR, leaves(`Which <b>plan</b>?\nThe key is ${key}`), FINISHED)
  did('Two', BEGAN + HOUR + 1, leaves('Merge it?', 'Which name?'), FINISHED)
  did('None', BEGAN + HOUR + 2, leaves(), FINISHED)
  // What speaks against it counts more, and what it leaves is told with it.
  did('Unchecked', BEGAN + HOUR + 3, check('test', false), leaves('Which size?'), FINISHED)
  const red = did('Red', BEGAN + HOUR + 4, leaves('Merge it?', 'Which name?'), FINISHED)
  pull(red.workspaceId, 'red', BEGAN + 2 * HOUR)
  // The main chat of this one reads what it leaves, and passes on what is the user's. One of the bot it does not.
  const main = task('Main')
  turn(main.chatId, BEGAN + HOUR, FINISHED)
  const part = task('Part', { leadChatId: main.chatId })
  const { id: turnId } = turn(part.chatId, BEGAN + HOUR + 5, leaves('Which colour?'), FINISHED)
  // Its end was told there, and so was a question of it, which the bot had answered before the main chat was woken.
  const about = { chatId: part.chatId, turnId }
  const [wake, asked] = [randomUUID(), randomUUID()]
  const told = { chatId: main.chatId, about, dueAt: BEGAN }
  store.addWake({ id: wake, kind: 'task.finished', ...told })
  store.addWake({ id: asked, kind: 'task.asks', ...told })
  store.changeWakes([wake], { status: 'sent' })
  store.changeWakes([asked], { status: 'dropped' })
  turn(task('Of the bot', { leadChatId: bot.chatId }).chatId, BEGAN + HOUR + 6, leaves('Which colour?'), FINISHED)
  expect(trouble(BEGAN + 3 * HOUR)).toEqual([
    'failed Red: Finished, but the checks of its pull request #7 failed, and it leaves 2 things for you to decide',
    'look Unchecked: Finished, but its last checks did not pass, and it leaves something for you to decide',
    'yours Of the bot: Finished, and leaves something for you to decide',
    'yours Two: Finished, and leaves 2 things for you to decide',
    'yours One: Finished, and leaves something for you to decide',
  ])
  const found = report(BEGAN + 3 * HOUR)
  // One, Two, None, Main, Part and the one of the bot.
  expect(found).toMatchObject({ finished: 6, troubles: { failed: 1, stands: 0, look: 1, yours: 3 } })
  const of = (name: string) => found.trouble.find((it) => it.name === name)?.detail
  expect(of('One')).toContain('Which <b>plan</b>? The key is')
  expect(JSON.stringify(found)).not.toContain(key)
  expect([of('Two'), of('Unchecked'), of('Red')]).toEqual(['Merge it?', 'Which size?', 'Merge it?'])

  // The main chat broke before it heard of it: as long as it does not work again, nobody passes it on.
  store.changeWakes([wake], { status: 'waiting' })
  const passedOn = 'yours Part: Finished, and leaves something for you to decide'
  expect(trouble(BEGAN + 3 * HOUR)).toContain(passedOn)
  const again = turn(main.chatId, BEGAN + 3 * HOUR)
  expect(trouble(BEGAN + 3 * HOUR + MINUTE)).not.toContain(passedOn)
  store.append(again, FINISHED)
  expect(trouble(BEGAN + 3 * HOUR + MINUTE)).toContain(passedOn)
  // Told in a turn that broke or was stopped, it was not passed on either, until that chat ends a turn well.
  const broken: TurnEvent[] = [failed('invalid', 'No'), { type: 'turn.stopped', by: 'user', byTask: true, byBot: true }]
  for (const [n, event] of broken.entries()) {
    const heard = turn(main.chatId, BEGAN + 3 * HOUR + (n + 2) * MINUTE, event)
    store.changeWakes([wake], { status: 'sent', turnId: heard.id })
    expect(trouble(BEGAN + 3 * HOUR + 10 * MINUTE)).toContain(passedOn)
  }
  const well = turn(main.chatId, BEGAN + 3 * HOUR + 10 * MINUTE, FINISHED)
  expect(trouble(BEGAN + 3 * HOUR + 20 * MINUTE)).not.toContain(passedOn)
  // It stays passed on when a later turn breaks.
  store.changeWakes([wake], { turnId: well.id })
  turn(main.chatId, BEGAN + 3 * HOUR + 20 * MINUTE, failed('invalid', 'No'))
  expect(trouble(BEGAN + 3 * HOUR + 30 * MINUTE)).not.toContain(passedOn)
  // Without a login that could tell it, it never heard of it.
  store.changeWakes([wake], { status: 'dropped', turnId: null })
  expect(trouble(BEGAN + 3 * HOUR + 30 * MINUTE)).toContain(passedOn)

  // One that manages it only since then never heard of its end, also once it works well.
  const later = task('Later', { leadChatId: main.chatId })
  turn(later.chatId, BEGAN + 3 * HOUR + 30 * MINUTE, leaves('Which font?'), FINISHED)
  turn(main.chatId, BEGAN + 3 * HOUR + 40 * MINUTE, FINISHED)
  expect(trouble(BEGAN + 3 * HOUR + 50 * MINUTE).filter((line) => /Part|Later/.test(line))).toEqual([
    'yours Later: Finished, and leaves something for you to decide',
    passedOn,
  ])

  // Nobody would wake that main chat any more, so nobody passes it on.
  store.archiveWorkspace(main.workspaceId, BEGAN + 3 * HOUR)
  expect(trouble(BEGAN + 4 * HOUR)).toContain(passedOn)

  // They answered it there, and what they have seen is put away, without a word of what had gone wrong before.
  turn(one.chatId, BEGAN + 4 * HOUR, FINISHED)
  expect(trouble(BEGAN + 5 * HOUR).filter((line) => line.includes('One'))).toEqual([])
  const seen = BEGAN + 5 * HOUR
  putAway(seen)
  // Only the one whose pull request is still red.
  expect(report(seen + HOUR)).toMatchObject({ finished: 0, trouble: [], before: 1 })
})

test('what was wrong before is only a number, and stays told over another day and another time', () => {
  const { store, turn, did, handOver, putAway, look, report, trouble } = setup()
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

  // Put away, it is a number too, until somebody goes on with it. So is what an agent stopped, and not what they did.
  const [byAgent, byUser] = [did('Stopped', BEGAN + 2 * DAY), did('Stopped by the user', BEGAN + 2 * DAY)]
  store.append(byAgent.turn, { type: 'turn.stopped', by: 'user', byTask: true })
  store.append(byUser.turn, { type: 'turn.stopped', by: 'user' })
  const seen = BEGAN + 2 * DAY + HOUR
  putAway(seen)
  expect(report(seen + HOUR)).toMatchObject({ before: 3, trouble: [], troubles: { failed: 0 } })
  turn(broke.chatId, seen + HOUR, FINISHED)
  expect(report(seen + 2 * HOUR)).toMatchObject({ before: 2, finished: 1 })
})

test('what ended while they were there and asked, between two times, is not told as if they had been away', () => {
  const { store, account, did, handOver, putAway, look, report, trouble } = setup()
  handOver()
  did('Broke', BEGAN + HOUR, failed('invalid', 'No'))
  did('Asks', BEGAN + HOUR, leaves('Which plan?'), FINISHED)
  const long = did('Long', BEGAN + HOUR)
  store.setEverything(null, BEGAN + 9 * HOUR)
  // Theirs again, for a day: they are told of all of this as always.
  did('Of the day', BEGAN + 10 * HOUR, leaves('Which name?'), FINISHED)
  const own = did('Broke by day', BEGAN + 11 * HOUR, failed('invalid', 'No'))
  store.append(long.turn, failed('invalid', 'No'))
  handOver(BEGAN + DAY)
  did('Of the night', BEGAN + 26 * HOUR, leaves('Which size?'), FINISHED)
  // What they never put away of the first is told, and of the day only how much is still wrong.
  expect(trouble(BEGAN + 30 * HOUR)).toEqual([
    'failed Broke: Failed',
    'yours Of the night: Finished, and leaves something for you to decide',
    'yours Asks: Finished, and leaves something for you to decide',
  ])
  expect(report(BEGAN + 30 * HOUR)).toMatchObject({ finished: 1, before: 2, troubles: { failed: 1, yours: 2 } })
  // Also with a third time after it. What still works in one is told once it ends in another.
  store.setEverything(null, BEGAN + 31 * HOUR)
  did('Of the next day', BEGAN + 32 * HOUR, failed('invalid', 'No'))
  handOver(BEGAN + 2 * DAY)
  store.append(store.startTurn({ ...own.turn, id: randomUUID(), text: 'Again', accountId: account } as never), FINISHED)
  expect(report(BEGAN + 3 * DAY)).toMatchObject({ finished: 1, before: 2, troubles: { failed: 1, yours: 2 } })
  putAway(BEGAN + 3 * DAY)
  expect(report(BEGAN + 4 * DAY)).toMatchObject({ trouble: [], before: 3 })
  expect(look(BEGAN + 4 * DAY)?.news).toBe(false)
})

test('what gets worse while they are there again stays on the list, when they never put it away', () => {
  const { store, did, handOver, pull, look } = setup()
  handOver()
  const asks = did('Asks', BEGAN + HOUR, ...reviewed(false), leaves('Which plan?'), FINISHED)
  store.setEverything(null, BEGAN + 9 * HOUR)
  pull(asks.workspaceId, 'red', BEGAN + 10 * HOUR)
  handOver(BEGAN + 11 * HOUR)
  const found = look(BEGAN + 12 * HOUR)
  expect(found).toMatchObject({ news: false, away: { before: 0, troubles: { failed: 1, yours: 0 } } })
  expect(found?.away.trouble[0]?.what).toBe(
    'Finished, but the checks of its pull request #7 failed, and nobody looked again at what its review found, and it leaves something for you to decide',
  )
})

test('many that went wrong push neither what waits for a decision nor what no other list has out of the list', () => {
  const { store, account, shop, did, handOver, report, at } = setup()
  handOver()
  const schedule = { days: [1], times: ['09:00'] }
  const nightly = { id: randomUUID(), projectId: shop, name: 'Nightly', prompt: 'Look', schedule, accountId: account }
  store.saveAutomation({ ...nightly, model: 'opus', branch: null } as never)
  at(BEGAN)
  store.stopAutomation(nightly.id, 'The run could not start: no branch')
  for (let n = 0; n < 52; n++) did(`Broke ${n}`, BEGAN + n * MINUTE, failed('invalid', 'No'))
  did('Asks', BEGAN + HOUR, leaves('Which plan?'), FINISHED)
  const { trouble, troubles } = report(BEGAN + 3 * HOUR)
  expect([trouble.length, trouble.at(-1)?.name]).toEqual([51, 'Asks'])
  // It is the oldest of them, so it stands last among them.
  expect(trouble.slice(0, 50).map(({ name }) => name)).toEqual([
    ...Array.from({ length: 49 }, (_, n) => `Broke ${51 - n}`),
    'Nightly',
  ])
  expect(troubles).toMatchObject({ failed: 53, yours: 1 })
})

test('a run that Vecdo put away by itself is told when it went wrong, and one that the user put away is not', () => {
  const { store, account, shop, task, turn, handOver, putAway, report, trouble } = setup()
  const schedule = { days: [1], times: ['09:00'] }
  const { id: nightly } = store.saveAutomation({
    ...{ id: randomUUID(), projectId: shop, name: 'Nightly', prompt: 'Look', schedule, accountId: account },
    ...{ model: 'opus', branch: null },
  } as never)
  const run = (name: string, at: number, ...events: TurnEvent[]) => {
    const made = task(name, { automationId: nightly })
    turn(made.chatId, at, ...events)
    return made
  }
  handOver()
  const [broke, asks, seen] = [
    run('Broke', BEGAN + HOUR, failed('invalid', 'No')),
    run('Asks', BEGAN + 2 * HOUR, leaves('Which plan?'), FINISHED),
    run('Seen', BEGAN + 3 * HOUR, failed('invalid', 'No')),
  ]
  run('Good', BEGAN + 4 * HOUR, FINISHED)
  for (const { workspaceId } of [broke, asks]) store.markTidied(store.archiveWorkspace(workspaceId, BEGAN + 4 * HOUR))
  store.archiveWorkspace(seen.workspaceId, BEGAN + 4 * HOUR)
  expect(trouble(BEGAN + 5 * HOUR)).toEqual([
    'failed Broke: Failed',
    'yours Asks: Finished, and leaves something for you to decide',
  ])
  // They opened it again and put it away themselves.
  store.archiveWorkspace(broke.workspaceId, null)
  store.archiveWorkspace(broke.workspaceId, BEGAN + 5 * HOUR)
  expect(trouble(BEGAN + 6 * HOUR)).toEqual(['yours Asks: Finished, and leaves something for you to decide'])
  // Seen, it is over: nobody goes on with a run that is put away, so it is no number either.
  store.markTidied(store.archiveWorkspace(run('Late', BEGAN + 6 * HOUR, failed('invalid', 'No')).workspaceId, 1))
  putAway(BEGAN + 7 * HOUR)
  expect(report(BEGAN + 8 * HOUR)).toMatchObject({ trouble: [], before: 0 })
})

test('a task that hangs is news once it hangs, also where the last summary still counted it as working', () => {
  const { known, did, handOver, look } = setup()
  handOver()
  const { turn } = did('Hangs', BEGAN + HOUR)
  const summary = BEGAN + 11 * HOUR
  expect(look(summary)?.away).toMatchObject({ working: 1, trouble: [] })
  // Something moved ten minutes before that, and nothing since.
  known.stands = (id) => (id === turn.id ? summary - 10 * MINUTE : null)
  expect(look(summary)?.away).toMatchObject({ working: 1, trouble: [] })
  expect(look(summary + DAY, summary)).toMatchObject({ news: true, away: { working: 0, troubles: { stands: 1 } } })
  // The day after that nothing is new.
  expect(look(summary + 2 * DAY, summary + DAY)).toMatchObject({ news: false, away: { troubles: { stands: 1 } } })
})

test('only what was handed over with everything counts, also after it is over', () => {
  const { store, known, bot, project, computer, task, turn, did, handOver, report, trouble, look } = setup()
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
  // What became of the bot after that time is over is not told as part of it.
  store.changeBot({ stopped: { at: BEGAN + 12 * HOUR, by: 'user', chatIds: [] } })
  expect(report(BEGAN + 13 * HOUR).bot).toBeNull()
  store.changeBot({ stopped: { at: BEGAN + 7 * HOUR, by: 'user', chatIds: [] } })
  expect(report(BEGAN + 13 * HOUR).bot).toMatchObject({ at: BEGAN + 7 * HOUR })
  store.changeBot({ stopped: null })
  // Nor does it hide what was so in it: that it broke, and that a trip wire had stopped it.
  turn(bot.chatId, BEGAN + 6 * HOUR, failed('invalid', 'By night'))
  expect(report(BEGAN + 13 * HOUR).bot).toMatchObject({ detail: 'By night' })
  turn(bot.chatId, BEGAN + 12 * HOUR, failed('invalid', 'By day'))
  expect(report(BEGAN + 13 * HOUR).bot).toMatchObject({ detail: 'By night', at: BEGAN + 6 * HOUR + MINUTE })
  store.changeBot({
    ...{ halted: { at: BEGAN + 5 * HOUR, why: 'it allowed 15 things.' } },
    stopped: { at: BEGAN + 12 * HOUR, by: 'user', chatIds: [] },
  })
  expect(report(BEGAN + 13 * HOUR).bot).toMatchObject({ detail: 'It allowed 15 things.', at: BEGAN + 5 * HOUR })
  store.changeBot({ halted: null, stopped: null })
  turn(bot.chatId, BEGAN + 13 * HOUR, FINISHED)
  expect(report(BEGAN + 14 * HOUR).bot).toBeNull()
  // That it has no login now is nothing of the night. That it had none then is still told once it has one.
  known.problem = 'It has no account to work on now: Saya has 0% left.'
  expect(report(BEGAN + 14 * HOUR).bot).toBeNull()
  const { time } = store.getAway()
  store.changeAway({ time: time && { ...time, problem: known.problem } })
  known.problem = null
  expect(report(BEGAN + 14 * HOUR).bot).toEqual({
    ...{ what: 'Vecdo Bot had no account to work on', at: BEGAN + 6 * HOUR + MINUTE },
    detail: 'It has no account to work on now: Saya has 0% left.',
  })
  store.changeAway({ time: null })
  expect(look(BEGAN + 12 * HOUR)).toBeNull()
})

test('what the bot allowed and answered is counted from its answers, and Undo only while there is one', () => {
  const { store, shop, did, handOver, putAway, report, at } = setup()
  handOver()
  const { chatId, workspaceId, turn } = did('Asks', BEGAN + HOUR)
  /** Something that was asked and answered at a time. */
  const decided = (
    title: string,
    answer: string,
    {
      category = 'question' as DecisionCategory,
      by = 'bot' as 'bot' | 'user' | 'vecdo' | 'decider',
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
  // The user answered this one themselves, and the Decider this one, like while they had stopped the bot.
  decided('D?', 'Green', { by: 'user' })
  for (const title of ['E?', 'F?']) decided(title, 'Small', { by: 'decider' })
  expect(report(BEGAN + 9 * HOUR)).toMatchObject({
    ...{ allowed: { all: 5, kept: 3, undo: 1 }, answered: { bot: 1, itself: 1, late: 1, decider: 2 }, aside: 2 },
  })
  // What nobody was asked about, not even the bot, is counted from its own log.
  const pass = (more: { backupId?: string } = {}) =>
    store.pass(
      turn,
      { category: 'data', title: 'Delete files?', detail: 'rm old', by: 'fullPermission', ...more },
      'passed',
    )
  at(BEGAN + 2 * HOUR)
  for (const more of [{}, { backupId: there }, { backupId: gone }]) pass(more)
  expect(report(BEGAN + 9 * HOUR)?.done).toEqual({ all: 3, kept: 2, undo: 1 })
  // What was decided before they looked last is not told again, but what is set aside waits for them all the same.
  const seen = BEGAN + 9 * HOUR
  putAway(seen)
  const answered = { bot: 0, itself: 0, late: 0, decider: 0 }
  expect(report(seen + HOUR)).toMatchObject({ allowed: { all: 0 }, done: { all: 0 }, answered, aside: 2 })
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
      ...{ at: BEGAN + HOUR, until: null, workspaceId: null, alone: true },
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
  // A newer one that only waits, or needs a look, hides none of them, and what waits for a decision is told apart.
  const newer = [
    [failed('limit', 'You have hit your limit')],
    [check('test', false), FINISHED],
    [leaves('Which plan?'), FINISHED],
    [leaves('Which plan?'), FINISHED],
    [leaves('Which name?'), FINISHED],
    [leaves('Which name?', 'Drop the old table?'), FINISHED],
    [check('test', false), leaves('Which size?'), FINISHED],
  ].map((events, n) => {
    const run = task(`Nightly ${n + 4}`, { automationId: on })
    turn(run.chatId, BEGAN + 3 * HOUR + (n + 2) * MINUTE, ...events)
    return run
  })
  expect(trouble(BEGAN + 5 * HOUR)).toEqual([
    'failed Nightly 3: Failed. 4 other runs of the same automation went wrong or stand still too',
    'failed Off: Vecdo turned this automation off, so it does not run any more',
    'look Nightly 10: Finished, but its last checks did not pass, and it leaves something for you to decide',
    'yours Nightly 9: Finished, and leaves 2 things for you to decide',
    'yours Nightly 8: Finished, and leaves something for you to decide',
    'yours Nightly 7: Finished, and leaves something for you to decide. 1 other run of the same automation leaves the same',
  ])
  expect(report(BEGAN + 5 * HOUR)).toMatchObject({ runs: 4, troubles: { failed: 2, stands: 0, look: 1, yours: 3 } })
  for (const { workspaceId } of [...runs, ...newer]) store.archiveWorkspace(workspaceId, BEGAN + 5 * HOUR)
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
