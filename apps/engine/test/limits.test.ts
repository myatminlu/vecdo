import { randomUUID } from 'node:crypto'
import {
  type Account,
  type Family,
  type LimitWindow,
  leftAgainAt,
  leftNow,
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

test('something is left again once the last of the full limits has reset, when all of them say when', () => {
  const [session, week] = [limit(100, { period: 'session', resetsAt: 1_500 }), limit(100, { resetsAt: 9_000 })]
  expect(leftAgainAt([session, week], 'opus', now)).toBe(9_000)
  expect(leftAgainAt([session, limit(99, { resetsAt: 9_000 })], 'opus', now)).toBe(1_500)
  // Neither one of another model counts nor one that has reset.
  expect(leftAgainAt([session, limit(100, { model: 'Fable', resetsAt: 9_000 })], 'opus', now)).toBe(1_500)
  expect(leftAgainAt([limit(100, { resetsAt: 999 })], 'opus', now)).toBeNull()
  expect(leftAgainAt([session, limit(100, { resetsAt: null })], 'opus', now)).toBeNull()
  expect(leftAgainAt([limit(50)], 'opus', now)).toBeNull()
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

test('what is left is only sure while the CLI has said it lately and no limit has reset since', () => {
  const minute = 60_000
  const of = (limitsAt: number | null, resetsAt: number) => {
    const account = login('Work', 34)
    if (account.info) Object.assign(account.info, { limitsAt, limits: [limit(66, { resetsAt })] })
    return account
  }
  expect(leftNow(of(10 * minute, 500 * minute), 'opus', 20 * minute)).toEqual({
    ...{ left: 34, careful: 34 },
    ...{ sure: true, at: 10 * minute },
  })
  // Asked long ago, like while the computer had no internet.
  expect(leftNow(of(10 * minute, 500 * minute), 'opus', 90 * minute)).toMatchObject({ left: 34, sure: false })
  // It has reset, but nobody asked since: what it was, never 100%. Asked after it, the reset counts.
  expect(leftNow(of(10 * minute, 15 * minute), 'opus', 20 * minute)).toMatchObject({ left: 34, sure: false })
  expect(leftNow(of(16 * minute, 15 * minute), 'opus', 20 * minute)).toMatchObject({ left: 100, sure: true })
  expect(leftNow(of(null, 500 * minute), 'opus', 20 * minute)).toEqual({
    ...{ left: null, careful: null },
    ...{ sure: false, at: null },
  })
  // Nobody knows about it, so a task goes to one that surely has something left, however little.
  const unknown = { ...of(null, 500 * minute), label: 'Unknown' }
  const little = { ...login('Little', 5), label: 'Little' }
  const none = { ...login('None', 0), label: 'None' }
  expect(loginsByLeft([none, unknown, little], 'claude', 'opus', now).map(({ label }) => label)[0]).toBe('Little')
})

test('a paused account gets nothing new, also from the time the user set', () => {
  const work = login('Work', 90)
  const other = login('Other', 10)
  const at = (pause: Account['pause'], when = now) =>
    loginsByLeft([{ ...work, pause }, other], 'claude', 'opus', when).map(({ label }) => label)
  expect(at(null)).toEqual(['Work', 'Other'])
  expect(at({ from: now, until: null })).toEqual(['Other'])
  expect(at({ from: now + 1, until: null })).toEqual(['Work', 'Other'])
  expect(at({ from: now + 1, until: null }, now + 1)).toEqual(['Other'])
  expect(at({ from: now - 5, until: now - 1 })).toEqual(['Work', 'Other'])
  expect(
    nextAccount([{ ...work, pause: { from: 0, until: null } }, login('Used', 0)], login('Used', 0), 'opus'),
  ).toBeNull()
})
