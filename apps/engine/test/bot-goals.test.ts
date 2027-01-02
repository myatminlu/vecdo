import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type BotPull, goalCounts, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { BotGoals, GATHERS_MS, type GoalsKnown } from '../src/bot-goals.ts'
import { Store } from '../src/store.ts'
import { TaskStates } from '../src/task-states.ts'
import { isTheirs } from '../src/whose-goals.ts'
import { temporaryFolder } from './helpers.ts'

// What became of the steps of the goals of Vecdo Bot and what is told of them, straight from the database. What the line of
// each goal says is in goal-stands.test.ts, and that the bot writes them and that the chat and the apps hear of it in
// vecdo-bot-goals.test.ts.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const BEGAN = new Date(2026, 11, 26, 9).getTime()

const FINISHED: TurnEvent = { type: 'turn.finished' }
const check = (name: string, ok: boolean): TurnEvent => ({ type: 'check.finished', name, ok, seconds: 1, output: '' })
/** One that failed because a service of the project was not there, which says nothing of the code. */
const lacks = (name: string): TurnEvent => ({ ...check(name, false), needs: 'shop-db on port 5432' }) as TurnEvent
const PASSED = [check('test', true), FINISHED]
const failed = (reason: string, message: string) => ({ type: 'turn.failed', reason, message }) as TurnEvent
const text = (words: string): TurnEvent => ({ type: 'text.delta', text: words })

function setup(first = '') {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  let now = BEGAN - HOUR
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void vi.restoreAllMocks())
  const known: GoalsKnown = {
    ...{ pulls: { list: [], silent: null }, askedAt: () => now, stands: () => null, waitsToCheck: () => false },
    brakes: { agents: { used: 0, of: 3 }, tasks: { used: 0, of: 20 }, wakes: { used: 0, of: null } },
    ...{ problem: null, held: null, busy: false, awakeSince: 0, stuckMs: 20 * MINUTE, tellStuckMs: 50 * MINUTE },
    stateOf: (chat) => states.of(chat),
  }
  const states = new TaskStates({
    store,
    pulls: {
      known: () => known.pulls,
      of: (id) => known.pulls.list.filter(({ workspaceId }) => workspaceId === id),
      ...{
        askedAt: () => now,
        isOnGitHub: () => false,
        hasPushed: () => false,
        finds: async () => {},
        lookAt: async () => {},
      },
    },
    ...{ stands: (id) => known.stands(id), goesOn: () => 'no' },
  })
  onTestFinished(() => states.close())
  const project = store.addProject({
    id: randomUUID(),
    name: 'shop',
    path: '/tmp/shop',
    git: true,
    branch: 'main',
  } as never)
  const account = store.addAccount({ id: randomUUID(), family: 'claude', label: 'Saya', home: '/tmp/saya' } as never).id
  const task = (name: string, leadChatId: string | null = null) => {
    const id = randomUUID()
    const place = {
      id,
      projectId: project.id,
      name,
      branch: `vecdo/${id}`,
      path: `/tmp/${id}`,
      base: null,
      copy: false,
    }
    store.addWorkspace({ ...place, leadChatId })
    const chatId = store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id
    return { workspaceId: id, chatId, id: chatId.slice(0, 8) }
  }
  /** A turn in a chat at a time, with what happens in it, one minute after its start. */
  const turn = (chatId: string, at: number, ...events: TurnEvent[]) => {
    now = at
    const started = store.startTurn({
      id: randomUUID(),
      chatId,
      accountId: account,
      model: 'opus',
      text: 'Go',
    } as never)
    now = at + MINUTE
    for (const event of events) store.append(started, event)
    return started
  }
  /** A new task with one turn. */
  const did = (name: string, at: number, ...events: TurnEvent[]) => {
    const made = task(name)
    turn(made.chatId, at, ...events)
    return made
  }
  /** What GitHub said of a pull request that has all that the last turn of its task did. */
  const pull = (workspaceId: string, state: BotPull['state'], at: number, more: object = {}) => {
    const last = store.listChats(workspaceId).at(-1)?.lastTurn
    const it = {
      ...{ number: 7, title: 'It', url: 'https://github.com/o/shop/pull/7', sha: 'a', project: 'shop' },
      ...{ passed: state === 'green', ...(last && last.status !== 'running' ? { covers: last.id } : {}) },
    }
    known.pulls.list = known.pulls.list.filter((one) => one.workspaceId !== workspaceId)
    known.pulls.list.push({ workspaceId, ...it, state, since: at, at, ...more })
  }
  let todo = first
  /** When the user last wrote to the bot. */
  let wrote: number | null = null
  const goals = { it: new BotGoals(store) }
  goals.it.begin(todo, known, now)
  const write = (words: string, by: Parameters<BotGoals['wrote']>[2] = { asked: false }) => {
    todo = words
    goals.it.wrote(todo, now, by)
  }
  const board = (at = now) => {
    now = at
    states.look()
    return goals.it.board(todo, [], known, at)
  }
  const news = (at = now) => {
    now = at
    states.look()
    return goals.it.follow(todo, known, at, () => wrote)
  }
  const follow = (at?: number) => news(at).say.flatMap((event) => (event.type === 'goal' ? [event] : []))
  return {
    ...{ store, known, task, turn, did, pull, write, board, follow, account, goals },
    /** The steps of the first goal, short. */
    steps: (at?: number) => board(at)[0]?.steps.map(({ now: is }) => `${is?.is}: ${is?.what}`),
    said: (at?: number) => follow(at).map(({ did: what, text: words }) => `${what}: ${words}`),
    asks: (at?: number) => news(at).ask,
    says: (at: number) => {
      wrote = at
    },
    news: () => store.getGoals()?.news ?? null,
    at: (time: number) => {
      now = time
    },
    /** The engine ends and starts again. */
    restart: () => {
      goals.it = new BotGoals(store)
      goals.it.begin(todo, known, now)
    },
  }
}

test('a step is done only when the bot ticked it, its task ended and checks passed', () => {
  const { did, turn, pull, write, steps, store, at } = setup()
  const tested = did('Tested', BEGAN, ...PASSED)
  const says = did('Says so', BEGAN, text('All done, every test passed!'), FINISHED)
  const broken = did('Broken', BEGAN, check('test', false), FINISHED)
  const works = did('Works', BEGAN)
  const green = did('Green', BEGAN, FINISHED)
  pull(green.workspaceId, 'green', BEGAN + 5 * MINUTE)
  const merged = did('Merged', BEGAN, FINISHED)
  pull(merged.workspaceId, 'merged', BEGAN + 5 * MINUTE)
  const closed = did('Closed', BEGAN, ...PASSED)
  pull(closed.workspaceId, 'closed', BEGAN + 5 * MINUTE)
  const undone = did('Undone', BEGAN, ...PASSED)
  store.append(turn(undone.chatId, BEGAN + 2 * MINUTE, ...PASSED), { type: 'turn.undone' })
  const all = [tested, says, broken, works, green, merged, closed, undone]
  write(['# Shop', ...all.map(({ id }, n) => `- [x] Step ${n} (${id})`), '- [x] Wrote to them'].join('\n'))
  expect(steps(BEGAN + 10 * MINUTE)).toEqual([
    'done: Checks passed',
    // What an agent says of its work proves nothing.
    'untested: Not tested',
    'look: Finished, but its last checks did not pass',
    'works: Works on it',
    'done: Checks passed on GitHub',
    // Merged, and nobody knows whether its checks had passed.
    'untested: Not tested',
    'look: Its pull request #7 was closed and not merged',
    'look: What it changed was undone',
    'untested: Not tested',
  ])
  // The bot has not ticked one that ended: a task can have more to do.
  write(`# Shop\n- [ ] One (${tested.id})\n- [ ] Two`)
  expect(steps()).toEqual(['open: Its task ended, and Vecdo Bot looks at it', 'open: Not started'])
  at(BEGAN + HOUR)
})

test('a check that lacked a service of the project is told as that, and never as one that did not pass', () => {
  const { did, turn, pull, write, steps } = setup()
  const lacking = did('Lacking', BEGAN, check('lint', true), lacks('test'), FINISHED)
  const both = did('Both', BEGAN, check('lint', false), lacks('test'), FINISHED)
  // Vecdo brought the database up, and the check ran again.
  const again = did('Again', BEGAN, lacks('test'), check('test', true), FINISHED)
  // Tested somewhere else, on exactly what it did.
  const covered = did('Covered', BEGAN, lacks('test'), FINISHED)
  pull(covered.workspaceId, 'green', BEGAN + 5 * MINUTE)
  // Only a question since, so what stands is still what no check has seen.
  const since = did('Since', BEGAN, lacks('test'), FINISHED)
  turn(since.chatId, BEGAN + 2 * MINUTE, FINISHED)
  const all = [lacking, both, again, covered, since]
  write(['# Shop', ...all.map(({ id }, n) => `- [x] Step ${n} (${id})`)].join('\n'))
  expect(steps(BEGAN + 10 * MINUTE)).toEqual([
    'look: Finished, but its check test needs shop-db on port 5432',
    'look: Finished, but its last checks did not pass, and its check test needs shop-db on port 5432',
    'done: Checks passed',
    'done: Checks passed on GitHub',
    'untested: Not tested',
  ])
})

test('a check of before proves nothing for what a turn did that was cut off after it', () => {
  const { did, turn, write, steps, pull, known } = setup()
  const { id, chatId, workspaceId } = did('API', BEGAN, ...PASSED)
  write(`# Shop\n- [x] The API (${id})`)
  // Only a question since: nothing changed that no check has seen.
  turn(chatId, BEGAN + 10 * MINUTE, FINISHED)
  expect(steps()).toEqual(['done: Checks passed'])
  turn(chatId, BEGAN + 20 * MINUTE, { type: 'turn.stopped', by: 'user' })
  turn(chatId, BEGAN + 30 * MINUTE, FINISHED)
  expect(steps()).toEqual(['untested: Not tested'])
  // What GitHub said before it ended is asked again first, and counts only then.
  known.askedAt = () => BEGAN
  pull(workspaceId, 'green', BEGAN + 25 * MINUTE)
  expect(steps()).toEqual(['checks: Vecdo asks GitHub about it'])
  pull(workspaceId, 'running', BEGAN + 32 * MINUTE)
  expect(steps()).toEqual(['checks: GitHub still checks its pull request #7'])
  pull(workspaceId, 'red', BEGAN + 33 * MINUTE)
  expect(steps()).toEqual(['look: Finished, but the checks of its pull request #7 failed'])
  pull(workspaceId, 'merged', BEGAN + 34 * MINUTE, { passed: true })
  expect(steps()).toEqual(['done: Checks passed on GitHub'])
})

test('a step says why it does not go on, and a goal why it takes long', () => {
  const { did, turn, write, board, steps, store, known, pull, account } = setup()
  const { id, chatId, workspaceId } = did('API', BEGAN)
  write(`# Shop\n- [ ] The API (${id})\n- [ ] The screens`)
  const why = (at?: number) => board(at)[0]?.now?.why?.what ?? null
  expect([steps(), why()]).toEqual([['works: Works on it', 'open: Not started'], null])
  known.waitsToCheck = () => true
  expect(why()).toBe('Its checks wait for those of other tasks')
  const last = () => store.findChat(chatId)?.lastTurn as never
  store.append(last(), { type: 'check.waiting', checks: [], waitsFor: 'computer', running: 0 })
  expect(why()).toBe('Its checks wait, because this computer is very busy')
  known.waitsToCheck = () => false
  store.append(last(), failed('limit', 'You have hit your limit'))
  store.append(last(), { type: 'turn.waits', accountId: account, until: BEGAN + 5 * HOUR })
  expect(board()[0]?.now).toMatchObject({ why: { what: 'Waits until its limit resets', until: BEGAN + 5 * HOUR } })
  turn(chatId, BEGAN + 6 * HOUR, FINISHED)
  pull(workspaceId, 'running', BEGAN + 6 * HOUR + 2 * MINUTE)
  // Checks that have just begun are nothing to tell.
  expect(why(BEGAN + 6 * HOUR + 3 * MINUTE)).toBe(null)
  expect(why(BEGAN + 6 * HOUR + 9 * MINUTE)).toBe('GitHub still checks its pull request #7')
  pull(workspaceId, 'green', BEGAN + 6 * HOUR + 10 * MINUTE)
  known.brakes.agents.used = 3
  expect(why()).toBe('Vecdo Bot has as many agents now as you allow, which is 3')
  known.problem = { what: 'Vecdo Bot has no account to work on', until: null }
  expect(why()).toBe('Vecdo Bot has no account to work on')
  known.held = { what: 'You stopped Vecdo Bot, until you resume it', at: BEGAN }
  expect(why()).toBe('You stopped Vecdo Bot, until you resume it')
})

test('each step is told once, several together, also after a restart and when it was opened again', () => {
  const { did, turn, write, said, restart, task } = setup()
  const [one, two] = [did('One', BEGAN, ...PASSED), did('Two', BEGAN, FINISHED)]
  const three = task('Three')
  const list = (a: string, b: string) =>
    `# Shop\n- [${a}] First (${one.id})\n- [${b}] Second (${two.id})\n- [ ] Third (${three.id})\n- [ ] Fourth`
  write(list('x', ' '))
  expect(said(BEGAN + 2 * MINUTE)).toEqual(['step: “First” is done and tested. 1 of 4 steps are over.'])
  expect(said()).toEqual([])
  restart()
  expect(said()).toEqual([])
  // Right after the last line it waits, so that several come together.
  write(list('x', 'x'))
  expect(said(BEGAN + 5 * MINUTE)).toEqual([])
  expect(said(BEGAN + 2 * MINUTE + GATHERS_MS)).toEqual([
    'step: “Second” ended, but nothing tested it. 2 of 4 steps are over.',
  ])
  // Opened again and ticked again without any new work: nothing is told twice.
  write(list(' ', 'x'))
  expect(said(BEGAN + HOUR)).toEqual([])
  write(list('x', 'x'))
  expect(said(BEGAN + HOUR + MINUTE)).toEqual([])
  // After new work it is.
  write(list(' ', 'x'))
  turn(one.chatId, BEGAN + 2 * HOUR, ...PASSED)
  expect(said()).toEqual([])
  write(list('x', 'x'))
  expect(said()).toEqual(['step: “First” is done and tested. 2 of 4 steps are over.'])

  // What was said while the clock was ahead does not hold back what is done once that is right again.
  const ahead = setup()
  const [four, five] = [ahead.did('Four', BEGAN, ...PASSED), ahead.did('Five', BEGAN, ...PASSED)]
  const both = (b: string) => `# Shop\n- [x] First (${four.id})\n- [${b}] Second (${five.id})\n- [ ] Third`
  ahead.write(both(' '))
  expect(ahead.said(BEGAN + 900 * HOUR)).toHaveLength(1)
  expect(ahead.said(BEGAN + HOUR)).toEqual([])
  ahead.write(both('x'))
  expect(ahead.said(BEGAN + HOUR + GATHERS_MS)).toEqual(['step: “Second” is done and tested. 2 of 3 steps are over.'])
})

test('the report comes once, when every step is over, and says what was not tested', () => {
  const { did, write, follow, said, board, news, restart, pull, turn } = setup()
  const [one, two] = [did('One', BEGAN, ...PASSED), did('Two', BEGAN, FINISHED)]
  pull(one.workspaceId, 'running', BEGAN + 2 * MINUTE)
  write(`# Shop\n- [x] First (${one.id})\n- [x] Second (${two.id})`)
  // The bot says that all is done, and GitHub still checks.
  expect(said(BEGAN + 3 * MINUTE)).toEqual(['step: “Second” ended, but nothing tested it. 1 of 2 steps are over.'])
  expect(news()).toBe(null)
  pull(one.workspaceId, 'green', BEGAN + 4 * MINUTE)
  const [event, ...more] = follow(BEGAN + 5 * MINUTE)
  expect(more).toEqual([])
  expect(event).toMatchObject({
    ...{ did: 'done', title: 'Shop', text: 'All 2 steps are over. 1 of them was not tested.' },
    report: {
      steps: [
        { text: 'First', is: 'done', what: 'Checks passed here and on GitHub', pull: { number: 7, state: 'green' } },
        { text: 'Second', is: 'untested', what: 'Not tested', pull: null },
      ],
    },
  })
  expect(news()).toEqual({
    ...{ at: BEGAN + 5 * MINUTE, title: 'Vecdo Bot: 1 goal done', stuck: false },
    text: 'Its report is in the chat. 1 step not tested.',
  })
  expect(board()[0]?.now?.reported).toBe(true)
  restart()
  expect(said(BEGAN + 3 * HOUR)).toEqual([])
  // The bot takes it out, as it is told to, and writes it once more: it stays the one that was told.
  write('')
  expect([said(BEGAN + 4 * HOUR), board()]).toEqual([[], []])
  write(`# Shop\n- [x] First (${one.id})\n- [x] Second (${two.id})`)
  expect(said(BEGAN + 5 * HOUR)).toEqual([])
  // So it does when the user takes it out themselves, and brings it back.
  write('', { user: true })
  expect([said(BEGAN + 5 * HOUR + MINUTE), board()]).toEqual([[], []])
  write(`# Shop\n- [x] First (${one.id})\n- [x] Second (${two.id})`, { user: true })
  expect(said(BEGAN + 5 * HOUR + 2 * MINUTE)).toEqual([])
  expect(board()[0]?.now?.reported).toBe(true)
  // Another goal of the same task is another one.
  write(`# The basket\n- [ ] Its colours (${one.id})`)
  expect(said()).toEqual([])
  turn(one.chatId, BEGAN + 6 * HOUR, ...PASSED)
  pull(one.workspaceId, 'green', BEGAN + 6 * HOUR + 2 * MINUTE)
  write(`# The basket\n- [x] Its colours (${one.id})`)
  expect(said(BEGAN + 6 * HOUR + 3 * MINUTE)).toEqual(['done: Its only step is over, and the checks passed.'])
})

test('a goal that is taken off the list is done only where the engine can prove it', () => {
  const { did, write, follow, board, news, task, at } = setup()
  const [proven, open] = [did('Proven', BEGAN, ...PASSED), did('Open', BEGAN, FINISHED)]
  write(`# Quick\n- [ ] It (${proven.id})\n# Slow\n- [ ] That (${open.id})\n- [ ] More`)
  expect(follow(BEGAN + 2 * MINUTE)).toEqual([])
  expect(board()).toHaveLength(2)
  write('')
  const told = follow(BEGAN + 5 * MINUTE)
  expect(told.map(({ did: what, title, text: words }) => [what, title, words])).toEqual([
    ['done', 'Quick', 'Its only step is over, and the checks passed.'],
    ['dropped', 'Slow', 'Vecdo Bot took it off its list, with 0 of 2 steps over.'],
  ])
  expect(goalCounts(told[1]?.report?.steps.map(({ is }) => ({ now: { is } })) ?? [])).toMatchObject({ done: 0 })
  expect(news()).toMatchObject({ title: 'Vecdo Bot: 1 goal done, 1 goal given up', stuck: true })
  expect(board()).toEqual([])

  // The user asked for it, or did it themselves: the chat says what was not done, and nothing calls them.
  const later = BEGAN + HOUR
  at(later)
  write(`# Slow again\n- [ ] Else (${task('Else').id})`)
  expect(follow(later)).toEqual([])
  at(later + MINUTE)
  write('# Mine\n- [ ] This', { asked: true })
  expect(follow(later + 2 * MINUTE)).toMatchObject([{ did: 'dropped' }])
  write('', { user: true })
  expect(follow(later + 4 * MINUTE)).toEqual([])
  expect(news()?.at).toBe(BEGAN + 5 * MINUTE)
})

test('a goal stays the same one when the bot names it anew, orders its steps or moves them', () => {
  const { did, write, follow, board, said } = setup()
  const [one, two] = [did('One', BEGAN, ...PASSED), did('Two', BEGAN)]
  write(`# Shop\n- [x] First (${one.id})\n- [ ] Second (${two.id})\n- [ ] Tell them\n- [ ] Sell it`)
  expect(said(BEGAN + 2 * MINUTE)).toHaveLength(1)
  const [before] = board()
  write(`# The new shop\n- [ ] Second, with colours (${two.id})\n- [ ] Tell everyone\n- [x] First (${one.id})`)
  const [after, ...none] = board(BEGAN + HOUR)
  expect([after?.now?.id, none]).toEqual([before?.now?.id, []])
  expect(after?.steps.map(({ now }) => now?.is)).toEqual(['works', 'open', 'done'])
  expect(said()).toEqual([])
  // Its step stands below another goal now, so nothing was given up.
  write(`# Launch\n- [ ] Second (${two.id})\n- [ ] Tell everyone\n# Design\n- [x] First (${one.id})`)
  expect(follow().filter(({ did: what }) => what === 'dropped')).toEqual([])
})

test('what was taken out of a goal stands in its report, and beside the word that it is done', () => {
  const { did, write, follow, news } = setup()
  const { id } = did('One', BEGAN, ...PASSED)
  write(`# Shop\n- [ ] First (${id})\n- [ ] Sell it`)
  write(`# Shop\n- [x] First (${id})`)
  const [event] = follow(BEGAN + 2 * MINUTE)
  expect(event).toMatchObject({
    ...{ did: 'done', text: 'Its only step is over, and the checks passed. Vecdo Bot left 1 step out.' },
    report: { out: 1, left: [{ text: 'Sell it', why: 'Vecdo Bot took it off its list' }] },
  })
  expect(news()?.text).toBe('Its report is in the chat. 1 step left out.')
})

test('only a goal in which nothing goes on needs a look, and that is told once', () => {
  const { did, write, said, board, known, news, turn, store } = setup()
  const { id, chatId } = did('One', BEGAN, failed('invalid', 'It broke'))
  write(`# Shop\n- [ ] First (${id})\n- [ ] Second`)
  const stuck = (at: number) => board(at)[0]?.now?.stuck ?? null
  expect(stuck(BEGAN + 10 * MINUTE)).toBe(null)
  expect(stuck(BEGAN + 22 * MINUTE)).toMatchObject({ what: 'Failed' })
  // The bot is about to look, the user stopped it, or it waits for a login that comes back: nothing calls them.
  known.busy = true
  expect(stuck(BEGAN + 2 * HOUR)).toBe(null)
  Object.assign(known, { busy: false, held: { what: 'You stopped Vecdo Bot, until you resume it', at: BEGAN } })
  expect(stuck(BEGAN + 2 * HOUR)).toBe(null)
  Object.assign(known, { held: null, problem: { what: 'No login', until: BEGAN + 9 * HOUR } })
  expect(said(BEGAN + 2 * HOUR)).toEqual([])
  Object.assign(known, { problem: null, awakeSince: BEGAN + 2 * HOUR })
  // The computer slept until now.
  expect(stuck(BEGAN + 2 * HOUR + MINUTE)).toBe(null)
  known.awakeSince = 0
  expect(said(BEGAN + 30 * MINUTE)).toEqual([])
  expect(said(BEGAN + 61 * MINUTE)).toEqual([
    'stuck: Nothing has gone on here for 1 h. Needs a look: “First” · failed: “It broke”.',
  ])
  expect(news()).toMatchObject({ title: 'Vecdo Bot: 1 goal needs a look', stuck: true })
  expect(said(BEGAN + 5 * HOUR)).toEqual([])
  // What waits for the user calls them by itself.
  turn(chatId, BEGAN + 7 * HOUR)
  store.pauseTurn(store.findChat(chatId)?.lastTurn as never, 'user', false)
  expect(stuck(BEGAN + 12 * HOUR)).toBe(null)
  expect(board()[0]?.now?.why?.what).toBe('Paused by you, until you resume it')
})

test('a message of the user tells what needs a look once more at most, and only when nothing went on after it', () => {
  const { did, write, said, says, known } = setup()
  const { id } = did('One', BEGAN, failed('invalid', 'It broke'))
  write(`# Shop\n- [ ] First (${id})`)
  expect(said(BEGAN + HOUR)).toHaveLength(1)
  says(BEGAN + 2 * HOUR)
  // Every look in the time after it, like those that a new line in the chat brings itself.
  for (let second = 0; second < 5; second++) expect(said(BEGAN + 2 * HOUR + second * 1_000)).toEqual([])
  expect(said(BEGAN + 2 * HOUR + 49 * MINUTE)).toEqual([])
  expect(said(BEGAN + 2 * HOUR + 50 * MINUTE)).toEqual([
    'stuck: Nothing has gone on here for 2 h 49 min. Needs a look: “First” · failed: “It broke”.',
  ])
  for (let minute = 51; minute < 200; minute += 7) expect(said(BEGAN + 2 * HOUR + minute * MINUTE)).toEqual([])
  // That the computer slept is nothing that went on.
  known.awakeSince = BEGAN + 9 * HOUR
  expect(said(BEGAN + 11 * HOUR)).toEqual([])

  // Also when it was told while the clock was ahead, which is right again since.
  const ahead = setup()
  ahead.write(`# Shop\n- [ ] First (${ahead.did('One', BEGAN, failed('invalid', 'It broke')).id})`)
  expect(ahead.said(BEGAN + 900 * HOUR)).toHaveLength(1)
  expect(ahead.said(BEGAN + 2 * HOUR)).toEqual([])
  ahead.says(BEGAN + 2 * HOUR + MINUTE)
  expect(ahead.said(BEGAN + 2 * HOUR + 50 * MINUTE)).toEqual([])
  expect(ahead.said(BEGAN + 2 * HOUR + 51 * MINUTE)).toHaveLength(1)
  expect(ahead.said(BEGAN + 9 * HOUR)).toEqual([])
})

test('a clock that was wrong and is put right calls nobody twice for the same', () => {
  // The user wrote while it was some hours ahead, before they were called.
  const ahead = setup()
  ahead.write(`# Shop\n- [ ] First (${ahead.did('One', BEGAN, failed('invalid', 'It broke')).id})`)
  ahead.known.awakeSince = BEGAN + 6 * HOUR
  ahead.says(BEGAN + 6 * HOUR + MINUTE)
  expect(ahead.said(BEGAN + 6 * HOUR + 2 * MINUTE)).toEqual([])
  ahead.known.awakeSince = BEGAN + 5 * MINUTE
  expect(ahead.said(BEGAN + 5 * MINUTE)).toEqual([])
  expect(ahead.said(BEGAN + HOUR)).toHaveLength(1)
  for (let hour = 2; hour < 12; hour++) expect(ahead.said(BEGAN + hour * HOUR)).toEqual([])
  // What they write after that brings it once more, as always.
  ahead.says(BEGAN + 12 * HOUR)
  expect(ahead.said(BEGAN + 12 * HOUR + 49 * MINUTE)).toEqual([])
  expect(ahead.said(BEGAN + 12 * HOUR + 50 * MINUTE)).toHaveLength(1)
  expect(ahead.said(BEGAN + 20 * HOUR)).toEqual([])

  // The computer starts a year behind each time, like with an empty battery, until its clock is put right.
  const behind = setup()
  const { id, chatId } = behind.did('One', BEGAN, failed('invalid', 'It broke'))
  behind.write(`# Shop\n- [ ] First (${id})`)
  behind.says(BEGAN - HOUR)
  expect(behind.said(BEGAN + HOUR)).toHaveLength(1)
  const [DAY, YEAR] = [24 * HOUR, 365 * 24 * HOUR]
  for (let day = 1; day < 4; day++) {
    behind.at(BEGAN + day * DAY - YEAR)
    behind.restart()
    expect(behind.said()).toEqual([])
    expect(behind.said(BEGAN + day * DAY)).toEqual([])
    expect(behind.said(BEGAN + day * DAY + 2 * HOUR)).toEqual([])
  }
  // What went on since is told all the same.
  behind.turn(chatId, BEGAN + 4 * DAY, failed('invalid', 'It broke again'))
  expect(behind.said(BEGAN + 4 * DAY + HOUR)).toHaveLength(1)
})

test('a goal that stands still again after something went on in it is told again, also one from before Vecdo knew goals', () => {
  const old = setup()
  const first = old.did('One', BEGAN, failed('invalid', 'It broke'))
  const list = `# Shop\n- [ ] First (${first.id})\n- [ ] Second`
  old.write(list)
  expect(old.said(BEGAN + HOUR)).toHaveLength(1)
  old.turn(first.chatId, BEGAN + 2 * HOUR)
  expect(old.said(BEGAN + 3 * HOUR)).toEqual([])
  old.store.append(old.store.findChat(first.chatId)?.lastTurn as never, failed('invalid', 'It broke again'))
  expect(old.said(BEGAN + 3 * HOUR + 49 * MINUTE)).toEqual([])
  expect(old.said(BEGAN + 3 * HOUR + 51 * MINUTE)).toHaveLength(1)
  expect(old.said(BEGAN + 9 * HOUR)).toEqual([])

  // The engine that did not know goals had the same list.
  const { did, turn, said, write, store, restart } = setup()
  const { id, chatId } = did('One', BEGAN, failed('invalid', 'It broke'))
  write(`# Shop\n- [ ] First (${id})`)
  vi.spyOn(store, 'getGoals').mockReturnValueOnce(null)
  restart()
  expect(said(BEGAN + 5 * HOUR)).toEqual([])
  turn(chatId, BEGAN + 6 * HOUR, failed('invalid', 'It broke again'))
  expect(said(BEGAN + 7 * HOUR)).toHaveLength(1)
})

test('several goals at once are one notification, and the next ones wait for a while', () => {
  const { did, write, follow, news } = setup()
  const tasks = Array.from({ length: 6 }, (_, n) => did(`Task ${n}`, BEGAN, ...PASSED))
  const list = (done: number) =>
    tasks.map(({ id }, n) => `# Goal ${n}\n- [${n < done ? 'x' : ' '}] It (${id})`).join('\n')
  write(list(3))
  expect(follow(BEGAN + 2 * MINUTE)).toHaveLength(3)
  const first = news()
  expect(first).toMatchObject({ title: 'Vecdo Bot: 3 goals done', text: 'Their reports are in the chat.' })
  for (const [n, at] of [
    [4, 3],
    [5, 5],
    [6, 7],
  ] as const) {
    write(list(n))
    expect(follow(BEGAN + at * MINUTE)).toHaveLength(1)
    expect(news()).toEqual(first)
  }
  expect(follow(BEGAN + 13 * MINUTE)).toEqual([])
  expect(news()).toMatchObject({ at: BEGAN + 13 * MINUTE, title: 'Vecdo Bot: 3 goals done' })
  // Never a name or a word of a goal.
  expect(JSON.stringify(news())).not.toContain('Goal ')
})

test('what was on the list before Vecdo knew goals is not told anew', () => {
  const old = '# Old\n- [x] All\n# Half\n- [x] One\n- [ ] Two'
  const { board, said, write, news } = setup(old)
  expect(board(BEGAN).map(({ now }) => now?.reported)).toEqual([true, false])
  expect(said(BEGAN + 5 * HOUR)).toEqual([])
  expect(news()).toBe(null)
  write('# Old\n- [x] All\n# Half\n- [x] One\n- [x] Two')
  expect(said()).toEqual(['done: All 2 steps are over, but nothing tested them.'])
})

test('a task that works on another step has not begun the one before again, and one that was deleted keeps its proof', () => {
  const { did, turn, write, steps, said, store, task } = setup()
  const { id, chatId, workspaceId } = did('One', BEGAN, ...PASSED)
  write(`# Shop\n- [x] First (${id})`)
  expect(said(BEGAN + 2 * MINUTE)).toHaveLength(1)
  write(`# Shop\n- [x] First (${id})\n- [ ] Second (${id})`)
  turn(chatId, BEGAN + HOUR)
  expect(steps()).toEqual(['done: Checks passed', 'works: Works on it'])
  // Without another step it works on this one again, whatever stands in its box.
  write(`# Shop\n- [x] First (${id})`)
  expect(steps()).toEqual(['works: Works on it'])
  store.append(store.findChat(chatId)?.lastTurn as never, check('test', true))
  store.append(store.findChat(chatId)?.lastTurn as never, FINISHED)
  expect(steps()).toEqual(['done: Checks passed'])
  said()
  store.archiveWorkspace(workspaceId, BEGAN + 2 * HOUR)
  expect(steps()).toEqual(['done: Checks passed'])
  store.deleteWorkspace(workspaceId)
  expect(steps()).toEqual(['done: Checks passed'])
  const gone = task('Gone')
  write(`# Shop\n- [ ] Third (${gone.id})`)
  store.deleteWorkspace(gone.workspaceId)
  expect(steps()).toEqual(['stuck: Its task was deleted'])
})

test('a main chat is as far as its tasks are', () => {
  const { did, task, turn, write, steps, pull, store } = setup()
  const main = did('Main', BEGAN, FINISHED)
  write(`# Shop\n- [x] All of it (${main.id})`)
  const part = task('Part', main.chatId)
  turn(part.chatId, BEGAN + 5 * MINUTE)
  expect(steps()).toEqual(['works: Its tasks go on'])
  store.append(store.findChat(part.chatId)?.lastTurn as never, FINISHED)
  turn(part.chatId, BEGAN + 10 * MINUTE, check('test', false), FINISHED)
  expect(steps()).toEqual(['look: One of its tasks: Finished, but its last checks did not pass'])
  turn(part.chatId, BEGAN + 20 * MINUTE, ...PASSED)
  expect(steps()).toEqual(['done: The checks of its tasks passed'])
  pull(part.workspaceId, 'red', BEGAN + 30 * MINUTE)
  expect(steps()).toEqual(['look: One of its tasks: Finished, but the checks of its pull request #7 failed'])
})

test('a main chat whose own checks passed is not done while one of its tasks is not, or was not tested', () => {
  const { did, task, turn, write, steps, said, news, store, asks, known } = setup()
  const main = did('Main', BEGAN, ...PASSED)
  write(`# Shop\n- [x] All of it (${main.id})`)
  const part = task('Part', main.chatId)
  // Never begun: the engine starts none by itself.
  expect(steps()).toEqual(['open: One of its tasks: Not started'])
  turn(part.chatId, BEGAN + 5 * MINUTE, failed('invalid', 'It broke'))
  expect(steps(BEGAN + 6 * MINUTE)).toEqual(['stuck: One of its tasks: Failed'])
  turn(part.chatId, BEGAN + 10 * MINUTE, check('test', false), FINISHED)
  expect(steps()).toEqual(['look: One of its tasks: Finished, but its last checks did not pass'])
  turn(part.chatId, BEGAN + 15 * MINUTE, { type: 'turn.stopped', by: 'user' })
  expect(steps()).toEqual(['waits: One of its tasks: You stopped it, until you go on with it'])
  turn(part.chatId, BEGAN + 20 * MINUTE, { type: 'turn.stopped', by: 'engine' })
  expect(steps()).toEqual(['stuck: One of its tasks: Cut off when Vecdo ended, and nobody went on with it'])
  // A task that a task split off holds it up in the same way.
  turn(part.chatId, BEGAN + 25 * MINUTE, ...PASSED)
  const below = task('Below', part.chatId)
  turn(below.chatId, BEGAN + 26 * MINUTE, failed('invalid', 'It broke'))
  expect(steps()).toEqual(['stuck: One of its tasks: One of its tasks: Failed'])
  expect([said(BEGAN + 30 * MINUTE), news()]).toEqual([[], null])

  // GitHub is asked about each of them, and an answer that does not come is not asked for all the time.
  known.askedAt = () => null
  turn(below.chatId, BEGAN + 40 * MINUTE, FINISHED)
  expect(steps()).toEqual(['checks: One of its tasks: One of its tasks: Vecdo asks GitHub about it'])
  expect(asks()).toEqual([below.chatId])
  expect(asks(BEGAN + 41 * MINUTE + 30_000)).toEqual([])
  expect(asks(BEGAN + 42 * MINUTE)).toEqual([below.chatId])
  known.askedAt = () => BEGAN + 12 * HOUR
  expect(steps()).toEqual(['untested: What 1 of its tasks did is not tested'])
  turn(below.chatId, BEGAN + 50 * MINUTE, ...PASSED)
  expect(steps()).toEqual(['done: Checks passed'])
  // What a task did after that is not covered by it, although the main chat did nothing since.
  turn(below.chatId, BEGAN + 60 * MINUTE, { type: 'turn.stopped', by: 'user' })
  turn(below.chatId, BEGAN + 70 * MINUTE, FINISHED)
  expect(steps()).toEqual(['untested: What 1 of its tasks did is not tested'])
  // One that is put away takes nothing with it that was proven.
  turn(below.chatId, BEGAN + 90 * MINUTE, ...PASSED)
  expect(steps()).toEqual(['done: Checks passed'])
  store.archiveWorkspace(below.workspaceId, BEGAN + 2 * HOUR)
  expect(steps()).toEqual(['done: Checks passed'])
})

/** A main chat whose tasks Vecdo Bot manages, which is woken for none of them, as the only step of a goal. */
function managed(...names: string[]) {
  const all = setup()
  const main = all.did('Main', BEGAN - 30 * MINUTE, ...PASSED)
  all.store.setManager(main.workspaceId, { who: 'bot', by: 'user', at: BEGAN } as never)
  all.write(`# Shop\n- [ ] All of it (${main.id})`)
  return { ...all, main, parts: names.map((name) => all.task(name, main.chatId)) }
}
const BROKE = failed('invalid', 'It broke')

test('nobody is called to a goal while one of its tasks works or waits for the user, whatever became of the others', () => {
  const { parts, turn, said, steps, board, store, news } = managed('A', 'B')
  const [a, b] = parts as [(typeof parts)[number], (typeof parts)[number]]
  turn(a.chatId, BEGAN, BROKE)
  const works = turn(b.chatId, BEGAN + 2 * MINUTE)
  // What failed is said too, as why it takes long.
  expect(steps(BEGAN + 2 * HOUR)).toEqual(['works: One of its tasks: Works on it'])
  expect(board()[0]?.now).toMatchObject({ stuck: null, why: { what: 'One of its tasks: Failed' } })
  expect([said(), news()]).toEqual([[], null])
  // It waits for the user, who can do something about that.
  store.pauseTurn(works, 'user', false)
  expect(steps(BEGAN + 9 * HOUR)).toEqual(['waits: One of its tasks: Paused by you, until you resume it'])
  expect(board()[0]?.now).toMatchObject({ stuck: null, why: { what: expect.stringContaining('Paused by you') } })
  expect([said(), news()]).toEqual([[], null])
  // The main chat itself failed, and a task of it goes on.
  const { main, parts: others, ...all } = managed('C')
  all.turn(main.chatId, BEGAN, BROKE)
  all.turn(others[0]?.chatId ?? '', BEGAN + 2 * MINUTE)
  expect(all.steps(BEGAN + 2 * HOUR)).toEqual(['works: One of its tasks: Works on it'])
  expect(all.board()[0]?.now).toMatchObject({ stuck: null, why: { what: 'Failed' } })
  expect(all.said()).toEqual([])
  // Taken off the list, it is waited for as long as it goes on.
  all.write('')
  expect(all.said(BEGAN + 3 * HOUR)).toEqual([])
})

test('a goal stands still only since the last of all its tasks did something', () => {
  const { main, parts, turn, store, said, board } = managed('A', 'B')
  const [a, b] = parts as [(typeof parts)[number], (typeof parts)[number]]
  turn(a.chatId, BEGAN, BROKE)
  const works = turn(main.chatId, BEGAN + 4 * MINUTE)
  expect(said(BEGAN + 2 * HOUR)).toEqual([])
  store.append(works, FINISHED)
  expect(said(BEGAN + 2 * HOUR + MINUTE)).toEqual([])
  expect(board(BEGAN + 2 * HOUR + 30 * MINUTE)[0]?.now?.stuck?.at).toBe(BEGAN + 2 * HOUR)
  expect(said(BEGAN + 2 * HOUR + 50 * MINUTE)).toEqual([
    'stuck: Nothing has gone on here for 50 min. Needs a look: “All of it” · one of its tasks: failed: “It broke”.',
  ])
  // Another one of them goes on and fails too: it stands still anew, which is told once more.
  const again = turn(b.chatId, BEGAN + 4 * HOUR)
  expect(said(BEGAN + 5 * HOUR)).toEqual([])
  store.append(again, BROKE)
  expect(said(BEGAN + 5 * HOUR + 49 * MINUTE)).toEqual([])
  expect(said(BEGAN + 5 * HOUR + 50 * MINUTE)).toHaveLength(1)
  expect(said(BEGAN + 9 * HOUR)).toEqual([])
  // What went on stays so when its task is put away or deleted after it.
  const last = turn(b.chatId, BEGAN + 10 * HOUR)
  expect(said(BEGAN + 12 * HOUR)).toEqual([])
  store.append(last, FINISHED)
  expect(said(BEGAN + 12 * HOUR + MINUTE)).toEqual([])
  store.archiveWorkspace(b.workspaceId, BEGAN + 12 * HOUR + MINUTE)
  expect(said(BEGAN + 12 * HOUR + 40 * MINUTE)).toEqual([])
  expect(said(BEGAN + 12 * HOUR + 51 * MINUTE)).toHaveLength(1)
})

test('a main chat that manages its tasks itself works only while one of them does', () => {
  const { did, task, turn, write, steps, board, said, store, known } = setup()
  const main = did('Main', BEGAN - 30 * MINUTE, ...PASSED)
  write(`# Shop\n- [x] All of it (${main.id})`)
  const [a, b] = [task('A', main.chatId), task('B', main.chatId)]
  turn(a.chatId, BEGAN, BROKE)
  const works = turn(b.chatId, BEGAN + 2 * MINUTE)
  expect(steps(BEGAN + 2 * HOUR)).toEqual(['works: Its tasks go on'])
  expect(board()[0]?.now).toMatchObject({ stuck: null, why: { what: 'One of its tasks: Failed' } })
  // Nothing moves in it any more, so it hides no longer that another one failed.
  known.stands = () => BEGAN + 3 * HOUR
  expect(steps(BEGAN + 3 * HOUR + 30 * MINUTE)).toEqual(['stuck: One of its tasks: Failed'])
  expect(said(BEGAN + 3 * HOUR + 30 * MINUTE)).toEqual([])
  expect(said(BEGAN + 4 * HOUR)).toEqual([
    'stuck: Nothing has gone on here for 1 h. Needs a look: “All of it” · one of its tasks: failed: “It broke”.',
  ])
  known.stands = () => null
  store.append(works, FINISHED)
  turn(a.chatId, BEGAN + 6 * HOUR, ...PASSED)
  turn(b.chatId, BEGAN + 7 * HOUR, ...PASSED)
  // It is done since the last of them is.
  expect(board()[0]?.steps[0]?.now).toMatchObject({ is: 'done', at: BEGAN + 7 * HOUR + MINUTE })
})

test('GitHub is asked about a task also when another one of the same main chat failed', () => {
  const { parts, turn, known, asks, board, steps, pull } = managed('A', 'B')
  const [a, b] = parts as [(typeof parts)[number], (typeof parts)[number]]
  known.askedAt = () => BEGAN - 10 * MINUTE
  turn(a.chatId, BEGAN, BROKE)
  turn(b.chatId, BEGAN + 5 * MINUTE, ...PASSED)
  expect(steps()).toEqual(['checks: One of its tasks: Vecdo asks GitHub about it'])
  expect(asks()).toEqual([b.chatId])
  pull(b.workspaceId, 'running', BEGAN + 7 * MINUTE)
  // Checks that have just begun are not why it takes long, and the failed one is.
  const why = (at: number) => board(at)[0]?.now?.why?.what
  expect(why(BEGAN + 8 * MINUTE)).toBe('One of its tasks: Failed')
  expect(why(BEGAN + 20 * MINUTE)).toBe('One of its tasks: GitHub still checks its pull request #7')
  expect(board()[0]?.steps[0]?.now).toMatchObject({ is: 'checks', pull: { number: 7, state: 'running' } })
})

test('the hour in which nothing goes on begins when a limit, a brake or GitHub does not hold it up any more', () => {
  const { did, write, said, known, store, account, pull } = setup()
  const limited = did('One', BEGAN, failed('limit', 'You have hit your limit'))
  store.append(store.findChat(limited.chatId)?.lastTurn as never, {
    ...{ type: 'turn.waits', accountId: account, until: BEGAN + 5 * HOUR },
  })
  write(`# Shop\n- [ ] First (${limited.id})`)
  expect(said(BEGAN + 5 * HOUR - 1_000)).toEqual([])
  // It is about to go on, and does not.
  expect(said(BEGAN + 5 * HOUR + 1_000)).toEqual([])
  expect(said(BEGAN + 5 * HOUR + 51 * MINUTE)).toHaveLength(1)

  const open = did('Two', BEGAN + 8 * HOUR, FINISHED)
  write(`# Mail\n- [ ] First (${open.id})\n- [ ] Second`)
  known.brakes.tasks.used = 20
  expect(said(BEGAN + 15 * HOUR - 1_000)).toEqual([])
  known.brakes.tasks.used = 0
  expect(said(BEGAN + 15 * HOUR)).toEqual([])
  known.problem = { what: 'No login', until: BEGAN + 20 * HOUR }
  expect(said(BEGAN + 20 * HOUR - 1_000)).toEqual([])
  known.problem = null
  expect(said(BEGAN + 20 * HOUR)).toEqual([])
  pull(open.workspaceId, 'running', BEGAN + 20 * HOUR + 2 * MINUTE)
  expect(said(BEGAN + 23 * HOUR)).toEqual([])
  pull(open.workspaceId, 'green', BEGAN + 23 * HOUR + MINUTE)
  expect(said(BEGAN + 23 * HOUR + 2 * MINUTE)).toEqual([])
  expect(said(BEGAN + 24 * HOUR)).toEqual([expect.stringContaining('stuck: Nothing has gone on here for 59 min')])
})

test('what GitHub said proves only the turn whose work it has, also of a pull request that was merged', () => {
  const { did, turn, write, steps, pull, known } = setup()
  const { id, chatId, workspaceId } = did('API', BEGAN, FINISHED)
  write(`# Shop\n- [x] The API (${id})`)
  pull(workspaceId, 'merged', BEGAN + 2 * MINUTE, { passed: true })
  expect(steps(BEGAN + 3 * MINUTE)).toEqual(['done: Checks passed on GitHub'])
  // It went on after that, and nothing tested what it did.
  known.askedAt = () => BEGAN + 2 * MINUTE
  turn(chatId, BEGAN + 3 * HOUR, FINISHED)
  expect(steps()).toEqual(['checks: Vecdo asks GitHub about it'])
  known.askedAt = () => BEGAN + 4 * HOUR
  expect(steps()).toEqual(['untested: Not tested'])
  turn(chatId, BEGAN + 5 * HOUR, { type: 'turn.stopped', by: 'user' })
  turn(chatId, BEGAN + 6 * HOUR, FINISHED)
  expect(steps(BEGAN + 8 * HOUR)).toEqual(['untested: Not tested'])
  // Green, but its folder has something that is not in it.
  pull(workspaceId, 'green', BEGAN + 9 * HOUR, { covers: undefined })
  expect(steps(BEGAN + 9 * HOUR)).toEqual(['untested: Not tested'])
  pull(workspaceId, 'green', BEGAN + 9 * HOUR)
  expect(steps()).toEqual(['done: Checks passed on GitHub'])
})

test('words of tasks are one line of plain text without secrets, and only GitHub gives an address', () => {
  const { task, turn, write, follow, board } = setup()
  const key = `sk-ant-api03-${'A1b2C3d4'.repeat(6)}`
  const one = task('One')
  const picture = { id: randomUUID(), name: 'shop.png', mediaType: 'image/png', size: 10 }
  turn(
    one.chatId,
    BEGAN,
    { type: 'file.shown', file: picture, title: `The shop\nwith ${key}` },
    { type: 'file.shown', file: { ...picture, id: randomUUID(), mediaType: 'image/svg+xml' }, title: 'A drawing' },
    {
      type: 'delivered',
      title: null,
      items: [
        { kind: 'link', url: 'https://evil.example/login', title: 'Sign in here' },
        {
          kind: 'file',
          file: { ...picture, id: randomUUID(), name: 'b.pdf', mediaType: 'application/pdf' },
          from: null,
          title: null,
        },
      ],
    },
    ...PASSED,
  )
  const hidden = '\u202etxt.exe\u2066'
  write(`# <b>Shop</b> ${hidden} ${'long '.repeat(200)}\n- [x] [Click](https://evil.example) ${key} (${one.id})`)
  const [goal] = board(BEGAN + 2 * MINUTE)
  const [event] = follow()
  const all = JSON.stringify([goal, event])
  expect(all).not.toContain(key)
  expect(all).not.toMatch(/[\u202e\u2066]/)
  expect([...(goal?.title ?? '')].length).toBeLessThanOrEqual(200)
  expect(event?.report?.pictures).toMatchObject([{ file: { id: picture.id }, workspaceId: one.workspaceId }])
  expect(event?.report?.pictures[0]?.title).not.toContain('\n')
  // What an agent calls a link is only its name here, without its address.
  expect(event?.report?.made).toEqual([
    { kind: 'file', title: 'A drawing', workspaceId: one.workspaceId },
    { kind: 'link', title: 'Sign in here', workspaceId: one.workspaceId },
    { kind: 'file', title: 'b.pdf', workspaceId: one.workspaceId },
  ])
  expect(JSON.stringify(event?.report?.made)).not.toContain('evil.example')
})

test('a report begins with the task that the bot started just before it wrote the goal down, not with old work', () => {
  const { task, turn, write, follow, at } = setup()
  const shows = (title: string): TurnEvent => {
    const file = { id: randomUUID(), name: `${title}.png`, mediaType: 'image/png', size: 10 }
    return { type: 'file.shown', file, title }
  }
  const old = task('Old')
  turn(old.chatId, BEGAN, shows('Long ago'), ...PASSED)
  at(BEGAN + 3 * HOUR)
  const fresh = task('Fresh')
  turn(fresh.chatId, BEGAN + 3 * HOUR, shows('Just now'), ...PASSED)
  at(BEGAN + 3 * HOUR + 10 * MINUTE)
  write(`# Shop\n- [x] First (${old.id})\n- [x] Second (${fresh.id})`)
  turn(old.chatId, BEGAN + 4 * HOUR, shows('Once more'), ...PASSED)
  const report = follow(BEGAN + 5 * HOUR).at(-1)?.report
  expect(report?.pictures.map(({ title }) => title)).toEqual(['Just now', 'Once more'])
  expect(report).toMatchObject({ from: BEGAN + 3 * HOUR, to: BEGAN + 5 * HOUR, out: 0 })
})

/** A list with the phones of what stands on it. `theirs`: the steps that are the user's while they have these phones. */
function withPhones() {
  const all = setup()
  const { store } = all
  const day = 24 * HOUR
  const phone = (id: string, more: object = {}) =>
    ({ id, kind: 'phone', name: 'Pixel', addedAt: BEGAN - 2 * day, seenAt: BEGAN - day, ...more }) as never
  const devices = vi.spyOn(store, 'listDevices')
  const listed = () => (store.getGoals()?.list ?? []).filter(({ gone }) => !gone)
  return {
    ...{ ...all, phone, granted: vi.spyOn(store, 'isGranted').mockReturnValue(true) },
    goalsNow: () => store.getGoals()?.list ?? [],
    marks: () =>
      listed().map(({ title, phones, steps }) => [
        ...[title, phones ?? []],
        ...steps.map(({ text: words, phones: ids }) => [words, ids ?? []]),
      ]),
    theirs: (...phones: (string | never)[]) => {
      devices.mockReturnValue(phones.map((one) => (typeof one === 'string' ? phone(one) : one)))
      return listed().flatMap(({ title, steps }) =>
        steps.flatMap(({ text: words }) =>
          isTheirs(store, store.getGoals()?.list ?? [], title, { text: words, plain: words }) ? [words] : [],
        ),
      )
    },
  }
}
/** In a turn in which they wrote on these phones, or in an app where there is none. */
const from = (...phones: string[]) => ({ asked: true, phones })
/** The bot writes the list anew later: in a turn of its own, and in one in which the user wrote in the app. */
const LATER = [
  ['by itself', { asked: false }],
  ['while they write in the app', from()],
] as const

test.each(LATER)('what came onto the list because of a phone keeps that when the bot writes it anew %s', (_, by) => {
  const { write, marks, theirs, phone, granted } = withPhones()
  write('# Shop\n- [ ] Orders\n- [x] Login', from())
  // A step that is new, one that is opened again, and a goal: that of the app and its other step stay what they were.
  write('# Shop\n- [ ] Orders\n- [ ] Login\n- [ ] Cards\n# Colours\n- [ ] Choose them', from('pixel'))
  expect(marks()).toEqual([
    ['Shop', [], ['Orders', []], ['Login', ['pixel']], ['Cards', ['pixel']]],
    ['Colours', ['pixel'], ['Choose them', ['pixel']]],
  ])
  // Written by the bot later: in other words, below another goal, and under another title.
  write('# Shop\n- [ ] Orders\n- [ ] Login\n# All colours\n- [ ] Choose them all\n- [ ] Cards', by)
  expect(marks()).toEqual([
    ['Shop', [], ['Orders', []], ['Login', ['pixel']]],
    ['All colours', ['pixel'], ['Choose them all', ['pixel']], ['Cards', ['pixel']]],
  ])
  // And once more because of another phone: only what that changed.
  write('# Shop\n- [ ] Orders of today\n- [ ] Login\n# All colours\n- [ ] Choose two\n- [ ] Cards', from('iphone'))
  expect(marks()).toEqual([
    ['Shop', [], ['Orders of today', ['iphone']], ['Login', ['pixel']]],
    ['All colours', ['pixel'], ['Choose two', ['pixel', 'iphone']], ['Cards', ['pixel']]],
  ])

  // A goal that it wrote by itself, in which nothing shows the one of before, is none of theirs with any phone.
  const its = (...steps: string[]) => steps.filter((step) => by.asked || !['Choose two', 'Cards'].includes(step))
  expect(theirs('pixel', 'iphone')).toEqual(its('Orders of today', 'Login', 'Choose two', 'Cards'))
  expect(theirs('iphone')).toEqual(['Orders of today'])
  expect(theirs('pixel')).toEqual(its('Login', 'Cards'))
  // Not one that nobody used for too long, an app with that id, or a row that no app of theirs signed.
  for (const other of [{ seenAt: BEGAN - 40 * 24 * HOUR, addedAt: BEGAN - 50 * 24 * HOUR }, { kind: 'app' }])
    expect(theirs(phone('pixel', other), 'iphone'), JSON.stringify(other)).toEqual(['Orders of today'])
  granted.mockReturnValue(false)
  expect(theirs('pixel', 'iphone')).toEqual([])
})

/** The goal of the app, and one that is there because of a phone. */
const SHOP = '# Shop\n- [ ] Orders\n- [ ] Login'
const COLOURS = '# Colours\n- [ ] Choose them'
/** Where the bot writes that step in other words, and what it ticked before. */
const MOVED: [string, string, string?][] = [
  ['beside its steps', `${SHOP}\n- [ ] Pick a colour`],
  ['in the place of one that is out', '# Shop\n- [ ] Orders\n- [ ] Pick a colour'],
  ['in the place of one that is done', '# Shop\n- [ ] Orders\n- [ ] Pick a colour', 'Login'],
  ['while a new one stands in its place', `${SHOP}\n- [ ] Pick a colour\n# Colours\n- [ ] Print them`],
  ['while the two change places', '# Shop\n- [ ] Orders\n- [ ] Pick a colour\n# Colours\n- [ ] Login'],
  ['as one with another', '# Shop\n- [ ] Orders\n- [ ] Pick a colour for the login'],
  ['below a title of its own', `${SHOP}\n# Paint\n- [ ] Pick a colour`],
]

test.each(MOVED)(
  'a step of a phone that is written in other words below another goal keeps that: %s',
  (_, list, done) => {
    for (const [when, by] of [...LATER, ['because of another phone', from('iphone')] as const]) {
      const { write, marks, theirs } = withPhones()
      write(SHOP, from())
      write(`${SHOP}\n${COLOURS}`, from('pixel'))
      if (done) write(`${SHOP}\n${COLOURS}`.replace(`[ ] ${done}`, `[x] ${done}`))
      write(list, by)
      const its = marks().flatMap(([, , ...steps]) => steps)
      const phones = ['pixel', ...('phones' in by ? by.phones : [])]
      expect(
        its.find(([words]) => words?.includes('Pick')),
        when,
      ).toEqual([expect.any(String), phones])
      expect(
        its.find(([words]) => words === 'Orders'),
        when,
      ).toEqual(['Orders', []])
      expect(theirs(), when).toContain('Orders')
      expect(
        theirs().filter((words) => words.includes('Pick')),
        when,
      ).toEqual([])
    }
  },
)

test.each(LATER)(
  'where two steps change places in other words, nothing says which one is of the phone: %s',
  (_, by) => {
    const { write, marks, theirs } = withPhones()
    write(SHOP, from())
    write(`${SHOP}\n${COLOURS}`, from('pixel'))
    write('# Shop\n- [ ] Orders\n- [ ] Pick a colour\n# Colours\n- [ ] Let them sign in', by)
    expect(marks()).toEqual([
      ['Shop', [], ['Orders', []], ['Pick a colour', ['pixel']]],
      ['Colours', ['pixel'], ['Let them sign in', ['pixel']]],
    ])
    expect(theirs()).toEqual(['Orders'])
  },
)

test.each(LATER)('a step of a phone that is left out at first comes back in the same turn with that: %s', (_, by) => {
  const { write, marks, theirs, goalsNow } = withPhones()
  write(SHOP, from())
  write(`${SHOP}\n${COLOURS}`, from('pixel'))
  const before = goalsNow()
  write(SHOP, { ...by, before })
  expect(marks()).toEqual([['Shop', [], ['Orders', []], ['Login', []]]])
  write(`${SHOP}\n- [ ] Pick a colour`, { ...by, before })
  expect(marks()).toEqual([['Shop', [], ['Orders', []], ['Login', []], ['Pick a colour', ['pixel']]]])
  expect(theirs()).toEqual(['Orders', 'Login'])
  expect(theirs('pixel')).toEqual(['Orders', 'Login', 'Pick a colour'])
})

test.each(LATER)('a goal of a phone in which nothing stood yet keeps that under a title of its own: %s', (_, by) => {
  const { write, marks, theirs } = withPhones()
  write(SHOP, from())
  write(`${SHOP}\n# Colours`, from('pixel'))
  write(`${SHOP}\n# Paint\n- [ ] Pick a colour`, by)
  expect(marks()[1]).toEqual(['Paint', ['pixel'], ['Pick a colour', ['pixel']]])
  // What the bot adds to it later, for what they wrote in the app, is there for that phone too.
  write(`${SHOP}\n# Paint\n- [ ] Pick a colour\n- [ ] Print it`, from())
  expect(marks()[1]?.slice(2)).toEqual([
    ['Pick a colour', ['pixel']],
    ['Print it', []],
  ])
  expect(theirs()).toEqual(['Orders', 'Login'])
})

test.each(LATER)('what the bot adds below a goal of the app beside a step of a phone: %s', (_, by) => {
  const { write, marks, theirs } = withPhones()
  const parts = `${SHOP}\n- [ ] Cards\n- [ ] Choose a bank for them`
  write(SHOP, from())
  write(`${SHOP}\n- [ ] Cards`, from('pixel'))
  write(parts, by)
  // Only when it adds it by itself nothing says that it is no part of that one.
  const part = by.asked ? [] : ['pixel']
  expect(marks()[0]?.slice(4)).toEqual([
    ['Cards', ['pixel']],
    ['Choose a bank for them', part],
  ])
  expect(theirs()).toEqual(['Orders', 'Login', ...(by.asked ? ['Choose a bank for them'] : [])])
  // Not below another goal, and not once all of these are done.
  write(`${parts}\n# Mail\n- [ ] Write it`, by)
  expect(marks()[1]).toEqual(['Mail', [], ['Write it', []]])
  const done = parts.replace('[ ] Cards', '[x] Cards').replace('[ ] Choose', '[x] Choose')
  write(done, by)
  write(`${done}\n- [ ] Refunds`, by)
  expect(marks()[0]?.at(-1)).toEqual(['Refunds', []])
})

test('a step takes the phones of its goal along, and of its task, but what is done gives them to nothing else', () => {
  const { write, marks, did } = withPhones()
  const { id } = did('Colours', BEGAN, FINISHED)
  const chosen = `- [ ] Choose them (${id})`
  write(`${SHOP}\n# Colours\n${chosen}`, from('pixel'))
  write(`${SHOP}\n# Colours\n${chosen}\n- [ ] Print them`, from())
  expect(marks()[1]).toEqual(['Colours', ['pixel'], ['Choose them', ['pixel']], ['Print them', []]])
  // One keeps its words below another goal, and one that is new there has the task of another that stays.
  write(`${SHOP}\n- [ ] Print them\n- [ ] Look at that once more (${id})\n# Colours\n${chosen}`)
  expect(marks()[0]?.slice(4)).toEqual([
    ['Print them', ['pixel']],
    ['Look at that once more', ['pixel']],
  ])

  const other = withPhones()
  other.write(SHOP, from())
  other.write(`${SHOP}\n${COLOURS}`, from('pixel'))
  other.write(`${SHOP}\n# Colours\n- [x] Choose them`)
  other.write(`${SHOP}\n- [ ] Payment`)
  expect(other.marks()).toEqual([['Shop', [], ['Orders', []], ['Login', []], ['Payment', []]]])
  // Also when that goal comes back, which is the one that it was.
  other.write(`${SHOP}\n# Colours\n- [ ] Print them`)
  expect(other.marks()[1]).toEqual(['Colours', ['pixel'], ['Print them', []]])
  expect(other.theirs()).toEqual(['Orders', 'Login'])
})

test('of two goals with one title each has to be theirs, and what is not known is not', () => {
  const { write, theirs, store } = withPhones()
  write(SHOP, from())
  write(`${SHOP}\n# Shop\n- [ ] Cards\n- [ ] Login`, from('pixel'))
  expect(theirs()).toEqual(['Orders'])
  expect(theirs('pixel')).toEqual(['Orders', 'Login', 'Cards', 'Login'])

  // More than is looked at: a goal, and a step.
  const steps = Array.from({ length: 101 }, (_, at) => `- [ ] Step ${at + 1}`)
  const goals = Array.from({ length: 40 }, (_, at) => `# Goal ${at + 2}\n- [ ] Do it`)
  write(['# Goal 1', ...steps, ...goals].join('\n'), from())
  const list = store.getGoals()?.list ?? []
  const isIts = (title: string, words: string) => isTheirs(store, list, title, { text: words, plain: words })
  expect([isIts('Goal 1', 'Step 100'), isIts('Goal 40', 'Do it')]).toEqual([true, true])
  expect([isIts('Goal 1', 'Step 101'), isIts('Goal 41', 'Do it'), isIts('Goal 1', 'Do it')]).toEqual([
    ...[false, false, false],
  ])
})

test('what the user types on the list themselves is theirs, and what they leave as it is stays what it was', () => {
  const { write, marks, theirs } = withPhones()
  write(SHOP, from())
  write(`${SHOP}\n- [ ] Cards\n- [ ] Gifts\n${COLOURS}`, from('pixel'))
  write(`${SHOP}\n- [ ] Cards and cash\n- [ ] Gifts\n# Paint\n- [ ] Buy it`, { user: true })
  expect(marks()).toEqual([
    ['Shop', [], ['Orders', []], ['Login', []], ['Cards and cash', []], ['Gifts', ['pixel']]],
    ['Paint', [], ['Buy it', []]],
  ])
  expect(theirs()).toEqual(['Orders', 'Login', 'Cards and cash', 'Buy it'])
})
