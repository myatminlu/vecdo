import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { BotGoals } from '../src/bot-goals.ts'
import { FAILED, PASSED, RESTS, world } from './goal-stands-setup.ts'
import { asks, check, DAY, FINISHED, failed, HOUR, MINUTE, NOW, REPO, says } from './states-setup.ts'

// What the line of each goal says, and what of it calls the user, straight from the database: that a nicer word than
// "Stuck" hides nothing. What it says while it waits for something elsewhere is in goal-waits.test.ts, what became of the
// work of each step in bot-goals.test.ts, what the bot writes behind a step in todo-marks.test.ts, and the tools and the
// chat in vecdo-bot-goals.test.ts.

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

test('a clock that was ahead and was set back loses no word of a goal, and tells none twice', () => {
  const { did, turn, write, told, pass, id, clock, known } = world()
  const AHEAD = 30 * DAY
  const words = 'Needs a look: “The tests” · finished, but its last checks did not pass'
  const stuck = [`stuck: Nothing has gone on here for 51 min. ${words}.`]
  const page = did('Page', ...PASSED)
  clock.now += AHEAD
  known.awakeSince = clock.now
  const red = did('Red', ...FAILED)
  write('# Shop', `- [ ] The tests (${id(red)})`, `- [ ] The page (${id(page)})`)
  // Everything was paused then, too.
  known.held = { what: 'Paused by you, until you resume it', at: null }
  expect(told()).toEqual([])
  known.held = null
  clock.now -= AHEAD
  // Nobody knows any more when that was, so its hour begins with the first look after that.
  expect(told()).toEqual([])
  pass(49 * MINUTE)
  expect(told()).toEqual([])
  pass(2 * MINUTE)
  expect(told()).toEqual(stuck)
  pass(DAY)
  expect(told()).toEqual([])
  // It was told while the clock was ahead, which says it no second time, and then something went on again.
  clock.now += AHEAD
  turn(red.chatId, ...FAILED)
  pass(51 * MINUTE)
  expect(told()).toEqual(stuck)
  clock.now -= AHEAD
  expect(told()).toEqual([])
  pass(DAY)
  expect(told()).toEqual([])
  turn(page.chatId, ...PASSED)
  expect(told()).toEqual([])
  pass(51 * MINUTE)
  expect(told()).toEqual(stuck)
  pass(DAY)
  expect(told()).toEqual([])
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
