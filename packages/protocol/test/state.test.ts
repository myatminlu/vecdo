import { expect, test } from 'vitest'
import {
  type Chat,
  type FinishedTask,
  isOutOfSight,
  latestOf,
  notesIn,
  PULL_NAMES,
  PullIs,
  pullIs,
  pullSays,
  reasonOf,
  STATE_NAMES,
  STATUS_FENCE,
  type Stood,
  stateLine,
  stateOf,
  type TaskState,
  Chat as TheChat,
  taskIs,
  whatIsLeft,
} from '../src/index.ts'

// How a task stands, as every client reads it. How the engine works it out is in apps/engine/test/task-states.test.ts.

const answer = (decide: unknown[], left: string[] = []) =>
  `Built.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify({ decide: { items: decide }, left: { items: left } })}\n\`\`\``
const chat = (status: Chat['status'], more: Partial<Stood> = {}): Stood => ({
  ...{ status, lastTurn: null, waitingFor: null, rests: null, lined: null, updatedAt: 5, ...more },
})
const ended = (result: string | null) => ({ result, endedAt: 7 }) as Chat['lastTurn']

test('what the engine says of a task counts, whatever its status is', () => {
  const state: TaskState = { is: 'watches', waitsFor: 'checks', what: 'Checks run on #12', detail: null, at: 9 }
  expect(stateOf(chat('finished', { state }))).toBe(state)
  expect(taskIs({ status: 'finished', state })).toBe('watches')
})

test('what last happened in a task is the newest of what the engine knows, so that every list has one time for it', () => {
  const state = (at: number, more: Partial<TaskState> = {}): Partial<Stood> => ({
    state: { ...{ is: 'watches', what: null, detail: null, at }, ...more },
  })
  const rests = { since: 30, jobs: 1, seq: 4, todo: null }
  // Its agent answered and only waits for a command: that came after its turn and its last question had begun.
  expect(latestOf(chat('running', { updatedAt: 20, rests, ...state(30) }))).toBe(30)
  // It asks what it asked before, in an answer that is newer.
  const asks = { ...rests, todo: { text: 'Allow the dialog', count: 1, at: 10 } }
  expect(latestOf(chat('running', { updatedAt: 20, rests: asks, ...state(10, { is: 'needs' }) }))).toBe(30)
  // An agent has worked since 10, and somebody answered it at 20.
  expect(latestOf(chat('running', { updatedAt: 20, ...state(10, { is: 'works' }) }))).toBe(20)
  // Its pull request went in after its turn had ended.
  expect(latestOf(chat('finished', { updatedAt: 20, ...state(40, { is: 'done' }) }))).toBe(40)
  // An archived task, of which the engine says no state.
  expect(latestOf(chat('finished', { updatedAt: 20 }))).toBe(20)
})

test('where the engine says nothing, like of an archived task, its status says what it can', () => {
  const is = (one: Stood) => [stateOf(one).is, stateOf(one).what]
  expect(is(chat('new'))).toEqual(['new', null])
  expect(is(chat('running'))).toEqual(['works', null])
  // What is open in it only the engine knows, so nothing of its answer is read here.
  const asks = answer([{ text: 'Which runner?', options: ['Vitest', 'Jest'] }])
  expect(is(chat('finished', { lastTurn: ended(asks) }))).toEqual(['done', null])
  expect(is(chat('failed'))).toEqual(['problem', null])
  expect(stateOf(chat('failed', { lastTurn: { failure: { message: 'It broke' } } as Chat['lastTurn'] })).detail).toBe(
    'It broke',
  )
  expect(is(chat('interrupted'))).toEqual(['problem', 'Cut off when Vecdo ended'])
  expect(is(chat('paused'))).toEqual(['paused', null])
  expect(is(chat('stopped'))).toEqual(['stopped', null])
  expect(is(chat('waiting'))).toEqual(['needs', 'Waits for your answer'])
  expect(is(chat('interrupted', { lined: { since: 1, before: 0, waitsFor: 'turn' } }))).toEqual([
    'works',
    'Goes on soon',
  ])
  const rests = { since: 3, jobs: [], todo: null } as unknown as Chat['rests']
  expect(stateOf(chat('running', { rests }))).toMatchObject({ is: 'watches', waitsFor: 'command', at: 3 })
  const todo = { count: 2, text: 'Allow the dialog', at: 4 }
  const waits = { ...rests, todo } as unknown as Chat['rests']
  expect(stateOf(chat('running', { rests: waits }))).toMatchObject({
    is: 'needs',
    waitsFor: 'you',
    asks: { count: 2, at: 4 },
  })
  expect(taskIs({ status: 'interrupted' })).toBe('problem')
})

test('a hidden task is out of sight until it needs the user or a problem stops it, if that is new to them', () => {
  const out = (is: TaskState['is'], at: number, workspace: { hiddenAt?: number | null; hiddenNeeds?: boolean }) =>
    isOutOfSight(workspace, chat('finished', { state: { is, what: null, detail: null, at } }))
  const others = (['works', 'watches', 'paused', 'stopped', 'done', 'new'] as const).map((is) =>
    out(is, 9, { hiddenAt: 5 }),
  )
  expect(others).toEqual([true, true, true, true, true, true])
  for (const is of ['needs', 'problem'] as const) {
    // It came to that while it was hidden, also where nobody knows since when.
    expect(out(is, 9, { hiddenAt: 5, hiddenNeeds: false })).toBe(false)
    expect(out(is, 2, { hiddenAt: 5, hiddenNeeds: false })).toBe(false)
    // It was so when they hid it, and again only for something newer.
    expect(out(is, 2, { hiddenAt: 5, hiddenNeeds: true })).toBe(true)
    expect(out(is, 5, { hiddenAt: 5, hiddenNeeds: true })).toBe(true)
    expect(out(is, 6, { hiddenAt: 5, hiddenNeeds: true })).toBe(false)
    // Nothing is hidden, also for an engine that does not know it.
    expect(out(is, 2, { hiddenAt: null, hiddenNeeds: false })).toBe(false)
    expect(out(is, 2, {})).toBe(false)
  }
  expect(out('done', 2, {})).toBe(false)
  // Where the engine says nothing of its state, its status does.
  expect(isOutOfSight({ hiddenAt: 5 }, chat('failed'))).toBe(false)
  expect(isOutOfSight({ hiddenAt: 5 }, chat('running'))).toBe(true)
})

test('what is left of a task is one line, the same for each client, and nothing where the name of its state says all', () => {
  const now = new Date(2026, 11, 30, 11).getTime()
  const left = (state: TaskState, status: Chat['status'] = 'finished') => whatIsLeft(chat(status, { state }), now)
  const state = (is: TaskState['is'], more: Partial<TaskState> = {}): TaskState => ({
    ...{ is, what: null, detail: null, at: 1 },
    ...more,
  })
  for (const is of ['works', 'done', 'paused', 'stopped', 'new'] as const)
    expect(left(state(is, { what: '#12 was merged' }))).toBeNull()

  // Of what it asks the first question, and how many more there are.
  const asks = { waitsFor: 'answer', what: 'Asks you 3 things', detail: 'Which runner?' } as const
  expect(left(state('needs', { ...asks, asks: { count: 3, at: 1 } }))).toEqual({ text: 'Which runner?', more: 2 })
  expect(
    left(state('needs', { waitsFor: 'answer', what: 'Waits for your answer', detail: 'Red?' }), 'waiting'),
  ).toEqual({
    ...{ text: 'Red?', more: 0 },
  })
  const step = state('needs', { waitsFor: 'step', what: 'Waits for your yes', detail: 'Publish the page' })
  expect(left(step)).toEqual({ text: 'Publish the page', more: 0 })
  // Of a main chat, how many of its tasks wait says more than the first of them.
  const family = state('needs', { waitsFor: 'answer', what: '2 of its tasks need you', detail: 'Which runner?' })
  expect(left(family)?.text).toBe('2 of its tasks need you')
  // What Vecdo had to stop says why, with its words and not those of an error.
  const limit = state('needs', {
    waitsFor: 'you',
    what: 'At its limit, and does not go on by itself',
    detail: 'code 1',
  })
  expect(left(limit, 'failed')?.text).toBe('At its limit, and does not go on by itself')

  const checks = state('watches', { waitsFor: 'checks', what: 'Checks run on #12', asOf: now - 2 * 60 * 60_000 })
  expect(left(checks)?.text).toBe('Checks run on #12 · as GitHub said at 9:00 am')
  // Of a problem both: what went wrong, and what was said of it, each once.
  expect(left(state('problem', { what: 'Checks failed on #12' }))?.text).toBe('Checks failed on #12')
  const broke = state('problem', { what: 'Cut off when Vecdo ended', detail: 'The build broke' })
  expect(left(broke)?.text).toBe('Cut off when Vecdo ended · The build broke')
  expect(left(state('problem', { what: 'It broke', detail: 'It broke' }))?.text).toBe('It broke')
  expect(left(state('problem'))).toBeNull()
})

test('a state that a client does not know counts as not said, and one without a place to wait for stays', () => {
  const part = TheChat.pick({ state: true })
  expect(part.parse({ state: { is: 'dreams', what: null, detail: null, at: 1 } })).toEqual({ state: undefined })
  const next = { is: 'watches', waitsFor: 'the moon', what: 'Waits for the moon', detail: null, at: 1 }
  expect(part.parse({ state: next }).state).toMatchObject({
    is: 'watches',
    waitsFor: undefined,
    what: 'Waits for the moon',
  })
})

test('the line of a state says what it waits for, until when, and how old the word of GitHub is', () => {
  const now = new Date(2026, 11, 30, 11).getTime()
  const at = (hour: number, minute = 0) => new Date(2026, 11, 30, hour, minute).getTime()
  expect(stateLine({ what: null }, now)).toBeNull()
  expect(stateLine({ what: 'Checks run on #12' }, now)).toBe('Checks run on #12')
  expect(stateLine({ what: 'At its limit', until: at(15, 1) }, now)).toBe('Goes on at 3:01 pm · At its limit')
  expect(stateLine({ what: 'At its limit', until: at(10) }, now)).toBe('At its limit')
  // With its day and never "on" twice, and nothing besides where it only looks again.
  const friday = at(9) + 2 * 24 * 60 * 60_000
  expect(stateLine({ what: 'At its limit', until: friday }, now)).toBe('Goes on Friday at 9:00 am · At its limit')
  expect(stateLine({ what: 'Looks again later', waitsFor: 'time', until: friday }, now)).toBe(
    'Looks again Friday at 9:00 am',
  )
  expect(stateLine({ what: '#12 is a draft', asOf: at(9, 5) }, now)).toBe('#12 is a draft · as GitHub said at 9:05 am')
  expect(new Set(Object.values(STATE_NAMES)).size).toBe(8)
})

test('of a pull request what holds it up most is shown, and "merged" never says that anybody has it already', () => {
  expect(pullIs({ state: 'green' })).toBe('green')
  expect(pullIs({ state: 'green', draft: true })).toBe('draft')
  expect(pullIs({ state: 'none', draft: true })).toBe('draft')
  // Of a draft its checks say more.
  expect(pullIs({ state: 'red', draft: true })).toBe('red')
  expect(pullIs({ state: 'running', draft: true })).toBe('running')
  expect(pullIs({ state: 'green', draft: true, conflicts: true })).toBe('conflicts')
  // What is over has none of that any more.
  expect(pullIs({ state: 'merged', draft: true, conflicts: true })).toBe('merged')
  expect(pullIs({ state: 'closed', conflicts: true })).toBe('closed')

  const now = new Date(2026, 11, 30, 11).getTime()
  const at = (hour: number, minute = 0) => new Date(2026, 11, 30, hour, minute).getTime()
  expect(pullSays({ number: 12, is: 'merged', at: at(10, 55) }, now)).toBe(
    '#12 · Merged, maybe not released yet · at 10:55 am',
  )
  expect(pullSays({ number: 12, is: 'running', at: at(9, 5), asOf: at(9, 7) }, now)).toBe(
    '#12 · Checks run · since 9:05 am · as GitHub said at 9:07 am',
  )
  expect(pullSays({ number: 12, is: 'green', at: at(9) - 3 * 24 * 60 * 60_000 }, now)).toBe(
    '#12 · Checks passed, not merged yet · since Dec 27 at 9:00 am',
  )
  expect(new Set(Object.values(PULL_NAMES)).size).toBe(PullIs.options.length)
})

test('pull requests that a client does not know count as not said, and the rest of the chat stays', () => {
  const part = TheChat.pick({ title: true, pulls: true })
  const pull = { number: 12, url: 'https://github.com/me/shop/pull/12', title: 'It', is: 'green', at: 1 }
  expect(part.parse({ title: 'Shop', pulls: [pull] }).pulls).toEqual([pull])
  expect(part.parse({ title: 'Shop', pulls: [{ ...pull, is: 'live' }] })).toEqual({ title: 'Shop', pulls: undefined })
})

test('what an answer only mentions is counted as a note, and never what it asks', () => {
  expect(notesIn(null)).toBe(0)
  expect(notesIn('Done.')).toBe(0)
  const text = answer(
    [{ text: 'Which runner?', options: ['Vitest', 'Jest'] }, 'Restart it when you have time'],
    ['A', 'B'],
  )
  expect(notesIn(text)).toBe(3)
})

test('a task that is not done says what is open in it before what its folder has', () => {
  const task: FinishedTask = {
    ...{ workspaceId: 'a', bytes: 0, finished: false, changed: true, commits: 2, files: 0, onlyHere: [] },
    ...{ terminal: false, cutOff: true, leads: 0, unknown: false, usedAt: 1 },
  }
  expect(reasonOf(task, false)).toBe('Its last turn did not finish · 2 commits not in the main branch')
  expect(reasonOf({ ...task, open: 'checks run on #12' }, false)).toBe(
    'Checks run on #12 · 2 commits not in the main branch',
  )
})
