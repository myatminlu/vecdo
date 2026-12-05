import { randomUUID } from 'node:crypto'
import {
  type Account,
  type Family,
  type LimitWindow,
  loginsByLeft,
  newTaskModel,
  nextAccount,
  percentLeft,
  runsOutAt,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'

const now = 1_000
const limit = (usedPercent: number, more: Partial<LimitWindow> = {}): LimitWindow => ({
  ...{ period: 'week', model: null, usedPercent, resetsAt: 2_000, minutes: null },
  ...more,
})

test('the fullest period decides what is left', () => {
  expect(percentLeft([limit(20, { period: 'session' }), limit(70)], 'opus', now)).toBe(30)
  expect(percentLeft([], 'opus', now)).toBe(100)
  expect(percentLeft([limit(130)], 'opus', now)).toBe(0)
})

test('a limit for one model only counts for that model', () => {
  const limits = [limit(10), limit(90, { model: 'Fable' })]
  expect(percentLeft(limits, 'opus', now)).toBe(90)
  expect(percentLeft(limits, 'fable', now)).toBe(10)
  expect(percentLeft(limits, 'claude-fable-5-2', now)).toBe(10)
  expect(percentLeft(limits, null, now)).toBe(90)
})

test('a limit that was reset does not count any more', () => {
  expect(percentLeft([limit(100, { resetsAt: 999 })], 'opus', now)).toBe(100)
  expect(percentLeft([limit(100, { resetsAt: null })], 'opus', now)).toBe(0)
})

test('a period runs out at the speed of its use so far, or lasts until it resets', () => {
  const hour = 60 * 60_000
  // Five hours, of which two have passed with 40% used: 20% an hour, so the rest lasts three hours, as long as the period.
  const five = (usedPercent: number) => limit(usedPercent, { resetsAt: 3 * hour, minutes: 300 })
  expect(runsOutAt(five(40), 0)).toBeNull()
  // 60% in two hours: the rest lasts 1 hour and 20 minutes, before the period resets.
  expect(runsOutAt(five(60), 0)).toBe(Math.round((4 / 3) * hour))
  expect(runsOutAt(five(100), 0)).toBe(0) // used up now
  expect(runsOutAt(five(0), 0)).toBeNull() // nothing used, no speed
  expect(runsOutAt(limit(90, { resetsAt: 3 * hour }), 0)).toBeNull() // its length is not known
  expect(runsOutAt(five(90), 4 * hour)).toBeNull() // already reset
})

/** A login that is signed in, with this much left and these models. */
function login(label: string, left: number, family: Family = 'claude', models = ['opus', 'sonnet']): Account {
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
      models: models.map((id, n) => ({ id, name: id, isDefault: n === 0, efforts: [], defaultEffort: null })),
      limits: [limit(100 - left, { resetsAt: null })],
    },
  }
}

test('one rule says which login goes on at a limit, and the same rule sorts the menu of used up', () => {
  const [work, personal, spare] = [login('Work', 0), login('Personal', 79), login('Spare', 79)]
  const codex = login('Codex', 100, 'codex')
  const key: Account = { ...login('Key', 100), kind: 'key', budget: 50 }
  const gone: Account = { ...login('Gone', 100), removedAt: 1 }
  const out = login('Out', 100)
  const signedOut: Account = { ...out, info: out.info && { ...out.info, signedIn: false } }
  const all = [work, key, gone, signedOut, personal, spare, codex]
  // The same amount keeps the order of the accounts page.
  expect(loginsByLeft(all, 'claude', 'opus').map(({ label }) => label)).toEqual(['Personal', 'Spare', 'Work'])
  expect(nextAccount(all, work, 'opus')?.label).toBe('Personal')
  expect(nextAccount(all, work, 'opus', new Set([work.id, personal.id]))?.label).toBe('Spare')
  expect(nextAccount([work, codex], work, 'opus')).toBeNull() // never another family
  // A model that the first account lists has to be offered by the next one too.
  const without = login('Without', 100, 'claude', ['sonnet'])
  expect(nextAccount([work, without], work, 'opus')).toBeNull()
  expect(nextAccount([work, without], work, 'claude-opus-5-5')?.label).toBe('Without')
})

test('a new task starts with the model the user has set for the agent, while the account offers it', () => {
  const work = login('Work', 50)
  expect(newTaskModel(work, {})).toEqual({ model: 'opus', effort: null })
  expect(newTaskModel(work, { claude: { model: 'sonnet', effort: 'high' } })).toEqual({
    model: 'sonnet',
    effort: 'high',
  })
  expect(newTaskModel(work, { claude: { model: 'haiku', effort: null } })).toEqual({ model: 'opus', effort: null })
  expect(newTaskModel({ ...work, info: null }, {})).toBeNull()
})
