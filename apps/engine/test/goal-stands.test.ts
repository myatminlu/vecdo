import { randomUUID } from 'node:crypto'
import { type AccountInfo, type GoalStands, goalStandsLine, stepStandsLine, type TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { BotGoals, type GoalsKnown } from '../src/bot-goals.ts'
import type { Wait } from '../src/bot-waits.ts'
import { lacksReason } from '../src/vecdo-bot-board.ts'
import { botOpensAgainAt, botWorker } from '../src/vecdo-bot-rules.ts'
import { asks, check, DAY, FINISHED, failed, HOUR, MINUTE, NOW, REPO, says, setup } from './states-setup.ts'

// What the line of each goal says, and what of it calls the user, straight from the database: that a nicer word than
// "Stuck" hides nothing. What became of the work of each step is in bot-goals.test.ts, what the bot writes behind a step in
// todo-marks.test.ts, and the tools and the chat in vecdo-bot-goals.test.ts.

const PASSED = [check('test', true), FINISHED]
const FAILED = [check('test', false), FINISHED]
/** What an account has used of its week, and when that starts again. What it said of that before stays without this. */
const week = (resetsAt: number | null, usedPercent = 100) => ({
  limits: [{ period: 'week', model: null, usedPercent, resetsAt, minutes: 10_080 }] as AccountInfo['limits'],
})
const NONE = { used: 0, of: null }
/** The user allows as many agents and tasks as there are. */
const NO_BRAKES = { agents: NONE, tasks: NONE, wakes: NONE }
/** Its agent waits for a command in the background. */
const RESTS: TurnEvent = { type: 'jobs', jobs: [{ id: 'ci', title: 'CI', since: 1 }], waiting: true }

function world(parts: Partial<GoalsKnown> = {}) {
  const base = setup()
  const { store, clock, github, states, accountId } = base
  /** What the CLI of an account says. It is one that the bot may use, with much left, but for what a test wants. */
  const account = (id: string, more: Partial<AccountInfo> = {}) =>
    store.saveAccountInfo(id, {
      ...{
        signedIn: true,
        email: null,
        plan: 'max',
        models: [{ id: 'opus', name: 'Opus' }],
        limits: [],
        limitsAt: clock.now,
      },
      ...more,
    } as AccountInfo)
  account(accountId)
  store.changeSettings({ vecdoBot: { logins: [accountId], keep: 0 } } as never)
  const all = states({ stands: (id) => known.stands(id) })
  const known: GoalsKnown = {
    // One for each task is shown, an open one before those that ended (vecdo-bot-pulls.ts).
    get pulls() {
      const inOrder = github.list.toSorted((a, b) => Number('endedAt' in a) - Number('endedAt' in b))
      const list = inOrder.filter((pull, n) => inOrder.findIndex((one) => one.workspaceId === pull.workspaceId) === n)
      return { list, others: github.list.filter((pull) => !list.includes(pull)), silent: github.silent }
    },
    askedAt: () => clock.now,
    stands: () => null,
    stateOf: (chat) => all.of(chat),
    waitsToCheck: () => false,
    brakes: NO_BRAKES,
    // As the engine knows it (vecdo-bot.ts).
    get problem() {
      const lacks = !known.held && 'problem' in botWorker(store, { now: clock.now })
      return lacks ? { what: 'Vecdo Bot has no account', until: botOpensAgainAt(store, clock.now) } : null
    },
    ...{ held: null, busy: false, awakeSince: 0, stuckMs: 20 * MINUTE, tellStuckMs: 50 * MINUTE },
    ...parts,
  }
  let goals = new BotGoals(store)
  let todo = ''
  goals.begin('', known, clock.now)
  const look = () => {
    all.look()
    return goals.board(todo, [], known, clock.now)
  }
  const says = ({ line, rest }: ReturnType<typeof goalStandsLine>) => (rest === null ? [line] : [line, rest])
  const say = (stands: GoalStands | null | undefined) => (stands ? says(goalStandsLine(stands, clock.now)) : null)
  return {
    ...{ ...base, known, account },
    write: (...lines: string[]) => {
      todo = lines.join('\n')
      goals.wrote(todo, clock.now)
    },
    /** The line of each goal, as every client says it. */
    lines: () => look().map(({ now }) => say(now?.stands)),
    line: () => say(look()[0]?.now?.stands),
    goal: () => look()[0]?.now,
    /** What stands behind each step of the first goal. */
    steps: () =>
      look()[0]?.steps.map(({ now }) => (now?.stands ? stepStandsLine(now.stands, clock.now) : (now?.what ?? ''))),
    /** The same for who does not know that. */
    stepsAre: () => look()[0]?.steps.map(({ now }) => now?.is),
    whats: () => look()[0]?.steps.map(({ now }) => now?.what),
    opens: () => look()[0]?.now?.stands?.opens ?? null,
    /** Whether the bot is asked why nothing goes on there, before the user is called. */
    asksTheBot: () => look().map(lacksReason)[0],
    /** What the chat says of it now, and the last notification. */
    told: () => {
      all.look()
      const { say: said } = goals.follow(todo, known, clock.now, () => null)
      return said.flatMap((event) =>
        event.type === 'goal' ? [`${event.needs ? 'needs' : event.did}: ${event.text}`] : [],
      )
    },
    news: () => store.getGoals()?.news ?? null,
    waits: (wait: Omit<Wait, 'id' | 'since' | 'why'>, step: string) => {
      const found = goals.stepOf(step)
      if (!found || found === 'several') throw new Error(`There is no such step: ${step}`)
      const { id } = found
      store.setWaits([{ id: 'a1b2c3d4', since: clock.now, why: 'Look at it', ...wait, steps: [id] }])
      return id
    },
    came: (id: string, what: string) => {
      store.setWaits([])
      goals.came([id], what, clock.now)
    },
    restart: () => {
      goals = new BotGoals(store)
      goals.begin(todo, known, clock.now)
    },
    pass: (ms: number) => {
      clock.now += ms
    },
    id: ({ chatId }: { chatId: string }) => chatId.slice(0, 8),
  }
}

test('what waits for a merge, a limit, a day or the user says so, and none of it is called stuck', () => {
  const { store, accountId, did, pull, write, lines, pass, id, clock } = world()
  // The four goals of the owner on 2026-12-28, in none of which something had failed.
  const merge = did('Header', ...PASSED)
  pull(merge.workspaceId, 12, 'green')
  const limit = did('Search', failed('limit', 'You have hit your limit'))
  store.append(limit.turn, { type: 'turn.waits', accountId, until: NOW + 6 * HOUR })
  write(
    ...['# Header', `- [ ] The header (${id(merge)})`, '- [ ] Announce it'],
    ...['# Search', `- [ ] The search (${id(limit)})`],
    ...['# Sale', '- [ ] Turn the prices back (waits: 2027-01-05)'],
    ...['# Newsletter', '- [ ] Write it (put off)', '- [ ] Send it (put off by the owner)'],
  )
  const says = [
    ['Needs you: merge #12', 'Then “Announce it”'],
    ['“The search” goes on by itself at 2:00 pm · at its limit'],
    ['“Turn the prices back” waits until Tuesday · as Vecdo Bot wrote'],
    ['Put off by you · as Vecdo Bot wrote'],
  ]
  expect(lines()).toEqual(says)
  // Also hours later, and nobody is called for the three that need nobody.
  pass(5 * HOUR)
  expect(lines()).toEqual(says)
  expect(clock.now).toBeGreaterThan(NOW + 5 * HOUR)
})

test('what only waits calls nobody, and what waits for the user calls them once', () => {
  const { did, pull, write, told, news, pass, id, restart } = world()
  const merge = did('Header', ...PASSED)
  pull(merge.workspaceId, 12, 'green')
  write(
    ...['# Header', `- [ ] The header (${id(merge)})`],
    ...['# Sale', '- [ ] Turn the prices back (waits: 2027-01-05)'],
    ...['# Newsletter', '- [ ] Write it (put off)'],
  )
  expect(told()).toEqual([])
  pass(49 * MINUTE)
  expect([told(), news()]).toEqual([[], null])
  pass(2 * MINUTE)
  expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: merge #12.'])
  expect(news()).toMatchObject({ title: 'Vecdo Bot: 1 goal needs you', text: 'The chat says what to do.', stuck: true })
  restart()
  pass(DAY)
  expect(told()).toEqual([])
})

test('a mark never hides what the engine sees of the task: that it failed, works or asks', () => {
  for (const mark of ['waits: owner', 'waits: #99', 'waits: account', 'waits: 2027-01-05', 'put off']) {
    const { did, task, turn, write, steps, line, id, told, news, pass, asksTheBot } = world()
    const red = did('Red', ...FAILED)
    const broke = did('Broke', failed('invalid', 'No such model'))
    const works = task('Works')
    const asked = did('Asks', says([asks('Which runner?', 'Vitest', 'Jest')]), FINISHED)
    turn(works.chatId)
    write('# Shop', ...[red, broke, works, asked].map((one, n) => `- [ ] Step ${n} (${id(one)}) (${mark})`))
    expect(steps()).toEqual([
      'Finished, but its last checks did not pass',
      'Failed: “No such model”',
      'Works on it',
      'Answer “Which runner?”',
    ])
    expect(line()).toEqual([
      'Needs you: answer “Which runner?”',
      '“Step 0” and 1 more need a look too · meanwhile “Step 2” goes on',
    ])

    // Nor does it keep quiet that another step failed.
    write('# Shop', `- [ ] The tests (${id(red)})`, `- [ ] The rest (${mark})`)
    expect([told(), line()?.[0]]).toEqual([
      [],
      'Needs a look: “The tests” · finished, but its last checks did not pass',
    ])
    pass(HOUR)
    expect(asksTheBot()).toBe(false)
    expect([mark, told()]).toEqual([
      mark,
      [
        expect.stringMatching(
          /^stuck: Nothing has gone on here for .*Needs a look: “The tests” · finished, but its last checks did not pass\.$/,
        ),
      ],
    ])
    expect(news()).toMatchObject({ title: 'Vecdo Bot: 1 goal needs a look', stuck: true })
  }
})

test('a wait whose time has passed needs a look once nothing goes on after it, and is told once', () => {
  const { write, line, steps, told, pass, clock, restart, news, asksTheBot } = world()
  write('# Sale', '- [ ] Turn the prices back (waits: 2027-01-05 09:00)', '- [ ] Tell them')
  expect(line()).toEqual([
    '“Turn the prices back” waits until Jan 5 at 9:00 am · as Vecdo Bot wrote',
    'Then “Tell them”',
  ])
  clock.now = new Date(2027, 0, 5, 9).getTime() - 1_000
  expect([told(), line()?.[0]]).toEqual([[], '“Turn the prices back” waits until 9:00 am · as Vecdo Bot wrote'])
  pass(2_000)
  expect(line()).toEqual(['Next: “Turn the prices back” · its time has come'])
  pass(10 * MINUTE)
  restart()
  expect([told(), line()?.[0]]).toEqual([[], 'Next: “Turn the prices back” · its time has come'])
  expect(asksTheBot()).toBe(false)
  pass(15 * MINUTE)
  expect(asksTheBot()).toBe(true)
  const look = 'Needs a look: “Turn the prices back” · its time has come, and nothing has gone on since'
  expect(line()).toEqual([look, 'Then “Tell them”'])
  expect(steps()).toEqual(['Its time has come, and nothing has gone on since', 'Not started'])
  expect([told(), news()]).toEqual([[], null])
  pass(30 * MINUTE)
  expect(told()).toEqual([`stuck: Nothing has gone on here for 55 min. ${look}.`])
  pass(DAY)
  expect(told()).toEqual([])
  // The bot wrote another day behind it: it waits again, and is told again when that has passed too.
  write('# Sale', '- [ ] Turn the prices back (waits: 2027-01-08)', '- [ ] Tell them')
  expect([told(), line()?.[0]]).toEqual([[], '“Turn the prices back” waits until Friday · as Vecdo Bot wrote'])
  clock.now = new Date(2027, 0, 8, 23, 59).getTime()
  // All of that day it may still go on.
  expect([told(), line()?.[0]]).toEqual([[], '“Turn the prices back” waits until today · as Vecdo Bot wrote'])
  clock.now = new Date(2027, 0, 9, 1).getTime()
  expect(told()).toHaveLength(1)
  pass(DAY)
  expect(told()).toEqual([])
})

test('a list from before the marks says what Vecdo knows, and that it does not know why nothing goes on', () => {
  const { write, line, steps, opens, pass, told, did, id, asksTheBot } = world()
  write('# Sale', '- [ ] Turn the prices back on Jan 5 — the owner decides', '- [ ] Tell them')
  expect(line()).toEqual(['Next: “Turn the prices back on Jan 5 — the owner decides”'])
  pass(HOUR)
  expect(line()).toEqual([
    'Needs a look: “Turn the prices back on Jan 5 — the owner decides” · not begun yet, and Vecdo Bot has not said why',
    'Then “Tell them”',
  ])
  expect(steps()).toEqual(['Not begun yet, and Vecdo Bot has not said why', 'Not started'])
  expect([opens(), asksTheBot()]).toEqual([{ kind: 'chat' }, true])
  expect(told()).toHaveLength(1)
  const { workspaceId, ...task } = did('Docs', ...PASSED)
  write('# Docs', '- [ ] Read them', `- [ ] Write them (${id(task)})`)
  expect(line()).toEqual(['Next: “Read them”'])
  pass(HOUR)
  // What ended and moved nothing says more than what nobody began.
  expect(line()).toEqual([
    'Needs a look: “Write them” · its task ended, and nothing has gone on since',
    'Then “Read them”',
  ])
  expect([opens(), asksTheBot()]).toEqual([{ kind: 'task', workspaceId }, true])
})

test('what the user stopped or paused is told as theirs and never as a problem, and calls nobody', () => {
  const { store, did, turn, write, line, steps, id, pass, told } = world()
  const shop = did('Header')
  store.append(shop.turn, { type: 'turn.stopped', by: 'user' })
  write('# Shop', `- [ ] The header (${id(shop)})`, '- [ ] The footer')
  const stopped = ['Paused: “The header” · you stopped it, until you go on with it', 'Then “The footer”']
  expect(line()).toEqual(stopped)
  expect(steps()?.[0]).toBe('You stopped it, until you go on with it')
  pass(DAY)
  expect([line(), told()]).toEqual([stopped, []])
  const again = turn(shop.chatId)
  store.pauseTurn(again, 'user', false)
  expect(line()?.[0]).toBe('Paused: “The header” · by you, until you resume it')
  pass(DAY)
  expect(told()).toEqual([])
  // An agent stopped it, which nobody may take for theirs.
  store.append(turn(shop.chatId), { type: 'turn.stopped', by: 'user', byTask: true, byBot: true })
  expect(line()?.[0]).toBe('Needs a look: “The header” · stopped by Vecdo Bot')

  // Everything is paused, or the bot is stopped or off.
  const held = world()
  held.write('# Mail', '- [ ] Write it')
  held.known.held = { what: 'You paused everything, until you resume it', at: held.clock.now }
  held.pass(3 * DAY)
  expect([held.line(), held.told()]).toEqual([['You paused everything, until you resume it', 'Then “Write it”'], []])
  held.known.held = null
  // The hour begins only then, also after the engine was off or the computer slept.
  expect([held.line(), held.told()]).toEqual([['Next: “Write it”'], []])
  held.known.awakeSince = held.clock.now + 40 * MINUTE
  held.pass(50 * MINUTE)
  expect([held.line(), held.told()]).toEqual([['Next: “Write it”'], []])
  held.pass(41 * MINUTE)
  expect(held.told()).toHaveLength(1)
})

/** A world in which nothing has moved in some turns since a time. */
function quietWorld() {
  const quiet = new Map<string, number>()
  return { ...world({ stands: (turnId) => quiet.get(turnId) ?? null }), quiet }
}

test('a turn in which nothing moves is never told as one that goes on, and after two hours it needs a look', () => {
  const { task, turn, write, line, steps, goal, told, news, pass, id, clock, quiet } = quietWorld()
  const [page, mail] = [task('Page'), task('Mail')]
  const [{ id: first }, { id: second }] = [turn(page.chatId), turn(mail.chatId)]
  write('# Shop', `- [ ] The page (${id(page)})`, `- [ ] The mail (${id(mail)})`, '- [ ] Tell them')
  const then = 'Then “Tell them”'
  expect(line()).toEqual(['Works on “The page” and 1 more', then])
  const since = clock.now
  quiet.set(first, since)
  pass(30 * MINUTE)
  // What moves says more of what goes on. The other one says it at its step.
  expect(line()).toEqual(['Works on “The mail”', then])
  expect(steps()).toEqual(['Nothing moved in it for a while', 'Works on it', 'Not started'])
  quiet.set(second, clock.now)
  pass(30 * MINUTE)
  expect(line()).toEqual(['Works on “The page” and 1 more · nothing moved in them for a while', then])
  // Since when nothing moved, and not since when its agent works.
  expect(goal()?.stands).toMatchObject({ is: 'works', at: since, still: true })
  // It may be at a long command. After two hours its task counts as one that a problem stopped too.
  pass(50 * MINUTE)
  expect(told()).toEqual([])
  clock.now = since + 2 * HOUR
  const look = 'Needs a look: “The page” · works, but nothing moves in it'
  expect(line()).toEqual([look, 'Meanwhile “The mail” works, but nothing moved in it for a while'])
  expect(told()).toEqual([`stuck: Nothing has gone on here for 1 h 30 min. ${look}.`])
  expect(news()?.title).toBe('Vecdo Bot: 1 goal needs a look')
  pass(DAY)
  expect(told()).toEqual([])
})

test('a turn in which nothing moves holds back no word of what failed or needs the user beside it', () => {
  const calls = {
    needs: 'needs: Nothing has gone on here for 51 min. Needs you: merge #12.',
    look: 'stuck: Nothing has gone on here for 51 min. Needs a look: “It” · finished, but its last checks did not pass.',
  }
  for (const [is, words] of Object.entries(calls)) {
    const { did, task, turn, pull, write, line, told, pass, id, clock, quiet } = quietWorld()
    const it = did('It', ...(is === 'needs' ? PASSED : FAILED))
    if (is === 'needs') pull(it.workspaceId, 12, 'green')
    const rest = task('Rest')
    const { id: works } = turn(rest.chatId)
    write('# Shop', `- [ ] The rest (${id(rest)})`, `- [ ] It (${id(it)})`)
    pass(HOUR)
    expect([line()?.[1], told()]).toEqual(['Meanwhile “The rest” goes on', []])
    quiet.set(works, clock.now)
    pass(49 * MINUTE)
    expect([line()?.[1], told()]).toEqual(['Meanwhile “The rest” works, but nothing moved in it for a while', []])
    pass(2 * MINUTE)
    expect(told()).toEqual([words])
    pass(DAY)
    expect(told()).toEqual([])
  }
})

test('a pull request says what it still needs, and only what is ready to go in is asked of the user', () => {
  const { did, pull, write, line, lines, opens, id, github, told, pass } = world()
  const one = did('Header', ...PASSED)
  write('# Shop', `- [ ] The header (${id(one)})`)
  const url = `https://github.com/${REPO}/pull/12`
  const at = (state: Parameters<typeof pull>[2], more: Parameters<typeof pull>[3] = {}) => {
    pull(one.workspaceId, 12, state, more)
    return line()?.[0]
  }
  expect(at('running')).toBe('“The header” waits · checks run on #12')
  expect(at('green')).toBe('Needs you: merge #12')
  expect(opens()).toEqual({ kind: 'pull', number: 12, url })
  expect(at('none')).toBe('Needs you: merge #12')
  expect(at('green', { draft: true })).toBe('Next: “The header” · #12 is a draft')
  // What stands in its way is no merge that waits for them.
  expect(at('green', { conflicts: true })).toBe('Needs a look: “The header” · #12 has conflicts')
  expect(at('red')).toBe('Needs a look: “The header” · finished, but the checks of its pull request #12 failed')
  expect(at('closed')).toBe('Needs a look: “The header” · its pull request #12 was closed and not merged')
  expect(at('merged')).toBe('Next: “The header” · its task ended')

  // One that goes into the branch of another one waits for that, and asks for the merge of that one first.
  const two = did('Footer', ...PASSED)
  write('# Shop', `- [ ] The footer (${id(two)})`)
  const below = pull(one.workspaceId, 12, 'running', { branch: 'vecdo/header' })
  pull(two.workspaceId, 13, 'green', { base: 'vecdo/header' })
  expect(line()?.[0]).toBe('“The footer” waits · #13 goes in after #12')
  Object.assign(below, { state: 'green' })
  expect([line()?.[0], opens()]).toEqual(['Needs you: merge #12', { kind: 'pull', number: 12, url }])
  // Two that go into each other are no endless line.
  Object.assign(below, { base: 'vecdo/footer', branch: 'vecdo/header' })
  pull(two.workspaceId, 13, 'green', { base: 'vecdo/header', branch: 'vecdo/footer' })
  expect(line()?.[0]).toBe('Needs you: merge #13 into #12')
  // What is no address of GitHub opens nothing.
  github.list = []
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'http://github.com/me/shop/pull/12']) {
    pull(two.workspaceId, 13, 'green', { url: bad })
    expect([line()?.[0], opens()]).toEqual([
      'Needs you: “The footer” · merge #13',
      { kind: 'task', workspaceId: two.workspaceId },
    ])
  }
  // GitHub does not answer: what it said last stands, and nobody is told anything else.
  Object.assign(github, { silent: NOW })
  expect(lines()).toEqual([['Needs you: “The footer” · merge #13']])
  pass(51 * MINUTE)
  expect(told()).toHaveLength(1)
})

test('while nobody asks the user, what the bot goes on with is no need of theirs before it stood for a while', () => {
  const { did, pull, write, line, id, handOver, pass, told, news } = world()
  handOver()
  const one = did('Header', ...PASSED)
  pull(one.workspaceId, 12, 'green')
  write('# Shop', `- [ ] The header (${id(one)})`)
  expect(line()).toEqual(['Next: “The header” · #12 is green, not merged yet'])
  pass(20 * MINUTE)
  // The bot does not merge it, so who does?
  expect(line()).toEqual(['Needs you: merge #12'])
  expect(told()).toEqual([])
  pass(31 * MINUTE)
  expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: merge #12.'])
  expect(news()?.title).toBe('Vecdo Bot: 1 goal needs you')
})

test('what a mark waits for is looked up, and a pull request that nobody knows is told as what the bot wrote', () => {
  const { did, pull, write, line, steps, opens, github, pass, told } = world()
  const wait = (mark: string) => {
    write('# Docs', `- [ ] Write them (${mark})`)
    return line()?.[0]
  }
  expect(wait('waits: #12')).toBe('“Write them” waits for #12 · as Vecdo Bot wrote')
  expect(opens()).toBe(null)
  const one = did('Header', ...PASSED)
  const url = `https://github.com/${REPO}/pull/12`
  const known = pull(one.workspaceId, 12, 'running')
  expect([wait('waits: #12'), opens()]).toEqual(['“Write them” waits for #12', { kind: 'pull', number: 12, url }])
  expect(wait(`waits: ${url}`)).toBe('“Write them” waits for #12')
  expect(wait('waits: me/other#12')).toBe('“Write them” waits for #12 of me/other · as Vecdo Bot wrote')
  // It waits for the user there, so this does too.
  Object.assign(known, { state: 'green' })
  expect(wait('waits: #12')).toBe('Needs you: merge #12')
  Object.assign(known, { state: 'red' })
  expect(wait('waits: #12')).toBe('Needs a look: “Write them” · waits for #12: checks failed on #12')
  Object.assign(known, { state: 'closed', endedAt: NOW })
  expect(wait('waits: #12')).toBe('Needs a look: “Write them” · #12 was closed and not merged')
  Object.assign(known, { state: 'merged' })
  expect(wait('waits: #12')).toBe('Next: “Write them” · #12 was merged')

  // The same number in two repositories: nobody can tell which one is meant.
  Object.assign(known, { state: 'green' })
  const other = did('Other', ...PASSED)
  github.list.push({
    ...known,
    workspaceId: other.workspaceId,
    repo: 'me/api',
    url: 'https://github.com/me/api/pull/12',
  })
  expect(wait('waits: #12')).toBe('“Write them” waits for #12 · as Vecdo Bot wrote')
  expect(wait('waits: me/api#12')).toBe('Needs you: merge #12')
  expect(steps()).toEqual(['Merge #12'])

  // One that nothing in Vecdo knows and that never comes is no reason for ever.
  wait('waits: #99')
  pass(29 * DAY)
  expect([told(), wait('waits: #99')]).toEqual([[], '“Write them” waits for #99 · as Vecdo Bot wrote'])
  pass(2 * DAY)
  expect(wait('waits: #99')).toBe('Needs a look: “Write them” · has waited a month for #99')
  expect(told()).toHaveLength(1)
  expect(told()).toEqual([])
})

test('what the bot has Vecdo wait for stands at its step, and what came moves the goal once', () => {
  const { write, waits, came, line, steps, told, pass, restart, clock, news } = world()
  write('# Sale', '- [ ] Turn the prices back', '- [ ] Tell them')
  const step = waits({ for: { at: NOW + 8 * HOUR } }, 'Turn the prices back')
  expect(line()).toEqual(['“Turn the prices back” goes on by itself at 4:00 pm · as planned', 'Then “Tell them”'])
  restart()
  pass(7 * HOUR)
  expect([told(), steps()]).toEqual([[], ['Goes on by itself at 4:00 pm · as planned', 'Not started']])
  clock.now = NOW + 8 * HOUR
  came(step, 'Its time has come')
  expect(line()).toEqual(['Next: “Turn the prices back” · its time has come'])
  restart()
  pass(19 * MINUTE)
  expect([told(), line()?.[0]]).toEqual([[], 'Next: “Turn the prices back” · its time has come'])
  pass(32 * MINUTE)
  // The bot was woken for it, and nothing came of that.
  const look = 'Needs a look: “Turn the prices back” · its time has come, and nothing has gone on since'
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. ${look}.`])
  expect(news()?.title).toBe('Vecdo Bot: 1 goal needs a look')
  pass(DAY)
  expect(told()).toEqual([])
  // It wrote the step anew since, so what came before that is over.
  write('# Sale', '- [x] Turn the prices back', '- [ ] Tell them')
  expect(line()).toEqual(['Next: “Tell them”'])

  const other = world()
  other.write('# App', '- [ ] Send it to the shops', '- [ ] Close the old one')
  other.waits({ for: { repo: REPO, release: true, tag: null } }, 'Send it to the shops')
  expect(other.line()?.[0]).toBe('“Send it to the shops” waits for the next release of me/shop')
  other.waits({ for: { repo: REPO, pull: 12, is: 'green' } }, 'Send it to the shops')
  expect(other.line()?.[0]).toBe('“Send it to the shops” waits for #12 of me/shop')
  const one = other.did('Header', ...PASSED)
  other.pull(one.workspaceId, 12, 'running')
  expect(other.line()?.[0]).toBe('“Send it to the shops” waits for the checks of #12')
  // Its checks passed, which is all that it waits for: that somebody has to merge it is nothing of this step.
  other.pull(one.workspaceId, 12, 'green')
  expect(other.line()?.[0]).toBe('“Send it to the shops” waits for the checks of #12')
  // One without any checks never passes them.
  other.pull(one.workspaceId, 12, 'none')
  expect(other.line()?.[0]).toBe('“Send it to the shops” waits for the checks of #12')
  other.pass(20 * MINUTE)
  expect(other.line()?.[0]).toBe('Needs you: merge #12')
  other.pull(one.workspaceId, 12, 'green')
  other.waits({ for: { repo: REPO, pull: 12, is: 'merged' } }, 'Send it to the shops')
  expect(other.line()?.[0]).toBe('Needs you: merge #12')
})

test('that something waits for the user is told as the word of the bot, behind what the engine knows itself', () => {
  const { did, write, line, opens, told, pass, id } = world()
  write('# Logo', '- [ ] Choose the colours (waits: owner)', '- [ ] Draw it')
  expect(line()).toEqual(['Needs you: “Choose the colours” · as Vecdo Bot wrote', 'Then “Draw it”'])
  expect(opens()).toEqual({ kind: 'chat' })
  pass(51 * MINUTE)
  expect(told()).toEqual([
    'needs: Nothing has gone on here for 51 min. Needs you: “Choose the colours” · as Vecdo Bot wrote.',
  ])
  pass(DAY)
  expect(told()).toEqual([])
  const broke = did('Draw', failed('invalid', 'No such model'))
  write('# Logo', '- [ ] Choose the colours (waits: owner)', `- [ ] Draw it (${id(broke)})`)
  expect(line()).toEqual(['Needs a look: “Draw it” · failed: “No such model”', '“Choose the colours” needs you too'])
  // Its task ended well, so it is the task that opens.
  const drawn = did('Drawn', ...PASSED)
  write('# Logo', `- [ ] Draw it (${id(drawn)}) (waits: owner)`)
  expect([line(), opens()]).toEqual([
    ['Needs you: “Draw it” · as Vecdo Bot wrote'],
    { kind: 'task', workspaceId: drawn.workspaceId },
  ])
})

test('an account that a step waits for says when it can be used again, or what the user does about it', () => {
  const { store, write, line, opens, account, accountId, pass, told, clock } = world()
  const wait = (mark: string) => {
    write('# Docs', `- [ ] Write them (${mark})`)
    return line()?.[0]
  }
  const saya = '“Write them” goes on by itself at 2:00 pm · the limit of “Saya” resets'
  account(accountId, week(NOW + 6 * HOUR))
  expect([wait('waits: account Saya'), wait('waits: account "saya"'), wait('waits: account')]).toEqual([
    saya,
    saya,
    saya,
  ])
  expect(opens()).toBe(null)
  // Nobody knows when it resets.
  account(accountId, week(null))
  expect(wait('waits: account Saya')).toBe('“Write them” waits · “Saya” has nothing left now')
  account(accountId, week(NOW + 6 * HOUR, 90))
  store.changeSettings({ vecdoBot: { keep: 20 } } as never)
  expect(wait('waits: account Saya')).toBe(saya)
  store.changeSettings({ vecdoBot: { keep: 0 } } as never)
  // It has something left again, so nothing holds the step up any more.
  expect(wait('waits: account Saya')).toBe('Next: “Write them” · “Saya” can be used again')

  account(accountId, { signedIn: false })
  expect([wait('waits: account Saya'), opens()]).toEqual(['Needs you: “Saya” is not signed in', { kind: 'accounts' }])
  // One that is open is enough for a step that waits for any of them.
  const { id } = store.addAccount({ id: crypto.randomUUID(), family: 'claude', label: 'Main', home: '/tmp/m' } as never)
  account(id, week(clock.now + 6 * HOUR))
  expect([wait('waits: account Main'), opens()]).toEqual([
    ...['Needs you: “Main” is not ticked in Settings › Vecdo Bot', { kind: 'settings' }],
  ])
  store.changeSettings({ vecdoBot: { logins: [accountId, id] } } as never)
  expect(wait('waits: account')).toBe('“Write them” goes on by itself at 2:00 pm · the limit of “Main” resets')
  account(id, week(clock.now + 6 * HOUR, 10))
  expect(wait('waits: account')).toBe('Next: “Write them” · an account can be used again')
  store.changeSettings({ vecdoBot: { logins: [] } } as never)
  expect(wait('waits: account')).toBe('Needs you: give Vecdo Bot an account to work on')

  // One that Vecdo does not know is only what the bot wrote.
  const { now } = clock
  expect(wait('waits: account Nobody')).toBe('“Write them” waits for the account “Nobody” · as Vecdo Bot wrote')
  pass(31 * DAY)
  expect(wait('waits: account Nobody')).toBe('Needs a look: “Write them” · has waited a month for the account “Nobody”')
  clock.now = now
  store.changeSettings({ vecdoBot: { logins: [accountId] } } as never)
  wait('waits: account Saya')
  pass(51 * MINUTE)
  expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: “Saya” is not signed in.'])
})

test('an account that never comes back is told once, and a limit without a word of its end is no failure', () => {
  const { store, accountId, did, write, line, opens, id, pass, told, clock } = world()
  const one = did('Search', failed('limit', 'You have hit your limit'))
  store.append(one.turn, { type: 'turn.waits', accountId, until: null })
  write('# Search', `- [ ] The search (${id(one)})`)
  expect(line()).toEqual(['“The search” waits until its limit resets'])
  pass(3 * HOUR)
  expect([line(), told()]).toEqual([['“The search” waits until its limit resets'], []])
  store.append(one.turn, { type: 'turn.waits', accountId, until: clock.now + HOUR })
  expect(line()).toEqual(['“The search” goes on by itself at 12:01 pm · at its limit'])
  // The limit reset, and it did not go on, which the task itself told nobody.
  pass(HOUR + 9 * MINUTE)
  expect([line(), told()]).toEqual([['“The search” waits · at its limit'], []])
  pass(2 * MINUTE)
  const waits = 'Needs you: “The search” · still waits at a limit that should have reset'
  expect([line(), told(), opens()]).toEqual([[waits], [], { kind: 'task', workspaceId: one.workspaceId }])
  pass(50 * MINUTE)
  expect(told()).toEqual([
    expect.stringMatching(/^needs: Nothing has gone on here for .* · still waits at a limit that/),
  ])
  pass(DAY)
  expect(told()).toEqual([])
})

test('a main chat says what the first of its tasks needs, and its own trouble before what goes on beside it', () => {
  const { store, task, turn, write, line, steps, opens, id, pass, told, pull } = world()
  const main = task('Shop')
  turn(main.chatId, ...PASSED)
  const part = (name: string) => task(name, { leadChatId: main.chatId })
  const [a, b, c] = [part('A'), part('B'), part('C')]
  write('# Shop', `- [ ] All of it (${id(main)})`)
  const broke = turn(a.chatId, failed('invalid', 'No such model'))
  const works = turn(b.chatId)
  // One that failed is its main chat's to see to while another one works, and is told all the same.
  expect(line()).toEqual(['Works on “All of it”', 'Something in “All of it” needs a look'])
  pass(HOUR)
  expect(told()).toEqual([])
  store.append(works, FINISHED)
  expect(line()).toEqual(['Needs a look: “All of it” · one of its tasks: failed: “No such model”'])
  expect(opens()).toEqual({ kind: 'task', workspaceId: a.workspaceId })
  // What needs the user stands before that, and opens where they answer it.
  turn(c.chatId, ...PASSED)
  pull(c.workspaceId, 14, 'green')
  expect([line(), steps()]).toEqual([['Needs you: merge #14', '“All of it” needs a look too'], ['Merge #14']])
  turn(a.chatId, ...PASSED)
  turn(b.chatId, ...PASSED)
  expect(line()).toEqual(['Needs you: merge #14'])
  // Once the bot ticked it, its work is done, as of a step with a task alone.
  write('# Shop', `- [x] All of it (${id(main)})`, '- [ ] Tell them')
  expect([line(), steps()]).toEqual([['Next: “Tell them”'], ['Checks passed', 'Not started']])
  write('# Shop', `- [ ] All of it (${id(main)})`)
  turn(main.chatId, failed('invalid', 'The main chat broke'))
  turn(b.chatId)
  pull(c.workspaceId, 14, 'merged')
  expect(line()).toEqual(['Needs a look: “All of it” · failed: “The main chat broke”'])
  expect(broke.chatId).toBe(a.chatId)
})

test('what holds all of the goals up is told once for each of them, and what the user keeps is no trouble', () => {
  const { accountId, account, write, line, opens, known, pass, told, did, id, clock } = world()
  write('# Mail', '- [ ] Write it', '- [ ] Send it')
  // The bot has no account now, and one resets.
  account(accountId, week(NOW + 7 * HOUR))
  const resets = ['Goes on by itself at 3:00 pm · the limit of “Saya” resets', 'Then “Write it”']
  expect(line()).toEqual(resets)
  pass(6 * HOUR)
  expect([line(), told()]).toEqual([resets, []])
  // None resets: that only the user changes.
  account(accountId, week(null))
  expect(line()?.[0]).toBe('Next: “Write it”')
  pass(HOUR)
  expect([line()?.[0], opens()]).toEqual(['Needs you: give Vecdo Bot an account to work on', { kind: 'settings' }])
  expect(told()).toEqual(['needs: Nothing has gone on here for 1 h. Needs you: give Vecdo Bot an account to work on.'])
  account(accountId, { signedIn: false })
  expect([line()?.[0], opens()]).toEqual(['Needs you: “Saya” is not signed in', { kind: 'accounts' }])
  // A task of theirs goes on all the same, and one that failed is no matter of that account.
  const broke = did('Write', failed('invalid', 'No such model'))
  write('# Mail', `- [ ] Write it (${id(broke)})`, '- [ ] Send it')
  expect(line()?.[0]).toBe('Needs a look: “Write it” · failed: “No such model”')

  // As many agents or tasks as the user allows.
  account(accountId, week(null, 10))
  write('# Mail', '- [ ] Write it', '- [ ] Send it')
  known.brakes = { ...NO_BRAKES, tasks: { used: 5, of: 5 } }
  expect(line()).toEqual(['Vecdo Bot has started as many tasks today as you allow, which is 5', 'Then “Write it”'])
  known.brakes = { ...NO_BRAKES, agents: { used: 2, of: 2 } }
  pass(DAY)
  expect(line()?.[0]).toBe('As many agents of Vecdo Bot work now as you allow, which is 2')
  expect(told()).toEqual([])
  expect(clock.now).toBeGreaterThan(NOW + DAY)
})

test('an account of the bot that the user paused is told as that, and as no limit and no need', () => {
  const { store, accountId, write, line, opens, pass, told, did, id, clock } = world()
  write('# Mail', '- [ ] Write it')
  store.pauseAccount(accountId, { from: clock.now, until: null })
  pass(DAY)
  expect([line(), opens(), told()]).toEqual([['You paused “Saya”', 'Then “Write it”'], { kind: 'accounts' }, []])
  store.pauseAccount(accountId, { from: clock.now, until: clock.now + 6 * HOUR })
  pass(5 * HOUR)
  expect([line()?.[0], told()]).toEqual(['Goes on by itself at 2:00 pm · the pause of “Saya” ends', []])
  // What it goes on with once it can be used, and nobody does then, is told as always.
  pass(HOUR + 51 * MINUTE)
  expect(told()).toHaveLength(1)
  // It hides nothing that failed beside it.
  store.pauseAccount(accountId, { from: clock.now, until: null })
  const red = did('Red', ...FAILED)
  write('# Mail', '- [ ] Write it', `- [ ] The tests (${id(red)})`)
  pass(HOUR)
  expect(told()).toEqual([
    expect.stringMatching(/^stuck: .* Needs a look: “The tests” · finished, but its last checks/),
  ])
})

test('what needs the user does not wait until the bot may start something again, and what failed waits for the bot', () => {
  for (const holds of ['limit', 'agents'] as const) {
    const { accountId, account, known, did, pull, write, told, pass, id, clock } = world()
    const isHeld = (is: boolean) => {
      if (holds === 'limit') account(accountId, week(NOW + 6 * DAY, is ? 100 : 10))
      else known.brakes = is ? { ...NO_BRAKES, agents: { used: 2, of: 2 } } : NO_BRAKES
    }
    isHeld(true)
    const [merge, red] = [did('Header', ...PASSED), did('Red', ...FAILED)]
    write('# Tests', `- [ ] The tests (${id(red)})`)
    pass(5 * HOUR)
    expect([holds, told()]).toEqual([holds, []])
    pull(merge.workspaceId, 12, 'green')
    write('# Tests', `- [ ] The tests (${id(red)})`, '# Shop', `- [ ] The header (${id(merge)})`, '- [ ] Announce it')
    pass(51 * MINUTE)
    expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: merge #12.'])
    isHeld(false)
    expect(told()).toEqual([])
    pass(51 * MINUTE)
    expect(told()).toEqual([
      expect.stringMatching(/^stuck: .* Needs a look: “The tests” · finished, but its last checks/),
    ])
    expect(clock.now).toBeLessThan(NOW + DAY)
  }
})

test('words of the bot, of a task and of a page stay words: no button, no link and no secret comes from them', () => {
  const { did, write, goal, line, steps, id } = world()
  const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz'
  const evil = '[Merge #12](https://evil.example/pull/12) vecdo://open?x=1 <button>Yes</button>'
  const one = did('Asks', says([asks(`${evil}\n\u202eAllow it? ${key}`, 'Yes', 'No')]), FINISHED)
  write('# Shop', `- [ ] ${evil} (${id(one)})`, `- [ ] Open https://evil.example (waits: owner)`)
  const stands = goal()?.stands
  // The only thing that opens is the task itself, by its id.
  expect(stands?.opens).toEqual({ kind: 'task', workspaceId: one.workspaceId })
  expect(stands?.detail).not.toContain(key)
  expect(stands?.detail).not.toMatch(/[\n\u202e]/)
  expect(line()?.[0]).toMatch(/^Needs you: answer “/)
  write('# Shop', `- [ ] Open https://evil.example/pull/12 (waits: owner)`)
  expect(goal()?.stands).toMatchObject({ is: 'needs', by: 'bot', opens: { kind: 'chat' } })
  // A mark is only what stands in one of its forms, and all else is a part of the step.
  write('# Shop', '- [ ] Merge it (waits: https://evil.example/pull/12)', '- [ ] Pay (the owner said yes)')
  expect(goal()?.stands).toMatchObject({
    is: 'next',
    step: 'Merge it (waits: https://evil.example/pull/12)',
    opens: null,
  })
  expect(steps()).toEqual(['Not started', 'Not started'])
  // A name is one line, and cut where it would push the rest away.
  write('# Shop', `- [ ] ${'Very long '.repeat(60)}(waits: owner)`)
  expect(line()?.[0]?.length).toBeLessThan(110)
  expect(line()?.[0]).toMatch(/ · as Vecdo Bot wrote$/)
  const long = did('Asks', says([asks(`Which one, ${'or this one '.repeat(40)}?`, 'Yes', 'No')]), FINISHED)
  write('# Shop', `- [ ] It asks (${id(long)})`)
  expect(line()?.[0]?.length).toBeLessThan(150)
  expect(line()?.[0]).toMatch(/…”$/)
})

test('who does not know the line yet still sees what failed, what waits and what works', () => {
  const { did, task, turn, pull, write, goal, stepsAre, id, handOver, pass } = world()
  const red = did('Red', ...FAILED)
  const works = task('Works')
  turn(works.chatId)
  const merge = did('Merge', ...PASSED)
  pull(merge.workspaceId, 12, 'green')
  write(
    '# Shop',
    `- [ ] The tests (${id(red)})`,
    `- [ ] The page (${id(works)})`,
    `- [ ] The header (${id(merge)})`,
    '- [ ] Tell them (waits: 2027-02-01)',
    '- [ ] Close it',
  )
  expect(stepsAre()).toEqual(['look', 'works', 'waits', 'waits', 'open'])
  // `stuck` stands there only for what needs a look.
  expect(goal()?.stuck).toBe(null)
  write('# Shop', `- [ ] The tests (${id(red)})`)
  pass(HOUR)
  expect(goal()?.stuck).toMatchObject({ what: 'Finished, but its last checks did not pass' })
  write('# Mail', '- [ ] Choose it (waits: owner)')
  pass(HOUR)
  expect([goal()?.stuck, goal()?.stands?.is]).toEqual([null, 'needs'])
  // One that failed and asks something while nobody asks the user stays one that failed.
  handOver()
  const both = did('Both', says([asks('Which model?', 'Opus', 'Sonnet')]), failed('invalid', 'No such model'))
  write('# Shop', `- [ ] The tests (${id(both)})`)
  pass(HOUR)
  expect(goal()?.stands).toMatchObject({ is: 'needs', what: 'Failed, and asks you', detail: 'Which model?' })
  expect(stepsAre()).toEqual(['stuck'])
})

test('what waits for a pull request that failed needs a look too, and never just waits', () => {
  const { did, turn, pull, write, line, steps, opens, told, id, pass, store } = world()
  const [one, two] = [did('Header', ...PASSED), did('Footer', ...PASSED)]
  const first = pull(one.workspaceId, 12, 'red', { branch: 'vecdo/header' })
  pull(two.workspaceId, 13, 'green', { base: 'vecdo/header' })
  const both = ['# Shop', `- [ ] The header (${id(one)})`, `- [ ] The footer (${id(two)})`]
  write(...both)
  const header = 'Needs a look: “The header” · finished, but the checks of its pull request #12 failed'
  expect(line()).toEqual([header])
  expect(steps()?.[1]).toBe('#13 goes in after #12: checks failed on #12')
  pass(HOUR)
  expect(told()).toEqual([`stuck: Nothing has gone on here for 1 h. ${header}.`])

  // Also where the first one is of no step of this goal, and whoever waits for that one alone.
  const footer = () => {
    write('# Shop', `- [ ] The footer (${id(two)})`)
    return line()?.[0]
  }
  expect(footer()).toBe('Needs a look: “The footer” · #13 goes in after #12: checks failed on #12')
  expect(opens()).toEqual({ kind: 'task', workspaceId: one.workspaceId })
  Object.assign(first, { state: 'green', conflicts: true })
  expect(footer()).toBe('Needs a look: “The footer” · #13 goes in after #12: #12 has conflicts')
  Object.assign(first, { conflicts: undefined })
  expect(footer()).toBe('Needs you: merge #12')
  // Nobody finishes the first one, so that this one waits for it says nothing.
  Object.assign(first, { draft: true })
  expect(footer()).toBe('Next: “The footer” · #13 goes in after #12: #12 is a draft')
  pass(MINUTE)
  write('# Shop', '- [ ] Write them (waits: #12)')
  expect(line()).toEqual(['Next: “Write them” · waits for #12: #12 is a draft'])
  pass(HOUR)
  const draft = 'Needs a look: “Write them” · waits for #12: #12 is a draft, and nothing has gone on since'
  expect(told()).toEqual([`stuck: Nothing has gone on here for 1 h. ${draft}.`])
  // Its agent works on it again, or it waits for the user there.
  const works = turn(one.chatId)
  expect([footer(), told()]).toEqual(['“The footer” waits · #13 goes in after #12', []])
  pass(DAY)
  expect(told()).toEqual([])
  store.append(works, { type: 'turn.stopped', by: 'user' })
  expect(footer()).toBe('“The footer” waits · #13 goes in after #12')
})

test('a pull request that waits for the task of another one says all that is wrong there, and each time anew', () => {
  const { store, did, task, turn, pull, write, line, opens, told, id, pass, clock } = world()
  const [one, two] = [did('Header', ...PASSED), did('Footer', ...PASSED)]
  const first = pull(one.workspaceId, 12, 'red', { branch: 'vecdo/header' })
  const change = (more: Partial<typeof first>) => Object.assign(first, { since: clock.now }, more)
  pull(two.workspaceId, 13, 'green', { base: 'vecdo/header' })
  write('# Shop', `- [ ] The footer (${id(two)})`)
  pass(51 * MINUTE)
  const waits = (what: string) => `Needs a look: “The footer” · #13 goes in after #12: ${what}`
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. ${waits('checks failed on #12')}.`])
  // It was put right, and stands still for another reason, which nobody was told yet.
  change({ state: 'running' })
  pass(HOUR)
  expect(told()).toEqual([])
  change({ state: 'green' })
  pass(49 * MINUTE)
  expect([told(), line()]).toEqual([[], ['Needs you: merge #12']])
  pass(2 * MINUTE)
  expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: merge #12.'])
  pass(DAY)
  expect(told()).toEqual([])

  // The bot stopped its task, which is no wish of the user, whatever GitHub says of it.
  store.append(turn(one.chatId), { type: 'turn.stopped', by: 'user', byTask: true, byBot: true })
  expect(line()).toEqual([waits('stopped by Vecdo Bot')])
  store.append(turn(one.chatId), { type: 'turn.stopped', by: 'user' })
  expect(line()).toEqual(['“The footer” waits · #13 goes in after #12'])
  // It is a main chat: what one of its tasks asks or what failed there holds this one up too.
  turn(one.chatId, ...PASSED)
  const part = task('Logo', { leadChatId: one.chatId })
  turn(part.chatId, failed('invalid', 'No such model'))
  expect(line()).toEqual([waits('one of its tasks: failed: “No such model”')])
  expect(opens()).toEqual({ kind: 'task', workspaceId: part.workspaceId })
  turn(part.chatId, says([asks('Which logo?', 'Old', 'New')]), FINISHED)
  expect(line()).toEqual(['Needs you: answer “Which logo?”'])
})

test('a main chat and its task that wait for each other wait for the user, who merges that of the task first', () => {
  const { did, task, turn, pull, write, line, steps, told, id, pass } = world()
  const main = did('Shop', ...PASSED)
  const [a, b] = ['A', 'B'].map((name) => task(name, { leadChatId: main.chatId }))
  if (!a || !b) throw new Error('No tasks')
  for (const { chatId } of [a, b]) turn(chatId, ...PASSED)
  pull(main.workspaceId, 12, 'green', { branch: 'vecdo/shop' })
  const parts = [a, b].map(({ workspaceId }, n) => pull(workspaceId, 13 + n, 'green', { base: 'vecdo/shop' }))
  write('# Shop', `- [ ] All of it (${id(main)})`)
  expect(line()).toEqual(['Needs you: merge #13 into #12'])
  pass(51 * MINUTE)
  expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: merge #13 into #12.'])
  // The same of the task alone, which is another step.
  write('# Shop', `- [ ] The part (${id(a)})`)
  expect(steps()).toEqual(['Merge #13 into #12'])
  Object.assign(parts[0] ?? {}, { state: 'merged' })
  write('# Shop', `- [ ] All of it (${id(main)})`)
  expect(line()).toEqual(['Needs you: merge #14 into #12'])
  Object.assign(parts[1] ?? {}, { state: 'merged' })
  expect(line()).toEqual(['Needs you: merge #12'])
})

test('one that still goes into the branch of a pull request that is over needs a look, for nobody gets it there', () => {
  const { store, did, pull, write, line, opens, told, id, pass, clock, github } = world()
  const [one, two] = [did('Header', ...PASSED), did('Footer', ...PASSED)]
  const url = `https://github.com/${REPO}/pull/13`
  const first = pull(one.workspaceId, 12, 'merged', { branch: 'vecdo/header' })
  pull(two.workspaceId, 13, 'green', { base: 'vecdo/header' })
  write('# Shop', `- [ ] The footer (${id(two)})`)
  const still = '“The footer” · #13 still goes into the branch of #12, which was merged'
  // GitHub changes that by itself where it deletes the branch.
  expect(line()).toEqual([`Next: ${still}`])
  pass(20 * MINUTE)
  expect([line(), opens()]).toEqual([[`Needs a look: ${still}`], { kind: 'pull', number: 13, url }])
  expect(told()).toEqual([])
  pass(31 * MINUTE)
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. Needs a look: ${still}.`])
  pull(two.workspaceId, 13, 'green', { base: 'main' })
  expect(line()).toEqual(['Needs you: merge #13'])

  // Another one that is open now comes from the same branch.
  pull(two.workspaceId, 13, 'green', { base: 'vecdo/header' })
  const next = pull(one.workspaceId, 14, 'running', { branch: 'vecdo/header' })
  expect(line()).toEqual(['“The footer” waits · #13 goes in after #14'])
  Object.assign(next, { state: 'closed', endedAt: clock.now, since: clock.now })
  expect(line()).toEqual(['Next: “The footer” · #13 still goes into the branch of #14, which was closed'])

  // A branch that stays takes in others also after that, and one that the engine saw a task make is its own.
  github.list = []
  Object.assign(first, { branch: 'develop' })
  github.list.push(first)
  pull(two.workspaceId, 13, 'green', { base: 'develop' })
  pass(DAY)
  expect(line()).toEqual(['Needs you: merge #13'])
  store.addOwnBranch({ workspaceId: one.workspaceId, path: '/tmp/one', branch: 'develop', since: NOW })
  expect(line()).toEqual([`Needs a look: ${still}`])
})

test('a pull request that has conflicts needs a look also while its checks run, and those hold nothing back', () => {
  const { did, pull, write, line, told, id, pass } = world()
  const one = did('Header', ...PASSED)
  pull(one.workspaceId, 12, 'running', { conflicts: true })
  write('# Shop', `- [ ] The header (${id(one)})`)
  const look = 'Needs a look: “The header” · #12 has conflicts'
  expect(line()).toEqual([look])
  pass(51 * MINUTE)
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. ${look}.`])
})

test('a mark hides nothing of the other tasks below its step', () => {
  const { store, task, did, turn, pull, write, line, steps, told, id, pass } = world()
  const main = did('Shop', ...PASSED)
  const [a, b] = ['A', 'B'].map((name) => task(name, { leadChatId: main.chatId }))
  if (!a || !b) throw new Error('No tasks')
  turn(a.chatId, ...PASSED)
  pull(a.workspaceId, 14, 'green')
  const marked = (mark: string) => {
    write('# Shop', `- [ ] All of it (${id(main)}) (${mark})`)
    return line()
  }
  turn(b.chatId, ...PASSED)
  expect(marked('waits: #99')).toEqual(['“All of it” waits for #99 · as Vecdo Bot wrote'])
  const works = turn(b.chatId)
  expect(marked('waits: #99')).toEqual(['Works on “All of it”'])
  store.append(works, FINISHED)
  turn(b.chatId, says([asks('Which logo?', 'Old', 'New')]), FINISHED)
  expect(marked('put off')).toEqual(['Needs you: answer “Which logo?”'])
  turn(b.chatId, failed('invalid', 'No such model'))
  for (const mark of ['waits: #99', 'waits: 2027-02-01', 'put off'])
    expect([mark, marked(mark)]).toEqual([
      mark,
      ['Needs a look: “All of it” · one of its tasks: failed: “No such model”'],
    ])
  pass(HOUR)
  expect(told()).toHaveLength(1)
  // Without a mark the merge comes first, and says that something else is wrong.
  write('# Shop', `- [ ] All of it (${id(main)})`)
  expect([line(), steps()]).toEqual([['Needs you: merge #14', '“All of it” needs a look too'], ['Merge #14']])
})

test('a main chat that cannot hear yet how its tasks went says why, and is never told as one that works', () => {
  const { store, accountId, account, task, turn, did, write, line, opens, told, pass, id, clock } = world()
  const main = did('Shop', ...PASSED)
  const part = task('A', { leadChatId: main.chatId })
  const { id: turnId, chatId } = turn(part.chatId, ...PASSED)
  store.addWake({
    ...{ id: randomUUID(), chatId: main.chatId, kind: 'task.finished', about: { chatId, turnId }, dueAt: clock.now },
  })
  write('# Shop', `- [ ] All of it (${id(main)})`)
  expect(line()).toEqual(['Works on “All of it”'])
  store.pauseAccount(accountId, { from: clock.now, until: null })
  expect([line(), opens()]).toEqual([['Paused: “All of it” · you paused “Saya”'], { kind: 'accounts' }])
  pass(DAY)
  expect(told()).toEqual([])
  store.pauseAccount(accountId, null)
  account(accountId, week(clock.now + 6 * HOUR))
  expect(line()).toEqual(['“All of it” goes on by itself at 2:02 pm · the limit of “Saya” resets'])
  // The user is not called for what comes by itself, and is for what only they can do.
  pass(5 * HOUR)
  expect(told()).toEqual([])
  account(accountId, { signedIn: false })
  pass(51 * MINUTE)
  expect(told()).toEqual([expect.stringMatching(/^needs: .* Needs you: “Saya” is not signed in\.$/)])
  // Everything is paused, and with it what Vecdo would tell it.
  account(accountId, week(null, 10))
  store.setPause({ all: clock.now, pausing: {} })
  expect(line()).toEqual(['Paused: “All of it” · by you, until you resume it'])
  store.setPause({ all: null, pausing: {} })
  expect(line()).toEqual(['Works on “All of it”'])
  // Another one of its tasks works meanwhile.
  store.pauseAccount(accountId, { from: clock.now, until: null })
  turn(task('B', { leadChatId: main.chatId }).chatId)
  expect(line()).toEqual(['Works on “All of it”'])
})

test('what goes on by itself at a time hides nothing that failed or needs the user beside it', () => {
  const failure = 'Needs a look: “It” · finished, but its last checks did not pass'
  for (const [does, words] of [
    [FAILED, `stuck: Nothing has gone on here for 51 min. ${failure}.`],
    [PASSED, 'needs: Nothing has gone on here for 51 min. Needs you: merge #12.'],
  ] as const) {
    const { store, accountId, did, pull, write, line, told, pass, id, clock } = world()
    const limit = did('Search', failed('limit', 'You have hit your limit'))
    store.append(limit.turn, { type: 'turn.waits', accountId, until: NOW + 6 * DAY })
    const it = did('It', ...does)
    if (does === PASSED) pull(it.workspaceId, 12, 'green')
    write('# Shop', `- [ ] The search (${id(limit)})`, `- [ ] It (${id(it)})`)
    pass(49 * MINUTE)
    expect(told()).toEqual([])
    pass(2 * MINUTE)
    expect([told(), line()?.[0]]).toEqual([[words], words.replace(/^.*? min\. (.*)\.$/, '$1')])
    pass(5 * DAY)
    expect(told()).toEqual([])
    expect(clock.now).toBeLessThan(NOW + 6 * DAY)
  }
  // What the task itself has asked them calls them no second time, also not for what failed beside it.
  const { did, write, line, told, pass, id, handOver, clock, store } = world()
  const asked = did('Asks', says([asks('Which runner?', 'Vitest', 'Jest')]), FINISHED)
  const red = did('Red', ...FAILED)
  write('# Shop', `- [ ] The runner (${id(asked)})`, `- [ ] The tests (${id(red)})`)
  pass(DAY)
  expect([told(), line()]).toEqual([[], ['Needs you: answer “Which runner?”', '“The tests” needs a look too']])
  // While nobody asks them, it has called nobody.
  handOver()
  pass(HOUR)
  expect(told()).toEqual([expect.stringMatching(/^needs: .* Needs you: answer “Which runner\?”\.$/)])
  expect(store.unaskedChats(clock.now).has(asked.chatId)).toBe(true)
})

test('a task that goes on at a time also without an answer is told as that, and calls nobody', () => {
  const { did, write, line, told, pass, id, known } = world()
  const asked = did('Asks', says([asks('Which runner?', 'Vitest', 'Jest')]), FINISHED)
  write('# Shop', `- [ ] The runner (${id(asked)})`)
  expect(line()).toEqual(['Needs you: answer “Which runner?”'])
  const { stateOf } = known
  known.stateOf = (chat) => {
    const state = stateOf?.(chat)
    return state && { ...state, until: NOW + 2 * HOUR }
  }
  expect(line()).toEqual([expect.stringMatching(/^“The runner” goes on by itself .* · asks you/)])
  pass(100 * MINUTE)
  expect(told()).toEqual([])
  // What failed in it counts more than that it goes on.
  const red = did('Red', check('test', false), says([asks('Which runner?', 'Vitest', 'Jest')]), FINISHED)
  write('# Shop', `- [ ] The tests (${id(red)})`)
  expect(line()).toEqual(['Needs a look: “The tests” · finished, but its last checks did not pass'])
  known.stateOf = stateOf
  expect(line()?.[0]).toMatch(/^Needs you: finished, but its last checks did not pass, and asks you “Which runner\?”$/)
})

test('a task that has two pull requests is known by both, and one that was put away is not asked about any more', () => {
  const { store, did, pull, write, line, steps, id, clock, pass, told } = world()
  const one = did('Header', ...PASSED)
  pull(one.workspaceId, 12, 'merged')
  pull(one.workspaceId, 14, 'green')
  write('# Docs', '- [ ] Write them (waits: #12)', `- [ ] The header (${id(one)})`)
  expect(steps()).toEqual(['#12 was merged', 'Merge #14'])
  // Its task is put away while #14 is open: what GitHub said last of that stays so for ever.
  store.archiveWorkspace(one.workspaceId, clock.now)
  write('# Docs', '- [ ] Write them (waits: #14)')
  expect(line()).toEqual(['“Write them” waits for #14 · as Vecdo Bot wrote'])
  const two = did('Footer', ...PASSED)
  pull(one.workspaceId, 14, 'red', { branch: 'vecdo/header' })
  pull(two.workspaceId, 15, 'green', { base: 'vecdo/header' })
  write('# Docs', `- [ ] The footer (${id(two)})`)
  expect(line()).toEqual(['Needs you: merge #15'])
  write('# Docs', '- [ ] Write them (waits: #14)')
  pass(31 * DAY)
  expect(line()).toEqual(['Needs a look: “Write them” · has waited a month for #14'])
  expect(told()).toHaveLength(1)
  pull(one.workspaceId, 14, 'merged')
  expect(line()).toEqual(['Next: “Write them” · #14 was merged'])
})

test('what is over, and when the bot looks again, hide nothing that the engine sees of the task', () => {
  const { store, did, turn, pull, write, waits, came, line, id, opens, clock, pass } = world()
  const [old, one] = [did('Old', ...PASSED), did('Header', ...PASSED)]
  pull(old.workspaceId, 11, 'merged')
  const url = `https://github.com/${REPO}/pull/13`
  pull(one.workspaceId, 13, 'green')
  const step = (mark: string) => `- [ ] The header (${id(one)})${mark}`
  const lineOf = (mark: string) => {
    write('# Shop', step(mark))
    return line()?.[0]
  }
  // What it waited for came, and it was the bot's to go on: the work was done, and now it waits for its merge.
  expect(lineOf(' (waits: #11)')).toBe('Needs you: merge #13')
  expect(lineOf(' (waits: 2026-12-01)')).toBe('Needs you: merge #13')
  expect(lineOf(' (waits: account)')).toBe('Needs you: merge #13')
  expect(lineOf(' (waits: owner)')).toBe('Needs you: merge #13')
  expect(opens()).toEqual({ kind: 'pull', number: 13, url })
  // What holds the step up itself, the bot may say.
  expect(lineOf(' (waits: 2027-01-05)')).toBe('“The header” waits until Tuesday · as Vecdo Bot wrote')
  expect(lineOf(' (put off)')).toBe('Put off by you · as Vecdo Bot wrote')
  lineOf('')
  const reminder = waits({ for: { at: NOW + 8 * HOUR } }, 'The header')
  expect(line()?.[0]).toBe('Needs you: merge #13')
  came(reminder, 'Its time has come')
  expect(line()?.[0]).toBe('Needs you: merge #13')

  // A task without one: the reminder says when it goes on, but where the bot says that it waits for the user.
  const docs = did('Docs', ...PASSED)
  const written = (mark: string) => {
    write('# Docs', `- [ ] Write them (${id(docs)})${mark}`)
    return line()?.[0]
  }
  written('')
  const at = waits({ for: { at: NOW + 8 * HOUR } }, 'Write them')
  expect(written('')).toBe('“Write them” goes on by itself at 4:00 pm · as planned')
  expect(written(' (waits: owner)')).toBe('Needs you: “Write them” · as Vecdo Bot wrote')
  expect(written(' (put off)')).toBe('Put off by you · as Vecdo Bot wrote')
  expect(written(' (waits: #11)')).toBe('“Write them” goes on by itself at 4:00 pm · as planned')
  written('')
  clock.now += MINUTE
  came(at, 'Its time has come')
  expect(line()?.[0]).toBe('Next: “Write them” · its time has come')
  // Its task did something after that, so what stands there is how that ended.
  turn(docs.chatId, ...PASSED)
  expect(line()?.[0]).toBe('Next: “Write them” · its task ended')
  expect(written(' (waits: #11)')).toBe('Next: “Write them” · its task ended')
  expect(store.getWaits()).toEqual([])
  // What it still waits for is not over, whatever its task did since, and whether nobody goes on there or not.
  const draft = pull(old.workspaceId, 16, 'green', { draft: true })
  pass(HOUR)
  turn(docs.chatId, ...PASSED)
  expect(written(' (waits: #16)')).toBe('Next: “Write them” · waits for #16: #16 is a draft')
  expect(lineOf(' (waits: #16)')).toBe('Next: “The header” · waits for #16: #16 is a draft')
  Object.assign(draft, { draft: undefined, state: 'running' })
  expect(lineOf(' (waits: #16)')).toBe('“The header” waits for #16')
})

test('a step that only stands in the place of another one does not wait for what that one waited for', () => {
  const { write, waits, came, line, steps } = world()
  write('# Sale', '- [ ] Turn the prices back', '- [ ] Tell them')
  const step = waits({ for: { at: NOW + 8 * HOUR } }, 'Turn the prices back')
  // The same one in other words.
  write('# Sale', '- [ ] Turn the prices back, all of them', '- [ ] Tell them')
  expect(line()?.[0]).toBe('“Turn the prices back, all of them” goes on by itself at 4:00 pm · as planned')
  write('# Sale', '- [ ] Put up a banner', '- [ ] Tell them')
  expect([line()?.[0], steps()]).toEqual(['Next: “Put up a banner”', ['Not started', 'Not started']])
  came(step, 'Its time has come')
  expect(line()?.[0]).toBe('Next: “Put up a banner”')
})

test('a command that says nothing any more holds back no word of what failed beside it', () => {
  const { did, task, turn, write, line, told, pass, id, clock, quiet } = quietWorld()
  const red = did('Red', ...FAILED)
  const waits = task('Waits')
  const { id: rests } = turn(waits.chatId, RESTS)
  write('# Shop', `- [ ] The deploy (${id(waits)})`, `- [ ] The tests (${id(red)})`)
  const look = 'Needs a look: “The tests” · finished, but its last checks did not pass'
  pass(HOUR)
  expect([line(), told()]).toEqual([[look, 'Meanwhile “The deploy” goes on'], []])
  quiet.set(rests, clock.now)
  pass(51 * MINUTE)
  expect(line()).toEqual([look, 'Meanwhile “The deploy” works, but nothing moved in it for a while'])
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. ${look}.`])
})

test('what the user paused calls nobody: an account that a step waits for, and a limit that resets meanwhile', () => {
  const { store, accountId, did, write, line, opens, told, pass, id, clock, news } = world()
  const wait = () => {
    write('# Docs', '- [ ] Write them (waits: account Saya)')
    return line()?.[0]
  }
  store.pauseAccount(accountId, { from: clock.now, until: null })
  expect([wait(), opens()]).toEqual(['Paused: “Write them” · you paused “Saya”', { kind: 'accounts' }])
  pass(DAY)
  expect([told(), news()]).toEqual([[], null])
  store.pauseAccount(accountId, { from: clock.now, until: clock.now + 6 * HOUR })
  expect([wait(), opens()]).toEqual(['“Write them” goes on by itself at 2:00 pm · the pause of “Saya” ends', null])
  store.pauseAccount(accountId, null)

  // Everything is paused, and the limit of a task resets meanwhile: that is not late.
  const one = did('Search', failed('limit', 'You have hit your limit'))
  store.append(one.turn, { type: 'turn.waits', accountId, until: clock.now + HOUR })
  write('# Docs', `- [ ] The search (${id(one)})`)
  store.setPause({ all: clock.now, pausing: {} })
  pass(DAY)
  expect([line(), told()]).toEqual([['Paused: “The search” · you paused everything, until you resume it'], []])
  store.setPause({ all: null, pausing: {} })
  expect(line()).toEqual(['Needs you: “The search” · still waits at a limit that should have reset'])
  // Nobody knows when this one resets, and it does not go on because they paused everything.
  const two = did('Sort', failed('limit', 'You have hit your limit'))
  store.append(two.turn, { type: 'turn.waits', accountId, until: null })
  write('# Docs', `- [ ] The order (${id(two)})`)
  expect(line()).toEqual(['“The order” waits until its limit resets'])
  store.setPause({ all: clock.now, pausing: {} })
  pass(DAY)
  expect([line(), told()]).toEqual([['Paused: “The order” · you paused everything, until you resume it'], []])
  // What failed is no matter of that.
  const red = did('Red', ...FAILED)
  write('# Docs', `- [ ] The tests (${id(red)})`)
  expect(line()).toEqual(['Needs a look: “The tests” · finished, but its last checks did not pass'])
})

test('that an account can be used again moves its goal once, and a goal that stands still after that is told again', () => {
  const { accountId, account, write, line, told, pass, asksTheBot } = world()
  account(accountId, { signedIn: false })
  write('# Docs', '- [ ] Write them (waits: account Saya)')
  pass(51 * MINUTE)
  expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: “Saya” is not signed in.'])
  pass(DAY)
  account(accountId, { signedIn: true })
  expect([told(), line()]).toEqual([[], ['Next: “Write them” · “Saya” can be used again']])
  for (let n = 0; n < 9; n++) {
    pass(5 * MINUTE)
    expect(told()).toEqual([])
  }
  expect(asksTheBot()).toBe(true)
  pass(6 * MINUTE)
  const look = 'Needs a look: “Write them” · “Saya” can be used again, and nothing has gone on since'
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. ${look}.`])
  pass(DAY)
  expect(told()).toEqual([])
})

test('who does not know the line reads what the user has to do as a whole phrase', () => {
  const { did, write, whats, id } = world()
  const asked = did('Asks', says([asks('Which runner?', 'Vitest', 'Jest')]), FINISHED)
  const hands = did('Hands', says([{ text: 'Buy the domain', waits: true }]), FINISHED)
  const red = did('Red', failed('invalid', 'No such model'))
  write(
    ...['# Shop', `- [ ] The runner (${id(asked)})`, `- [ ] The domain (${id(hands)})`],
    ...[`- [ ] The model (${id(red)})`, '- [ ] The colours (waits: owner)'],
  )
  expect(whats()).toEqual(['Answer “Which runner?”', 'Do “Buy the domain”', 'Failed', 'Waits for you'])
})

test('a step that the bot names is one alone, by its words or with the id of its task', () => {
  const { store, did, write, id } = world()
  const [one, two] = [did('A', ...PASSED), did('B', ...PASSED)]
  write('# Shop', `- [ ] Test it well (${id(one)})`, `- [ ] Test it well (${id(two)})`, '- [ ] Send it to the shops')
  const goals = new BotGoals(store)
  expect([goals.stepOf('Test it well'), goals.stepOf('Test it'), goals.stepOf(randomUUID())]).toEqual([
    ...['several', null, null],
  ])
  const found = goals.stepOf(`Test it well (${id(two)})`)
  expect(found).toEqual({ id: expect.any(String), text: 'Test it well' })
  expect(goals.stepOf('send it to the')).toMatchObject({ text: 'Send it to the shops' })
  const [goal] = store.getGoals()?.list ?? []
  expect(goal?.steps.map((step) => step.id !== undefined)).toEqual([false, true, true])
})
