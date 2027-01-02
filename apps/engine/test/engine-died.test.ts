import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { DeciderMerge, DeciderRun } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// What an engine had begun that ended without being told to, like in a crash or when the computer lost its power: the next
// one ends that in its database, because nobody goes on with it and nothing else would ever say that it is over.

const CHECKING: DeciderMerge = {
  ...{
    number: 12,
    title: 'Show the cart',
    url: 'https://github.com/me/shop/pull/12',
    head: 'vecdo/cart',
    base: 'main',
  },
  ...{ sha: 'a'.repeat(40), state: 'checking', why: null, method: null, at: null },
  steps: [
    { kind: 'github', state: 'running', text: '3 of 5 checks done' },
    { kind: 'merge', state: 'waiting', text: '' },
  ],
}

/** A task whose turn ended, with runs of the Decider that another engine left as they are. */
function setup(...left: Partial<DeciderRun>[]) {
  const path = join(temporaryFolder(), 'vecdo.db')
  const before = new Store(path)
  const folder = { name: 'shop', path: '/tmp/shop', git: true, branch: 'main' }
  const projectId = before.addProject({ id: randomUUID(), ...folder } as never).id
  const accountId = before.addAccount({ id: randomUUID(), family: 'echo', label: 'echo', home: null }).id
  const id = randomUUID()
  const place = { id, projectId, name: 'Cart', branch: 'vecdo/cart', path: '/tmp/cart', base: null, copy: false }
  before.addWorkspace({ ...place, leadChatId: null })
  const chatId = before.createChat({ id: randomUUID(), workspaceId: id, title: 'Cart' }).id
  const turn = before.startTurn({ id: randomUUID(), chatId, accountId, model: 'any', text: 'Build it' } as never)
  before.append(turn, { type: 'turn.finished' })
  const runs = left.map((run) => {
    const none = { topic: null, answer: null, confidence: null, reason: null, leftToUser: null, trace: null }
    return before.addDeciderRun({
      ...{ id: randomUUID(), chatId, turnId: turn.id, kind: 'next', decisionId: null, mode: 'on', status: 'decided' },
      ...{ ...none, items: null, council: null, merge: null, userAnswer: null, agreed: null },
      ...{ accountId, model: 'any', decidedAt: null },
      ...run,
    }).id
  })
  before.close()
  const store = new Store(path)
  onTestFinished(() => store.close())
  const merges = () => store.readTurn(turn.id).flatMap((event) => (event.type === 'merge' ? [event] : []))
  return { store, merges, runs: runs.map((run) => store.getDeciderRun(run)) }
}

test('the Decider does not think any more about what an engine that died had asked it', () => {
  const { runs } = setup({ status: 'thinking' })
  expect(runs[0]).toMatchObject({ status: 'failed', leftToUser: 'Vecdo ended before it was done.' })
  expect(runs[0]?.decidedAt).not.toBeNull()
})

test('a merge that an engine was verifying when it died is not verified for good, in the log and in the chat', () => {
  const { runs, merges } = setup({ merge: CHECKING })
  const ended = { state: 'left', why: 'Vecdo ended before it had merged it.' }
  expect(runs[0]).toMatchObject({ status: 'decided', merge: ended })
  expect(runs[0]?.merge?.steps.map(({ state }) => state)).toEqual(['failed', 'waiting'])
  expect(merges()).toMatchObject([{ runId: runs[0]?.id, merge: ended }])
})

test('one that GitHub had been told to merge says that only GitHub knows what became of it', () => {
  const told = { kind: 'merge' as const, state: 'running' as const, text: 'merges into main' }
  const { runs } = setup({ merge: { ...CHECKING, steps: [told] } })
  expect(runs[0]?.merge).toMatchObject({
    ...{ state: 'left', why: 'Vecdo ended while GitHub merged it. Look there whether it is merged.' },
  })
})

test('what was over when the engine ended stays as it was, and its chat hears nothing of it', () => {
  const merged = { ...CHECKING, state: 'merged' as const, method: 'merge' as const, at: 5 }
  const { runs, merges } = setup({ merge: merged }, { status: 'advised', leftToUser: 'It is yours.' })
  expect(runs.map(({ status, leftToUser, merge }) => [status, leftToUser, merge?.state])).toEqual([
    ['decided', null, 'merged'],
    ['advised', 'It is yours.', undefined],
  ])
  expect(merges()).toEqual([])
})
