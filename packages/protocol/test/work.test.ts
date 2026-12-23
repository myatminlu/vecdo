import { expect, test } from 'vitest'
import { type ChatEvent, type TurnEvent, WorkClock, workedUntil, workOf } from '../src/index.ts'

// How long a turn has really worked, the same in every client: without the time it waited for the user.

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const started: TurnEvent = { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Clean up the database' }
const asked = (decisionId: string): TurnEvent => ({ type: 'decision.asked', decisionId, title: 'Delete data?' })
const answered = (decisionId: string): TurnEvent => ({ type: 'decision.answered', decisionId, answer: 'Allow once' })
const tool: TurnEvent = { type: 'tool.started', id: 't1', kind: 'command', title: 'cd apps/api && sed -i …' }
const jobs: TurnEvent = { type: 'jobs', jobs: [{ id: 'j1', title: 'pnpm build', since: 0 }], waiting: true }

const clockOf = (events: [number, TurnEvent, string?][]) => {
  const clock = new WorkClock()
  for (const [at, event, turnId = 't1'] of events) clock.add({ at, turnId, event })
  return clock.worked
}

test('the clock stops while a question waits, and goes on from the answer', () => {
  // The owner's turn: asked "Delete database data?" after 11 minutes, answered nearly eight hours later.
  const waiting = clockOf([
    [0, started],
    [10 * MINUTE, tool],
    [11 * MINUTE, asked('d1')],
  ])
  expect(waiting).toEqual({ ms: 11 * MINUTE, since: null })
  expect(workedUntil(waiting ?? { ms: 0, since: null }, 8 * HOUR)).toBe(11 * MINUTE)
  const going = clockOf([
    [0, started],
    [11 * MINUTE, asked('d1')],
    [8 * HOUR, answered('d1')],
  ])
  expect(going).toEqual({ ms: 11 * MINUTE, since: 8 * HOUR })
  expect(workedUntil(going ?? { ms: 0, since: null }, 8 * HOUR + 3 * MINUTE)).toBe(14 * MINUTE)
  expect(
    clockOf([
      [0, started],
      [11 * MINUTE, asked('d1')],
      [8 * HOUR, answered('d1')],
      [8 * HOUR + 4 * MINUTE, { type: 'turn.finished' }],
    ]),
  ).toEqual({ ms: 15 * MINUTE, since: null })
})

test('questions that wait at the same time count once, until the last is answered', () => {
  const worked = clockOf([
    [0, started],
    [MINUTE, asked('d1')],
    [2 * MINUTE, asked('d2')],
    [5 * MINUTE, answered('d1')],
    [9 * MINUTE, answered('d2')],
    [10 * MINUTE, { type: 'turn.finished' }],
  ])
  expect(worked).toEqual({ ms: 2 * MINUTE, since: null })
})

test('a turn that ends while it waits worked until the question', () => {
  const stopped = clockOf([
    [0, started],
    [3 * MINUTE, asked('d1')],
    [HOUR, { type: 'turn.stopped', by: 'user' }],
    // A late answer of another client does not count, and starts nothing.
    [HOUR + MINUTE, answered('d1')],
  ])
  expect(stopped).toEqual({ ms: 3 * MINUTE, since: null })
})

test('the time that the checks wait for their turn is no work', () => {
  const waits: TurnEvent = {
    ...{ type: 'check.waiting', waitsFor: 'turn', running: 2 },
    checks: [{ name: 'test', command: 'pnpm test' }],
  }
  const check: TurnEvent = { type: 'check.started', name: 'test', command: 'pnpm test' }
  expect(
    clockOf([
      [0, started],
      [3 * MINUTE, waits],
    ]),
  ).toEqual({ ms: 3 * MINUTE, since: null })
  const checked: [number, TurnEvent][] = [
    [0, started],
    [3 * MINUTE, waits],
    [5 * MINUTE, { ...waits, waitsFor: 'computer' }],
    [9 * MINUTE, check],
    [10 * MINUTE, check], // the next one, which waited for nothing
  ]
  expect(clockOf(checked)).toEqual({ ms: 3 * MINUTE, since: 9 * MINUTE })
  const end: [number, TurnEvent] = [11 * MINUTE, { type: 'turn.finished' }]
  expect(clockOf([...checked, end])).toEqual({ ms: 5 * MINUTE, since: null })
  // The checks of a merge come after the turn, whose clock does not go on with them.
  expect(clockOf([...checked, end, [12 * MINUTE, waits], [14 * MINUTE, check]])).toEqual({
    ms: 5 * MINUTE,
    since: null,
  })
  // Nor do they stop the clock of the next turn, which an automation started beside them.
  const beside: [number, TurnEvent, string?][] = [
    [0, started, 't2'],
    [MINUTE, waits, 't1'],
    [4 * MINUTE, check, 't1'],
  ]
  expect(clockOf(beside)).toEqual({ ms: 0, since: 0 })
  // Stopped while they wait.
  expect(
    clockOf([
      [0, started],
      [3 * MINUTE, waits],
      [HOUR, { type: 'turn.stopped', by: 'user' }],
    ]),
  ).toEqual({
    ms: 3 * MINUTE,
    since: null,
  })
})

test('what the agent runs in the background and the turn waits for is work', () => {
  const worked = clockOf([
    [0, started],
    [MINUTE, jobs],
    [40 * MINUTE, { type: 'jobs', jobs: [], waiting: false }],
    [41 * MINUTE, { type: 'turn.finished' }],
  ])
  expect(worked).toEqual({ ms: 41 * MINUTE, since: null })
})

test('a turn that the engine cut off worked until its last event, not until the engine started again', () => {
  const cut = clockOf([
    [0, started],
    [7 * MINUTE, tool],
    [9 * HOUR, { type: 'turn.stopped', by: 'engine' }],
  ])
  expect(cut).toEqual({ ms: 7 * MINUTE, since: null })
  const failed = clockOf([
    [0, started],
    [2 * MINUTE, { type: 'turn.failed', reason: 'limit', message: 'Limit reached' }],
    // Waiting for the limit comes after the turn: in neither turn.
    [2 * MINUTE, { type: 'turn.waits', accountId: 'a1', until: 5 * HOUR }],
  ])
  expect(failed).toEqual({ ms: 2 * MINUTE, since: null })
})

test('a paused turn has worked until the pause, however long it stays paused', () => {
  const paused: TurnEvent = { type: 'turn.paused', by: 'user', kept: 0 }
  const worked = clockOf([
    [0, started],
    [5 * MINUTE, tool],
    [6 * MINUTE, paused],
  ])
  expect(worked).toEqual({ ms: 6 * MINUTE, since: null })
  expect(workedUntil(worked ?? { ms: 0, since: null }, 9 * HOUR)).toBe(6 * MINUTE)
  // With a question that waited, which is kept: the wait for it is not work either.
  const kept = clockOf([
    [0, started],
    [11 * MINUTE, asked('d1')],
    [2 * HOUR, { ...paused, kept: 1 }],
  ])
  expect(kept).toEqual({ ms: 11 * MINUTE, since: null })
})

test('the last turn of a chat is counted from its own start, also when the chat is read again', () => {
  const record = (seq: number, at: number, event: TurnEvent): ChatEvent => ({
    chatId: 'c1',
    seq,
    turnId: 't',
    at,
    event,
  })
  const events = [
    record(1, 0, started),
    record(2, HOUR, { type: 'turn.finished' }),
    record(3, 2 * HOUR, started),
    record(4, 2 * HOUR + MINUTE, asked('d1')),
  ]
  expect(workOf(events)).toEqual({ ms: MINUTE, since: null })
  expect(workOf([...events, record(5, 3 * HOUR, answered('d1'))])).toEqual({ ms: MINUTE, since: 3 * HOUR })
  expect(workOf([])).toBeNull()
  expect(clockOf([[0, tool]])).toBeNull()
})
