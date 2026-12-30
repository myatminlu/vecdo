import { expect, test } from 'vitest'
import {
  type Chat,
  type FinishedTask,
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

test('of an older engine its status and its last answer say what they can', () => {
  const is = (one: Stood) => [stateOf(one).is, stateOf(one).what]
  expect(is(chat('new'))).toEqual(['new', null])
  expect(is(chat('running'))).toEqual(['works', null])
  expect(is(chat('finished', { lastTurn: ended('Done.') }))).toEqual(['done', null])
  expect(is(chat('failed'))).toEqual(['problem', null])
  expect(is(chat('interrupted'))).toEqual(['problem', 'Cut off when Vecdo ended'])
  expect(is(chat('paused'))).toEqual(['paused', null])
  expect(is(chat('stopped'))).toEqual(['stopped', null])
  expect(is(chat('waiting'))).toEqual(['needs', 'Waits for your answer'])
  expect(is(chat('interrupted', { lined: { since: 1, before: 0, waitsFor: 'turn' } }))).toEqual([
    'works',
    'Goes on soon',
  ])
  // So a question at the end of an answer is not done with one either.
  const asks = answer([{ text: 'Which runner?', options: ['Vitest', 'Jest'] }, 'Restart it when you have time'])
  expect(stateOf(chat('finished', { lastTurn: ended(asks) }))).toEqual({
    ...{ is: 'needs', waitsFor: 'answer', what: 'Asks you something', detail: 'Which runner?', at: 7 },
    asks: { count: 1, at: 7 },
  })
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
    '#12 · Checks passed, not merged yet · since on Dec 27 at 9:00 am',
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
