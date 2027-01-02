import {
  type Chat,
  type DoneAsk,
  doneWithAll,
  doneWithLess,
  MARK_DONE,
  MOST_DONE,
  type TaskIs,
  type TaskState,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { askingOf, canMark, isMarked, toldOf } from '../src/renderer/done/plan.ts'
import {
  answersMean,
  answersOf,
  belowWords,
  dialogTitle,
  doneWords,
  endsWords,
  undoneWords,
} from '../src/renderer/done/words.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { NOW, pull, task } from './board-tasks.ts'
import { stands } from './states.ts'

// "Done", which the user says of a task themselves: where the button is, what is asked of the engine after each answer in
// the dialog, and what they read before and after. That nothing starts by it is the engine's (apps/engine/test/done.test.ts),
// how a press goes is in done.test.ts, and where it stands in a chat in done-in-chat.test.ts.

const one = (title: string, state: TaskState, more: Partial<Chat> = {}): Task =>
  task(title, state, { lastTurn: { id: `t-${title}`, status: 'finished' } as Chat['lastTurn'], ...more })
const ask = (title: string, more: Partial<DoneAsk> = {}): DoneAsk => ({
  ...{ id: `c-${title}`, ends: ['Its checks'], turnId: `t-${title}` },
  ...more,
})

test('it is there wherever it does something, and nowhere else', () => {
  const can = (is: TaskIs, state: Partial<TaskState> = {}, more: Partial<Chat> = {}) =>
    canMark(one('A', stands(is, state), more))
  for (const is of ['works', 'needs', 'watches', 'problem', 'paused', 'stopped'] as const)
    expect(can(is), is).toBe(true)
  // One that is done has something to put away only where something is left.
  expect([can('done'), can('done', { notes: 2 }), can('new')]).toEqual([false, true, false])
  expect(canMark(task('New', stands('needs')))).toBe(false)
  const old = one('Old', stands('needs'))
  expect(canMark({ ...old, workspace: { ...old.workspace, archivedAt: NOW } })).toBe(false)
  // They said so already, also of a main chat of which a task needs them: that one has a button of its own.
  const enough = { at: NOW, left: [] }
  for (const is of ['done', 'watches', 'needs', 'problem'] as const) expect(can(is, {}, { enough }), is).toBe(false)
  // Until it asks them whether it goes on.
  expect(can('needs', {}, { enough, goOn: { why: 'The checks failed', at: NOW } })).toBe(true)
  // What only rests is not over.
  expect([isMarked({ enough }), isMarked({ enough: { ...enough, now: true } }), isMarked({})]).toEqual([
    true,
    false,
    false,
  ])
  expect(can('paused', {}, { enough: { ...enough, now: true } })).toBe(true)
})

test('they say yes only to what they were shown, and to the turns of which they were told', () => {
  const tasks = [one('A', stands('works')), one('B', stands('needs'))]
  const request = { chatIds: ['c-A', 'c-B', 'c-C'] }
  // The app does not know C yet, so nobody was told of it.
  const asking = askingOf(request, { asks: [ask('A'), ask('C')] }, tasks)
  expect(asking?.asks).toEqual([ask('A')])
  expect(askingOf(request, { asks: [ask('C')] }, tasks)).toBeNull()
  if (!asking) throw new Error('nothing asked')
  expect(doneWithAll(asking)).toEqual([{ ...request, ends: ['t-A'] }])
  // The other answer is for those in which nothing runs, and there is none where something runs in all of them.
  expect(doneWithLess(asking)).toEqual({ chatIds: ['c-B', 'c-C'] })
  expect(doneWithLess({ request: { chatIds: ['c-A'] }, asks: [ask('A')] })).toBeNull()
  // Asked once more, because something else began there meanwhile: what they said before counts on.
  const again = { request: { chatIds: ['c-A'], ends: ['t-A'] }, asks: [ask('A', { turnId: 't-2' })] }
  expect(doneWithAll(again).map(({ ends }) => ends)).toEqual([['t-A', 't-2']])
})

test('what is too much for one request is done with more, those that were split off first', () => {
  const chatIds = Array.from({ length: MOST_DONE - 1 }, (_, n) => `c-${n}`)
  const split = (count: number) =>
    Array.from({ length: count }, (_, n) => ask(`below-${n}`, { ends: [], turnId: null, below: 'c-0' }))
  const sizes = (count: number) =>
    doneWithAll({ request: { chatIds }, asks: [ask('0'), ...split(count)] }).map((one) => [
      one.chatIds[0],
      one.chatIds.length,
    ])
  expect(sizes(1)).toEqual([['c-0', MOST_DONE]])
  // The main chat comes last, so nobody is asked about its tasks once more.
  expect(sizes(2)).toEqual([
    ['c-below-0', 2],
    ['c-0', MOST_DONE - 1],
  ])
  expect(sizes(MOST_DONE + 1)).toEqual([
    ['c-below-0', MOST_DONE],
    [`c-below-${MOST_DONE}`, 1],
    ['c-0', MOST_DONE - 1],
  ])
  const [first, last] = doneWithAll({ request: { chatIds }, asks: [ask('0'), ...split(2)] })
  expect([first?.ends, last?.ends]).toEqual([['t-0'], ['t-0']])
})

test('the tasks that a main chat split off are done too, or go on, and never silently either', () => {
  const tasks = ['Main', 'One', 'Two'].map((title) => one(title, stands('works')))
  const asks = [
    ask('Main', { ends: ['Its agent, in the middle of its work'] }),
    ask('One', { ends: [], turnId: null, below: 'c-Main' }),
    ask('Two', { below: 'c-Main' }),
  ]
  const asking = { request: { chatIds: ['c-Main'] }, asks }
  expect(doneWithAll(asking)).toEqual([{ chatIds: ['c-Main', 'c-One', 'c-Two'], ends: ['t-Main', 't-Two'] }])
  expect(doneWithLess(asking)).toEqual({ chatIds: ['c-Main'], ends: ['t-Main'], goOnChatIds: ['c-One', 'c-Two'] })
  const told = toldOf(asking, tasks)
  const titles = (all: readonly { task: Task }[]) => all.map(({ task: { chat } }) => chat.title)
  expect([titles(told.runs), titles(told.below)]).toEqual([['Main'], ['One', 'Two']])
  expect([dialogTitle(told), endsWords(told), belowWords(told), answersOf(told), answersMean(told)]).toEqual([
    'Mark “Main” as done?',
    'This ends now, and Undo does not start it again:',
    '2 tasks that it split off are not done yet:',
    { all: 'Mark all 3 as done', less: 'Only this one' },
    // Something runs in the second of them.
    '“Mark all 3 as done” ends what runs there, and Undo does not start it again. “Only this one” leaves those as they are.',
  ])
})

test('the dialog says for how many it is, and what its two answers do', () => {
  const tasks = ['A', 'B', 'C'].map((title) => one(title, stands('works')))
  const told = (chosen: string[], ...runs: string[]) =>
    toldOf({ request: { chatIds: chosen.map((title) => `c-${title}`) }, asks: runs.map((title) => ask(title)) }, tasks)
  const single = told(['A'], 'A')
  expect([dialogTitle(single), answersOf(single).all]).toEqual(['Mark “A” as done?', MARK_DONE])
  const some = told(['A', 'B', 'C'], 'A', 'B')
  expect([dialogTitle(some), endsWords(some), answersOf(some), answersMean(some)]).toEqual([
    'Mark 3 tasks as done?',
    'Something runs in 2 of them. It ends now, and Undo does not start it again:',
    { all: 'Mark all 3 as done', less: 'Only the other one' },
    '“Only the other one” leaves those as they are.',
  ])
  expect(endsWords(told(['A', 'B'], 'A', 'B'))).toMatch(/^Something runs in all of them\./)
})

test('afterwards one line says what stays as it is: the pull request, and files that are in no commit', () => {
  const left = ['The pull request #12 is not merged', '2 files are not committed']
  const open = { enough: { at: NOW, left, files: 2 }, pulls: [pull(12, 'green')] }
  const quiet = { enough: { at: NOW, left: [] }, pulls: [pull(3, 'merged')] }
  const done = (title: string, more: Partial<Chat>) => one(title, stands('done', { byUser: true }), more)
  expect(doneWords([done('Filter', open)])).toBe(
    '“Filter” is marked as done. Left as it is: The pull request #12 is not merged; 2 files are not committed.',
  )
  expect(doneWords([done('Filter', quiet)])).toBe('“Filter” is marked as done.')
  expect(doneWords([done('A', open), done('B', quiet), done('C', open)])).toBe(
    '3 tasks are marked as done. 2 of them have a pull request that is not merged, and 2 of them have files that are not committed.',
  )
  expect(doneWords([done('A', { ...quiet, pulls: [pull(1, 'red')] }), done('B', quiet)])).toBe(
    '2 tasks are marked as done. 1 of them has a pull request that is not merged.',
  )
  const two = [done('A', quiet), done('B', quiet)]
  expect(undoneWords([done('Filter', quiet)], { ended: false, some: false })).toBe('“Filter” is as it was before.')
  // What ended with it an Undo does not start.
  expect(undoneWords(two, { ended: true, some: false })).toBe(
    'All of it is as it was before. What ended with it starts when you write there.',
  )
  // Which ones stayed stands beside it, with why.
  expect(undoneWords(two, { ended: false, some: true })).toBe('The others are as they were before.')
})
