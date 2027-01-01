// @vitest-environment jsdom
import { act, createElement, type RefObject, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { openInPlace, showEnd, useStaysAtEnd } from '../src/renderer/task/at-end.ts'

/** What looks at the height of the box. In the app it does so once a frame, after the scrolls were told. */
let look: () => void = () => {}

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(changed: () => void) {
        look = changed
      }
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => document.body.replaceChildren())

interface Parts {
  scroller: RefObject<HTMLDivElement | null>
  following: RefObject<boolean>
  end: ReturnType<typeof useStaysAtEnd>
}

function Chat({ given }: { given: (parts: Parts) => unknown }) {
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const end = useStaysAtEnd(scroller, following)
  given({ scroller, following, end })
  return createElement('div', { ref: end.box })
}

/** A chat of 1000 px in a box of 600, which shows its end. */
function chat() {
  const size = { height: 600 }
  const seen: Parts[] = []
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  act(() => root.render(createElement(Chat, { given: (parts) => seen.push(parts) })))
  const { scroller, following, end } = seen[0] as Parts
  const box = scroller.current as HTMLDivElement
  Object.defineProperties(box, { clientHeight: { get: () => size.height }, scrollHeight: { value: 1000 } })
  look()
  return {
    ...{ size, box, following, scroller, byUser: () => end.byUser(box) },
    leave: () => act(() => root.unmount()),
  }
}

test('A chat that shows its end shows it also in a lower box', () => {
  const { size, box, leave, scroller } = chat()
  size.height = 400
  box.scrollTop = 400
  look()
  expect(box.scrollTop).toBe(1000)
  leave()
  expect(scroller.current).toBeNull()
})

test('What the user reads higher up stays where it is', () => {
  const { size, box, following } = chat()
  following.current = false
  box.scrollTop = 120
  size.height = 400
  look()
  expect(box.scrollTop).toBe(120)
})

test('A scroll that is told with another height is not one of the user, so the chat still follows', () => {
  const { size, byUser } = chat()
  expect(byUser()).toBe(true)
  size.height = 400
  expect(byUser()).toBe(false)
  look()
  expect(byUser()).toBe(true)
})

test('Words of it that the user selected stay under the mouse while more comes in, as if they had scrolled up', () => {
  const { box, following } = chat()
  // As the page of a chat hears where it is.
  box.addEventListener('scroll', () => {
    following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48
  })
  const said = (where: HTMLElement) => {
    const line = where.appendChild(document.createElement('p'))
    line.textContent = 'The list is there.'
    return line
  }
  const [words, other] = [said(box), said(document.body)]
  box.scrollTop = 380
  document.getSelection()?.selectAllChildren(words)
  // A line more, which is less than what counts as scrolled up: it stays there, and follows on once they are done.
  expect([showEnd(box, following), box.scrollTop]).toEqual([true, 380])
  box.scrollTop = 300
  expect([showEnd(box, following), box.scrollTop]).toEqual([false, 300])
  // Words that are selected elsewhere are nothing of this chat.
  following.current = true
  document.getSelection()?.selectAllChildren(other)
  expect([showEnd(box, following), box.scrollTop]).toEqual([true, 1000])
  document.getSelection()?.removeAllRanges()
  box.scrollTop = 300
  expect([showEnd(box, following), box.scrollTop]).toEqual([true, 1000])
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
