import { randomUUID } from 'node:crypto'
import type { TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { FAILED, NO_BRAKES, PASSED, week, world, worldWithTwo } from './goal-stands-setup.ts'
import { asks, check, DAY, FINISHED, failed, HOUR, MINUTE, NOW, REPO, says } from './states-setup.ts'

// What a goal says and whom it calls while it waits for something elsewhere: for a pull request with the task of that, for
// the tasks of a main chat, and for an account. What waits there never hides what failed or needs the user behind it.

type Ids = { workspaceId: string; chatId: string }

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
  // GitHub shows the checks of a new one only after a while. One that has none by then gets none.
  expect(at('none')).toBe('“The header” waits · checks may still begin on #12')
  pass(10 * MINUTE)
  expect(line()).toEqual(['Needs you: merge #12'])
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
  // The user paused it as well, or will before its limit resets: what ends last lets it go on.
  account(accountId, week(NOW + 6 * HOUR))
  store.pauseAccount(accountId, { from: NOW, until: NOW + 2 * HOUR })
  expect(wait('waits: account Saya')).toBe(saya)
  store.pauseAccount(accountId, { from: NOW + 5 * HOUR, until: NOW + 8 * HOUR })
  expect(wait('waits: account Saya')).toBe('“Write them” goes on by itself at 4:00 pm · the pause of “Saya” ends')
  store.pauseAccount(accountId, null)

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

  // Its own trouble is named also where one of its tasks failed too, while another one works.
  for (const [more, words] of [
    [{}, 'checks failed on #12'],
    [{ conflicts: true }, '#12 has conflicts'],
  ] as const) {
    const it = world()
    const lead = it.did('Shop', ...PASSED)
    it.pull(lead.workspaceId, 12, 'conflicts' in more ? 'green' : 'red', more)
    const [one, two] = [it.task('A', { leadChatId: lead.chatId }), it.task('B', { leadChatId: lead.chatId })]
    it.turn(one.chatId, failed('invalid', 'No such model'))
    it.turn(two.chatId)
    it.write('# Shop', `- [ ] All of it (${it.id(lead)})`)
    expect(it.line()).toEqual([`Needs a look: “All of it” · ${words}`])
    expect(it.opens()).toEqual({ kind: 'task', workspaceId: lead.workspaceId })
  }
})

test('a task that rests needs a look however deep it is below a main chat', () => {
  const { accountId, account, task, turn, did, tells, pull, write, line, told, pass, id, clock, store } = world()
  const main = did('Shop', ...PASSED)
  const part = task('Part', { leadChatId: main.chatId })
  turn(part.chatId, ...PASSED)
  const deep = task('Deep', { leadChatId: part.chatId })
  const ended = turn(deep.chatId, ...PASSED)
  pull(deep.workspaceId, 14, 'green', { draft: true })
  write('# Shop', `- [ ] All of it (${id(main)})`)
  expect(line()).toEqual(['Next: “All of it” · #14 is a draft'])
  pass(51 * MINUTE)
  const draft = 'Needs a look: “All of it” · #14 is a draft, and nothing has gone on since'
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. ${draft}.`])
  // The one between them says itself that it cannot hear yet how that one went.
  tells(part.chatId, ended)
  account(accountId, week(clock.now + 6 * HOUR))
  expect(line()).toEqual(['“All of it” goes on by itself at 2:54 pm · the limit of “Saya” resets'])
  account(accountId, week(null, 10))
  store.append(turn(deep.chatId), failed('invalid', 'No such model'))
  expect(line()).toEqual(['Needs a look: “All of it” · one of its tasks: failed: “No such model”'])
})

test('that a task of a main chat failed is told also where only its state knows that', () => {
  const { task, turn, did, known, write, line, id, clock } = world()
  const main = did('Shop', ...PASSED)
  turn(task('Part', { leadChatId: main.chatId }).chatId, ...PASSED)
  write('# Shop', `- [ ] All of it (${id(main)})`)
  const what = 'Of its 2 tasks, 1 stopped by a problem'
  const state = { is: 'problem', what, detail: null, at: clock.now, waitsFor: 'tasks' } as const
  known.stateOf = ({ id: chatId }) => (chatId === main.chatId ? state : undefined)
  expect(line()).toEqual(['Needs a look: “All of it” · of its 2 tasks, 1 stopped by a problem'])
})

test('a task that is done holds its main chat up while it cannot hear how its own tasks went', () => {
  const { store, accountId, account, task, turn, did, tells, write, line, id, clock } = worldWithTwo()
  const main = did('Shop', ...PASSED)
  const part = task('Part', { leadChatId: main.chatId })
  turn(part.chatId, ...PASSED)
  // The bot manages its tasks, so all that it hears of them is that they ended.
  store.setManager(part.workspaceId, { who: 'bot', by: 'bot', at: clock.now } as never)
  tells(part.chatId, turn(task('Deep', { leadChatId: part.chatId }).chatId, ...PASSED))
  write('# Shop', `- [ ] All of it (${id(main)})`)
  account(accountId, week(clock.now + 6 * HOUR))
  expect(line()).toEqual(['“All of it” goes on by itself at 2:03 pm · the limit of “Saya” resets'])
  account(accountId, week(null, 10))
  expect(line()).toEqual(['Next: “All of it” · its task ended, and Vecdo Bot looks at it'])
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

test('an account without Opus never is one that the bot itself waits for', () => {
  const { store, accountId, account, write, line, opens, told, pass, clock } = world()
  const { id } = store.addAccount({ id: randomUUID(), family: 'claude', label: 'Main', home: '/tmp/m' } as never)
  account(id, { models: [{ id: 'sonnet', name: 'Sonnet' }] as never })
  store.changeSettings({ vecdoBot: { logins: [accountId, id] } } as never)
  write('# Mail', '- [ ] Write it')
  store.pauseAccount(accountId, { from: clock.now, until: null })
  pass(DAY)
  expect([line(), opens(), told()]).toEqual([['You paused “Saya”', 'Then “Write it”'], { kind: 'accounts' }, []])
  store.pauseAccount(accountId, null)
  account(accountId, week(clock.now + 6 * HOUR))
  expect(line()?.[0]).toBe('Goes on by itself at 2:00 pm · the limit of “Saya” resets')
  // Only that one is ticked.
  store.changeSettings({ vecdoBot: { logins: [id] } } as never)
  pass(HOUR)
  expect([line()?.[0], opens()]).toEqual(['Needs you: give Vecdo Bot an account to work on', { kind: 'settings' }])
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

test('what goes in after another pull request is asked for anew once that one is in, and never before its time', () => {
  const says = (number: number) => `needs: Nothing has gone on here for 51 min. Needs you: merge #${number}.`
  // The other one is of no step of this goal, and goes in before the user was called for it, or after.
  for (const minutes of [48, 51]) {
    const { did, pull, write, line, told, id, pass } = world()
    const [one, two] = [did('Header', ...PASSED), did('Footer', ...PASSED)]
    pull(one.workspaceId, 12, 'green', { branch: 'vecdo/header' })
    pull(two.workspaceId, 13, 'green', { base: 'vecdo/header' })
    write('# Shop', `- [ ] The footer (${id(two)})`)
    pass(minutes * MINUTE)
    expect([line(), told()]).toEqual([['Needs you: merge #12'], minutes > 50 ? [says(12)] : []])
    pull(one.workspaceId, 12, 'merged', { branch: 'vecdo/header' })
    pass(3 * MINUTE)
    const still = '“The footer” waits · #13 still goes into the branch of #12, which was merged'
    expect([line(), told()]).toEqual([[still], []])
    // GitHub has it go into the main branch now.
    pull(two.workspaceId, 13, 'green')
    pass(49 * MINUTE)
    expect([line(), told()]).toEqual([['Needs you: merge #13'], []])
    pass(2 * MINUTE)
    expect(told()).toEqual([says(13)])
    pass(DAY)
    expect(told()).toEqual([])
  }
  // The same where only the bot wrote that a step waits for another one before its own goes in.
  const { did, pull, write, line, told, id, pass } = world()
  const [one, two] = [did('Header', ...PASSED), did('Footer', ...PASSED)]
  pull(one.workspaceId, 12, 'green')
  pull(two.workspaceId, 13, 'green')
  write('# Shop', `- [ ] The footer (${id(two)}) (waits: #12)`)
  pass(51 * MINUTE)
  expect(told()).toEqual([says(12)])
  pull(one.workspaceId, 12, 'merged')
  pass(49 * MINUTE)
  expect([line(), told()]).toEqual([['Needs you: merge #13'], []])
  pass(2 * MINUTE)
  expect(told()).toEqual([says(13)])
})

test('what GitHub said only after the user was called is something new, also where it had happened long before', () => {
  const { did, pull, write, told, id, pass, clock } = world()
  const [one, two] = [did('Header', ...PASSED), did('Footer', ...PASSED)]
  pull(one.workspaceId, 12, 'green')
  pull(two.workspaceId, 13, 'green')
  const endedAt = clock.now
  write('# Shop', `- [ ] The footer (${id(two)}) (waits: #12)`)
  pass(51 * MINUTE)
  expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: merge #12.'])
  pull(one.workspaceId, 12, 'merged', { endedAt })
  pass(49 * MINUTE)
  expect(told()).toEqual([])
  pass(2 * MINUTE)
  expect(told()).toEqual(['needs: Nothing has gone on here for 51 min. Needs you: merge #13.'])
})

test('what a task asks the user calls them once by itself, also where another step waits for its pull request', () => {
  const { did, pull, write, line, told, pass, handOver } = world()
  const one = did('Header', says([asks('Which logo?', 'Old', 'New')]), FINISHED)
  pull(one.workspaceId, 12, 'green')
  write('# Shop', '- [ ] Write them (waits: #12)')
  pass(DAY)
  expect([line(), told()]).toEqual([['Needs you: answer “Which logo?”'], []])
  // While nobody asks them, it has called nobody.
  handOver()
  pass(HOUR)
  expect(told()).toEqual([expect.stringMatching(/^needs: .* Needs you: answer “Which logo\?”\.$/)])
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
  const { store, did, task, turn, pull, write, line, steps, told, id, pass } = world()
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
  // The same of each task alone, which is another step, and whatever became of the others and of the main chat.
  const each = ['# Shop', `- [ ] A (${id(a)})`, `- [ ] B (${id(b)})`]
  write(...each)
  expect(steps()).toEqual(['Merge #13 into #12', 'Merge #14 into #12'])
  Object.assign(parts[0] ?? {}, { state: 'red' })
  expect(steps()?.[1]).toBe('Merge #14 into #12')
  store.append(turn(main.chatId), failed('invalid', 'No such model'))
  expect(steps()?.[1]).toBe('Merge #14 into #12')
  turn(main.chatId, ...PASSED)
  // One of a task that it split off itself, and one that is no task of the main chat, which goes in after it.
  const deep = task('Deep', { leadChatId: b.chatId })
  turn(deep.chatId, ...PASSED)
  pull(deep.workspaceId, 15, 'green', { base: 'vecdo/shop' })
  const other = did('Other', ...PASSED)
  pull(other.workspaceId, 16, 'green', { base: 'vecdo/shop' })
  Object.assign(parts[0] ?? {}, { state: 'green' })
  write('# Shop', `- [ ] Deep (${id(deep)})`, `- [ ] Other (${id(other)})`)
  expect(steps()).toEqual(['Merge #15 into #12', 'Merge #13 into #12'])
  store.archiveWorkspace(deep.workspaceId, 1)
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
  expect(line()).toEqual(['“The footer” waits · #13 still goes into the branch of #12, which was merged'])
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
  expect(line()).toEqual(['“The footer” waits · #13 still goes into the branch of #14, which was closed'])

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

test('what goes into a branch that stays does not wait for the pull request of that branch', () => {
  const { did, pull, write, line, steps, id } = world()
  const [release, feature] = [did('Release', ...PASSED), did('Feature', ...PASSED)]
  pull(release.workspaceId, 30, 'green', { branch: 'develop' })
  pull(feature.workspaceId, 31, 'green', { base: 'develop' })
  write('# Shop', `- [ ] The feature (${id(feature)})`)
  expect(line()).toEqual(['Needs you: merge #31'])
  write('# Shop', `- [ ] The feature (${id(feature)})`, `- [ ] The release (${id(release)}) (waits: #31)`)
  expect(steps()).toEqual(['Merge #31', 'Merge #31'])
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

test('a main chat that cannot hear yet how its tasks went says why, and is never told as one that works', () => {
  const { store, accountId, account, task, turn, did, tells, write, line, opens, told, pass, id, clock } = world()
  const main = did('Shop', ...PASSED)
  const part = task('A', { leadChatId: main.chatId })
  tells(main.chatId, turn(part.chatId, ...PASSED))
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

test('a main chat that cannot hear how its tasks went says so whatever else waits there, and hides nothing by it', () => {
  // Its state speaks of what it planned for later, or of a task that the user paused.
  for (const beside of ['plan', 'paused task']) {
    const { store, accountId, account, task, turn, did, tells, write, line, told, pass, id, clock } = world()
    const main = did('Shop', ...PASSED)
    tells(main.chatId, turn(task('A', { leadChatId: main.chatId }).chatId, ...PASSED))
    if (beside === 'plan')
      store.addFollowUp({
        ...{ id: randomUUID(), chatId: main.chatId, title: 'Look at the deploy', prompt: 'Look' },
        ...{ dueAt: clock.now + 9 * HOUR, onlyReads: true, turnId: main.turn.id },
        ...{ status: 'waiting', reason: null, createdAt: clock.now },
      })
    else store.pauseTurn(turn(task('B', { leadChatId: main.chatId }).chatId), 'user', false)
    write('# Shop', `- [ ] All of it (${id(main)})`)
    expect([beside, line()]).toEqual([beside, ['Works on “All of it”']])
    account(accountId, week(NOW + 6 * HOUR))
    const waits = '“All of it” goes on by itself at 2:00 pm · the limit of “Saya” resets'
    expect([beside, line()]).toEqual([beside, [waits]])
    store.setPause({ all: clock.now, pausing: {} })
    expect([beside, line()]).toEqual([beside, ['Paused: “All of it” · by you, until you resume it']])
    store.setPause({ all: null, pausing: {} })
    pass(5 * HOUR)
    expect([beside, told()]).toEqual([beside, []])
    account(accountId, { signedIn: false })
    pass(51 * MINUTE)
    if (beside === 'plan') expect(told()).toEqual([expect.stringMatching(/^needs: .* “Saya” is not signed in\.$/)])
  }

  // What failed in it or in one of its tasks, and what it asks, counts more than that the user paused its account.
  const failure = 'Needs a look: “All of it” · '
  for (const [what, words] of [
    ['checks', `${failure}checks failed on #12`],
    ['part', `${failure}one of its tasks: failed: “No such model”`],
    ['asks', 'Needs you: answer “Which runner?”'],
  ]) {
    const { store, accountId, task, turn, did, tells, pull, write, line, told, pass, id, clock } = world()
    const main = did(
      'Shop',
      ...(what === 'asks' ? [says([asks('Which runner?', 'Vitest', 'Jest')]), FINISHED] : PASSED),
    )
    const part = task('A', { leadChatId: main.chatId })
    tells(main.chatId, turn(part.chatId, what === 'part' ? failed('invalid', 'No such model') : FINISHED))
    if (what === 'checks') pull(main.workspaceId, 12, 'red')
    store.pauseAccount(accountId, { from: clock.now, until: null })
    write('# Shop', `- [ ] All of it (${id(main)})`)
    expect([what, line()]).toEqual([what, [words]])
    pass(51 * MINUTE)
    expect([what, told().length]).toEqual([what, what === 'asks' ? 0 : 1])
  }

  // Once it has heard all there is, that its account is paused holds nothing up, nor does it wait for a task that is idle.
  const { store, accountId, task, turn, did, pull, write, line, told, pass, id, clock } = worldWithTwo()
  const main = did('Shop', ...PASSED)
  const part = task('A', { leadChatId: main.chatId })
  turn(part.chatId, ...PASSED)
  pull(part.workspaceId, 14, 'green', { draft: true })
  store.pauseAccount(accountId, { from: clock.now, until: null })
  write('# Shop', `- [ ] All of it (${id(main)})`)
  expect(line()).toEqual(['Next: “All of it” · #14 is a draft'])
  pass(51 * MINUTE)
  const draft = 'Needs a look: “All of it” · #14 is a draft, and nothing has gone on since'
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. ${draft}.`])
  // It waits for one that itself waits for something, like until its limit resets. The draft goes on no more than before.
  const limit = turn(task('B', { leadChatId: main.chatId }).chatId, failed('limit', 'You have hit your limit'))
  store.append(limit, { type: 'turn.waits', accountId, until: null })
  expect(line()).toEqual(['“All of it” waits · 1 of its 2 tasks goes on, 1 needs you'])
})

test('an account that the user paused calls nobody, and hides nothing that failed or needs them beside it', () => {
  const told = (words: string) => [`${words.startsWith('Needs you') ? 'needs' : 'stuck'}: ${LONG} ${words}.`]
  const LONG = 'Nothing has gone on here for 51 min.'
  const broke = '“No such model”'
  for (const [whose, what, calls] of [
    ['main chat', 'done', []],
    ['main chat', 'failed', told(`Needs a look: “All of it” · one of its tasks: failed: ${broke}`)],
    ['main chat', 'ready', told('Needs you: merge #14')],
    ['task', 'done', []],
    ['task', 'failed', told(`Needs a look: “It” · failed: ${broke}`)],
    ['task', 'ready', told('Needs you: merge #14')],
  ] as const) {
    const all = worldWithTwo()
    const { store, accountId, task, turn, did, tells, pull, write, pass, id, clock } = all
    const main = did('Shop', ...PASSED)
    const leadChatId = whose === 'main chat' ? main.chatId : null
    const it = task('It', { leadChatId })
    const other = task('Other', { leadChatId })
    const ended = turn(it.chatId, ...(what === 'failed' ? [failed('invalid', 'No such model')] : PASSED))
    if (what === 'ready') pull(it.workspaceId, 14, 'green')
    if (whose === 'main chat') {
      // It has not heard yet how the one went, and waits for another one that is at a limit.
      tells(main.chatId, ended)
      store.append(turn(other.chatId, failed('limit', 'You have hit your limit')), {
        ...{ type: 'turn.waits', accountId, until: clock.now + 9 * DAY },
      })
      write('# Shop', `- [ ] All of it (${id(main)})`)
    } else {
      store.pauseTurn(turn(other.chatId), 'account', false)
      write('# Shop', `- [ ] It (${id(it)})`, `- [ ] The other (${id(other)})`)
    }
    store.pauseAccount(accountId, { from: clock.now, until: null })
    pass(51 * MINUTE)
    expect([whose, what, all.told()]).toEqual([whose, what, calls])
    pass(DAY)
    expect([whose, what, all.told()]).toEqual([whose, what, []])
  }
})

test('that the pull request of a main chat was closed is told also while it cannot hear of its tasks', () => {
  const closed = 'Needs a look: “All of it” · its pull request #11 was closed and not merged'
  for (const how of ['open', 'paused', 'at its limit', 'signed out']) {
    const { store, accountId, account, task, turn, did, tells, pull, write, line, told, pass, id, clock } =
      worldWithTwo()
    const main = did('Shop', ...PASSED)
    tells(main.chatId, turn(task('A', { leadChatId: main.chatId }).chatId, ...PASSED))
    write('# Shop', `- [ ] All of it (${id(main)})`)
    expect([how, line()]).toEqual([how, ['Works on “All of it”']])
    pull(main.workspaceId, 11, 'closed')
    if (how === 'paused') store.pauseAccount(accountId, { from: clock.now, until: null })
    if (how === 'at its limit') account(accountId, week(clock.now + 5 * DAY))
    if (how === 'signed out') account(accountId, { signedIn: false })
    // What only the user can do for it comes first.
    const words = how === 'signed out' ? 'Needs you: “Saya” is not signed in' : closed
    expect([how, line()]).toEqual([how, [words]])
    pass(51 * MINUTE)
    expect([how, told()]).toEqual([how, [expect.stringContaining(words)]])
  }
})

test('a main chat whose API key may not be spent any more needs the user, who hears of it', () => {
  const { store, bot, task, turn, tells, write, line, opens, told, pass, id, clock } = world()
  const key = { family: 'claude', label: 'Key', home: '/tmp/k', budget: 20 }
  const { id: accountId } = store.addAccount({ id: randomUUID(), ...key } as never)
  const mainOf = (leadChatId: string | null, usd: number) => {
    const main = task('Shop', { leadChatId })
    const params = { id: randomUUID(), chatId: main.chatId, accountId, model: 'opus', text: 'Do it' }
    const started = store.startTurn(params as never)
    for (const event of [{ type: 'cost', usd } as TurnEvent, ...PASSED]) store.append(started, event)
    tells(main.chatId, turn(task('A', { leadChatId: main.chatId }).chatId, ...PASSED))
    write('# Shop', `- [ ] All of it (${id(main)})`)
  }
  // The bot started this one, so the key needs a tick there.
  mainOf(bot.chatId, 1)
  const unticked = 'Needs you: “Key” is not ticked in Settings › Vecdo Bot, which started this task'
  expect([line(), opens()]).toEqual([[unticked], { kind: 'settings' }])
  store.changeSettings({ vecdoBot: { keys: [accountId] } } as never)
  expect(line()).toEqual(['Works on “All of it”'])
  // The user did this one themselves.
  mainOf(null, 1)
  expect(line()).toEqual(['Works on “All of it”'])
  mainOf(null, 18)
  const usedUp = 'Needs you: “Key” has used up its budget for this month'
  expect([line(), opens()]).toEqual([[usedUp], { kind: 'accounts' }])
  pass(51 * MINUTE)
  expect(told()).toEqual([`needs: Nothing has gone on here for 51 min. ${usedUp}.`])
  // Another month begins, and with it another budget.
  clock.now = new Date(2027, 0, 1, 8).getTime()
  expect([line(), told()]).toEqual([['Works on “All of it”'], []])
})

test('a main chat that Vecdo let go on with a key by itself hears of its tasks with the first account that is open again', () => {
  const { store, bot, accountId, account, task, turn, tells, write, line, opens, id, clock, pass, told } = world()
  const key = { family: 'claude', label: 'Key', home: '/tmp/k', budget: 20 }
  const { id: keyId } = store.addAccount({ id: randomUUID(), ...key } as never)
  store.changeSettings({ vecdoBot: { keys: [keyId], keysAtLimit: true, keep: 20 } } as never)
  store.switchBot(true, true)
  const main = task('Shop', { leadChatId: bot.chatId })
  const first = turn(main.chatId, { type: 'account.switched', from: accountId, to: keyId })
  for (const event of [{ type: 'cost', usd: 20 } as TurnEvent, ...PASSED]) store.append(first, event)
  tells(main.chatId, turn(task('A', { leadChatId: main.chatId }).chatId, ...PASSED))
  write('# Shop', `- [ ] All of it (${id(main)})`)
  const resets = ['“All of it” goes on by itself at 2:00 pm · the limit of “Saya” resets']
  account(accountId, week(NOW + 6 * HOUR))
  expect(line()).toEqual(resets)
  // So it does while only what is kept for the user is left of it.
  account(accountId, week(NOW + 6 * HOUR, 90))
  expect(line()).toEqual(resets)
  store.changeSettings({ vecdoBot: { keysAtLimit: false } } as never)
  expect(line()).toEqual(resets)
  pass(5 * HOUR)
  expect(told()).toEqual([])
  account(accountId, week(clock.now + 9 * HOUR, 50))
  expect(line()).toEqual(['Works on “All of it”'])
  // A pause of the user that has an end is over by itself, and one without is not.
  store.pauseAccount(accountId, { from: clock.now, until: NOW + 8 * HOUR })
  expect(line()).toEqual(['“All of it” goes on by itself at 4:00 pm · the pause of “Saya” ends'])
  store.pauseAccount(accountId, { from: clock.now, until: null })
  expect(line()).toEqual(['Needs you: Vecdo took “Key” by itself, and that is turned off in Settings › Vecdo Bot now'])
  store.pauseAccount(accountId, null)
  // They paused the key, which goes for all that it does.
  store.pauseAccount(keyId, { from: clock.now, until: null })
  expect([line(), opens()]).toEqual([['Paused: “All of it” · you paused “Key”'], { kind: 'accounts' }])
  store.pauseAccount(keyId, null)
  // No account that is ticked may take its place.
  store.changeSettings({ vecdoBot: { logins: [] } } as never)
  const off = 'Needs you: Vecdo took “Key” by itself, and that is turned off in Settings › Vecdo Bot now'
  expect([line(), opens()]).toEqual([[off], { kind: 'settings' }])
  store.changeSettings({ vecdoBot: { keysAtLimit: true } } as never)
  expect([line(), opens()]).toEqual([['Needs you: “Key” has used up its budget for this month'], { kind: 'accounts' }])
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

test('a step that waits for one of two pull requests of a task goes by that one, whatever holds up the other', () => {
  for (const [state, more] of [
    ['red', {}],
    ['running', {}],
    ['green', { conflicts: true }],
    ['green', { draft: true }],
  ] as const) {
    const { store, did, turn, pull, write, line, opens, handOver, pass } = world()
    const one = did('Header', ...PASSED)
    pull(one.workspaceId, 12, 'green')
    pull(one.workspaceId, 14, state, more)
    write('# News', '- [ ] Announce it (waits: #12)')
    const said = () => [state, more, line()?.[0]]
    expect(said()).toEqual([state, more, 'Needs you: merge #12'])
    expect(opens()).toMatchObject({ kind: 'pull', number: 12 })
    // Of the one that it waits for it says all.
    pull(one.workspaceId, 12, 'red')
    expect(said()).toEqual([state, more, 'Needs a look: “Announce it” · waits for #12: checks failed on #12'])
    // While its task works, that one is not ready, and that its task failed holds up both of them.
    pull(one.workspaceId, 12, 'green')
    const works = turn(one.chatId)
    expect(said()).toEqual([state, more, '“Announce it” waits for #12'])
    store.append(works, failed('invalid', 'No such model'))
    const broke = 'Needs a look: “Announce it” · waits for #12: failed: “No such model”'
    expect(said()).toEqual([state, more, broke])
    turn(one.chatId, ...PASSED)
    // Where nobody asks the user, the bot has a while for it.
    handOver()
    pull(one.workspaceId, 12, 'green')
    const next = 'Next: “Announce it” · waits for #12: #12 is green, not merged yet'
    expect(said()).toEqual([state, more, next])
    pass(21 * MINUTE)
    expect(said()).toEqual([state, more, 'Needs you: merge #12'])
  }
})

test('what goes on or is wrong in a task holds up each of its pull requests, whatever the other one is like', () => {
  const stuck = (what: string) => `stuck: Nothing has gone on here for 51 min. ${what}.`
  const look = (what: string) => `Needs a look: “Announce it” · waits for #12: ${what}`
  // The other one is shown for the task: it holds that up more, or as much and is the older one.
  for (const [number, state, more] of [
    [14, 'red', {}],
    [14, 'running', {}],
    [14, 'green', { conflicts: true }],
    [11, 'green', {}],
    [11, 'green', { draft: true }],
  ] as const) {
    /** What a step says that waits for #12 of a main chat with one task, and what of it calls the user after a while. */
    const after = (does: (all: ReturnType<typeof world>, shop: Ids, header: Ids) => void) => {
      const all = world()
      const shop = all.did('Shop', ...PASSED)
      all.pull(shop.workspaceId, 12, 'green', { branch: 'vecdo/shop' })
      all.pull(shop.workspaceId, number, state, more)
      does(all, shop, all.task('Header', { leadChatId: shop.chatId }))
      all.write('# News', '- [ ] Announce it (waits: #12)')
      const line = all.line()?.[0]
      all.pass(51 * MINUTE)
      return [number, state, more, line, all.told()]
    }
    const is = (line: string, ...told: string[]) => [number, state, more, line, told]
    // Its task works, so #12 is not ready.
    expect(after(({ turn }, _, { chatId }) => void turn(chatId))).toEqual(is('“Announce it” waits for #12'))
    // Its task failed.
    const broke = look('one of its tasks: failed: “No such model”')
    expect(after(({ turn }, _, { chatId }) => void turn(chatId, failed('invalid', 'No such model')))).toEqual(
      is(broke, stuck(broke)),
    )
    // Its task asks, which called the user already.
    const question = says([asks('Which logo?', 'Old', 'New')])
    expect(after(({ turn }, _, { chatId }) => void turn(chatId, question, FINISHED))).toEqual(
      is('Needs you: answer “Which logo?”'),
    )
    // The pull request of its task goes into #12 first.
    const merge = 'Needs you: merge #13 into #12'
    const goesIn = after(({ turn, pull }, _, { chatId, workspaceId }) => {
      turn(chatId, ...PASSED)
      pull(workspaceId, 13, 'green', { base: 'vecdo/shop' })
    })
    expect(goesIn).toEqual(is(merge, `needs: Nothing has gone on here for 51 min. ${merge}.`))
    // What went wrong in itself.
    const own = (event: TurnEvent[], what: string) => {
      const line = look(what)
      expect(after(({ turn }, { chatId }) => void turn(chatId, ...event))).toEqual(is(line, stuck(line)))
    }
    own(FAILED, 'finished, but its last checks did not pass')
    own([...PASSED, { type: 'turn.undone' }], 'what it changed was undone')
    own(
      [
        ...[check('test', true), { type: 'review.started', accountId: randomUUID(), model: 'opus' } as TurnEvent],
        ...[{ type: 'review.finished', ok: false, findings: '- It is wrong' } as TurnEvent],
        ...[{ type: 'review.started', accountId: randomUUID(), model: 'opus', fixes: true } as TurnEvent],
        ...[{ type: 'review.finished', ok: false, findings: '- It is wrong' } as TurnEvent, FINISHED],
      ],
      'finished, but its review still finds problems',
    )
  }
})

test('by one pull request of a task is told only what waits for that, and the task itself stands as before', () => {
  const { did, pull, write, lines, steps, id, known, chat } = world()
  const one = did('Header', ...PASSED)
  const green = pull(one.workspaceId, 12, 'green')
  pull(one.workspaceId, 14, 'red')
  write('# Shop', `- [ ] The header (${id(one)})`, '# News', '- [ ] Announce it (waits: #12)')
  const all = [
    ['Needs a look: “The header” · finished, but the checks of its pull request #14 failed'],
    ['Needs you: merge #12'],
  ]
  expect([lines(), lines()]).toEqual([all, all])
  expect(steps()).toEqual(['Finished, but the checks of its pull request #14 failed'])
  const shown = { is: 'problem', what: 'Checks failed on #14' }
  const stands = () => known.stateOf?.(chat(one.chatId))
  const byGreen = known.stateBy?.(chat(one.chatId), green)
  expect([stands(), byGreen, stands()]).toMatchObject([shown, { is: 'needs', waitsFor: 'pull' }, shown])
})

test('what was merged counts from when Vecdo saw it, also when the clock of GitHub is ahead of the one here', () => {
  const { did, pull, write, line, told, pass, clock } = world()
  const one = did('Header', ...PASSED)
  pull(one.workspaceId, 12, 'green')
  write('# News', '- [ ] Announce it (waits: #12)')
  pass(DAY)
  pull(one.workspaceId, 12, 'merged', { endedAt: clock.now + 20 * MINUTE })
  expect([line(), told()]).toEqual([['Next: “Announce it” · #12 was merged'], []])
  pass(49 * MINUTE)
  expect(told()).toEqual([])
  pass(2 * MINUTE)
  const look = 'Needs a look: “Announce it” · #12 was merged, and nothing has gone on since'
  expect(told()).toEqual([`stuck: Nothing has gone on here for 51 min. ${look}.`])
  pass(DAY)
  expect(told()).toEqual([])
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
