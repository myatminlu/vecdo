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
/** So long a page is on its way when it glides. */
const WAY = 250

/**
 * The page of a chat as a phone moves it, and the app, which hears of that in its order and maybe late. `late`: as on
 * Android, where a frame first does what the page was told and only then draws what came or went. An iPhone does that the
 * other way round. Neither moves a page beyond the end that it has drawn.
 */
function phone(late: boolean, chat = chatEnd(late)) {
  const page = { all: 0, seen: SEEN, at: 0 }
  const heard: (() => void)[] = []
  const told: { to: number; glides: boolean }[] = []
  let all = 0
  let known = 0
  let calls = 0
  let stays = true
  let time = 0
  let way: { from: number; to: number; since?: number } | undefined
  const move = (to: number) => {
    const at = Math.max(0, Math.min(to, page.all - page.seen))
    if (at === page.at) return
    page.at = at
    const now = { ...page }
    heard.push(() => {
      stays = chat.moved(now)
    })
  }
  const obey = () => {
    for (const { to, glides } of told.splice(0)) {
      // To where it is just then it does not go, and for that it does not end what it has begun.
      if (to === page.at) continue
      if (glides) way = { from: page.at, to }
      else {
        // An iPhone alone ends the way of a page that jumps.
        if (!late) way = undefined
        move(to)
      }
    }
  }
  const goes = () => {
    if (!way) return
    way.since ??= time
    const part = Math.min(1, (time - way.since) / WAY)
    const to = way.from + (way.to - way.from) * part
    if (part === 1) way = undefined
    move(to)
  }
  const frame = () => {
    if (late) obey()
    goes()
    page.all = all
    move(page.at)
    if (!late) obey()
  }
  const toEnd = (glides: boolean, from = Number.NEGATIVE_INFINITY) => {
    const to = Math.max(0, known - SEEN)
    calls++
    if (to > from) told.push({ to, glides })
    return to
  }
  const grows = (by: number) => {
    all += by
    const now = all
    heard.push(() => {
      known = now
      chat.changed(() => toEnd(false))
    })
  }
  /** So many milliseconds of the app alone. */
  const runs = (ms: number) => {
    for (const one of heard.splice(0)) one()
    vi.advanceTimersByTime(ms)
    time += ms
  }
  const comes = (by: number) => {
    grows(by)
    runs(0)
  }
  /** So many milliseconds of both. */
  const goesOn = (ms: number) => {
    for (let gone = 0; gone < ms; gone += FRAME) {
      runs(FRAME)
      frame()
    }
    runs(0)
  }
  /** Without a finger on the page: the phone itself, or for who hears it. */
  const moves = (by: number) => {
    move(page.at + by)
    runs(0)
  }
  comes(3000)
  goesOn(200)
  return {
    chat,
    page,
    frame,
    grows,
    runs,
    comes,
    goesOn,
    moves,
    /** With their finger, maybe in more than one step. */
    drags(...steps: number[]) {
      way = undefined
      chat.begins()
      for (const by of steps) moves(by)
    },
    /** They press what leads to the end, or write on a page that glides there. */
    glides() {
      runs(0)
      chat.glides(toEnd)
    },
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

test('whatever comes and goes, and however late a phone draws it or the app hears of it, a chat ends at its end', () => {
  let seed = 7
  const some = (most: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % most
  }
  for (let round = 0; round < 4000; round++) {
    const { page, grows, runs, frame, drags, glides, goesOn, left, stays } = phone(some(2) === 0)
    // Once they had their finger on it, each step back may be one of theirs.
    if (some(2) === 0) drags(-30, 90)
    const press = some(20)
    for (let n = 0; n < 12; n++) {
      grows(some(3) === 0 ? -some(300) : some(300))
      if (n === press) glides()
      if (some(2) === 0) runs(some(90))
      if (some(2) === 0) frame()
      if (some(4) === 0) goesOn(some(300))
    }
    goesOn(5000)
    expect([round, left() > 1, stays()]).toEqual([round, false, true])
    expect(page.at).toBeGreaterThan(0)
  }
})

test.each([
  ['Android', true],
  ['an iPhone', false],
])(
  'on %s who goes to the end, or writes there, sees the page go, and also gets to what came meanwhile',
  (_name, late) => {
    const { page, comes, drags, glides, goesOn, left, stays, calls } = phone(late)
    drags(-800)
    expect(stays()).toBe(false)
    glides()
    goesOn(100)
    // It is on its way, and no message makes it jump there.
    expect(page.at).toBeGreaterThan(1500)
    expect(page.at).toBeLessThan(2100)
    const before = calls()
    comes(300)
    comes(-40)
    goesOn(100)
    expect([calls(), stays()]).toEqual([before, true])
    expect(page.at).toBeLessThan(2300)
    goesOn(300)
    expect([page.at, left(), stays()]).toEqual([2560, 0, true])
    goesOn(6000)
    expect([left(), vi.getTimerCount()]).toEqual([0, 0])
  },
)

test('when the keyboard goes and something else comes in its place, a page that has glided before stays at its end', () => {
  for (let wait = 0; wait < 600; wait += 50) {
    for (let ahead = 0; ahead < 16; ahead++) {
      const { grows, frame, drags, glides, goesOn, left, stays } = phone(true)
      drags(-400)
      glides()
      goesOn(wait)
      for (const [by, frames] of [
        [-312, ahead % 4],
        [140, ahead >> 2],
      ] as const) {
        grows(by)
        // So many frames the phone has it before the app hears of it.
        for (let n = 0; n < frames; n++) frame()
        goesOn(40)
      }
      goesOn(1500)
      expect([wait, ahead, left(), stays()]).toEqual([wait, ahead, 0, true])
    }
  }
})

test('a page that need not move, or has not moved yet, is sent from where it begins, and what comes next is not missed', () => {
  // A page of the iPhone begins above its bars.
  for (const [late, top] of [
    [true, 0],
    [false, -100],
  ] as const) {
    const chat = chatEnd(late, false)
    const sent: number[] = []
    let end: number = top
    const toEnd = (_glides: boolean, from = Number.NEGATIVE_INFINITY) => {
      if (end > from) sent.push(end)
      return end
    }
    // All of it is seen, so nobody says anything.
    chat.glides(toEnd)
    vi.advanceTimersByTime(500)
    end = top + 30
    chat.changed(() => toEnd(false))
    expect(sent.at(-1)).toBe(end)
    const other = chatEnd(late, false)
    sent.length = 0
    other.glides(toEnd)
    expect(sent).toEqual([end])
  }
})

test('who takes hold of a page that glides stops it there', () => {
  for (const by of [-30, 0, 30]) {
    const { page, comes, drags, glides, goesOn } = phone(true)
    drags(-2000)
    glides()
    goesOn(100)
    const at = page.at
    drags(by)
    comes(200)
    goesOn(3000)
    expect(page.at).toBe(at + by)
  }
})

test('a page that is more than a chat is left alone until the user does something there', () => {
  const toEnd = vi.fn(() => 300)
  const end = chatEnd(false, false)
  end.changed(toEnd)
  // So short that its end is always near, and the phone puts it in its place when it is shown.
  expect(end.moved({ all: 700, seen: SEEN, at: 0 })).toBe(false)
  end.changed(toEnd)
  expect(toEnd).not.toHaveBeenCalled()
  // They go nearly to its end themselves, all the way, and back.
  end.begins()
  expect(end.moved({ all: 1000, seen: SEEN, at: 290 })).toBe(false)
  end.changed(toEnd)
  expect(toEnd).not.toHaveBeenCalled()
  expect(end.moved({ all: 1000, seen: SEEN, at: 300 })).toBe(true)
  end.changed(toEnd)
  expect(toEnd).toHaveBeenCalledOnce()
  expect(end.moved({ all: 1000, seen: SEEN, at: 100 })).toBe(false)
  end.changed(toEnd)
  expect(toEnd).toHaveBeenCalledOnce()
  // Or they write there.
  const other = chatEnd(false, false)
  other.glides(toEnd)
  expect(other.moved({ all: 1000, seen: SEEN, at: 300 })).toBe(true)
  other.changed(toEnd)
  vi.runAllTimers()
  expect(toEnd).toHaveBeenCalledTimes(3)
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
  const { page, comes, drags, goesOn, stays } = phone(true)
  // With a very slow finger, a point of the screen at a time.
  drags(...Array<number>(480).fill(-0.25))
  expect(page.at).toBe(2180)
  expect(stays()).toBe(false)
  comes(900)
  goesOn(3000)
  expect(page.at).toBe(2180)
  // Nearly the end is not the end yet, and at the end it stays there again.
  drags(300, 700)
  expect([page.at, stays()]).toEqual([3180, false])
  drags(100)
  expect([page.at, stays()]).toEqual([3200, true])
  comes(200)
  goesOn(200)
  expect(page.at).toBe(3400)
})

test.each([
  ['Android', true],
  ['an iPhone', false],
])('on %s who goes up with a finger, however little, is left there while more comes', (_name, late) => {
  for (const by of [2, 12, 40, 59]) {
    const { page, comes, drags, goesOn, left, stays } = phone(late)
    // The bot writes, a line each second.
    const writes = () => {
      for (let n = 0; n < 4; n++) {
        comes(24)
        goesOn(1000)
      }
    }
    writes()
    expect(page.at).toBe(2396)
    drags(-by)
    writes()
    expect([by, page.at, stays()]).toEqual([by, 2396 - by, false])
    // Down again, but not to the end.
    drags(96)
    writes()
    expect([by, page.at, stays()]).toEqual([by, 2492 - by, false])
    // And all the way.
    drags(900)
    writes()
    expect([by, left(), stays()]).toEqual([by, 0, true])
  }
})

test.each([
  ['Android', true],
  ['an iPhone', false],
])(
  'on %s the end comes to who went up a little as something goes, and that is no way of theirs to it',
  (_name, late) => {
    for (const by of [2, 12, 40, 59]) {
      const { page, comes, drags, goesOn, left, stays } = phone(late)
      drags(-by)
      // While the bot thinks there are some points, and what it does comes in their place, and then what it says.
      for (const [goes, more] of [
        [-28, 1],
        [-56, 30],
      ] as const) {
        comes(goes)
        goesOn(200)
        const at = page.at
        comes(more - goes)
        goesOn(200)
        comes(24)
        goesOn(1000)
        expect([by, page.at, stays()]).toEqual([by, at, false])
      }
      // To its end they go themselves.
      drags(900)
      comes(24)
      goesOn(1000)
      expect([by, left(), stays()]).toEqual([by, 0, true])
    }
  },
)

test.each([
  ['Android', true],
  ['an iPhone', false],
])(
  'on %s who moves the page a little with the keyboard there, which goes then, sees its end and what comes',
  (_name, late) => {
    const { comes, drags, goesOn, left, stays } = phone(late)
    comes(232)
    goesOn(200)
    drags(-40)
    expect(stays()).toBe(false)
    comes(-232)
    goesOn(200)
    expect([left(), stays()]).toEqual([0, true])
    comes(140)
    goesOn(1000)
    expect([left(), stays()]).toEqual([0, true])
  },
)

test('where the phone itself moves a page a little, without a finger on it, nobody has gone up', () => {
  for (const late of [true, false]) {
    const { comes, moves, drags, glides, goesOn, left, stays } = phone(late)
    moves(-50)
    comes(24)
    goesOn(200)
    expect([left(), stays()]).toEqual([0, true])
    // Also where they had theirs on it, until they asked for the end.
    drags(-50)
    expect(stays()).toBe(false)
    glides()
    goesOn(1000)
    moves(-50)
    expect(stays()).toBe(true)
    // Who hears the page goes up in larger steps, and a press on the clock of an iPhone leads to its top.
    moves(-50)
    expect(stays()).toBe(false)
  }
})

test('a way back shows to who went up once something came, and without that only from far enough', () => {
  const { chat, page, comes, drags, goesOn } = phone(true)
  const needsWay = () => chat.needsWay(page.all - page.seen)
  // It is on its way there itself.
  chat.came()
  expect(chat.needsWay(5000)).toBe(false)
  drags(-20)
  expect(needsWay()).toBe(false)
  // What covers more of the page, like a second line in the message box, is nothing new.
  comes(39)
  goesOn(100)
  expect(needsWay()).toBe(false)
  comes(1)
  goesOn(100)
  expect(needsWay()).toBe(true)
  drags(1)
  expect(needsWay()).toBe(false)
  drags(-500)
  expect(needsWay()).toBe(true)
  drags(900)
  expect(needsWay()).toBe(false)
  // Some points above its end, and something comes. They go nearer and up again, and then to the end.
  drags(-5)
  expect(needsWay()).toBe(false)
  chat.came()
  for (const by of [0, 3, -10]) {
    drags(by)
    expect([by, needsWay()]).toEqual([by, true])
  }
  for (const seen of [() => drags(900), chat.wanted]) {
    seen()
    expect(needsWay()).toBe(false)
    drags(-5)
    expect(needsWay()).toBe(false)
    chat.came()
    expect(needsWay()).toBe(true)
  }
})

test('who reads on where the end was before is left there as well', () => {
  const { page, comes, drags, goesOn, stays } = phone(true)
  comes(200)
  goesOn(6000)
  drags(-200)
  expect(stays()).toBe(false)
  comes(900)
  goesOn(200)
  expect(page.at).toBe(2300)
})

test('who moves it while it is on its way is not pulled along', () => {
  const { page, comes, frame, drags, goesOn, stays } = phone(true)
  comes(500)
  frame()
  drags(-10)
  expect(stays()).toBe(false)
  goesOn(6000)
  expect(page.at).toBe(2290)
})

test('a phone that draws in two steps what the app hears of as one still goes to the end', () => {
  const { chat, drags } = phone(true)
  // Also once a finger was on it, so that a step back may be one of theirs.
  drags(-30, 90)
  const toEnd = vi.fn(() => 2800)
  chat.changed(toEnd)
  expect(chat.moved({ all: 2600, seen: SEEN, at: 1900 })).toBe(true)
  vi.advanceTimersByTime(100)
  expect(toEnd.mock.calls.length).toBeGreaterThan(1)
})

test('what the user writes brings them to the end from wherever they read', () => {
  const { chat, comes, drags, goesOn, left, stays } = phone(true)
  drags(-1500)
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
  const chat = chatEnd(true)
  chat.changed(toEnd)
  vi.runAllTimers()
  expect(toEnd.mock.calls.length).toBeLessThan(12)
  toEnd.mockClear()
  // Also when they press twice.
  chat.glides(toEnd)
  chat.glides(toEnd)
  expect(vi.getTimerCount()).toBe(1)
  vi.runAllTimers()
  expect(toEnd.mock.calls.length).toBeLessThan(20)
  for (const begins of ['changed', 'glides'] as const) {
    toEnd.mockClear()
    const gone = chatEnd(true)
    gone[begins](toEnd)
    gone.gone()
    vi.runAllTimers()
    expect(toEnd).toHaveBeenCalledOnce()
  }
})
