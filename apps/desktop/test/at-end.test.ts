// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { openInPlace, useAtEnd, wayBackShows } from '../src/renderer/task/at-end.ts'

/** What looks at the heights of these parts. In the app it does so once a frame, after the scrolls were told. */
const looks = new Map<Element, () => void>()

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly changed: () => void
      constructor(changed: () => void) {
        this.changed = changed
      }
      observe(part: Element) {
        looks.set(part, this.changed)
      }
      disconnect() {}
    },
  )
})
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

type AtItsEnd = ReturnType<typeof useAtEnd>

/** `last`: its last block. `given` gets what the page has of it, each time that it is drawn. */
function Chat({ last, given }: { last: string; given: (its: AtItsEnd) => void }) {
  const its = useAtEnd(last)
  given(its)
  return createElement(
    'div',
    { ref: its.end.box, onScroll: (event) => void its.end.scrolled(event) },
    createElement('p', null, 'What the agent said'),
  )
}

/** A chat of 1000 px in a box of 600, which shows its end. */
function chat() {
  const size = { box: 600, all: 1000 }
  const drawn: AtItsEnd[] = []
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const draw = (last: string) =>
    act(() => root.render(createElement(Chat, { last, given: (its) => void drawn.push(its) })))
  draw('first')
  const { end } = drawn[0] as AtItsEnd
  const box = end.scroller.current as HTMLElement
  let top = 0
  Object.defineProperties(box, {
    clientHeight: { get: () => size.box },
    scrollHeight: { get: () => size.all },
    scrollTop: {
      get: () => Math.min(top, size.all - size.box),
      set: (to: number) => {
        top = Math.max(0, Math.min(to, size.all - size.box))
      },
    },
  })
  const look = (part: Element = box) => act(() => looks.get(part)?.())
  look()
  return {
    ...{ box, size, end, look },
    /** How far it is above its end. */
    below: () => size.all - box.scrollTop - size.box,
    up: () => drawn.at(-1)?.up,
    /** The user moves it by so much. */
    goes: (by: number) => {
      box.scrollTop += by
      act(() => void box.dispatchEvent(new Event('scroll')))
    },
    /** So many more px of the chat, as a block of its own. */
    comes: (height: number, block: string = crypto.randomUUID()) => {
      size.all += height
      draw(block)
      act(() => void end.look())
    },
    turns: (deltaY: number) => act(() => void box.dispatchEvent(new WheelEvent('wheel', { deltaY }))),
    presses: (key: string, on: EventTarget = document.body, more: KeyboardEventInit = {}) =>
      act(() => void on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...more }))),
    /** So long that whatever the user began has moved it. */
    waits: () => act(() => void vi.advanceTimersByTime(300)),
    leave: () => act(() => root.unmount()),
  }
}

test('A chat that shows its end goes on with what comes, and shows it also in a lower box', () => {
  const { size, below, comes, look, leave, end } = chat()
  expect(below()).toBe(0)
  comes(60)
  expect(below()).toBe(0)
  size.box = 400
  look()
  expect(below()).toBe(0)
  leave()
  expect(end.scroller.current).toBeNull()
})

test('Whoever went up, however little, stays there whatever comes, until they are at the end again themselves', () => {
  for (const by of [-3, -20, -47, -400]) {
    const { box, size, goes, comes, look, below, up } = chat()
    goes(by)
    const { scrollTop } = box
    comes(60)
    comes(500)
    size.box = 380
    look()
    expect(box.scrollTop).toBe(scrollTop)
    expect(up()).not.toBeNull()
    // Nearly there is not there.
    goes(below() - 10)
    comes(60)
    expect(below()).toBe(70)
    goes(70)
    expect(up()).toBeNull()
    comes(60)
    expect(below()).toBe(0)
  }
})

test('Parts of a pixel are no way up: a screen does not always show the very end', () => {
  const { goes, comes, below } = chat()
  goes(-1.5)
  comes(60)
  expect(below()).toBe(0)
})

test('What comes right after a wheel or a key began to go up does not end that', () => {
  const ways: ((its: ReturnType<typeof chat>) => void)[] = [
    ({ turns }) => turns(-4),
    ({ presses }) => presses('PageUp'),
    ({ presses }) => presses('Home'),
    ({ presses }) => presses('ArrowUp'),
    ({ presses }) => presses(' ', document.body, { shiftKey: true }),
    // Its scroll bar.
    ({ box }) => act(() => void box.dispatchEvent(new Event('pointerdown'))),
  ]
  for (const begins of ways) {
    const its = chat()
    const { scrollTop } = its.box
    begins(its)
    its.comes(60)
    expect(its.box.scrollTop).toBe(scrollTop)
    its.goes(-30)
    its.waits()
    its.comes(60)
    expect(its.box.scrollTop).toBe(scrollTop - 30)
    // Nothing moved by it, like at a chat that fits: then it goes on as before.
    const other = chat()
    begins(other)
    other.comes(60)
    other.waits()
    expect(other.below()).toBe(0)
  }
})

test('A key in a field and a press on what stands in the chat move nothing, so nothing waits for them', () => {
  const { box, presses, comes, below } = chat()
  presses('ArrowUp', document.body.appendChild(document.createElement('textarea')))
  comes(60)
  expect(below()).toBe(0)
  act(() => void box.firstElementChild?.dispatchEvent(new Event('pointerdown', { bubbles: true })))
  comes(60)
  expect(below()).toBe(0)
})

test('Where something got lower the end shows too, and follows only once they want to go there', () => {
  for (const wants of ['wheel', 'key'] as const) {
    const { size, goes, comes, below, up, turns, presses } = chat()
    goes(-50)
    expect(up()).toMatchObject({ end: 'near' })
    // A step folds, so the browser shows what there is, and tells it as a scroll.
    size.all -= 200
    goes(0)
    expect([below(), up()?.end]).toEqual([0, 'shows'])
    comes(60)
    expect(below()).toBe(60)
    goes(60)
    goes(-50)
    size.all -= 100
    goes(0)
    // There is nothing further down to which it would scroll.
    if (wants === 'wheel') turns(40)
    else presses('End')
    expect(up()).toBeNull()
    comes(60)
    expect(below()).toBe(0)
  }
})

test('The end goes on while they are on their way to it, and they come to it all the same', () => {
  for (const goesDown of ['End', 'wheel'] as const) {
    const { goes, comes, below, up, presses, turns } = chat()
    goes(-300)
    if (goesDown === 'wheel') turns(300)
    else presses('End')
    // What an agent writes meanwhile: the browser stops where the end was when they began.
    comes(60)
    expect(below()).toBe(360)
    goes(120)
    expect(below()).toBe(240)
    goes(180)
    expect([below(), up()]).toEqual([0, null])
    comes(60)
    expect(below()).toBe(0)
  }
})

test('Who goes down a little further up is pulled by nothing that comes above or below', () => {
  const { box, size, goes, comes, turns, up } = chat()
  goes(-300)
  turns(40)
  goes(40)
  // An earlier part of the chat comes in over it, and what they read goes down with it.
  size.all += 5000
  goes(5000)
  expect([box.scrollTop, up()?.end]).toEqual([5140, 'far'])
  comes(60)
  expect(box.scrollTop).toBe(5140)
  // What they ask for stands where the end once was.
  const other = chat()
  other.goes(-300)
  other.presses('ArrowDown')
  other.comes(600)
  act(() => other.end.leave())
  other.goes(300)
  other.comes(60)
  expect(other.below()).toBe(660)
})

test('Behind a file that is shown in its place the chat keeps where they read and what is new', () => {
  const { box, size, goes, comes, look, up, presses } = chat()
  comes(60, 'read')
  goes(-40)
  comes(60, 'new')
  const [{ scrollTop }, { box: high, all }] = [box, { ...size }]
  Object.assign(size, { box: 0, all: 0 })
  look()
  size.all = -60
  comes(60, 'newer')
  // In the file, which has keys of its own.
  presses('PageDown')
  Object.assign(size, { box: high, all: all + 60 })
  look()
  expect(box.scrollTop).toBe(scrollTop)
  expect(up()).toEqual({ end: 'near', since: 'read' })
})

test('A step that folds while the chat follows does not end that', () => {
  const { size, goes, comes, below, up } = chat()
  size.all -= 250
  goes(0)
  expect(up()).toBeNull()
  comes(60)
  expect(below()).toBe(0)
})

test('A scroll that is told with another height is not one of the user, so the chat still follows', () => {
  const { size, box, end, look, comes, below } = chat()
  const told = () => end.scrolled({ isTrusted: true })
  expect(told()).toBe(true)
  size.box = 400
  box.scrollTop -= 30
  expect(told()).toBe(false)
  look()
  expect(told()).toBe(true)
  comes(60)
  expect(below()).toBe(0)
})

test('What gets its height later, like a picture, moves the chat only where it shows its end', async () => {
  const { box, size, look, goes, below } = chat()
  const [whole] = box.children as unknown as [Element]
  size.all += 300
  look(whole)
  expect(below()).toBe(0)
  goes(-40)
  size.all += 300
  look(whole)
  expect(below()).toBe(340)
  // Also what is there only later.
  goes(340)
  const later = box.appendChild(document.createElement('p'))
  await act(async () => {})
  size.all += 200
  look(later)
  expect(below()).toBe(0)
})

test('Words that they have selected do not go from under the mouse', () => {
  const { box, comes, below, up, end, goes } = chat()
  const selects = () => document.getSelection()?.selectAllChildren(box.firstElementChild as Element)
  selects()
  comes(60)
  expect([below(), up()?.end]).toEqual([60, 'near'])
  // Also once they let go of them: nobody went to the end.
  document.getSelection()?.removeAllRanges()
  comes(60)
  expect(below()).toBe(120)
  goes(120)
  // Words elsewhere hold nothing up, and with their own message they are done with these.
  document.getSelection()?.selectAllChildren(document.body.appendChild(document.createElement('p')))
  comes(60)
  expect(below()).toBe(0)
  selects()
  act(() => end.follow())
  comes(60)
  expect(below()).toBe(0)
})

test('What they send shows the end, but not once they went up while it was on its way', () => {
  const { end, goes, comes, below } = chat()
  goes(-300)
  let sent = end.sending()
  act(() => sent())
  expect(below()).toBe(0)
  sent = end.sending()
  goes(-300)
  act(() => sent())
  comes(60)
  expect(below()).toBe(360)
})

test('The way back says what came since the end last showed, and shows when there is something to go to', () => {
  const { goes, comes, up, size } = chat()
  comes(60, 'read')
  goes(-30)
  expect(up()).toEqual({ end: 'near', since: 'read' })
  comes(60, 'new')
  expect(up()).toEqual({ end: 'near', since: 'read' })
  comes(100, 'newer')
  expect(up()).toEqual({ end: 'far', since: 'read' })
  // The end shows by itself, so they have seen it.
  size.all -= 400
  goes(0)
  expect(up()).toEqual({ end: 'shows', since: 'newer' })

  const near = { end: 'near', since: 'read' } as const
  expect(wayBackShows(null, 0, true)).toBe(false)
  expect(wayBackShows(near, 0, false)).toBe(false)
  expect(wayBackShows(near, 1, false)).toBe(true)
  // What an agent writes on is no new block, and they would not see it.
  expect(wayBackShows(near, 0, true)).toBe(true)
  expect(wayBackShows({ ...near, end: 'shows' }, 0, true)).toBe(false)
  expect(wayBackShows({ ...near, end: 'far' }, 0, false)).toBe(true)
})

test('They have left the chat alone until they move it, press or type in it, or ask for a place of it', () => {
  const { end, box, size, comes, look, turns, presses } = chat()
  const field = box.appendChild(document.createElement('input'))
  const did = (...all: (() => void)[]) =>
    all.map((does) => {
      const isAlone = end.leftAlone()
      does()
      return !isAlone()
    })
  const gets = (height: number) => {
    size.box = height
    look()
  }
  // What comes, a lower box and what they write to its agent are nothing that they do with the chat.
  const others = [() => comes(60), () => gets(500), () => presses('a')]
  expect(did(...others)).toEqual(others.map(() => false))
  const theirs = [
    () => turns(-90),
    () => presses('PageUp'),
    () => presses('a', field),
    () => void box.dispatchEvent(new Event('pointerdown')),
    () => act(() => end.leave()),
    () => act(() => end.follow()),
  ]
  expect(did(...theirs)).toEqual(theirs.map(() => true))
})

test('Who does not go to what they asked for stays where they are, and the chat goes on only from its end', () => {
  const { end, comes, goes, below } = chat()
  act(() => end.leave())
  act(() => end.stay())
  comes(60)
  expect(below()).toBe(0)
  act(() => end.leave())
  comes(60)
  act(() => end.stay())
  comes(60)
  expect(below()).toBe(120)
  goes(-30)
  act(() => end.stay())
  comes(60)
  expect(below()).toBe(210)
})

test('What they asked for further up is not left for what comes', () => {
  const { box, end, comes, goes } = chat()
  act(() => end.leave())
  // It was at the end, and goes there only now.
  goes(-200)
  const { scrollTop } = box
  comes(60)
  expect(box.scrollTop).toBe(scrollTop)
})

/**
 * A line of 30 px in a box that shows 600 px, from 50 px under the top of the window, and `height` of it with what the
 * press opens. How far the box moved.
 */
function opening([top, height]: [number, number], open = true) {
  const box = document.body.appendChild(document.createElement('div'))
  const told = vi.fn()
  box.style.overflowY = 'auto'
  box.scrollTop = 5000
  box.addEventListener('scroll', told)
  box.getBoundingClientRect = () => ({ top: 50, bottom: 650, height: 600 }) as DOMRect
  const whole = box.appendChild(document.createElement('div')).appendChild(document.createElement('section'))
  let now = open ? 30 : height
  whole.getBoundingClientRect = () => ({ top, bottom: top + now, height: now }) as DOMRect
  const change = vi.fn((is: boolean) => {
    now = is ? height : 30
  })
  openInPlace(whole, open, change)
  expect(change).toHaveBeenCalledExactlyOnceWith(open)
  // It is told where it is once, moved or not: else a chat goes on to its end, which it showed before.
  expect(told).toHaveBeenCalledTimes(open ? 1 : 0)
  return box.scrollTop - 5000
}

test('What was opened shows whole where there is room for it, and what the user sees moves no further than that', () => {
  expect(opening([200, 300])).toBe(0)
  expect(opening([500, 300])).toBe(190)
  expect(opening([60, 300])).toBe(-30)
})

test('What is higher than the box shows from its beginning, also when it reaches over both of its edges', () => {
  expect(opening([500, 900])).toBe(410)
  expect(opening([60, 900])).toBe(-30)
})

test('What is folded moves nothing: its line stays under the pointer', () => {
  expect(opening([500, 300], false)).toBe(0)
  expect(opening([60, 900], false)).toBe(0)
})

test('Where nothing scrolls it only opens', () => {
  const alone = document.body.appendChild(document.createElement('div'))
  for (const whole of [alone, null]) {
    const change = vi.fn()
    openInPlace(whole, true, change)
    expect(change).toHaveBeenCalledExactlyOnceWith(true)
  }
})
