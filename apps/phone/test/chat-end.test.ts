import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { chatEnd } from '@/look/chat-end'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** So much of the chat is seen. */
const SEEN = 700
const FRAME = 16

/**
 * The page of a chat as a phone moves it. `late`: as on Android, where a frame first does what the page was told and only
 * then draws what came or went. An iPhone does that in its order. Neither moves a page beyond the end that it has drawn.
 */
function phone(late: boolean, chat = chatEnd(late)) {
  const page = { all: 0, seen: SEEN, at: 0 }
  const told: number[] = []
  let all = 0
  let calls = 0
  let stays = true
  const move = (to: number) => {
    const at = Math.max(0, Math.min(to, page.all - page.seen))
    if (at === page.at) return
    page.at = at
    stays = chat.moved({ ...page })
  }
  const obey = () => {
    for (const to of told.splice(0)) move(to)
  }
  const frame = () => {
    if (late) obey()
    page.all = all
    move(page.at)
    obey()
  }
  const comes = (by: number) => {
    all += by
    chat.changed(() => {
      const end = Math.max(0, all - SEEN)
      calls++
      told.push(end)
      return end
    })
  }
  /** So many milliseconds in which the phone draws. */
  const goesOn = (ms: number) => {
    for (let gone = 0; gone < ms; gone += FRAME) {
      vi.advanceTimersByTime(FRAME)
      frame()
    }
  }
  comes(3000)
  goesOn(200)
  return {
    chat,
    page,
    frame,
    comes,
    goesOn,
    /** What the user does with their finger, or the phone for who hears it. */
    moves: (by: number) => move(page.at + by),
    left: () => page.all - page.seen - page.at,
    stays: () => stays,
    /** How often it was sent to its end. */
    calls: () => calls,
  }
}

test.each([
  ['Android', true],
  ['an iPhone', false],
])('on %s a chat goes to its end with all that comes and goes, and then its page is left alone', (_name, late) => {
  const { page, comes, goesOn, left, stays, calls } = phone(late)
  expect(page).toEqual({ all: 3000, seen: SEEN, at: 2300 })
  // A message, the keyboard, and the keyboard again.
  for (const by of [140, 300, -300]) {
    comes(by)
    goesOn(100)
    expect([left(), stays()]).toEqual([0, true])
  }
  const before = calls()
  goesOn(6000)
  expect([calls(), vi.getTimerCount()]).toEqual([before, 0])
})

test('to send a page of Android there once is not enough, and it says nothing of that', () => {
  // As an iPhone needs it.
  const { comes, goesOn, left, stays } = phone(true, chatEnd(false))
  comes(140)
  goesOn(6000)
  expect([left(), stays()]).toEqual([140, true])
})

test('it goes there also on a phone that is too busy to draw for seconds', () => {
  const { comes, frame, goesOn, left } = phone(true)
  comes(500)
  vi.advanceTimersByTime(2000)
  // All that the page was told meanwhile comes before the message.
  frame()
  expect(left()).toBe(500)
  goesOn(4000)
  expect(left()).toBe(0)
})

test('whatever comes and goes, and however late a phone draws it, a chat ends at its end', () => {
  let seed = 7
  const some = (most: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % most
  }
  for (let round = 0; round < 300; round++) {
    const { page, comes, frame, goesOn, left, stays } = phone(some(2) === 0)
    for (let n = 0; n < 12; n++) {
      comes(some(3) === 0 ? -some(300) : some(300))
      if (some(2) === 0) vi.advanceTimersByTime(some(90))
      if (some(2) === 0) frame()
    }
    goesOn(5000)
    expect([round, left(), stays()]).toEqual([round, 0, true])
    expect(page.at).toBeGreaterThan(0)
  }
})

test('that a message makes the way to the end longer is no move of the user', () => {
  const chat = chatEnd(false)
  expect(chat.moved({ all: 3000, seen: SEEN, at: 2300 })).toBe(true)
  // The phone tells an earlier move only now, and by now the message is there.
  expect(chat.moved({ all: 3400, seen: SEEN, at: 2300 })).toBe(true)
  const toEnd = vi.fn(() => 2700)
  chat.changed(toEnd)
  expect(toEnd).toHaveBeenCalledOnce()
  expect(chat.moved({ all: 3400, seen: SEEN, at: 2700 })).toBe(true)
})

test('who moved it back reads on there, however much comes', () => {
  const { page, comes, moves, goesOn, stays } = phone(true)
  // By a very slow finger, a point of the screen at a time.
  for (let n = 0; n < 400; n++) moves(-0.3)
  expect(page.at).toBeCloseTo(2180)
  expect(stays()).toBe(false)
  comes(900)
  goesOn(3000)
  expect(page.at).toBeCloseTo(2180)
  // A little nearer to the end is not the end yet, and at the end it stays there again.
  moves(300)
  expect(stays()).toBe(false)
  moves(700)
  expect(stays()).toBe(true)
  comes(200)
  goesOn(200)
  expect(page.at).toBe(3400)
})

test('who reads on where the end was before is left there as well', () => {
  const { page, comes, moves, goesOn, stays } = phone(true)
  comes(200)
  goesOn(6000)
  moves(-200)
  expect(stays()).toBe(false)
  comes(900)
  goesOn(200)
  expect(page.at).toBe(2300)
})

test('who moves it while it is on its way is not pulled along', () => {
  const { page, comes, frame, moves, goesOn, stays } = phone(true)
  comes(500)
  frame()
  moves(-10)
  expect(stays()).toBe(false)
  goesOn(6000)
  expect(page.at).toBe(2290)
})

test('a phone that draws in two steps what the app hears of as one still goes to the end', () => {
  const { chat } = phone(true)
  const toEnd = vi.fn(() => 2800)
  chat.changed(toEnd)
  expect(chat.moved({ all: 2600, seen: SEEN, at: 1900 })).toBe(true)
  vi.advanceTimersByTime(100)
  expect(toEnd.mock.calls.length).toBeGreaterThan(1)
})

test('what the user writes brings them to the end from wherever they read', () => {
  const { chat, comes, moves, goesOn, left, stays } = phone(true)
  moves(-1500)
  expect(stays()).toBe(false)
  chat.wanted()
  comes(90)
  goesOn(200)
  expect([left(), stays()]).toEqual([0, true])
})

test('where the iPhone itself moves a page that is shown, that says nothing of where the user reads', () => {
  const chat = chatEnd(false)
  chat.moved({ all: 3000, seen: SEEN, at: 2300 })
  expect(chat.moved({ all: 3000, seen: SEEN, at: 2000 }, true)).toBe(true)
  expect(chat.moved({ all: 3000, seen: SEEN, at: 2000 })).toBe(true)
  expect(chat.moved({ all: 3000, seen: SEEN, at: 1990 })).toBe(false)
})

test('a page that never says where it is is not sent there forever, and one that is gone not at all', () => {
  const toEnd = vi.fn(() => 2300)
  chatEnd(true).changed(toEnd)
  vi.runAllTimers()
  expect(toEnd.mock.calls.length).toBeLessThan(12)
  toEnd.mockClear()
  const gone = chatEnd(true)
  gone.changed(toEnd)
  gone.gone()
  vi.runAllTimers()
  expect(toEnd).toHaveBeenCalledOnce()
})
