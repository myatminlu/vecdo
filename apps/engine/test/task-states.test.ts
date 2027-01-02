import { randomUUID } from 'node:crypto'
import { type Chat, stateLine, type TaskState, type TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { dropLeft, forgetLog, leftToThem, noteAsks, openAsks } from '../src/asks.ts'
import { endedAs } from '../src/while-away.ts'
import { shop as shopWith } from './merges-setup.ts'
import { asks, check, DAY, FINISHED, failed, HOUR, MINUTE, says, setup, type World } from './states-setup.ts'
import { setup as engineWith, hands, PATIENTLY, settled, works } from './vecdo-bot-setup.ts'

// How each task stands, as the owner asked on 2026-12-30: "Done" only when nothing in it is open, by what the engine knows
// itself. The first tests are straight on a database; the last ones run an engine, as its clients see it.

const RUNNER = asks('Which runner?', 'Vitest', 'Jest', 'Neither')
const RESTS: TurnEvent = { type: 'jobs', jobs: [{ id: 'ci', title: 'CI', since: 1 }], waiting: true }
const reviewed = (ok: boolean, more: object = {}): TurnEvent[] => [
  { type: 'review.started', accountId: randomUUID(), model: 'opus', ...more },
  { type: 'review.finished', ok, findings: ok ? '' : '- It is wrong' },
]
/** A state in one line, as a list shows it. */
const short = ({ is, ...why }: TaskState, now?: number) => [is, stateLine(why, now)].filter(Boolean).join(': ')
const line = (world: World, chatId: string) => short(world.stands(chatId), world.clock.now)

test('a task that asks something at the end of its answer needs the user, with what it asks, and is not done', () => {
  const world = setup()
  const { did, stands, turn } = world
  const shop = did('Shop', says([RUNNER, 'Restart the Mac when you have time'], ['Write the docs']), FINISHED)
  expect(stands(shop.chatId)).toEqual({
    ...{ is: 'needs', waitsFor: 'answer', what: 'Asks you something', detail: 'Which runner?' },
    ...{ at: world.clock.now, asks: { count: 1, at: world.clock.now }, notes: 2 },
  })
  const two = did('Two', says([RUNNER, { text: 'Allow the dialog of macOS', waits: true }]), FINISHED)
  expect(line(world, two.chatId)).toBe('needs: Asks you 2 things')
  const hand = did('Hand', says([{ text: 'Sign in to the bank', waits: true }]), FINISHED)
  expect(stands(hand.chatId)).toMatchObject({
    ...{
      is: 'needs',
      waitsFor: 'you',
      what: 'Waits for something that only you can do',
      detail: 'Sign in to the bank',
    },
  })
  // The user answers: it works, and is done when nothing more is asked.
  const next = turn(shop.chatId)
  expect(line(world, shop.chatId)).toBe('works')
  world.store.append(next, FINISHED)
  expect(stands(shop.chatId)).toEqual({ is: 'done', what: null, detail: null, at: world.clock.now })
})

test('what an answer only mentions is a note of a task that is done', () => {
  const { did, stands } = setup()
  const shop = did(
    'Shop',
    says(['Restart the Mac when you have time'], ['You could also add a search', 'Docs']),
    FINISHED,
  )
  expect(stands(shop.chatId)).toMatchObject({ is: 'done', what: null, notes: 3 })
})

test('while everything is handed over, what Vecdo Bot left to the user still needs them, after it had its time', () => {
  const world = setup()
  const { store, clock, handOver, task, turn, stands, github } = world
  handOver()
  // The second screenshot: a main chat with tasks that are done, which asks for one of three.
  const main = task('Main')
  for (const name of ['One', 'Two'])
    turn(task(name, { leadChatId: main.chatId }).chatId, { type: 'text.delta', text: 'Built.' }, FINISHED)
  const asked = turn(main.chatId, says([RUNNER]), FINISHED)
  store.addWake({
    id: 'left',
    chatId: world.bot.chatId,
    kind: 'task.left',
    about: { turnId: asked.id },
    dueAt: 0,
  } as never)
  expect(stands(main.chatId)).toMatchObject({
    ...{ is: 'watches', waitsFor: 'bot', what: 'Vecdo Bot looks at it first', detail: 'Which runner?' },
  })
  // It looked, and answered nothing. And where it never looks, half an hour is enough.
  store.changeWakes(['left'], { status: 'sent', turnId: 'gone', endedAt: clock.now })
  expect(stands(main.chatId)).toMatchObject({ is: 'needs', what: 'Asks you something', detail: 'Which runner?' })
  store.changeWakes(['left'], { status: 'waiting', turnId: null, endedAt: null })
  clock.now += 31 * MINUTE
  expect(stands(main.chatId)).toMatchObject({ is: 'needs' })
  // Nor does a bot look that was stopped.
  clock.now -= 31 * MINUTE
  store.changeBot({ stopped: { at: clock.now, by: 'user', chatIds: [] } })
  expect(stands(main.chatId)).toMatchObject({ is: 'needs' })
  expect(github.list).toEqual([])
})

test('what a task asked before it went on by itself is said in the same words, without its choices', () => {
  const { store, clock, chat, handOver, did, turn, stands } = setup()
  handOver()
  const shop = did('Shop', says([RUNNER, asks('Which name (a short one)?')]), FINISHED)
  const was = stands(shop.chatId)
  expect(was).toMatchObject({ is: 'needs', what: 'Asks you 2 things', detail: 'Which runner?' })
  const open = openAsks(store, chat(shop.chatId))
  if (!open) throw new Error('It asks nothing')
  // Like a main chat that hears how its tasks went: that closes the questions in the chat, and they stay the user's.
  noteAsks(store, shop.chatId, { asks: open.asks, answered: new Set() }, clock.now)
  turn(shop.chatId, { type: 'text.delta', text: 'My task is done.' }, FINISHED)
  expect(stands(shop.chatId)).toMatchObject({ is: 'needs', what: was.what, detail: was.detail })
  // Only its choices go, not all that stands in brackets.
  noteAsks(store, shop.chatId, { asks: open.asks, answered: new Set([1]) }, clock.now)
  expect(stands(shop.chatId)).toMatchObject({ what: 'Asks you something', detail: 'Which name (a short one)?' })
})

test('what nobody answered for weeks needs the user still, and stands on the list of Vecdo Bot as long', () => {
  const { store, clock, chat, handOver, did, stands } = setup()
  handOver()
  const shop = did('Shop', says([RUNNER]), FINISHED)
  clock.now += 40 * DAY
  expect(stands(shop.chatId)).toMatchObject({ is: 'needs', detail: 'Which runner?' })
  const listed = leftToThem(store, [chat(shop.chatId)], () => ({ name: 'Shop', project: 'shop' }), clock.now)
  expect(listed.map(({ name, asks: open }) => [name, open.map(({ text }) => text)])).toEqual([
    ['Shop', ['Which runner?']],
  ])
})

test('what the messages of Vecdo Bot left to the user needs them for as long, until they write there or put it away', () => {
  const { store, clock, chat, turn, did, stands } = setup()
  /** A message of the bot closed in the chat what its task asked, and left that to the user. */
  const left = (name: string) => {
    const { chatId } = did(name, says([RUNNER]), FINISHED)
    noteAsks(store, chatId, { asks: openAsks(store, chat(chatId))?.asks ?? [], answered: new Set() }, clock.now)
    turn(chatId, { type: 'text.delta', text: 'I went on with the rest.' }, FINISHED)
    return chatId
  }
  const [still, wrote, put] = [left('Still'), left('Wrote'), left('Put away')]
  const how = () => [still, wrote, put].map((chatId) => stands(chatId).is)
  expect(how()).toEqual(['needs', 'needs', 'needs'])
  clock.now += DAY
  expect(dropLeft(store, chat(put), clock.now, clock.now)).toBe(true)
  turn(wrote, { type: 'text.delta', text: 'Vitest it is.' }, FINISHED)
  expect(how()).toEqual(['needs', 'done', 'done'])
  clock.now += 20 * DAY
  expect(how()).toEqual(['needs', 'done', 'done'])
  // The log of the bot keeps its last word about each chat, also when it forgets the rest.
  clock.now += 100 * DAY
  forgetLog(store, clock.now - 90 * DAY)
  expect(how()).toEqual(['needs', 'done', 'done'])
  turn(still, FINISHED)
  expect(how()).toEqual(['done', 'done', 'done'])
})

test('what the user put away stays so for months, also when something else was left to them or put away after it', () => {
  const { store, clock, chat, turn, did, stands } = setup()
  /** They put away what a task asks, and after a message of the bot it asks the same once more, and something else. */
  const asksMore = (name: string) => {
    const { chatId } = did(name, says([RUNNER]), FINISHED)
    expect(dropLeft(store, chat(chatId), clock.now, clock.now)).toBe(true)
    turn(chatId, says([RUNNER, asks('Which name?')]), FINISHED)
    return chatId
  }
  const both = asksMore('Both put away')
  expect(dropLeft(store, chat(both), clock.now, clock.now)).toBe(true)
  const one = asksMore('One left')
  noteAsks(store, one, { asks: openAsks(store, chat(one))?.asks ?? [], answered: new Set() }, clock.now)
  const isSo = () => {
    expect(stands(both).is).toBe('done')
    expect(stands(one)).toMatchObject({ is: 'needs', detail: 'Which name?', asks: { count: 1 } })
  }
  isSo()
  clock.now += 20 * DAY
  isSo()
  clock.now += 100 * DAY
  forgetLog(store, clock.now - 90 * DAY)
  isSo()
})

test('what the user put away waits for them no more, on every device, and the history of its task says so', () => {
  const world = setup()
  const { store, clock, did, stands, chat, notices } = world
  const shop = did('Shop', says([RUNNER, asks('Which name?')]), FINISHED)
  const { asks: open } = stands(shop.chatId)
  // They saw less than what stands there now.
  expect(dropLeft(store, chat(shop.chatId), (open?.at ?? 0) - 1, clock.now)).toBe(false)
  expect(stands(shop.chatId).is).toBe('needs')
  expect(dropLeft(store, chat(shop.chatId), open?.at ?? 0, clock.now)).toBe(true)
  expect(stands(shop.chatId)).toMatchObject({ is: 'done', what: null })
  expect(notices(shop.chatId)).toEqual([
    'You put away these, so they do not wait for you any more:\n“Which runner? (Vitest · Jest · Neither)”\n“Which name?”',
  ])
  // Also when nobody remembers the log of the bot any more.
  clock.now += 60 * DAY
  expect(stands(shop.chatId).is).toBe('done')
})

test('an open pull request is never done: it goes on by itself, or says what somebody has to do with it', () => {
  const world = setup()
  const { clock, did, pull, stands } = world
  const { chatId, workspaceId } = did('Shop', FINISHED)
  clock.now += MINUTE
  pull(workspaceId, 12, 'running')
  expect(stands(chatId)).toEqual({
    ...{ is: 'watches', waitsFor: 'checks', what: 'Checks run on #12', detail: null, at: clock.now },
  })
  // Nothing in the world moves a green one but somebody who merges it.
  pull(workspaceId, 12, 'green')
  expect(stands(chatId)).toEqual({
    ...{ is: 'needs', waitsFor: 'pull', what: 'Merge #12', detail: 'Its checks passed', at: clock.now },
  })
  pull(workspaceId, 12, 'green', { draft: true })
  expect(line(world, chatId)).toBe('needs: #12 is a draft')
  pull(workspaceId, 12, 'none')
  expect(line(world, chatId)).toBe('watches: Checks may still begin on #12')
  clock.now += 10 * MINUTE
  expect(stands(chatId)).toMatchObject({ is: 'needs', what: 'Merge #12', detail: 'Nothing checks it' })
  pull(workspaceId, 12, 'red')
  expect(line(world, chatId)).toBe('problem: Checks failed on #12')
  pull(workspaceId, 12, 'green', { conflicts: true })
  expect(line(world, chatId)).toBe('problem: #12 has conflicts')
  clock.now += MINUTE
  pull(workspaceId, 12, 'merged')
  expect(stands(chatId)).toEqual({ is: 'done', what: '#12 was merged', detail: null, at: clock.now })
  pull(workspaceId, 12, 'closed')
  expect(line(world, chatId)).toBe('done: #12 was closed without being merged')
})

test('what GitHub said long ago, or before it stopped to answer, is told with when it said so', () => {
  const world = setup()
  const { clock, did, pull, github, stands } = world
  const { chatId, workspaceId } = did('Shop', FINISHED)
  pull(workspaceId, 12, 'running')
  const said = clock.now
  clock.now += 10 * MINUTE
  expect(stands(chatId).asOf).toBeUndefined()
  github.silent = clock.now
  expect(stands(chatId)).toMatchObject({ is: 'watches', what: 'Checks run on #12', asOf: said })
  expect(line(world, chatId)).toBe('watches: Checks run on #12 · as GitHub said at 8:01 am')
  github.silent = null
  clock.now += HOUR
  expect(stands(chatId).asOf).toBe(said)
})

test('right after a turn GitHub is asked first, and never where the project is not there', () => {
  const world = setup()
  const { clock, did, github, stands } = world
  github.onGitHub = true
  const { chatId, workspaceId } = did('Shop', FINISHED)
  expect(stands(chatId)).toMatchObject({ is: 'watches', waitsFor: 'github' })
  // It said that there is none. Or it takes too long, or gives no answer: then what is known counts.
  github.asked.set(workspaceId, clock.now)
  expect(stands(chatId).is).toBe('done')
  github.asked.clear()
  github.silent = clock.now
  expect(stands(chatId).is).toBe('done')
  github.silent = null
  clock.now += 3 * MINUTE
  expect(stands(chatId).is).toBe('done')
  clock.now -= 3 * MINUTE
  github.onGitHub = false
  expect(stands(chatId).is).toBe('done')
})

test('after a restart GitHub is asked at once about a turn that had just ended, and what is known counts until then', async () => {
  const { clock, did, github, states, chat, pull } = setup()
  github.onGitHub = true
  const old = did('Old', FINISHED)
  clock.now += 5 * MINUTE
  const shop = did('Shop', FINISHED)
  clock.now += 5_000
  // So also where nobody knows yet whether its project is on GitHub, which no restart remembers.
  const asked: string[] = []
  const made = states({
    pulls: {
      ...{ known: () => ({ list: github.list, silent: null }), askedAt: () => null },
      of: (id) => github.list.filter(({ workspaceId }) => workspaceId === id),
      ...{ isOnGitHub: () => null, hasPushed: () => false, finds: async () => {} },
      lookAt: async (chatId) => void asked.push(chat(chatId).title),
    },
    delays: { soonMs: 0 },
  })
  const heard: string[] = []
  made.onChange(({ title, state }: Chat) => heard.push(`${title} ${state?.is}`))
  made.begin()
  expect([asked, heard]).toEqual([['Shop'], ['Old done', 'Shop done']])
  pull(shop.workspaceId, 12, 'running')
  await vi.waitFor(() => expect(heard.at(-1)).toBe('Shop watches'), PATIENTLY)
  // Of a turn that ends from now on it says that it asks.
  const next = did('Next', FINISHED)
  expect(made.of(chat(next.chatId))).toMatchObject({ is: 'watches', waitsFor: 'github' })
  expect(made.of(chat(old.chatId))).toMatchObject({ is: 'done' })
})

test('one that failed, was cut off or did not pass is never done, nor does it look like one that only waits', () => {
  const world = setup()
  const { store, clock, did, pull } = world
  const of = (name: string, ...events: TurnEvent[]) => did(name, ...events).chatId
  expect(line(world, of('Broke', failed('invalid', 'No such file')))).toBe('problem: Failed')
  expect(world.stands(of('Broke', failed('invalid', 'No such file'))).detail).toBe('No such file')
  expect(line(world, of('Checks', failed('checks')))).toBe('problem: Stopped, because its checks still fail')
  expect(line(world, of('Red', check('test', false), FINISHED))).toBe('problem: Its last checks did not pass')
  expect(line(world, of('Open', ...reviewed(false), ...reviewed(false, { fixes: true }), FINISHED))).toBe(
    'problem: Its review still finds problems',
  )
  // Nobody looked again at what its review found: that is told, and holds nothing up.
  expect(line(world, of('Found', ...reviewed(false), FINISHED))).toBe(
    'done: Nobody looked again at what its review found',
  )
  const cut = did('Cut')
  store.append(cut.turn, { type: 'turn.stopped', by: 'engine' })
  expect(line(world, cut.chatId)).toBe('problem: Cut off when Vecdo ended, and nobody went on with it')
  const stopped = did('Stopped')
  store.append(stopped.turn, { type: 'turn.stopped', by: 'user' })
  expect(line(world, stopped.chatId)).toBe('stopped')
  store.append(did('Agent').turn, { type: 'turn.stopped', by: 'user', byTask: true })
  // Somebody saw that its checks failed, and let it in.
  const merged = did('Merged', check('test', false), FINISHED)
  clock.now += MINUTE
  pull(merged.workspaceId, 12, 'merged')
  expect(line(world, merged.chatId)).toBe('done: #12 was merged')
  // What went in before its turn had ended hides nothing of what the end says.
  const early = did('Early', check('test', false), FINISHED)
  pull(early.workspaceId, 13, 'merged', { endedAt: clock.now - MINUTE / 2 })
  expect(line(world, early.chatId)).toBe('problem: Its last checks did not pass')
  // One in another repository of the task is told with the name of that.
  const beside = did('Beside', FINISHED)
  pull(beside.workspaceId, 7, 'red', { repo: 'me/backend', beside: 'backend' })
  expect(line(world, beside.chatId)).toBe('problem: Checks failed on backend#7')
  pull(beside.workspaceId, 7, 'merged', { repo: 'me/backend', beside: 'backend' })
  expect(line(world, beside.chatId)).toBe('done: backend#7 was merged')
})

test('a check that only lacked a service is told as one that nobody could run, never as one that failed', () => {
  const world = setup()
  const lacked = { ...check('test', false), needs: 'shop-db on port 5432, where nobody answers' } as TurnEvent
  const of = (name: string, ...events: TurnEvent[]) => line(world, world.did(name, ...events, FINISHED).chatId)
  expect(of('Lacked', lacked)).toBe('done: Its check test needs shop-db on port 5432, where nobody answers')
  // It hides nothing that failed beside it, and one that passed after it counts.
  expect(of('Beside', lacked, check('lint', false))).toBe('problem: Its last checks did not pass')
  expect(of('Again', lacked, check('test', true))).toBe('done')
})

test('one that asked something and then failed shows both', () => {
  const world = setup()
  const { store, chatId } = { ...world, ...world.did('Shop', says([RUNNER]), failed('invalid')) }
  expect(store.getChat(chatId).status).toBe('failed')
  expect(world.stands(chatId)).toMatchObject({
    is: 'needs',
    what: 'Failed, and asks you something',
    detail: 'Which runner?',
  })
})

test('at a limit it waits until that resets, and needs the user once the time is over or nothing goes on by itself', () => {
  const world = setup()
  const { store, clock, did, stands } = world
  const limited = did('Limit', failed('limit', 'You have hit your limit'))
  const until = clock.now + HOUR
  store.append(limited.turn, { type: 'turn.waits', accountId: limited.turn.accountId, until })
  expect(stands(limited.chatId)).toMatchObject({ is: 'watches', waitsFor: 'limit', until })
  expect(line(world, limited.chatId)).toBe('watches: Goes on at 9:01 am · At its limit')
  clock.now = until + 5 * MINUTE
  expect(stands(limited.chatId).is).toBe('watches')
  clock.now = until + 11 * MINUTE
  expect(stands(limited.chatId)).toMatchObject({ is: 'needs', waitsFor: 'you' })
  expect(line(world, limited.chatId)).toBe('needs: Still waits at a limit that should have reset')

  const stays = did('Stays', failed('limit', 'The budget is used up'))
  const text = 'Going on after a limit is turned off in Settings, so this chat waits for you.'
  store.append(stays.turn, { type: 'notice', text, needsYou: true, stays: true })
  expect(stands(stays.chatId)).toMatchObject({
    ...{ is: 'needs', what: 'Stopped at a limit, and does not go on by itself', detail: text },
  })
  // The user chose an account for it, like an API key: it goes on in a moment, or else it does not look like that for long.
  const chosen = did('Chosen', failed('limit', 'You have hit your limit'))
  const since = clock.now
  store.append(chosen.turn, {
    ...{ type: 'turn.waits', accountId: chosen.turn.accountId, until: since, waitsFor: 'soon' },
  })
  expect(stands(chosen.chatId)).toMatchObject({ is: 'watches', waitsFor: 'limit', until: since + MINUTE })
  expect(line(world, chosen.chatId)).toMatch(/^watches: Goes on at .* · With the account that was chosen for it$/)
  clock.now = since + 22 * MINUTE
  expect(line(world, chosen.chatId)).toBe('needs: Should have gone on by now with the account that was chosen for it')

  // Vecdo finds out yet when it resets.
  const finding = did('Finding', failed('limit'))
  expect(stands(finding.chatId, { goesOn: () => 'finding' })).toMatchObject({ is: 'watches', waitsFor: 'limit' })
})

test('a computer that just woke up gives what waited for a time a while to go on', () => {
  const { store, clock, did, states, chat } = setup()
  const limited = did('Limit', failed('limit'))
  store.append(limited.turn, { type: 'turn.waits', accountId: limited.turn.accountId, until: clock.now + HOUR })
  const made = states()
  made.begin()
  const now = () => made.withStates([chat(limited.chatId)])[0]?.state?.is
  made.tick()
  expect(now()).toBe('watches')
  // It slept for the night.
  clock.now += 9 * HOUR
  made.tick()
  expect(now()).toBe('watches')
  for (let n = 0; n < 11; n++) {
    clock.now += MINUTE
    made.tick()
  }
  expect(now()).toBe('needs')
})

test('an engine that began with a clock that was ahead tells what is late soon after that is put right', () => {
  const { store, clock, did, states, chat, github } = setup()
  const limited = did('Limit', failed('limit'))
  store.append(limited.turn, { type: 'turn.waits', accountId: limited.turn.accountId, until: clock.now + HOUR })
  const made = states()
  clock.now += 6 * HOUR
  made.begin()
  clock.now -= 6 * HOUR
  made.tick()
  const now = (chatId: string) => made.withStates([chat(chatId)])[0]?.state
  expect(now(limited.chatId)).toMatchObject({ is: 'watches', waitsFor: 'limit' })
  // What ends from now on is one of which GitHub is asked first.
  github.onGitHub = true
  const next = did('Next', FINISHED)
  made.tick()
  expect(now(next.chatId)).toMatchObject({ is: 'watches', waitsFor: 'github' })
  for (let n = 0; n < 71; n++) {
    clock.now += MINUTE
    made.tick()
  }
  expect(now(limited.chatId)?.is).toBe('needs')
})

test('nothing that stands still looks like working for long, nor like watching', () => {
  const world = setup()
  const { store, clock, task, stands, turn } = world
  const { chatId } = task('Shop')
  expect(stands(chatId)).toMatchObject({ is: 'new', what: null })
  const { id } = turn(chatId)
  expect(stands(chatId)).toMatchObject({ is: 'works', what: null })
  const still = clock.now
  const stops = { stands: (turnId: string) => (turnId === id ? still : null) }
  clock.now += HOUR
  expect(stands(chatId, stops)).toMatchObject({ is: 'works', what: 'Nothing moved in it for a while' })
  clock.now += 2 * HOUR
  // While this computer slept nothing could move: only from when it woke up it counts.
  const { is } = stands(chatId, stops)
  expect(is).toBe('works')
  store.setLined(chatId, { since: clock.now, before: 0, waitsFor: 'computer' })
  expect(line(world, chatId)).toBe('works: Goes on soon')
})

test('a command in the background is watched, until it asks something or says nothing any more', () => {
  const world = setup()
  const { clock, task, turn, stands, states, chat } = world
  const quiet = task('Quiet')
  turn(quiet.chatId, { type: 'text.delta', text: 'I wait for the CI.' }, RESTS)
  expect(stands(quiet.chatId)).toMatchObject({
    ...{ is: 'watches', waitsFor: 'command', what: 'A command still runs', at: clock.now },
  })
  const asking = task('Asking')
  turn(asking.chatId, says([{ text: 'Press Allow in macOS', waits: true }]), RESTS)
  expect(stands(asking.chatId)).toMatchObject({ is: 'needs', waitsFor: 'you', detail: 'Press Allow in macOS' })
  const still = clock.now
  const made = states({ stands: () => still })
  made.begin()
  for (let n = 0; n < 121; n++) {
    clock.now += MINUTE
    made.tick()
  }
  expect(made.of(chat(quiet.chatId))).toMatchObject({
    ...{ is: 'problem', what: 'Its command says nothing any more', at: still },
  })
})

test('what an agent looks at again later is watched, and is a problem when it could not', () => {
  const world = setup()
  const { store, clock, did, stands } = world
  const { chatId } = did('Shop', FINISHED)
  const dueAt = clock.now + HOUR
  const id = randomUUID()
  const plan = { id, chatId, title: 'Look at the deploy', prompt: 'Look', dueAt, onlyReads: true, turnId: randomUUID() }
  store.addFollowUp({ ...plan, status: 'waiting', reason: null, createdAt: clock.now })
  expect(stands(chatId)).toMatchObject({
    ...{ is: 'watches', waitsFor: 'time', what: 'Looks again later', detail: 'Look at the deploy' },
    until: dueAt,
  })
  expect(line(world, chatId)).toBe('watches: Looks again at 9:01 am')
  clock.now = dueAt + 11 * MINUTE
  expect(stands(chatId)).toMatchObject({ is: 'problem', what: 'Should have looked again by now' })
  store.changeFollowUp(id, { status: 'failed', reason: 'Its account is gone' })
  expect(stands(chatId)).toMatchObject({
    ...{ is: 'problem', what: 'Did not look again, as planned' },
    detail: 'Look at the deploy: Its account is gone',
  })
  // Why it waits counts for a while: a limit of a week resets by then.
  const reason = 'It waits for an account with something left.'
  store.changeFollowUp(id, { status: 'waiting', reason })
  clock.now = dueAt + 7 * DAY
  expect(stands(chatId)).toMatchObject({ is: 'watches', what: reason })
  clock.now = dueAt + 9 * DAY
  expect(stands(chatId)).toMatchObject({
    ...{ is: 'problem', what: 'Should have looked again by now' },
    detail: `Look at the deploy: ${reason}`,
  })
  store.setPause({ all: clock.now, pausing: {} })
  expect(stands(chatId)).toMatchObject({ is: 'paused', what: 'You paused everything, until you resume it' })
  store.setPause({ all: null, pausing: {} })
  store.changeFollowUp(id, { status: 'cancelled', reason: null })
  expect(stands(chatId).is).toBe('done')
})

test('a main chat is done only when each of its tasks is, and says what is open in them', () => {
  const world = setup()
  const { store, task, turn, stands, pull, clock } = world
  const main = task('Main')
  const [one, two] = [task('One', { leadChatId: main.chatId }), task('Two', { leadChatId: main.chatId })]
  turn(main.chatId, FINISHED)
  // Those that never began hold nothing up.
  expect(line(world, main.chatId)).toBe('done')
  turn(one.chatId)
  expect(stands(main.chatId)).toMatchObject({ is: 'watches', waitsFor: 'tasks', what: '1 of its 2 tasks goes on' })
  turn(two.chatId, FINISHED)
  pull(two.workspaceId, 12, 'running')
  expect(line(world, main.chatId)).toBe('watches: 2 of its 2 tasks go on')

  // A question in the middle of its work is answered in the main chat, which stands for it.
  const asked = { id: randomUUID(), category: 'question' as const, title: 'Which colour?', detail: null, options: [] }
  const { lastTurn } = store.getChat(one.chatId)
  if (!lastTurn) throw new Error('It did not begin')
  store.addDecision(lastTurn, { ...asked, multiple: false })
  expect(line(world, one.chatId)).toBe('needs: Waits for your answer')
  expect(stands(main.chatId)).toMatchObject({
    ...{ is: 'needs', waitsFor: 'answer', what: 'A question from one of its tasks', detail: 'Which colour?' },
  })
  store.answerDecision(asked.id, 'Blue')
  store.append(lastTurn, failed('invalid'))
  expect(line(world, main.chatId)).toBe('watches: 1 of its 2 tasks goes on, 1 stopped by a problem')
  pull(two.workspaceId, 12, 'merged')
  expect(line(world, main.chatId)).toBe('problem: Of its 2 tasks, 1 stopped by a problem')
  // That it is the trouble of its tasks, and not its own.
  expect(stands(main.chatId).waitsFor).toBe('tasks')
  // What it asks itself comes first. And one that is archived is not looked at any more.
  store.archiveWorkspace(one.workspaceId, clock.now)
  expect(line(world, main.chatId)).toBe('done')
  turn(main.chatId, says([RUNNER]), FINISHED)
  expect(line(world, main.chatId)).toBe('needs: Asks you something')
})

test('what a task asks its main chat reads first and passes on, and it stays passed on while that works again', () => {
  const world = setup()
  const { store, clock, task, turn, stands } = world
  const main = task('Main')
  turn(main.chatId, FINISHED)
  const part = task('Part', { leadChatId: main.chatId })
  const { id: turnId } = turn(part.chatId, says([RUNNER]), FINISHED)
  expect(stands(part.chatId)).toMatchObject({ is: 'needs', detail: 'Which runner?' })
  const about = { chatId: part.chatId, turnId }
  store.addWake({ id: 'end', chatId: main.chatId, kind: 'task.finished', about, dueAt: 0 } as never)
  const heard = turn(main.chatId)
  store.changeWakes(['end'], { status: 'sent', turnId: heard.id, endedAt: clock.now })
  expect(stands(part.chatId)).toMatchObject({
    ...{ is: 'watches', waitsFor: 'main', what: 'Its main chat looks at it first' },
  })
  store.append(heard, FINISHED)
  expect(stands(part.chatId)).toMatchObject({ is: 'done', notes: 1 })
  clock.now += DAY
  turn(main.chatId)
  expect(stands(part.chatId)).toMatchObject({ is: 'done', notes: 1 })
})

test('what a main chat passed on stays so after a month, and also when somebody else manages its tasks since', () => {
  const { store, clock, task, turn, stands } = setup()
  const main = task('Main')
  turn(main.chatId, FINISHED)
  const part = task('Part', { leadChatId: main.chatId })
  const { id: turnId } = turn(part.chatId, says([RUNNER]), FINISHED)
  const row = { chatId: main.chatId, kind: 'task.finished', dueAt: 0 }
  store.addWake({ ...row, id: 'end', about: { chatId: part.chatId, turnId } } as never)
  store.addWake({ ...row, id: 'before', about: { chatId: part.chatId, turnId: randomUUID() } } as never)
  const heard = turn(main.chatId, FINISHED)
  store.changeWakes(['end', 'before'], { status: 'sent', turnId: heard.id, endedAt: clock.now })
  clock.now += 40 * DAY
  store.forgetWakes(clock.now - 30 * DAY)
  expect(store.listWakes().map(({ id }) => id)).toEqual(['end'])
  expect(stands(part.chatId)).toMatchObject({ is: 'done', notes: 1 })
  store.archiveWorkspace(main.workspaceId, clock.now)
  expect(stands(part.chatId)).toMatchObject({ is: 'done', notes: 1 })
})

test('a question waits for the Decider only while that answers, and never while it only learns', () => {
  const { store, clock, accountId, did, stands } = setup()
  const shop = did('Shop', says([RUNNER]), FINISHED)
  const none = { topic: null, answer: null, confidence: null, reason: null, leftToUser: null, trace: null, items: null }
  const by = { council: null, merge: null, userAnswer: null, agreed: null, accountId, model: 'opus', decidedAt: null }
  const thinks = (mode: 'learn' | 'on') => {
    clock.now += 1
    const of = { id: randomUUID(), chatId: shop.chatId, turnId: shop.turn.id, kind: 'next', decisionId: null } as const
    store.addDeciderRun({ ...of, mode, status: 'thinking', ...none, ...by })
    return stands(shop.chatId)
  }
  expect(thinks('learn')).toMatchObject({ is: 'needs', detail: 'Which runner?' })
  expect(thinks('on')).toMatchObject({ is: 'watches', waitsFor: 'decider' })
})

test('tasks that belong to each other in a circle wait for nobody', () => {
  const world = setup()
  const { store, task, turn } = world
  const one = task('One')
  const two = task('Two', { leadChatId: one.chatId })
  store.setLead(one.workspaceId, two.chatId)
  turn(one.chatId, FINISHED)
  turn(two.chatId, FINISHED)
  expect([line(world, one.chatId), line(world, two.chatId)]).toEqual(['done', 'done'])
})

test('what is paused says by whom, and "Pause all" holds what would go on by itself', () => {
  const world = setup()
  const { store, clock, did } = world
  const mine = did('Mine')
  store.pauseTurn(mine.turn, 'user', false)
  expect(line(world, mine.chatId)).toBe('paused: Paused by you, until you resume it')
  const flood = did('Flood')
  store.pauseTurn(flood.turn, 'user', false, 'It wanted too much that is yours.')
  expect(world.stands(flood.chatId)).toMatchObject({
    ...{ is: 'needs', waitsFor: 'you', what: 'Paused by Vecdo, until you let it go on' },
    detail: 'It wanted too much that is yours.',
  })
  const limited = did('Limit', failed('limit'))
  store.append(limited.turn, { type: 'turn.waits', accountId: limited.turn.accountId, until: clock.now + HOUR })
  store.setPause({ all: clock.now, pausing: {} })
  expect(line(world, limited.chatId)).toBe('paused: You paused everything, until you resume it')
  // However long they hold it, it does not look as if it had failed to go on, also not where an account was chosen for it.
  const chosen = did('Chosen', failed('limit'))
  store.append(chosen.turn, {
    ...{ type: 'turn.waits', accountId: chosen.turn.accountId, until: clock.now, waitsFor: 'soon' },
  })
  clock.now += 2 * HOUR
  for (const { chatId } of [chosen, limited])
    expect(line(world, chatId)).toBe('paused: You paused everything, until you resume it')
  const { lastTurn } = store.getChat(chosen.chatId)
  const events = store.endsOf([chosen.turn.id]).get(chosen.turn.id) ?? []
  const told = (isHeld: boolean) => lastTurn && endedAs(lastTurn, events, clock.now, clock.now, isHeld)?.what
  expect(told(true)).toBe('Goes on with the account that was chosen for it')
  expect(told(false)).toBe('Should have gone on by now with the account that was chosen for it')
  // Once they let it, it is late like any other.
  store.setPause({ all: null, pausing: {} })
  for (const { chatId } of [limited, chosen]) expect(world.stands(chatId).is).toBe('needs')
})

test('clients hear a task again only when it stands otherwise, and never of an archived one or of the chat of the bot', () => {
  const { store, clock, did, states, chat, pull, bot } = setup()
  const shop = did('Shop', FINISHED)
  const old = did('Old', says([RUNNER]), FINISHED)
  store.archiveWorkspace(old.workspaceId, clock.now)
  const made = states()
  const heard: string[] = []
  made.begin()
  made.onChange(({ title, state }: Chat) => heard.push(`${title} ${state?.is}`))
  made.look()
  expect(heard).toEqual([])
  expect([old.chatId, bot.chatId].map((id) => made.withState(chat(id)).state)).toEqual([undefined, undefined])
  pull(shop.workspaceId, 12, 'running')
  made.look()
  made.look()
  pull(shop.workspaceId, 12, 'merged')
  made.look()
  expect(heard).toEqual(['Shop watches', 'Shop done'])
  // What a client asks for itself is no news for it, and the others are told what it says.
  expect(made.withStates([chat(shop.chatId)])[0]?.state).toMatchObject({ is: 'done', what: '#12 was merged' })
})

test('who asks how a task stands hears how it is now, also in the moment after something changed', () => {
  const { store, did, task, turn, states, chat, clock } = setup()
  const asked = did('Asks the bot')
  const blank = { answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: 0 }
  const question = { id: randomUUID(), category: 'question' as const, title: 'Which size?', detail: null, options: [] }
  const looks = { ...blank, did: 'looks' as const }
  store.addDecision(asked.turn, { ...question, multiple: false, bot: looks })
  const main = task('Main')
  const below = task('Below', { leadChatId: main.chatId })
  turn(main.chatId, FINISHED)
  turn(below.chatId, says([RUNNER]), FINISHED)
  // Its look at what changed comes only later, as on a computer that is busy.
  const made = states({ delays: { tickMs: HOUR, soonMs: HOUR } })
  made.begin()
  expect(made.of(chat(asked.chatId))).toMatchObject({ is: 'works', waitsFor: 'bot' })
  expect(made.openIn(main.workspaceId)).toBe('of its 1 task, 1 needs you')
  const heard: string[] = []
  made.onChange(({ title, state }: Chat) => heard.push(`${title} ${state?.is}`))
  store.setBotAnswer(question.id, { ...looks, did: 'left', left: 'Vecdo Bot left it to you.' })
  expect(made.of(chat(asked.chatId))).toMatchObject({ is: 'needs', waitsFor: 'answer', detail: 'Which size?' })
  store.archiveWorkspace(below.workspaceId, clock.now)
  expect(made.openIn(main.workspaceId)).toBeNull()
  // It looked once for each of the two, and those who watch hear what is otherwise.
  expect(heard).toEqual(['Asks the bot needs', 'Main done'])
})

test('a client gets the pull requests of a task with how each is, also when the task was put away', () => {
  const { store, clock, did, states, chat, pull, github } = setup()
  const shop = did('Shop', FINISHED)
  const none = did('None', FINISHED)
  const made = states()
  const heard: string[] = []
  made.begin()
  made.onChange(({ title, state, pulls }: Chat) => {
    heard.push(`${title} ${state?.is} ${pulls?.map(({ number, is }) => `#${number} ${is}`)}`)
  })
  const at = clock.now
  pull(shop.workspaceId, 12, 'green', { title: 'Search' })
  made.look()
  const it = { number: 12, url: 'https://github.com/me/shop/pull/12', title: 'Search' }
  expect(made.withState(chat(shop.chatId)).pulls).toEqual([{ ...it, is: 'green', at }])
  expect(made.withStates([chat(shop.chatId), chat(none.chatId)]).map(({ pulls }) => pulls?.length)).toEqual([
    1,
    undefined,
  ])
  // Its agent pushed once more, so the checks run again.
  pull(shop.workspaceId, 12, 'running')
  made.look()
  // Another look of GitHub that finds the same is no news.
  clock.now += MINUTE
  const [known] = github.list
  if (known) known.at = clock.now
  made.look()
  expect(heard).toEqual(['Shop needs #12 green', 'Shop watches #12 running'])
  // Without an answer of GitHub it is told how old that is, until it is merged: that does not change any more.
  github.silent = clock.now
  expect(made.withState(chat(shop.chatId)).pulls?.[0]).toMatchObject({ is: 'running', asOf: clock.now })
  pull(shop.workspaceId, 12, 'merged')
  store.archiveWorkspace(shop.workspaceId, clock.now)
  clock.now += DAY
  const { state, pulls } = made.withState(chat(shop.chatId))
  expect([state, pulls]).toEqual([undefined, [{ ...it, title: 'It', is: 'merged', at: clock.now - DAY }]])
})

test('the first screenshot: "Merge #12?" needs the user while all is handed over, and is done once GitHub merged it', async () => {
  const world = await shopWith({ delays: { pullsMs: 40 } })
  const { client, own, plan, has, github, startOwn, eventsOf, chats, decisions } = world
  const ask = 'Merge PR #12 (Shop) into main? CI is green.'
  plan.tasks.set('Ship', async function* () {
    yield says([asks(ask, 'Merge', 'Not yet')]) as never
    yield { type: 'turn.finished' }
  })
  await startOwn(own.id, 'Ship it')
  await has('Shop', 'finished')
  const now = async () => (await chats()).find(({ id }) => id === own.id)?.state
  await vi.waitFor(async () => {
    expect(await now()).toMatchObject({ is: 'needs', what: 'Asks you something', detail: ask })
  }, PATIENTLY)
  // It is quiet: nothing waits with a decision, and nobody is called.
  expect(await decisions()).toEqual([])
  const isOpen = async () => {
    const { tasks } = await client().request('storage.finished', {})
    return tasks.find(({ workspaceId }) => workspaceId === own.workspaceId)?.open
  }
  // Nor is it one of the finished tasks that can be cleaned up.
  expect(await isOpen()).toBe('asks you something')

  // Another client hears it by itself, without that anybody writes there or presses something.
  const heard: (string | undefined)[] = []
  await client().watchEngine((change) => {
    if (change.kind === 'chat' && change.chat.id === own.id) heard.push(change.chat.state?.is)
  })
  github({ pr: { state: 'MERGED', mergedAt: new Date(Date.now()).toISOString() } })
  await vi.waitFor(async () => expect(await now()).toMatchObject({ is: 'done', what: '#12 was merged' }), PATIENTLY)
  await vi.waitFor(() => expect(heard.at(-1)).toBe('done'), PATIENTLY)
  const said = (await eventsOf(own.id)).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(said.at(-1)).toMatch(/^#12 was merged at .*, so this does not wait for you any more: “Merge PR #12/)
  expect(await isOpen()).toBeUndefined()
})

test('once a clock that was ahead is put right, GitHub is asked at once and not only after all of these hours', async () => {
  const world = await shopWith({ delays: { pullsMs: 40 } })
  const { own, github, chats, clock, restart, does } = world
  await does('It is built.')
  clock.ahead += 6 * HOUR
  await restart()
  await settled()
  const pull = async () => (await chats()).find(({ id }) => id === own.id)?.pulls?.[0]?.is
  expect(await pull()).toBe('none')
  clock.ahead -= 6 * HOUR
  github({ pr: { state: 'MERGED', mergedAt: new Date(Date.now()).toISOString() } })
  await vi.waitFor(async () => expect(await pull()).toBe('merged'), PATIENTLY)
})

test('the second screenshot: a main chat that asks for one of three needs the user, also after a restart and taken back', async () => {
  const world = await engineWith({ answers: true })
  const { plan, task, has, chatNamed, restart, get } = world
  await hands(world).handEverything(true)
  plan.tasks.set('Plan', async function* () {
    yield says([RUNNER]) as never
    yield { type: 'turn.finished' }
  })
  const main = await task('Main', 'Plan it')
  await has('Main', 'finished')
  await task('Part', 'Hello', { leadChatId: main.id })
  await has('Part', 'finished')
  const needs = () =>
    vi.waitFor(async () => {
      const { is, detail } = (await chatNamed('Main'))?.state ?? {}
      expect([is, detail]).toEqual(['needs', expect.stringContaining('Which runner?')])
      expect((await chatNamed('Part'))?.state).toMatchObject({ is: 'done' })
      // The board of Vecdo Bot goes by the same.
      const { waiting, finished } = (await get()).board
      expect([waiting, finished].map((tasks) => tasks.map(({ name }) => name))).toEqual([['Main'], ['Part']])
    }, PATIENTLY)
  await needs()
  await restart()
  await needs()
  await hands(world).handEverything(false)
  await needs()
})

test('a task that works says so at once, with the event that began it', async () => {
  const { client, plan, task, has, chatNamed } = await engineWith({ on: false })
  plan.tasks.set('Work', works)
  const heard: string[] = []
  await client().watchEngine((change) => {
    if (change.kind === 'chat') heard.push(`${change.chat.status} ${change.chat.state?.is}`)
  })
  await task('Shop', 'Work')
  const { lastTurn, state } = await has('Shop', 'running')
  expect(state).toMatchObject({ is: 'works' })
  await client().request('turn.stop', { id: lastTurn.id })
  await vi.waitFor(async () => expect((await chatNamed('Shop'))?.state).toMatchObject({ is: 'stopped' }), PATIENTLY)
  // No client ever hears of a chat without its state, nor of one that says something else than its status.
  expect([...new Set(heard)]).toEqual(['new new', 'running works', 'stopped stopped'])
})
