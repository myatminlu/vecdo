import { expect, test } from 'vitest'
import { firstOfMoves, PullMoves } from '../src/pull-moves.ts'
import type { KnownPull } from '../src/store.ts'
import { DAY, FINISHED, HOUR, MINUTE, setup, type World } from './states-setup.ts'

// Who brings an open pull request on (pull-moves.ts), for what GitHub said of it: only what goes on without anybody waits,
// and only for as long as that usually takes. How its task stands by that is in task-states.test.ts, and what the goals of
// Vecdo Bot say of it in goal-stands.test.ts.

const movesOf = ({ store, knownPulls, clock }: World, pull: KnownPull) =>
  new PullMoves(store, knownPulls(), clock.now).of(pull)
/** The same in one line: who, what, and why. */
const line = (world: World, pull: KnownPull): string => {
  const { is, what, detail, waitsFor, rests } = movesOf(world, pull)
  return `${is}${is === 'waits' ? ` for ${waitsFor}` : ''}: ${what}${detail ? ` (${detail})` : ''}${rests ? ', at rest' : ''}`
}

test('only what goes on without anybody waits, and all else says what somebody has to do', () => {
  const world = setup()
  const { did, pull, clock } = world
  const { workspaceId } = did('Shop', FINISHED)
  const now = (state: KnownPull['state'], more: Partial<KnownPull> = {}, later = 0) => {
    const made = pull(workspaceId, 12, state, more)
    clock.now += later
    return line(world, made)
  }
  // The pull request of a repository that has no checks at all, and a draft whose agent had ended days ago: both were
  // watched by nobody, and stood under "Watching".
  expect(now('none', {}, 11 * MINUTE)).toBe('theirs: Merge #12 (Nothing checks it)')
  expect(now('green', { draft: true }, 5 * DAY)).toBe('theirs: #12 is a draft (Nobody goes on with it)')
  expect(now('green')).toBe('theirs: Merge #12 (Its checks passed)')
  expect(now('none', { notRun: true })).toBe('theirs: Merge #12 (GitHub could not run its checks)')
  expect(now('red')).toBe('problem: Checks failed on #12')
  expect(now('green', { conflicts: true })).toBe('problem: #12 has conflicts')
  // A new commit, of which GitHub may not show the checks yet.
  expect(now('none', {}, 9 * MINUTE)).toBe('waits for github: Checks may still begin on #12')
  expect(now('running', { draft: true })).toBe('waits for checks: Checks run on #12')
  expect(now('green', { beside: 'backend' })).toBe('theirs: Merge backend#12 (Its checks passed)')
})

test('what should come by itself does so only for as long as it usually takes', () => {
  const world = setup()
  const { did, pull, clock } = world
  const { workspaceId } = did('Shop', FINISHED)
  const after = (ms: number, state: KnownPull['state'], more: Partial<KnownPull> = {}) => {
    const made = pull(workspaceId, 12, state, more)
    clock.now += ms
    return line(world, { ...made, at: clock.now })
  }
  expect(after(5 * HOUR, 'running')).toBe('waits for checks: Checks run on #12')
  expect(after(6 * HOUR, 'running')).toBe('problem: The checks of #12 do not end')
  // While the computer slept nobody asked GitHub, so that says nothing of them.
  const slept = pull(workspaceId, 12, 'running')
  clock.now += 9 * HOUR
  expect(line(world, slept)).toBe('waits for checks: Checks run on #12')

  expect(after(HOUR, 'green', { mergesItself: true })).toBe('waits for github: GitHub merges #12 by itself')
  expect(after(4 * DAY, 'green', { mergesItself: true })).toBe('theirs: #12 was to merge itself, and did not')
  expect(after(HOUR, 'green', { review: 'asked' })).toBe('waits for pull: #12 waits for its review')
  expect(after(4 * DAY, 'green', { review: 'asked' })).toBe('theirs: Nobody has reviewed #12 yet')
  // These come from nobody, however long it waits.
  expect(after(0, 'green', { review: 'missing' })).toBe('theirs: #12 needs a review, and nobody was asked for one')
  expect(after(0, 'green', { review: 'changes' })).toBe('theirs: A review of #12 wants changes')
})

test('one that goes into the branch of another one goes in after it, and rests where that waits for somebody', () => {
  const world = setup()
  const { did, pull, clock } = world
  const [one, two, three] = [did('One', FINISHED), did('Two', FINISHED), did('Three', FINISHED)]
  const first = pull(one.workspaceId, 11, 'running', { branch: 'vecdo/one' })
  const second = pull(two.workspaceId, 12, 'green', { branch: 'vecdo/two', base: 'vecdo/one' })
  const third = pull(three.workspaceId, 13, 'green', { branch: 'vecdo/three', base: 'vecdo/two' })
  expect(line(world, second)).toBe('waits for pull: #12 goes in after #11')
  expect(line(world, third)).toBe('waits for pull: #13 goes in after #12')
  expect(movesOf(world, third).after?.number).toBe(12)
  // Once only somebody can bring the first one on, nothing goes on in the others either.
  Object.assign(first, { state: 'green' })
  expect([first, second, third].map((pull) => line(world, pull))).toEqual([
    'theirs: Merge #11 (Its checks passed)',
    'waits for pull: #12 goes in after #11, at rest',
    'waits for pull: #13 goes in after #12, at rest',
  ])
  // Two that go into each other wait for nobody.
  Object.assign(first, { base: 'vecdo/two' })
  expect(line(world, first)).toBe('waits for pull: #11 goes in after #12, at rest')
  Object.assign(first, { base: 'main', state: 'merged', since: clock.now })
  // GitHub has it go elsewhere by itself, mostly at once. What goes in there after that nobody gets.
  const words = '#12 still goes into the branch of #11, which was merged'
  expect(line(world, second)).toBe(`waits for github: ${words}`)
  clock.now += HOUR
  expect(line(world, second)).toBe(`problem: ${words}`)
  // Into a branch that stays others go whatever becomes of its own pull request.
  Object.assign(second, { base: 'develop' })
  Object.assign(first, { branch: 'develop' })
  expect(line(world, second)).toBe('theirs: Merge #12 (Its checks passed)')
})

test('what a main chat split off waits for it only while that is at work, and goes in before its own', () => {
  const world = setup()
  const { store, task, turn, pull, clock } = world
  const main = task('Main')
  const [part, beside] = [task('Part', { leadChatId: main.chatId }), task('Beside', { leadChatId: main.chatId })]
  turn(part.chatId, FINISHED)
  const branch = `vecdo/${main.workspaceId}`
  const its = pull(part.workspaceId, 12, 'green', { branch: 'vecdo/part', base: branch })
  const isForMain = 'waits for main: #12 is for its main chat, which is still at work'
  const works = turn(main.chatId)
  expect(line(world, its)).toBe(isForMain)
  store.append(works, FINISHED)
  // Another task of it still works, of which it hears when that ends. And then it has its turn.
  const other = turn(beside.chatId)
  expect(line(world, its)).toBe(isForMain)
  store.append(other, FINISHED)
  expect(line(world, its)).toBe('theirs: Merge #12 (Its checks passed)')
  const about = { chatId: beside.chatId, turnId: other.id }
  store.addWake({ id: 'end', chatId: main.chatId, kind: 'task.finished', about, dueAt: 0 } as never)
  expect(line(world, its)).toBe(isForMain)
  store.changeWakes(['end'], { status: 'sent', turnId: works.id, endedAt: clock.now })
  // One that the user stopped takes nothing in any more, whatever still works below it.
  turn(beside.chatId)
  store.setEnough(main.chatId, { is: 'stands', how: 'stop', at: clock.now, left: [], followUps: [] })
  expect(line(world, its)).toBe('theirs: Merge #12 (Its checks passed)')

  // Its own pull request waits for that of its task, and never both for each other.
  const own = pull(main.workspaceId, 10, 'green', { branch, draft: true })
  expect(line(world, its)).toBe('theirs: Merge #12 into #10 (Its checks passed)')
  expect(line(world, own)).toBe('waits for pull: #12 goes into #10 first, at rest')
  Object.assign(its, { state: 'running' })
  expect(line(world, own)).toBe('waits for pull: #12 goes into #10 first')
  Object.assign(its, { state: 'merged' })
  expect(line(world, own)).toBe('theirs: #10 is a draft (Nobody goes on with it)')
  // What goes elsewhere, like straight into the main branch, is not for its main chat.
  const elsewhere = pull(part.workspaceId, 14, 'green', { branch: 'vecdo/more' })
  turn(main.chatId)
  expect(line(world, elsewhere)).toBe('theirs: Merge #14 (Its checks passed)')
})

test('of several open ones what is wrong counts first, and then what somebody has to do', () => {
  const world = setup()
  const { did, pull } = world
  const { workspaceId } = did('Shop', FINISHED)
  const all = [
    pull(workspaceId, 11, 'running'),
    pull(workspaceId, 12, 'green'),
    pull(workspaceId, 13, 'green', { conflicts: true }),
  ]
  const first = (some: KnownPull[]) =>
    firstOfMoves(some.map((pull) => ({ pull, moves: movesOf(world, pull) })))?.pull.number
  expect([first(all), first(all.slice(0, 2)), first(all.slice(0, 1)), first([])]).toEqual([13, 12, 11, undefined])
})
