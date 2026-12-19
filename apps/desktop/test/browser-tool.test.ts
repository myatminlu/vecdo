// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { Browsed } from '../src/renderer/panel/browsed.ts'
import type { BrowserState } from '../src/shared/browser.ts'

let BrowserTool: typeof import('../src/renderer/panel/BrowserTool.tsx').BrowserTool

const calls = {
  go: [] as Array<[string, string]>,
  place: [] as Array<[string | null, unknown]>,
  close: [] as string[],
}
const listeners = new Set<(tab: string, state: BrowserState) => void>()
const states = new Map<string, BrowserState>()

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = () => {}
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 500 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 400 })
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({ left: 10, top: 10, width: 500, height: 400, right: 510, bottom: 410, x: 10, y: 10, toJSON: () => {} }) as DOMRect
  ;(window as unknown as { vecdo: unknown }).vecdo = {
    platform: 'darwin',
    home: '/Users/me',
    browser: {
      go: (tab: string, url: string) => {
        calls.go.push([tab, url])
      },
      act: () => {},
      place: (tab: string | null, bounds: unknown) => {
        calls.place.push([tab, bounds])
      },
      state: async (tab: string) => states.get(tab) ?? null,
      still: async () => null,
      openOutside: () => {},
      close: (tab: string) => {
        calls.close.push(tab)
      },
      keep: () => {},
      clear: async () => {},
      onState: (fn: (tab: string, state: BrowserState) => void) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      onKey: () => () => {},
      imports: {
        available: false,
        profiles: async () => [],
        sites: async () => [],
        run: async () => {},
        imported: async () => [],
        remove: async () => {},
      },
    },
  }
  ;({ BrowserTool } = await import('../src/renderer/panel/BrowserTool.tsx'))
})

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  calls.go.length = 0
  calls.place.length = 0
  calls.close.length = 0
  listeners.clear()
  states.clear()
  localStorage.clear()
})

function emitState(tab: string, state: BrowserState) {
  states.set(tab, state)
  return act(async () => {
    for (const fn of listeners) fn(tab, state)
  })
}

const pageState = (url: string, title: string): BrowserState => ({
  url,
  title,
  loading: false,
  canGoBack: false,
  canGoForward: false,
  problem: null,
})

const raf = () => new Promise<void>((resolve) => setTimeout(resolve, 25))

test('BrowserTool creates, navigates, switches, retains across tasks, clears unread, and closes tabs', async () => {
  const pages = new Browsed()
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  const render = (task: string, unread = false) =>
    act(async () => {
      root.render(createElement(BrowserTool, { key: task, task, pages, unread }))
      await raf()
    })

  await render('shop', false)
  const tabs = () => [...holder.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  expect(tabs()).toHaveLength(1)
  expect(tabs()[0]?.textContent).toBe('Task browser')
  expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true')
  expect(holder.querySelector('button[aria-label^="Close "]')).toBeNull()

  await emitState('shop', pageState('http://localhost:3000/green', 'Green'))
  expect(tabs()[0]?.textContent).toBe('Green')

  // Create a second tab via +
  const addButton = holder.querySelector<HTMLButtonElement>('button[aria-label="New browser tab"]')
  await act(async () => {
    addButton?.click()
    await raf()
  })
  const extraId = pages.pages('shop').extra[0]
  if (!extraId) throw new Error('Expected extra browser tab id')
  expect(tabs()).toHaveLength(2)
  expect(tabs()[1]?.textContent).toBe('New tab')
  expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true')
  expect(calls.place.some(([t, b]) => t === null && b === null)).toBe(true)

  // Navigate in the new tab by typing in Address and pressing Enter
  const address = holder.querySelector<HTMLInputElement>('input[aria-label="Address"]')
  expect(address).toBeTruthy()
  const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  await act(async () => {
    address?.focus()
    setInputValue?.call(address, 'http://localhost:3000/red')
    address?.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    address?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await raf()
  })
  expect(calls.go).toContainEqual([extraId, 'http://localhost:3000/red'])

  await emitState(extraId, pageState('http://localhost:3000/red', 'Red'))
  await act(async () => {
    await raf()
  })
  expect(tabs()[1]?.textContent).toBe('Red')
  expect(calls.place.some(([t, b]) => t === extraId && b !== null)).toBe(true)

  // Switch back to primary Green tab
  await act(async () => {
    tabs()[0]?.click()
    await raf()
  })
  expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true')
  expect(calls.place.some(([t, b]) => t === 'shop' && b !== null)).toBe(true)
  expect(calls.close).toEqual([])

  // Select Red, switch to another task blog, and switch back to shop -> tabs and selection are retained
  await act(async () => {
    tabs()[1]?.click()
    await raf()
  })
  expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true')

  await render('blog', false)
  expect(tabs()).toHaveLength(1)
  expect(tabs()[0]?.textContent).toBe('Task browser')

  await render('shop', false)
  expect(tabs()).toHaveLength(2)
  expect(tabs()[0]?.textContent).toBe('Green')
  expect(tabs()[1]?.textContent).toBe('Red')
  expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true')

  // Unread activity on shop while extra tab Red is selected clears when clicking Green
  pages.watch('shop')
  pages.used('shop', { action: 'open', url: 'http://localhost:3000/green' })
  expect(pages.tabs().has('shop')).toBe(true)
  await render('shop', true)
  await act(async () => {
    tabs()[0]?.click()
    await raf()
  })
  expect(pages.tabs().has('shop')).toBe(false)

  // Select Red and close it via × -> extra tab closes, shop primary stays
  await act(async () => {
    tabs()[1]?.click()
    await raf()
  })
  const closeRed = holder.querySelector<HTMLButtonElement>('button[aria-label="Close Red"]')
  expect(closeRed).toBeTruthy()
  await act(async () => {
    closeRed?.click()
    await raf()
  })
  expect(calls.close).toEqual([extraId])
  expect(tabs()).toHaveLength(1)
  expect(tabs()[0]?.textContent).toBe('Green')
  expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true')
  expect(calls.close).not.toContain('shop')
})
