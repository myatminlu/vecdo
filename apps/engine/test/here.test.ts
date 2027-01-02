import { expect, test } from 'vitest'
import { GONE_MS, type Here, isHere, lastAway, wereHere } from '../src/here.ts'

// When the user was there, by the signs of their app. What is counted by it is in while-away.test.ts.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** Ten in the evening, when they hand everything over. */
const BEGAN = new Date(2026, 11, 26, 22).getTime()
const at = (hours: number, minutes = 0) => BEGAN + hours * HOUR + minutes * MINUTE
/** Signs of their app, one after the other. */
const signs = (here: Here | undefined, ...times: number[]) =>
  times.reduce<Here | undefined>((last, now) => isHere(last, now, BEGAN), here)

test('a night is from the last thing that they did until the first one after it, and then it stays that one', () => {
  const evening = signs(wereHere(BEGAN), at(0, 1), at(0, 25), at(0, 50), at(1, 10)) as Here
  // They were there all the time, so there is no time in which they were away.
  expect(lastAway(evening, at(1, 20))).toEqual({ from: BEGAN, to: BEGAN })
  // Nobody came back yet: it goes on.
  expect(lastAway(evening, at(6))).toEqual({ from: at(1, 10), to: at(6) })
  const morning = signs(evening, at(10)) as Here
  const night = { from: at(1, 10), to: at(10) }
  expect(lastAway(morning, at(10, 1))).toEqual(night)
  // While they work it does not get longer, also after they did not touch anything for some minutes.
  const noon = signs(morning, at(10, 20), at(10, 45), at(11, 10), at(11, 39)) as Here
  expect(lastAway(noon, at(12))).toEqual(night)
  // The next time that they are away is another one.
  expect(lastAway(signs(noon, at(14)) as Here, at(14))).toEqual({ from: at(11, 39), to: at(14) })
})

test('half an hour without a sign is away, and a moment less is not', () => {
  const here = wereHere(BEGAN)
  expect(lastAway(here, BEGAN + GONE_MS - 1)).toEqual({ from: BEGAN, to: BEGAN })
  expect(lastAway(here, BEGAN + GONE_MS)).toEqual({ from: BEGAN, to: BEGAN + GONE_MS })
  expect(isHere(here, BEGAN + GONE_MS - 1, 0)).toEqual({ left: BEGAN, back: BEGAN, at: BEGAN + GONE_MS - 1 })
  expect(isHere(here, BEGAN + GONE_MS, 0)).toEqual({ left: BEGAN, back: BEGAN + GONE_MS, at: BEGAN + GONE_MS })
})

test('where nobody kept it, they were there when they last wrote, and not since a week ago', () => {
  // As after an update: they wrote at 9:04, and their new app says at 9:50 that they are there.
  const wrote = at(11, 4)
  expect(isHere(undefined, at(11, 50), wrote)).toEqual({ left: wrote, back: at(11, 50), at: at(11, 50) })
  expect(isHere(undefined, at(11, 10), wrote)).toEqual({ left: wrote, back: wrote, at: at(11, 10) })
})

test('a clock that was ahead and is put right never makes a time that ends before it began', () => {
  const ahead = signs(wereHere(BEGAN), at(1), at(30)) as Here
  expect(ahead).toEqual({ left: at(1), back: at(30), at: at(30) })
  const right = isHere(ahead, at(3), 0)
  expect(right).toEqual({ left: at(1), back: at(3), at: at(3) })
  // And it goes on from there as always.
  expect(lastAway(isHere(right, at(9), 0), at(9))).toEqual({ from: at(3), to: at(9) })
  // Looked at while it still lies ahead.
  const { from, to } = lastAway(ahead, at(2))
  expect(to).toBeGreaterThanOrEqual(from)
})
