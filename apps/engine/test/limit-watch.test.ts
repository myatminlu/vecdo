import type { Account, LimitWindow } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { LimitWatch } from '../src/limit-watch.ts'
import { withKnownLimits } from '../src/store.ts'

const MINUTE = 60_000
const week = (usedPercent: number, resetsAt: number): LimitWindow => ({
  ...{ period: 'week', model: null, usedPercent, resetsAt, minutes: 10_080 },
})
const info = (limits: LimitWindow[], limitsAt: number | null | undefined) => ({
  ...{ signedIn: true, email: 'me@example.com', plan: 'Max', models: [], limits, limitsAt },
})

test('a check that could not read the limits keeps those of before and their time', () => {
  const before = info([week(66, 10 * MINUTE)], 1 * MINUTE)
  const offline = info([], null)
  expect(withKnownLimits(offline, before, 1 * MINUTE, 2 * MINUTE)).toEqual(before)
  // An older engine has kept no time of its own, only the one of its check.
  const old = info([week(66, 10 * MINUTE)], undefined)
  expect(withKnownLimits(offline, old, 1 * MINUTE, 2 * MINUTE).limitsAt).toBe(1 * MINUTE)
  // Never said, and nothing to keep: not known, instead of all of it.
  expect(withKnownLimits(offline, null, null).limitsAt).toBeNull()
  expect(withKnownLimits(offline, info([], undefined), 1 * MINUTE).limitsAt).toBeNull()
})

test('an answer without limits is not believed while one that was used still runs', () => {
  const before = info([week(66, 10 * MINUTE)], 1 * MINUTE)
  expect(withKnownLimits(info([], 2 * MINUTE), before, null, 2 * MINUTE).limits).toEqual(before.limits)
  expect(withKnownLimits(info([], 11 * MINUTE), before, null, 11 * MINUTE).limits).toEqual([])
  const newer = info([week(70, 10 * MINUTE)], 2 * MINUTE)
  expect(withKnownLimits(newer, before, null, 2 * MINUTE)).toEqual(newer)
})

/** A watch over one login, whose clock and answers the test sets. */
function watched(first: { limits: LimitWindow[]; limitsAt: number | null }) {
  let now = 0
  let online = true
  const asked: number[] = []
  let account = {
    ...{ id: 'a', kind: 'login', removedAt: null, checkedAt: 0 },
    info: info(first.limits, first.limitsAt),
  } as unknown as Account
  const watch = new LimitWatch(
    () => [account],
    async () => {
      asked.push(now)
      if (online) account = { ...account, checkedAt: now, info: info([week(1, 999 * MINUTE)], now) }
      else account = { ...account, checkedAt: now }
      return account
    },
    { now: () => now, tickMs: 2 ** 30 },
  )
  return {
    asked,
    online: (is: boolean) => {
      online = is
    },
    /** Ticks every half minute until `to`, like the engine does while the computer is awake. */
    async awake(to: number) {
      while (now < to) {
        now += MINUTE / 2
        await watch.tick()
      }
    },
    async sleep(to: number) {
      now = to
      await watch.tick()
    },
    close: () => watch.close(),
  }
}

test('a login is asked again once when its limit has reset, and not while nothing happened', async () => {
  const one = watched({ limits: [week(66, 5 * MINUTE)], limitsAt: 0 })
  await one.awake(4 * MINUTE)
  expect(one.asked).toEqual([])
  await one.awake(20 * MINUTE)
  expect(one.asked).toEqual([5 * MINUTE])
  one.close()
})

test('a login is asked again after the computer slept, and more and more seldom while it cannot say', async () => {
  const one = watched({ limits: [week(66, 900 * MINUTE)], limitsAt: 0 })
  one.online(false)
  await one.sleep(60 * MINUTE)
  await one.awake(80 * MINUTE)
  expect(one.asked.map((at) => at / MINUTE)).toEqual([60, 61, 63, 68, 78])
  one.online(true)
  await one.awake(200 * MINUTE)
  expect(one.asked.map((at) => at / MINUTE).slice(5)).toEqual([108])
  one.close()
})
