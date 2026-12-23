// @vitest-environment jsdom
import { act, createElement, type RefObject, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { useStaysAtEnd } from '../src/renderer/task/at-end.ts'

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
