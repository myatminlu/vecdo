import { randomUUID } from 'node:crypto'
import { stateLine, type TaskState, type TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import type { KnownPull } from '../src/store.ts'
import { pullWake } from '../src/vecdo-bot-pulls.ts'
import type { Left } from '../src/work-left.ts'
import { asks, DAY, FINISHED, failed, HOUR, MINUTE, says, setup, type World } from './states-setup.ts'

// What is open in a task, as the owner asked on 2027-01-01, because under "Watching" stood what nobody watched: a task
// waits only for what comes by itself and is named, and else says who has to do what. What was stopped stays that only
// until all of its work went in. Straight on a database, as the first tests of task-states.test.ts.

const IN: Left = { commits: 0, files: 0, read: true, asked: false }
const STOPPED: TurnEvent = { type: 'turn.stopped', by: 'user' }
/** A state in one line, with what stands behind it. */
const line = (world: World, chatId: string, left: Left | null = null) => {
  const state = world.stands(chatId, { left: { of: () => left } })
  return whole(state, world.clock.now)
}
const whole = ({ is, detail, rests, ...why }: TaskState, now?: number) =>
  `${[is, stateLine(why, now)].filter(Boolean).join(': ')}${detail ? ` (${detail})` : ''}${rests ? ', at rest' : ''}`

test('who looks at a pull request before the user has a while for it, and then it needs them', () => {
  const world = setup()
  const { store, clock, did, pull, bot, handOver, turn } = world
  const { chatId, workspaceId, turn: ended } = did('Shop', FINISHED)
  const merge = 'needs: Merge #12 (Its checks passed)'
  const made = pull(workspaceId, 12, 'green')
  const wake = (of: KnownPull) =>
    store.addWake({
      ...{ id: pullWake(of), chatId: bot.chatId, kind: 'pull.green', dueAt: clock.now },
      about: { chatId, pull: { number: 12, title: 'It', url: of.url } } as never,
    })
  // It waits for nobody who was not told of it, also while the bot leads everything.
  handOver()
  expect(line(world, chatId)).toBe(merge)
  wake(made)
  const looks = 'watches: #12 is green, not merged yet (Vecdo Bot looks at it first)'
  expect(line(world, chatId)).toBe(looks)
  const reads = turn(bot.chatId)
  store.changeWakes([pullWake(made)], { status: 'sent', turnId: reads.id })
  expect(line(world, chatId)).toBe(looks)
  // It has read it, and the pull request is as it was.
  store.append(reads, FINISHED)
  expect(line(world, chatId)).toBe(merge)
  // Nor for ever, and never while the bot is stopped.
  const next = pull(workspaceId, 12, 'green', { sha: 'b' })
  wake(next)
  expect(line(world, chatId)).toBe(looks)
  store.changeBot({ stopped: { at: clock.now, by: 'user', chatIds: [] } })
  expect(line(world, chatId)).toBe(merge)
  store.changeBot({ stopped: null })
  clock.now += 31 * MINUTE
  expect(line(world, chatId)).toBe(merge)

  // The Decider looks at all of it itself before it merges, for as long as that takes.
  const none = { topic: null, answer: null, confidence: null, reason: null, leftToUser: null, trace: null, items: null }
  const by = { council: null, userAnswer: null, agreed: null, accountId: world.accountId, model: 'opus' }
  const of = { chatId, turnId: ended.id, kind: 'next', decisionId: null, mode: 'on', status: 'decided' } as const
  const card = { number: 12, title: 'It', url: next.url, head: 'a', base: 'main', sha: 'b', steps: [], why: null }
  const run = { id: randomUUID(), ...of, ...none, ...by, decidedAt: clock.now }
  store.addDeciderRun({ ...run, merge: { ...card, state: 'checking', method: null, at: null } } as never)
  expect(line(world, chatId)).toBe('watches: #12 is green, not merged yet (The Decider looks at it first)')
  store.changeDeciderRun(run.id, { merge: { ...card, state: 'left', method: null, at: clock.now } } as never)
  expect(line(world, chatId)).toBe(merge)
})

test('while the Decider thinks about a question in the middle of the work its task works, and then it needs the user', () => {
  const world = setup()
  const { store, clock, did } = world
  const shop = did('Shop')
  const asked = { id: randomUUID(), category: 'question' as const, title: 'Which colour?', detail: null, options: [] }
  store.addDecision(shop.turn, { ...asked, multiple: false })
  const needs = 'needs: Waits for your answer (Which colour?)'
  expect(line(world, shop.chatId)).toBe(needs)
  store.setDeciding(asked.id, true)
  expect(world.stands(shop.chatId)).toMatchObject({
    ...{ is: 'works', waitsFor: 'decider', what: 'The Decider looks at what it asks', detail: 'Which colour?' },
  })
  // One that never ends, like after a crash, hides no question.
  clock.now += 31 * MINUTE
  expect(line(world, shop.chatId)).toBe(needs)
  clock.now -= 31 * MINUTE
  store.setDeciding(asked.id, false)
  expect(line(world, shop.chatId)).toBe(needs)
})

test('what somebody looks at first hides nothing that is the user’s already, neither beside it nor in a task of it', () => {
  const world = setup()
  const { store, clock, did, task, turn } = world
  const ask = (of: ReturnType<typeof turn>, title: string, category: 'question' | 'push' = 'question') => {
    clock.now += 1
    const id = randomUUID()
    store.addDecision(of, { id, category, title, detail: null, options: [], multiple: false })
    return id
  }
  const looks = (id: string) => {
    const nothing = { answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null }
    store.setBotAnswer(id, { ...nothing, did: 'looks', at: clock.now })
  }
  const shop = did('Shop')
  const colour = ask(shop.turn, 'Which colour?')
  store.setDeciding(colour, true)
  expect(line(world, shop.chatId)).toBe('works: The Decider looks at what it asks (Which colour?)')
  // Vecdo Bot looks at the next one: still nothing of it is theirs, and then the third is.
  looks(ask(shop.turn, 'Which size?'))
  expect(line(world, shop.chatId)).toBe('works: Vecdo Bot looks at what it asks (Which colour?)')
  ask(shop.turn, 'Push to the server?', 'push')
  expect(line(world, shop.chatId)).toBe('needs: Waits for your answer (Push to the server?)')

  // A main chat whose own question is looked at, while one of its tasks waits for the user, needs them for that one.
  const main = did('Checkout')
  store.setDeciding(ask(main.turn, 'Which bank?'), true)
  const part = task('Payment page', { leadChatId: main.chatId })
  ask(turn(part.chatId), 'Which currency?')
  expect(line(world, main.chatId)).toBe('needs: A question from one of its tasks (Which currency?)')
})

test('one that was stopped is done once all of its work went in, and else says what did not', () => {
  const world = setup()
  const { store, clock, did, pull } = world
  const shop = did('Shop')
  store.append(shop.turn, STOPPED)
  const now = (left: Left | null = null) => line(world, shop.chatId, left)
  // Without a pull request nobody can say that it went in, whatever its folder has.
  expect([now(), now(IN)]).toEqual(['stopped', 'stopped'])
  pull(shop.workspaceId, 12, 'green')
  expect(now(IN)).toBe('stopped (#12 is green, not merged yet)')
  pull(shop.workspaceId, 12, 'red')
  expect(now()).toBe('stopped (Checks failed on #12)')

  clock.now += MINUTE
  pull(shop.workspaceId, 12, 'merged')
  // Until its folder was read nothing is said of it, and what cannot be read is not taken for nothing.
  expect(now()).toBe('stopped (#12 was merged)')
  expect(now({ ...IN, read: false })).toBe('stopped (#12 was merged, and not all of its folders can be read)')
  expect(now({ ...IN, files: 7 })).toBe('stopped (#12 was merged, and 7 files are not committed)')
  expect(now({ ...IN, files: 1, commits: 2 })).toBe(
    'stopped (#12 was merged, 1 file is not committed, and 2 commits did not go in)',
  )
  // Somebody wanted more after that, and it was stopped there.
  expect(now({ ...IN, asked: true })).toBe('stopped (#12 was merged, and something was asked after that)')
  expect(now(IN)).toBe('done: #12 was merged')
  expect(world.stands(shop.chatId, { left: { of: () => IN } }).at).toBe(clock.now)

  // One that was closed may have gone in with another one. That is the same only where git says so.
  pull(shop.workspaceId, 12, 'closed')
  expect(now()).toBe('stopped (#12 was closed without being merged)')
  expect(now({ ...IN, files: 7 })).toBe('stopped (#12 was closed without being merged, and 7 files are not committed)')
  expect(now(IN)).toBe('done: #12 was closed, and its work went in another way')
  // Another one of it is still open.
  pull(shop.workspaceId, 13, 'running')
  expect(now(IN)).toBe('stopped (Checks run on #13)')
})

test('the pull request by which a task stands is the first that clients get, whatever else holds it up', () => {
  const world = setup()
  const { did, pull, states, chat } = world
  const { chatId, workspaceId } = did('Shop', FINISHED)
  const all = states()
  const told = () => {
    // For one chat, and with all of them.
    const [one, [listed]] = [all.withState(chat(chatId)), all.withStates([chat(chatId)])]
    expect(listed).toEqual(one)
    return [one.state?.what, one.pulls?.map(({ number }) => number)]
  }
  pull(workspaceId, 12, 'running')
  expect(told()).toEqual(['Checks run on #12', [12]])
  // These go on by themselves, and the other one only somebody brings on.
  pull(workspaceId, 13, 'green')
  expect(told()).toEqual(['Merge #13', [13, 12]])
  pull(workspaceId, 14, 'none', { draft: true })
  pull(workspaceId, 13, 'merged')
  expect(told()).toEqual(['#14 is a draft', [14, 12, 13]])
  pull(workspaceId, 12, 'red')
  expect(told()).toEqual(['Checks failed on #12', [12, 14, 13]])
})

test('one that failed is done only when all of its work was let in after that', () => {
  const world = setup()
  const { clock, did, pull, github } = world
  const shop = did('Shop', failed('checks'))
  const broke = 'problem: Stopped, because its checks still fail'
  expect(line(world, shop.chatId, IN)).toMatch(broke)
  // Before it failed: what it did after that is in no pull request.
  pull(shop.workspaceId, 12, 'merged', { endedAt: clock.now - 1 })
  expect(line(world, shop.chatId, IN)).toMatch(broke)
  clock.now += HOUR
  pull(shop.workspaceId, 12, 'merged')
  expect(line(world, shop.chatId)).toMatch(broke)
  expect(line(world, shop.chatId, { ...IN, commits: 1 })).toMatch(broke)
  expect(line(world, shop.chatId, IN)).toBe('done: #12 was merged')
  // What it asks the user is theirs still.
  github.list = []
  const asked = did('Asked', says([asks('Which one?', 'A', 'B')]), failed('invalid'))
  clock.now += MINUTE
  pull(asked.workspaceId, 13, 'merged')
  expect(line(world, asked.chatId, IN)).toBe('needs: Failed, and asks you something (Which one?)')
})

test('one that ended well and whose pull request was closed says what of it is nowhere else', () => {
  const world = setup()
  const { did, pull } = world
  const shop = did('Shop', FINISHED)
  pull(shop.workspaceId, 12, 'closed')
  const now = (left: Left | null) => line(world, shop.chatId, left)
  expect(now(null)).toBe('done: #12 was closed without being merged')
  expect(now({ ...IN, commits: 3 })).toBe('done: #12 was closed without being merged, and 3 commits did not go in')
  expect(now(IN)).toBe('done: #12 was closed, and its work went in another way')
})

test('a main chat rests where nothing goes on below it until the user does something there', () => {
  const world = setup()
  const { task, turn, pull, clock } = world
  const main = task('Main')
  const [one, two, three] = ['One', 'Two', 'Three'].map((name) => task(name, { leadChatId: main.chatId })) as [
    ...[typeof main, typeof main, typeof main],
  ]
  turn(main.chatId, FINISHED)
  for (const { chatId } of [one, two, three]) turn(chatId, FINISHED)
  expect(line(world, main.chatId)).toBe('done')
  // The draft of one of three, whose agent had ended days ago: "1 of its 3 tasks goes on" stood there.
  pull(three.workspaceId, 12, 'green', { draft: true })
  const at = clock.now
  clock.now += 5 * DAY
  expect(line(world, main.chatId)).toBe('watches: Of its 3 tasks, 1 needs you, at rest')
  expect(world.stands(main.chatId)).toMatchObject({ waitsFor: 'tasks', rests: true, at })
  // Another one waits behind that, and goes on no more than it does.
  const deeper = task('Deeper', { leadChatId: two.chatId })
  turn(deeper.chatId, says([asks('Which one?', 'A', 'B')]), FINISHED)
  clock.now += HOUR
  expect(line(world, two.chatId)).toBe('watches: Of its 1 task, 1 needs you, at rest')
  expect(line(world, main.chatId)).toBe('watches: Of its 3 tasks, 2 need you, at rest')
  // Once one of them goes on, so does it, and it says what stands still beside.
  turn(one.chatId)
  expect(line(world, main.chatId)).toBe('watches: 1 of its 3 tasks goes on, 2 need you')
})

test('the pull request of a main chat is asked of the user beside tasks that rest, and not before all of its work is there', () => {
  const world = setup()
  const { store, task, turn, pull } = world
  const merge = 'needs: Merge #10 (Its checks passed)'
  const main = task('Main')
  const [one, two] = [task('One', { leadChatId: main.chatId }), task('Two', { leadChatId: main.chatId })]
  for (const { chatId } of [one, two, main]) turn(chatId, FINISHED)
  pull(main.workspaceId, 10, 'green')
  const now = () => line(world, main.chatId)
  expect(now()).toBe(merge)
  // Another pull request that waits for somebody, and one that they paused, which would lead nobody to this one.
  pull(one.workspaceId, 11, 'green', { draft: true })
  store.pauseTurn(turn(two.chatId), 'user', false)
  expect(now()).toBe(merge)

  // A part of it goes on, was stopped by a problem, or asks them something: that is first.
  const works = turn(two.chatId)
  expect(now()).toBe('watches: 1 of its 2 tasks goes on, 1 needs you')
  store.append(works, failed('invalid'))
  expect(now()).toBe('watches: Of its 2 tasks, 1 needs you, 1 stopped by a problem, at rest')
  turn(two.chatId, says([asks('Which one?', 'A', 'B')]), FINISHED)
  expect(now()).toBe('watches: Of its 2 tasks, 2 need you, at rest')
  pull(one.workspaceId, 11, 'merged')
  expect(now()).toBe('watches: Of its 2 tasks, 1 needs you, at rest')
  turn(two.chatId, FINISHED)
  expect(now()).toBe(merge)
  // However deep that is below it.
  const deep = task('Deep', { leadChatId: two.chatId })
  turn(deep.chatId, failed('invalid'))
  expect(now()).toBe('problem: Of its 2 tasks, 1 stopped by a problem')
  turn(deep.chatId, says([asks('Which one?', 'A', 'B')]), FINISHED)
  expect(now()).toBe('watches: Of its 2 tasks, 1 needs you, at rest')
  turn(deep.chatId, FINISHED)
  expect(now()).toBe(merge)
})

test('while GitHub gives no answer a task that pushed something waits for that, for a day at most', () => {
  const world = setup()
  const { clock, did, github, pull } = world
  github.onGitHub = true
  const old = did('Old', FINISHED)
  pull(old.workspaceId, 11, 'merged')
  clock.now += HOUR
  github.silent = clock.now
  clock.now += HOUR
  const shop = did('Shop', FINISHED)
  // One that pushed nothing has nothing of which GitHub could say something.
  expect(line(world, shop.chatId)).toBe('done')
  github.pushed = true
  expect(line(world, shop.chatId)).toBe(
    'watches: GitHub gives no answer (What became of what it pushed is not known yet)',
  )
  // What ended long before that was asked about.
  expect(line(world, old.chatId)).toBe('done: #11 was merged')
  // What is known of an open one is said, with how old that is, and it is watched only while somebody looks.
  const open = did('Open', FINISHED)
  pull(open.workspaceId, 12, 'running')
  expect(line(world, open.chatId)).toMatch(/^watches: Checks run on #12 · as GitHub said at /)
  expect(world.stands(open.chatId).rests).toBeUndefined()
  clock.now += DAY + HOUR
  expect(line(world, shop.chatId)).toBe('done')
  expect(world.stands(open.chatId)).toMatchObject({ is: 'watches', what: 'Checks run on #12', rests: true })
  // Where it never answered, like without a sign-in, nobody waits for it.
  const never = setup()
  Object.assign(never.github, { onGitHub: true, pushed: true, silent: never.clock.now })
  expect(line(never, never.did('Shop', FINISHED).chatId)).toBe('done')
})

test('what it waits for in the background is named, with how many there are and since when', () => {
  const world = setup()
  const { clock, task, turn, store, stands } = world
  const { chatId } = task('Shop')
  const since = clock.now
  const job = (id: string, title: string) => ({ id, title, since })
  const ci = job('ci', 'Waits for the checks of main')
  const works = turn(chatId, { type: 'jobs', jobs: [ci], waiting: true })
  expect(stands(chatId)).toMatchObject({
    ...{ is: 'watches', waitsFor: 'command', what: 'A command still runs', detail: ci.title, at: clock.now },
  })
  expect(store.getChat(chatId).rests?.runs).toEqual([{ title: ci.title, since }])
  // Another one began beside it, and then the first one ended: the same number, and another name.
  const more = job('e2e', 'Runs the tests in a browser')
  store.append(works, { type: 'jobs', jobs: [ci, more], waiting: true })
  expect(line(world, chatId)).toBe(`watches: 2 commands still run (${ci.title}; ${more.title})`)
  store.append(works, { type: 'jobs', jobs: [more], waiting: true })
  store.append(works, { type: 'jobs', jobs: [job('x', 'Builds it')], waiting: true })
  expect(line(world, chatId)).toBe('watches: A command still runs (Builds it)')
  // Of many, the first few.
  const many = Array.from({ length: 9 }, (_, n) => job(`${n}`, `Part ${n + 1}`))
  store.append(works, { type: 'jobs', jobs: many, waiting: true })
  expect(line(world, chatId)).toBe('watches: 9 commands still run (Part 1; Part 2; Part 3; Part 4; Part 5)')
})

test('a main chat that cannot hear yet how its tasks went says why, and never for days that it hears of them soon', () => {
  const world = setup()
  const { store, accountId, clock, did, task, turn } = world
  const account = (more: object = {}) =>
    store.saveAccountInfo(accountId, {
      ...{ signedIn: true, email: null, plan: 'max', models: [{ id: 'opus', name: 'Opus' }], limits: [] },
      ...{ limitsAt: clock.now, ...more },
    } as never)
  account()
  const main = did('Shop', FINISHED)
  const part = task('Part', { leadChatId: main.chatId })
  const ended = turn(part.chatId, FINISHED)
  const about = { chatId: part.chatId, turnId: ended.id } as never
  store.addWake({ id: 'end', chatId: main.chatId, kind: 'task.finished', dueAt: clock.now, about })
  const to = '(It has to hear how its tasks went)'
  expect(line(world, main.chatId)).toBe('watches: Hears soon how its tasks went')
  // Only the user lets it hear of them then, so it waits for nothing that comes by itself.
  store.pauseAccount(accountId, { from: clock.now, until: null })
  expect(line(world, main.chatId)).toBe(`paused: You paused “Saya” ${to}`)
  store.pauseAccount(accountId, null)
  account({ signedIn: false })
  expect(line(world, main.chatId)).toBe(`needs: “Saya” is not signed in ${to}`)
  // These are over by themselves, at a time that Vecdo knows.
  account()
  store.pauseAccount(accountId, { from: clock.now, until: clock.now + 5 * HOUR })
  expect(world.stands(main.chatId)).toMatchObject({
    ...{ is: 'watches', waitsFor: 'limit', what: 'The pause of “Saya” ends', until: clock.now + 5 * HOUR },
  })
  store.pauseAccount(accountId, null)
  const resetsAt = clock.now + 3 * DAY
  account({ limits: [{ period: 'week', model: null, usedPercent: 100, resetsAt, minutes: 10_080 }] })
  expect(world.stands(main.chatId)).toMatchObject({
    ...{ is: 'watches', waitsFor: 'limit', what: 'The limit of “Saya” resets', until: resetsAt },
  })
  clock.now = resetsAt + MINUTE
  expect(line(world, main.chatId)).toBe('watches: Hears soon how its tasks went')
  store.setPause({ all: clock.now, pausing: {} })
  expect(line(world, main.chatId)).toBe(`paused: You paused everything, until you resume it ${to}`)
})
