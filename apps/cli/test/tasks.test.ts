import { randomUUID } from 'node:crypto'
import type { Account, Family } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { startWith } from '../src/tasks.ts'

/** A login that is signed in, with this much left of its plan. */
function login(label: string, left: number, family: Family = 'claude'): Account {
  return {
    ...{ id: randomUUID(), family, label, home: null, kind: 'login', budget: null, spent: 0, createdAt: 0 },
    ...{ checkedAt: 0, removedAt: null },
    info: {
      ...{ signedIn: true, email: null, plan: null },
      models: [{ id: 'opus', name: 'Opus', isDefault: true, efforts: ['high'], defaultEffort: null }],
      limits: [{ period: 'session', model: null, usedPercent: 100 - left, resetsAt: null }],
    },
  }
}

const use = (account: Account, at: number) => ({ accountId: account.id, model: 'opus', effort: 'high' as const, at })

test('a client starts with the login of the last message, not with the one that has the most left', () => {
  const [first, second, third] = [login('Claude 1', 40), login('Claude 2', 88), login('Claude 3', 97)]
  const accounts = [first, second, third]
  expect(startWith(accounts, {})).toEqual({ account: third, model: null, effort: null })
  expect(startWith(accounts, { claude: use(second, 1) })).toEqual({ account: second, model: 'opus', effort: 'high' })
})

test('at its limit, the login of the same agent with the most left goes on, and an older agent counts less', () => {
  const [used, other] = [login('Claude 1', 0), login('Claude 2', 60)]
  const codex = login('Codex', 70, 'codex')
  expect(startWith([used, other, codex], { claude: use(used, 2) })).toMatchObject({ account: other, model: 'opus' })
  expect(startWith([used, other, codex], { claude: use(other, 1), codex: use(codex, 2) })).toMatchObject({
    account: codex,
  })
  // A login that is gone does not count.
  expect(startWith([other], { claude: use(used, 2) })).toEqual({ account: other, model: null, effort: null })
})
