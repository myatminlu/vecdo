import { randomUUID } from 'node:crypto'
import type { Account, Family, Model } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { cutOffTasks, startingFamilies, startWith, type Task } from '../src/tasks.ts'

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
  // Nothing is set and nothing was used yet: the default model of its CLI, as the app shows it.
  expect(startWith(accounts, none)).toEqual({ account: third, model: 'opus', effort: null })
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
    model: 'opus',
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
  // Nor does an effort go along that the model does not have, so that the CLI is never told one.
  const max = { lastUsed: { claude: { ...use(second, 1), effort: 'max' as const } }, defaults: {} }
  expect(startWith([second], max)).toEqual({ account: second, model: 'opus', effort: null })
})

test('new tasks start on the login that the user set, also after a message on another one', () => {
  const [work, home] = [login('Claude 1', 40), login('Claude 2', 88)]
  const codex = login('Codex', 70, 'codex')
  const accounts = [work, home, codex]
  const settings = { startsOn: work.id, lastUsed: { claude: use(home, 1), codex: use(codex, 2) }, defaults: {} }
  // The model and effort of the last message to its agent come along, also from another login of it.
  expect(startWith(accounts, settings)).toEqual({ account: work, model: 'opus', effort: 'high' })
  // Not where the login does not have that model, and never one of another agent.
  const strange = { ...settings, lastUsed: { ...settings.lastUsed, claude: { ...use(home, 1), model: 'haiku' } } }
  expect(startWith(accounts, strange)).toEqual({ account: work, model: 'opus', effort: null })
  const none = { ...settings, lastUsed: { codex: use(codex, 2) } }
  expect(startWith(accounts, none)).toEqual({ account: work, model: 'opus', effort: null })
  // Every agent it may choose from is asked first what it has left.
  expect(startingFamilies(accounts, { ...settings, lastUsed: {} })).toEqual(new Set(['claude']))
  expect(startingFamilies(accounts, { startsOn: codex.id, lastUsed: {}, defaults: {} })).toEqual(
    new Set(['claude', 'codex']),
  )
  // While it has nothing left, is paused or signed out, another one of its agent does, and never a key.
  const paused = { ...work, pause: { from: 0, until: null } }
  const signedOut = { ...work, info: work.info && { ...work.info, signedIn: false } }
  for (const gone of [{ ...login('Claude 1', 0), id: work.id }, paused, signedOut])
    expect(startWith([gone, home, codex], settings).account).toEqual(home)
  const key: Account = { ...work, kind: 'key' }
  expect(startWith([key, home, codex], settings).account).toEqual(codex)
  // One that is gone counts no more.
  expect(startWith([home, codex], settings).account).toEqual(codex)
})

test('what is left counts for the model that new tasks start with', () => {
  const only = (account: Account, model: string): Account => ({
    ...account,
    info: account.info && {
      ...{ ...account.info, models: ['opus', 'sonnet'].map((id) => ({ ...account.info?.models[0], id }) as Model) },
      limits: [{ period: 'week', model, usedPercent: 100, resetsAt: null, minutes: 10_080 }],
    },
  })
  const [work, home] = [only(login('Claude 1', 100), 'opus'), only(login('Claude 2', 100), 'sonnet')]
  const lastUsed = { claude: { ...use(work, 1), model: 'sonnet' } }
  expect(startWith([work, home], { lastUsed, defaults: {} }).account).toEqual(work)
  const defaults = { claude: { model: 'opus', effort: null } }
  expect(startWith([work, home], { lastUsed, defaults })).toEqual({ account: home, model: 'opus', effort: null })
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
