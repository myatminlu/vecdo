import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { BotPull, Chat, TaskState, TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { BotRounds, type OpenThing, openText, thingId } from '../src/bot-rounds.ts'
import { PullMoves } from '../src/pull-moves.ts'
import { type KnownPull, Store } from '../src/store.ts'
import type { Left } from '../src/work-left.ts'
import { temporaryFolder } from './helpers.ts'

// What the round of Vecdo Bot finds, straight from the database. What the clock and the bot make of it is in
// vecdo-bot-rounds.test.ts. The first test has what the owner's agent found by hand on 2026-12-26, which nobody had told
// the bot of.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** At noon, so that a few hours later is the same day. */
const NOW = new Date(2026, 11, 26, 12).getTime()
const morning = (days: number) => new Date(2026, 11, 26 + days, 8).getTime()

const FINISHED: TurnEvent = { type: 'turn.finished' }
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })
const failed = (reason: 'limit' | 'invalid', message = 'It broke'): TurnEvent =>
  ({ type: 'turn.failed', reason, message }) as TurnEvent
const check = (ok: boolean): TurnEvent => ({ type: 'check.finished', name: 'test', ok, seconds: 1, output: '' })
/** An answer that ends with the status that Vecdo asks agents for. */
const leaves = (status: { left?: string[]; running?: string[]; decide?: string[] }): TurnEvent => {
  const sections = Object.entries(status).map(([kind, items]) => [kind, { title: kind, items }])
  return says(`Done.\n\n\`\`\`vecdo-status\n${JSON.stringify(Object.fromEntries(sections))}\n\`\`\`\n`)
}

function setup() {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  let now = NOW - 30 * DAY
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void vi.restoreAllMocks())
  const pulls: KnownPull[] = []
  const goesOn = new Set<string>()
  const known = {
    todo: '',
    stateOf: (_chat: Chat): TaskState | undefined => undefined,
    left: (_chat: Chat): Left | null => null,
  }
  const project = (name: string, computer = false) =>
    store.addProject({ id: randomUUID(), name, path: `/tmp/${name}`, git: true, branch: 'main', computer } as never).id
  const accountId = store.addAccount({ id: randomUUID(), family: 'claude', label: 'Saya', home: '/tmp/s' } as never).id
  const shop = project('shop')
  const task = (name: string, { projectId = shop, leadChatId = null as string | null, automationId = '' } = {}) => {
    const id = randomUUID()
    const place = { id, projectId, name, branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null, copy: false }
    store.addWorkspace({ ...place, leadChatId })
    if (automationId) store.markRun(id, automationId)
    return { workspaceId: id, chatId: store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id }
  }
  const at = (time: number) => {
    now = time
  }
  /** A turn that lasts a minute, with what happens in it. */
  const turn = (chatId: string, begins: number, by: 'user' | 'bot' | 'automation', ...events: TurnEvent[]) => {
    at(begins)
    const params = { id: randomUUID(), chatId, accountId, model: 'opus', text: 'Do it' }
    const started = store.startTurn(params as never, [], by)
    at(begins + MINUTE)
    for (const event of events) store.append(started, event)
    return started
  }
  /** A new task in which the user wrote once. */
  const did = (name: string, begins: number, ...events: TurnEvent[]) => {
    const made = task(name)
    return { ...made, turn: turn(made.chatId, begins, 'user', ...events) }
  }
  const computer = project('This computer', true)
  const bot = task('Vecdo Bot', { projectId: computer })
  store.changeBot({ chatId: bot.chatId, workspaceId: bot.workspaceId })
  store.switchBot(true, true)
  store.setEverything({ at: now, until: null, kept: [] })
  const pull = (workspaceId: string, state: BotPull['state'], since: number, more: Partial<KnownPull> = {}) => {
    const it = { number: 7, title: 'It', url: 'https://github.com/o/shop/pull/7', sha: 'a' }
    pulls.push({ workspaceId, project: 'shop', ...it, state, since, at: NOW, ...more })
  }
  const rounds = () =>
    new BotRounds(store, () => {
      const moves = new PullMoves(store, { list: pulls }, now)
      return { pulls, moves, goesOn: (chatId) => goesOn.has(chatId), ...known }
    })
  let round = rounds()
  /** What is open at a time, each in a line. */
  const open = (time = NOW) => {
    at(time)
    return round.open(time).map(short)
  }
  /** What the bot is to be told then, and it is. */
  const tells = (time: number) => {
    at(time)
    const { things } = round.due(time)
    round.told(things, time)
    return things.map(({ name }) => name)
  }
  return {
    ...{ store, known, pulls, goesOn, shop, computer, bot, project, task, turn, did, pull, at, open, tells },
    due: (time: number) => {
      at(time)
      return round.due(time)
    },
    find: (name: string): OpenThing => {
      const thing = round.open(now).find((one) => one.name === name)
      if (!thing) throw new Error(`Nothing of ${name} is open`)
      return thing
    },
    putAway: (id: string, time: number) => {
      at(time)
      return round.putAway(id, time)
    },
    /** The engine starts again. */
    again: () => {
      round = rounds()
    },
  }
}
const short = ({ kind, name, what }: OpenThing) => `${kind} ${name}: ${what}`

test('a check that lacked a service is told with what it needs, but not where GitHub tested the same', () => {
  const { did, pull, open } = setup()
  const lacks = { ...check(false), needs: 'shop-db on port 5432' } as TurnEvent
  did('Lacks', NOW - 3 * HOUR, lacks, says('It is ready.'), FINISHED)
  const green = did('Green', NOW - 3 * HOUR, lacks, says('It is ready.'), FINISHED)
  pull(green.workspaceId, 'merged', NOW - 2 * HOUR, { passed: true, covers: green.turn.id })
  expect(open()).toEqual([expect.stringContaining('finished, but its check test needs shop-db on port 5432')])
})

test('what was found by hand on 2026-12-26 is in the list, the first that counts first', () => {
  const { store, did, pull, open, at, known, task, turn } = setup()
  // 1. "Plan it again, design it again": the task ended without a word, twelve days ago.
  const silent = task('Design')
  turn(silent.chatId, NOW - 13 * DAY, 'user', says('The first design.'), FINISHED)
  turn(silent.chatId, NOW - 12 * DAY, 'user', FINISHED)
  // 2. "Measure again on the 25th", which only the agent's own session knew, and a follow-up that could not start.
  did('Measure', NOW - 5 * DAY, leaves({ left: ['2026-12-25 မှာ ပြန်တိုင်းရန်', 'Something else'] }), FINISHED)
  const planned = did('Look again', NOW - 4 * DAY, says('Later.'), FINISHED)
  at(NOW - 4 * DAY)
  const followUp = {
    id: randomUUID(),
    chatId: planned.chatId,
    title: 'See the numbers',
    prompt: 'Look',
    onlyReads: true,
  }
  const failure = { status: 'failed' as const, reason: 'No login had anything left', turnId: randomUUID() }
  store.addFollowUp({ ...followUp, ...failure, dueAt: NOW - DAY, createdAt: NOW - 4 * DAY })
  // 3. "Merge after 30 hours", for eight days. 4. "Go on when 0.1.7 is out", with a pull request in conflict by now.
  const green = did('Waits 30 hours', NOW - 8 * DAY, says('It is ready.'), FINISHED)
  pull(green.workspaceId, 'green', NOW - 8 * DAY)
  const after = did('After 0.1.7', NOW - 2 * DAY, leaves({ left: ['Go on once 0.1.7 is out'] }), FINISHED)
  pull(after.workspaceId, 'none', NOW - 2 * DAY, {
    number: 325,
    url: 'https://github.com/o/shop/pull/325',
    conflicts: true,
  })
  // 6. A step of its own todo list, behind what it was shown of the list.
  known.todo = `# Later\n- [ ] Ask for the numbers on 2026-12-27\n- [x] Done on 2026-12-26\n- [ ] On 2027-02-30 or some day`
  expect(open()).toEqual([
    'unanswered Design: ended its turn without a word about what the owner wrote last',
    'lost Look again: did not look at something again, as its agent had planned',
    'due Your todo list: a step of your todo list names 2026-12-27',
    'due Measure: named 2026-12-25 for something that it left',
    'pull After 0.1.7: its pull request #325 conflicts with the branch that it goes into, so its checks do not run any more',
    'pull Waits 30 hours: its pull request #7 is green and not merged (the 1st to go)',
    'left After 0.1.7: finished and named 1 thing that is left to do',
  ])
})

test('a step that waits until a time is told once that has come, and one that the owner put off never', () => {
  const { known, open } = setup()
  // It is the 26th, at noon.
  known.todo = [
    '# Later',
    '- [ ] Ask again for the numbers of 2026-12-20 (waits: 2026-12-26 12:05)',
    '- [ ] Write to them (waits: 2026-12-27)',
    '- [ ] Tell them on 2026-12-26 (put off)',
  ].join('\n')
  expect(open()).toEqual([])
  expect(open(NOW + 5 * MINUTE)).toEqual(['due Your todo list: a step of your todo list waited until 2026-12-26 12:05'])
  expect(open(NOW + 12 * HOUR)).toEqual([
    'due Your todo list: a step of your todo list waited until 2026-12-27',
    'due Your todo list: a step of your todo list waited until 2026-12-26 12:05',
  ])
})

test('what went wrong, waits or did not pass is in the list, with what the task said of it apart', () => {
  const { store, did, open, find, at, pull } = setup()
  did('Broke', NOW - HOUR, failed('invalid', 'No such file'))
  did('Unchecked', NOW - HOUR, says('Built.'), check(false), FINISHED)
  const red = did('Red', NOW - 2 * HOUR, says('Built.'), FINISHED)
  pull(red.workspaceId, 'red', NOW - HOUR, { draft: true, at: NOW - 2 * HOUR })
  const asks = did('Asks', NOW - HOUR, says('Which one?'))
  const question = { id: randomUUID(), category: 'question' as const, title: 'Red or blue?', detail: '', options: [] }
  at(NOW - HOUR)
  store.addDecision(asks.turn, { ...question, multiple: false })
  did('All is well', NOW - HOUR, says('Built.'), check(true), FINISHED)
  expect(open()).toEqual([
    'asks Asks: asks something that nobody has answered',
    expect.stringMatching(/^ended Broke: /),
    expect.stringMatching(/^look Unchecked: finished, but its last checks did not pass/),
    expect.stringMatching(
      /^pull Red: its pull request #7, a draft, has checks that failed, as GitHub said at 2026-12-26 10:00/,
    ),
  ])
  // What the task said is never among the words of the engine.
  expect(find('Broke')).toMatchObject({ what: expect.not.stringContaining('No such file') })
  expect(find('Asks')).toMatchObject({ what: expect.not.stringContaining('blue'), detail: 'Red or blue?' })
  const text = openText([find('Broke'), find('Asks')])
  expect(text).not.toContain('No such file')
  expect(text).toContain(`[${thingId(find('Asks'))}] asks something that nobody has answered. Since 2026-12-26 11:00.`)
})

test('what went in since its turn is open no more, and what nobody can prove is', () => {
  const { did, open, pull, known } = setup()
  const made = (name: string, number: number, state: BotPull['state'], ...events: TurnEvent[]) => {
    const task = did(name, NOW - 3 * HOUR, says('Built.'), ...events)
    pull(task.workspaceId, state, NOW - 2 * HOUR, { number, url: `https://github.com/o/shop/pull/${number}` })
    return task
  }
  made('Let in', 1, 'merged', check(false), FINISHED)
  const broke = made('Broke', 2, 'merged', failed('invalid', 'No such file'))
  const closed = made('Closed', 3, 'closed', check(false), FINISHED)
  expect(open()).toEqual([
    'ended Broke: failed',
    'look Closed: finished, but its last checks did not pass. #3 was closed without being merged',
  ])
  // git proves it of both: the one as every list shows it, and of the other what of its work is in no branch but its own.
  known.stateOf = ({ id }) =>
    id === broke.chatId ? { is: 'done', what: '#2 was merged', detail: null, at: NOW - 2 * HOUR } : undefined
  known.left = ({ id }) => (id === closed.chatId ? { commits: 0, files: 0, read: true, asked: false } : null)
  expect(open()).toEqual([])
  known.left = () => ({ commits: 2, files: 0, read: true, asked: false })
  expect(open()).toEqual([
    'look Closed: finished, but its last checks did not pass. #3 was closed without being merged, and 2 commits did not go in',
  ])
})

test('a pull request that somebody else brings on is not open, for as long as that usually takes', () => {
  const { did, open, pull } = setup()
  const made = (name: string, number: number, state: BotPull['state'], since: number, more: Partial<KnownPull> = {}) =>
    pull(did(name, NOW - 9 * DAY, says('Built.'), FINISHED).workspaceId, state, since, {
      ...{ number, url: `https://github.com/o/shop/pull/${number}` },
      ...more,
    })
  made('Merges itself', 1, 'green', NOW - HOUR, { mergesItself: true })
  made('Reviewed soon', 2, 'green', NOW - HOUR, { review: 'asked' })
  made('Checks run', 3, 'running', NOW - HOUR)
  made('Checks begin', 4, 'none', NOW - MINUTE)
  expect(open()).toEqual([])
  made('Nobody reviews', 5, 'green', NOW - 8 * DAY, { review: 'asked' })
  made('Wants changes', 6, 'green', NOW - 7 * DAY, { review: 'changes' })
  made('Never ends', 7, 'running', NOW - 6 * DAY)
  made('No runner', 8, 'none', NOW - 5 * DAY, { notRun: true })
  expect(open()).toEqual([
    'pull No runner: its pull request #8 is open and GitHub could not run its checks',
    'pull Never ends: its pull request #7 has checks that do not end',
    'pull Wants changes: its pull request #6 is green and not merged and has a review that wants changes (the 4th to go)',
    'pull Nobody reviews: its pull request #5 is green and not merged (the 3rd to go)',
  ])
})

test('what the owner or an agent stopped, what is paused and what goes on by itself is never in the list', () => {
  const { store, did, open, goesOn, at, project, task, turn, shop } = setup()
  const left = leaves({ left: ['More'] })
  store.append(did('Stopped', NOW - HOUR).turn, { type: 'turn.stopped', by: 'user' })
  store.append(did('Stopped by an agent', NOW - HOUR).turn, { type: 'turn.stopped', by: 'user', byTask: true })
  store.pauseTurn(did('Paused', NOW - HOUR).turn, 'user', false)
  did('Works', NOW - HOUR)
  goesOn.add(did('At its limit', NOW - HOUR, failed('limit')).chatId)
  const lined = did('In line', NOW - HOUR, failed('limit'))
  store.setLined(lined.chatId, { at: NOW, busy: true } as never)
  store.archiveWorkspace(did('Put away', NOW - HOUR, left, FINISHED).workspaceId, NOW)
  // Kept by the owner, and a task of This computer, which they never handed over.
  const kept = did('Kept', NOW - HOUR, left, FINISHED)
  at(NOW)
  store.keepOfEverything(kept.workspaceId, true)
  const own = task('Of this computer', { projectId: project('Another computer', true) })
  turn(own.chatId, NOW - HOUR, 'user', left, FINISHED)
  // However often it failed in a row it is open, because no number holds the bot back (`failsNote` tells it).
  const again = did('Fails on', NOW - 3 * HOUR, failed('invalid'))
  for (const hours of [2, 1.5, 1]) turn(again.chatId, NOW - hours * HOUR, 'bot', failed('invalid'))
  expect(open()).toEqual([expect.stringMatching(/^ended Fails on/)])
  store.archiveWorkspace(again.workspaceId, NOW)
  // Of an automation only its newest run, and not one that found nothing.
  const automationId = randomUUID()
  at(NOW - 3 * HOUR)
  turn(task('Older run', { automationId }).chatId, NOW - 3 * HOUR, 'automation', left, FINISHED)
  turn(task('Newest run', { automationId }).chatId, NOW - HOUR, 'automation', left, FINISHED)
  expect(open()).toEqual(['left Newest run: finished and named 1 thing that is left to do'])
  expect(shop).toBeTruthy()
  store.pauseTurn(did('Everything is his', NOW - HOUR).turn, 'user', false)
  store.setEverything(null)
  expect(open()).toEqual([])
})

test('each thing is told once, and again only later and later while nothing changes', () => {
  const { did, tells, again, due } = setup()
  did('Shop', NOW - HOUR, leaves({ left: ['The footer'] }), FINISHED)
  // Somebody may be about to go on with what happened a moment ago.
  expect(due(NOW - 40 * MINUTE).things).toEqual([])
  expect(tells(NOW)).toEqual(['Shop'])
  // Also after a restart, and however often it looks.
  for (let time = NOW + 30 * MINUTE; time < morning(1); time += 30 * MINUTE) {
    if (time === NOW + 6 * HOUR) again()
    expect(tells(time)).toEqual([])
  }
  const told: number[] = []
  for (let time = morning(1); time < morning(40); time += HOUR)
    if (tells(time).length > 0) told.push(Math.round((time - morning(0)) / DAY))
  expect(told).toEqual([1, 3, 7, 14, 21, 28, 35])
})

test('a task that the bot starts again and again to no end comes back later each time, until the owner writes', () => {
  const { task, turn, tells } = setup()
  const { chatId } = task('Loop')
  const left = leaves({ left: ['The footer'] })
  turn(chatId, NOW - HOUR, 'user', left, FINISHED)
  const told: number[] = []
  // The bot goes on with it each time that it hears of it, and it ends the same way an hour later.
  for (let time = NOW; time < NOW + 30 * DAY; time += HOUR) {
    if (tells(time).length === 0) continue
    told.push(Math.floor((time - morning(0)) / DAY))
    turn(chatId, time + MINUTE, 'bot', left, FINISHED)
  }
  expect(told).toEqual([0, 1, 3, 7, 14, 21, 28])
  // What they ask for now is news.
  turn(chatId, NOW + 30 * DAY, 'user', left, FINISHED)
  expect(tells(NOW + 30 * DAY + HOUR)).toEqual(['Loop'])
})

test('what its wake-ups told it already comes the next morning first, but not a message without an answer', () => {
  const { store, bot, did, tells, pull } = setup()
  const told = (id: string, kind: string, turnId: string, chatId: string, at: number) => {
    store.addWake({ id, chatId: bot.chatId, kind, about: { chatId, turnId }, dueAt: at })
    store.changeWakes([id], { status: 'sent', endedAt: at })
  }
  const shop = did('Shop', NOW - HOUR, leaves({ left: ['The footer'] }), FINISHED)
  told('finished:1', 'task.finished', shop.turn.id, shop.chatId, NOW - 50 * MINUTE)
  const green = did('Green', NOW - 2 * HOUR, says('Built.'), FINISHED)
  pull(green.workspaceId, 'green', NOW - HOUR)
  told(`pull:${green.workspaceId}:a:green`, 'pull.green', '', green.chatId, NOW - HOUR)
  const silent = did('Silent', NOW - HOUR, FINISHED)
  told('finished:2', 'task.finished', silent.turn.id, silent.chatId, NOW - 50 * MINUTE)
  expect(tells(NOW)).toEqual(['Silent'])
  expect(tells(morning(1) - 1)).toEqual([])
  expect(tells(morning(1))).toEqual(['Silent', 'Green', 'Shop'])
})

test('of what was left long ago only a few come each morning, and at most twenty things at once', () => {
  const { did, tells, due } = setup()
  for (let n = 1; n <= 12; n++) did(`Old ${n}`, NOW - 10 * DAY - n * HOUR, leaves({ left: ['More'] }), FINISHED)
  expect(tells(NOW)).toEqual(['Old 1', 'Old 2', 'Old 3', 'Old 4', 'Old 5'])
  expect(tells(NOW + 2 * HOUR)).toEqual([])
  expect(
    tells(morning(1)).filter((name) => ['Old 6', 'Old 7', 'Old 8', 'Old 9', 'Old 10'].includes(name)),
  ).toHaveLength(5)
  for (let n = 1; n <= 30; n++) did(`New ${n}`, morning(1) + n * MINUTE, FINISHED)
  expect(due(morning(1) + 3 * HOUR)).toMatchObject({ things: { length: 20 }, more: 10 })
})

test('what the bot put away is gone until its task goes on, and nothing else is', () => {
  const { store, task, turn, did, open, find, putAway, due } = setup()
  const { chatId } = task('Shop')
  turn(chatId, NOW - HOUR, 'user', leaves({ left: ['The footer'] }), FINISHED)
  did('Other', NOW - HOUR, leaves({ left: ['More'] }), FINISHED)
  open()
  const id = thingId(find('Shop'))
  expect(putAway('ffffffff', NOW)).toBeNull()
  expect(putAway(id, NOW)).toMatchObject({ name: 'Shop' })
  expect(putAway(id, NOW)).toBeNull()
  expect(open()).toEqual(['left Other: finished and named 1 thing that is left to do'])
  expect(due(morning(5)).things.map(({ name }) => name)).toEqual(['Other'])
  turn(chatId, morning(5), 'bot', leaves({ left: ['The footer'] }), FINISHED)
  expect(open(morning(5) + HOUR)).toHaveLength(2)
  expect(store.getRound().away).not.toEqual({})
})

test('what a task asks the owner is not in the list, which asks.ts tells, nor what still comes by itself', () => {
  const { store, did, open, at } = setup()
  did('Decide', NOW - HOUR, leaves({ decide: ['Red or blue?'], running: ['The CI'] }), FINISHED)
  const comes = did('Comes back', NOW - HOUR, leaves({ left: ['More'] }), FINISHED)
  at(NOW - HOUR)
  const followUp = { id: randomUUID(), chatId: comes.chatId, title: 'Later', prompt: 'Look', onlyReads: true }
  const waits = { status: 'waiting' as const, reason: null, turnId: randomUUID(), dueAt: NOW + DAY }
  store.addFollowUp({ ...followUp, ...waits, createdAt: NOW - HOUR })
  did('Only asks', NOW - HOUR, leaves({ decide: ['Red or blue?'] }), FINISHED)
  const runs = 'left Decide: finished and named 1 thing that is to come by itself, which nothing in Vecdo does'
  expect(open()).toEqual([runs])
  // Handed over task by task, they are asked as before.
  store.setEverything(null)
  for (const { id } of store.listWorkspaces().filter(({ name }) => name === 'Decide')) store.setHanded(id, NOW)
  expect(open()).toEqual([runs])
})
