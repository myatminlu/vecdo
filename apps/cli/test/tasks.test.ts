import { randomUUID } from 'node:crypto'
import type { Account, Family } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { cutOffTasks, startWith, type Task } from '../src/tasks.ts'

/** A login that is signed in, with this much left of its plan. */
function login(label: string, left: number, family: Family = 'claude'): Account {
  return {
    ...{
      id: randomUUID(),
      family,
      label,
      home: null,
      kind: 'login',
      budget: null,
      spent: 0,
      keyHint: null,
      createdAt: 0,
    },
    ...{ checkedAt: 0, removedAt: null },
    info: {
      ...{ signedIn: true, email: null, plan: null },
      models: [{ id: 'opus', name: 'Opus', isDefault: true, efforts: ['high'], defaultEffort: null }],
      limits: [{ period: 'session', model: null, usedPercent: 100 - left, resetsAt: null, minutes: 300 }],
    },
  }
}

const use = (account: Account, at: number) => ({ accountId: account.id, model: 'opus', effort: 'high' as const, at })
const none = { lastUsed: {}, defaults: {} }

test('a client starts with the login of the last message, not with the one that has the most left', () => {
  const [first, second, third] = [login('Claude 1', 40), login('Claude 2', 88), login('Claude 3', 97)]
  const accounts = [first, second, third]
  expect(startWith(accounts, none)).toEqual({ account: third, model: null, effort: null })
  expect(startWith(accounts, { lastUsed: { claude: use(second, 1) }, defaults: {} })).toEqual({
    account: second,
    model: 'opus',
    effort: 'high',
  })
})

test('at its limit, the login of the same agent with the most left goes on, and an older agent counts less', () => {
  const [used, other] = [login('Claude 1', 0), login('Claude 2', 60)]
  const codex = login('Codex', 70, 'codex')
  expect(startWith([used, other, codex], { lastUsed: { claude: use(used, 2) }, defaults: {} })).toMatchObject({
    account: other,
    model: 'opus',
  })
  expect(
    startWith([used, other, codex], { lastUsed: { claude: use(other, 1), codex: use(codex, 2) }, defaults: {} }),
  ).toMatchObject({
    account: codex,
  })
  // A login that is gone does not count.
  expect(startWith([other], { lastUsed: { claude: use(used, 2) }, defaults: {} })).toEqual({
    account: other,
    model: null,
    effort: null,
  })
})

test('the model for new tasks of an agent wins over the model of the last message', () => {
  const second = login('Claude 2', 88)
  const settings = { lastUsed: { claude: use(second, 1) }, defaults: { claude: { model: 'opus', effort: null } } }
  expect(startWith([second], settings)).toEqual({ account: second, model: 'opus', effort: null })
  // A model that the account does not offer is no choice.
  const unknown = { ...settings, defaults: { claude: { model: 'haiku', effort: null } } }
  expect(startWith([second], unknown)).toEqual({ account: second, model: 'opus', effort: 'high' })
})

test('going on with everything that was cut off leaves out what goes on by itself, one after the other', () => {
  const task = (status: string, lined?: object) =>
    ({ workspace: {}, chat: { lastTurn: { status }, ...(lined ? { lined } : {}) } }) as unknown as Task
  const waits = { since: 0, before: 0, waitsFor: 'turn' }
  const mine = task('interrupted')
  expect(cutOffTasks([task('finished'), mine, task('interrupted', waits), task('failed', waits)])).toEqual({
    ...{ cutOff: [mine], soon: 1 },
  })
  expect(cutOffTasks([])).toEqual({ cutOff: [], soon: 0 })
})
