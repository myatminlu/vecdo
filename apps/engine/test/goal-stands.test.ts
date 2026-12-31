import { type AccountInfo, type GoalStands, goalStandsLine, stepStandsLine } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { BotGoals, type GoalsKnown } from '../src/bot-goals.ts'
import type { Wait } from '../src/bot-waits.ts'
import { lacksReason } from '../src/vecdo-bot-board.ts'
import { asks, check, DAY, FINISHED, failed, HOUR, MINUTE, NOW, REPO, says, setup } from './states-setup.ts'

// What the line of each goal says, and what of it calls the user, straight from the database: that a nicer word than
// "Stuck" hides nothing. What became of the work of each step is in bot-goals.test.ts, what the bot writes behind a step in
// todo-marks.test.ts, and the tools and the chat in vecdo-bot-goals.test.ts.

const PASSED = [check('test', true), FINISHED]
const FAILED = [check('test', false), FINISHED]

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
    get pulls() {
      return { list: github.list, silent: github.silent }
    },
    askedAt: () => clock.now,
    stands: () => null,
    stateOf: (chat) => all.of(chat),
    waitsToCheck: () => false,
    brakes: { agents: { used: 0, of: null }, tasks: { used: 0, of: null }, wakes: { used: 0, of: null } },
    ...{ problem: null, held: null, busy: false, awakeSince: 0, stuckMs: 20 * MINUTE, tellStuckMs: 50 * MINUTE },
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
      const id = goals.stepOf(step)?.id
      if (!id) throw new Error(`There is no step ${step}`)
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
    expect(line()?.[0]).toBe('Needs a look: “The tests” · finished, but its last checks did not pass')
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
  expect(line()?.[0]).toBe('Needs you: merge #12')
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
  const limits = (resetsAt: number | null, usedPercent = 100) => ({
    limits: [{ period: 'week', model: null, usedPercent, resetsAt, minutes: 10_080 }] as AccountInfo['limits'],
  })
  const saya = '“Write them” goes on by itself at 2:00 pm · the limit of “Saya” resets'
  account(accountId, limits(NOW + 6 * HOUR))
  expect([wait('waits: account Saya'), wait('waits: account "saya"'), wait('waits: account')]).toEqual([
    saya,
    saya,
    saya,
  ])
  expect(opens()).toBe(null)
  // Nobody knows when it resets.
  account(accountId, limits(null))
  expect(wait('waits: account Saya')).toBe('“Write them” waits · “Saya” has nothing left now')
  account(accountId, limits(NOW + 6 * HOUR, 90))
  store.changeSettings({ vecdoBot: { keep: 20 } } as never)
  expect(wait('waits: account Saya')).toBe(saya)
  store.changeSettings({ vecdoBot: { keep: 0 } } as never)
  // It has something left again, so nothing holds the step up any more.
  expect(wait('waits: account Saya')).toBe('Next: “Write them” · “Saya” can be used again')

  account(accountId, { signedIn: false })
  expect([wait('waits: account Saya'), opens()]).toEqual(['Needs you: “Saya” is not signed in', { kind: 'accounts' }])
  // One that is open is enough for a step that waits for any of them.
  const { id } = store.addAccount({ id: crypto.randomUUID(), family: 'claude', label: 'Main', home: '/tmp/m' } as never)
  account(id, limits(clock.now + 6 * HOUR))
  expect([wait('waits: account Main'), opens()]).toEqual([
    ...['Needs you: “Main” is not ticked in Settings › Vecdo Bot', { kind: 'settings' }],
  ])
  store.changeSettings({ vecdoBot: { logins: [accountId, id] } } as never)
  expect(wait('waits: account')).toBe('“Write them” goes on by itself at 2:00 pm · the limit of “Main” resets')
  account(id, limits(clock.now + 6 * HOUR, 10))
  expect(wait('waits: account')).toBe('Next: “Write them” · an account can be used again')
  store.changeSettings({ vecdoBot: { logins: [] } } as never)
  expect(wait('waits: account')).toBe('Needs you: give Vecdo Bot an account to work on')

  // One that Vecdo does not know is only what the bot wrote.
  expect(wait('waits: account Nobody')).toBe('“Write them” waits for the account “Nobody” · as Vecdo Bot wrote')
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
  // One that failed is its main chat's to see to while another one works.
  expect(line()).toEqual(['Works on “All of it”'])
  pass(HOUR)
  expect(told()).toEqual([])
  store.append(works, FINISHED)
  expect(line()).toEqual(['Needs a look: “All of it” · one of its tasks: failed: “No such model”'])
  expect(opens()).toEqual({ kind: 'task', workspaceId: a.workspaceId })
  // What needs the user stands before that, and opens where they answer it.
  turn(c.chatId, ...PASSED)
  pull(c.workspaceId, 14, 'green')
  expect([line(), steps()]).toEqual([['Needs you: merge #14'], ['Merge #14']])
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
  const { write, line, opens, known, pass, told, did, id, clock } = world()
  write('# Mail', '- [ ] Write it', '- [ ] Send it')
  // The bot has no account now, and one resets.
  known.problem = { what: 'None of its accounts has anything left', until: NOW + 7 * HOUR }
  const resets = ['Goes on by itself at 3:00 pm · the limit of its account resets', 'Then “Write it”']
  expect(line()).toEqual(resets)
  pass(6 * HOUR)
  expect([line(), told()]).toEqual([resets, []])
  // None resets: that only the user changes.
  known.problem = { what: 'It has no account', until: null }
  expect(line()?.[0]).toBe('Next: “Write it”')
  pass(HOUR)
  expect([line()?.[0], opens()]).toEqual(['Needs you: give Vecdo Bot an account to work on', { kind: 'settings' }])
  expect(told()).toEqual(['needs: Nothing has gone on here for 1 h. Needs you: give Vecdo Bot an account to work on.'])
  // A task of theirs goes on all the same, and one that failed is no matter of that account.
  const broke = did('Write', failed('invalid', 'No such model'))
  write('# Mail', `- [ ] Write it (${id(broke)})`, '- [ ] Send it')
  expect(line()?.[0]).toBe('Needs a look: “Write it” · failed: “No such model”')

  // As many agents or tasks as the user allows.
  known.problem = null
  write('# Mail', '- [ ] Write it', '- [ ] Send it')
  const brakes = { agents: { used: 0, of: null }, tasks: { used: 0, of: null }, wakes: { used: 0, of: null } }
  known.brakes = { ...brakes, tasks: { used: 5, of: 5 } }
  expect(line()).toEqual(['Vecdo Bot has started as many tasks today as you allow, which is 5', 'Then “Write it”'])
  known.brakes = { ...brakes, agents: { used: 2, of: 2 } }
  pass(DAY)
  expect(line()?.[0]).toBe('As many agents of Vecdo Bot work now as you allow, which is 2')
  expect(told()).toEqual([])
  expect(clock.now).toBeGreaterThan(NOW + DAY)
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
