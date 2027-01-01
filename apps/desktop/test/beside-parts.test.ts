// @vitest-environment jsdom
import { act, type ComponentProps, createElement, type FunctionComponent } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import type { Bounds } from '../src/shared/browser.ts'
import { fillPage, settle, taskOf } from './chat-window.ts'
import { stands } from './states.ts'

// The parts of the chat that came in from the right, each by itself: its head, what makes room for it, and whose page of the
// browser the window shows. The whole window is in chat-from-the-right.test.ts.

/** Where the window put the page of a tab, in its order. */
const places = vi.hoisted((): [string | null, unknown][] => [])
vi.mock('../src/renderer/engine.ts', async (original) => ({
  ...(await original<object>()),
  bridge: {
    platform: 'darwin',
    browser: { place: (tab: string | null, bounds: unknown) => places.push([tab, bounds]) },
  },
}))

const { BesideHead } = await import('../src/renderer/shell/BesideHead.tsx')
const { TitleBar } = await import('../src/renderer/shell/TitleBar.tsx')
const { useYields } = await import('../src/renderer/shell/useYields.ts')
const { Slide, SLIDE_MS } = await import('../src/renderer/parts/Slide.tsx')
const { isFree, isTaken, placePage, putPageAway } = await import('../src/renderer/panel/placing.ts')

beforeAll(fillPage)
beforeEach(() => void places.splice(0))
afterEach(() => void vi.useRealTimers())

/** Draws a part, again with each change of what it gets. */
function drawn<Props extends object>(what: FunctionComponent<Props>, first: Props) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  let props = first
  const draw = (more: Partial<Props> = {}) => {
    props = { ...props, ...more }
    act(() => root.render(createElement(what, props)))
  }
  draw()
  onTestFinished(() => {
    act(() => root.unmount())
    holder.remove()
  })
  const named = (name: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLElement>('button, [role^="menuitem"]')].find(
      (one) => one.getAttribute('aria-label') === name || one.textContent?.trim() === name,
    )
  const press = (name: string) => {
    const found = named(name)
    if (!found) throw new Error(`There is no ${name}`)
    act(() => found.click())
  }
  return { holder, draw, named, press }
}

type Head = ComponentProps<typeof BesideHead>
const headOf = (more: Partial<Head> = {}): Head => ({
  ...{ task: taskOf('a', 'Prices', { state: stands('done') }), colour: 'red', project: 'shop', narrow: false },
  ...{ name: 'task', back: null, hidden: null, more: [], tools: null },
  ...{ onWhole: () => {}, onClose: () => {}, onRename: () => {} },
  ...more,
})

test('"Open task" always stands in the head with its words, however narrow it is, and for a chat it says so', () => {
  const onWhole = vi.fn()
  const { holder, draw, named, press } = drawn(BesideHead, headOf({ onWhole }))
  const words = () => named('Open task', holder)?.textContent
  expect(words()).toBe('Open task')
  draw({ narrow: true, tools: { open: false, onToggle: () => {}, dot: undefined } })
  expect(words()).toBe('Open task')
  // Nothing hides it until the pointer is there.
  expect(named('Open task', holder)?.closest('[hidden], [aria-hidden="true"]')).toBeNull()
  press('Open task')
  expect(onWhole).toHaveBeenCalledOnce()
  draw({ name: 'chat' })
  expect([words(), named('Open chat', holder)?.textContent]).toEqual([undefined, 'Open chat'])
})

test('The head says whose chat it is, how that stands and where it is from, with the way back in the panel', () => {
  const onBack = vi.fn()
  const { holder, draw, named, press } = drawn(BesideHead, headOf())
  expect([holder.querySelector('h2')?.textContent, holder.textContent]).toEqual(['Prices', 'PricesshopOpen task'])
  expect(holder.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Done')
  expect(named('Back to “The page of the rooms”', holder)).toBeUndefined()
  draw({ back: { title: 'The page of the rooms', onBack } })
  press('Back to “The page of the rooms”')
  expect(onBack).toHaveBeenCalledOnce()
  // Without room its project goes before its name does.
  draw({ narrow: true })
  expect(holder.textContent).toBe('PricesOpen task')
  expect(holder.querySelector('h2')?.title).toBe('Prices\nshop')
})

test('What is done with its tools is a button, and where there is no room the first row of its menu', () => {
  const onToggle = vi.fn()
  const tools = { open: false, onToggle, dot: 'The agent used the browser' }
  const { holder, draw, named, press } = drawn(BesideHead, headOf({ tools }))
  press('Tool panel')
  expect(onToggle).toHaveBeenCalledOnce()
  expect(named('Tool panel', holder)?.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(tools.dot)
  draw({ narrow: true })
  expect(named('Tool panel', holder)).toBeUndefined()
  // The dot goes where the tools are then.
  expect(named('More', holder)?.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(tools.dot)
  press('More')
  const row = () =>
    [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((one) =>
      one.textContent?.includes('Tool panel'),
    )
  // With what these are in full below it: nothing of that is cut.
  expect(row()?.textContent).toBe('Tool panelChanges, files, terminal and browser')
  act(() => row()?.click())
  expect(onToggle).toHaveBeenCalledTimes(2)
  // An archived task has no folder to look into.
  draw({ tools: null })
  press('More')
  expect([named('Rename') !== undefined, row()]).toEqual([true, undefined])
})

test('A task gets another name in the head, and Esc there closes only the field', async () => {
  const onRename = vi.fn()
  const { holder, press } = drawn(BesideHead, headOf({ onRename }))
  const field = () => holder.querySelector<HTMLInputElement>('input[aria-label="Name of the task"]')
  const rename = async (words: string, key: string) => {
    press('More')
    press('Rename')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    act(() => {
      set?.call(field(), words)
      field()?.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void field()?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
    await settle()
  }
  await rename('Prices with tax', 'Escape')
  expect([field(), onRename.mock.calls]).toEqual([null, []])
  await rename('Prices with tax', 'Enter')
  expect([field(), onRename.mock.calls]).toEqual([null, [['Prices with tax']]])
  // The same name is none.
  await rename(' Prices ', 'Enter')
  expect(onRename).toHaveBeenCalledOnce()
})

test('One that the user hid says so in the head, and a press shows it again', () => {
  const onShow = vi.fn()
  const { press } = drawn(BesideHead, headOf({ hidden: { words: 'Hidden by you', onShow } }))
  press('Hidden by you. Show it again')
  expect(onShow).toHaveBeenCalledOnce()
})

test('The title bar has the way back to what was there before a chat got the whole page', () => {
  const onBack = vi.fn()
  const { holder, draw, press } = drawn(TitleBar, { kind: 'page', icon: 'icon.svg', title: 'Board' })
  expect(holder.querySelectorAll('button')).toHaveLength(0)
  draw({ back: { title: 'Board', onBack }, title: 'Prices' })
  press('Back to “Board”')
  expect(onBack).toHaveBeenCalledOnce()
})

/** What stands beside the chat of a page, as it says how it is. */
function Beside({
  open,
  crowded,
  onOpen,
  says,
}: {
  open: boolean
  crowded: boolean
  onOpen: (open: boolean) => void
  says: { now: ReturnType<typeof useYields> | null }
}) {
  says.now = useYields(open, onOpen, crowded)
  return null
}
function yields(first: boolean) {
  const says: { now: ReturnType<typeof useYields> | null } = { now: null }
  let open = first
  const onOpen = (next: boolean) => {
    open = next
    draw({ open })
  }
  const { draw } = drawn(Beside, { open, crowded: false, onOpen, says })
  return {
    is: () => {
      const { shows, over, waits } = says.now ?? {}
      return [shows && 'shows', over && 'over its chat', waits && 'waits'].filter(Boolean).join(', ')
    },
    crowded: (now: boolean) => draw({ crowded: now }),
    set: (next: boolean) => act(() => says.now?.set(next)),
    open: () => open,
  }
}

test('The tools give way to the chat that comes in, and are there again as they were when it goes', () => {
  const { is, crowded, open } = yields(true)
  expect(is()).toBe('shows')
  crowded(true)
  expect([is(), open()]).toEqual(['waits', true])
  crowded(false)
  expect(is()).toBe('shows')
})

test('Without the room the user can lay them over their own chat, which changes nothing of how they left them', () => {
  const { is, crowded, set, open } = yields(true)
  crowded(true)
  set(true)
  expect(is()).toBe('shows, over its chat')
  set(false)
  expect([is(), open()]).toEqual(['waits', true])
  crowded(false)
  expect(is()).toBe('shows')
})

test('Tools that were closed stay closed, unless the user opened them meanwhile and looks at them', () => {
  const closed = yields(false)
  closed.crowded(true)
  closed.crowded(false)
  expect([closed.is(), closed.open()]).toEqual(['', false])
  const looked = yields(false)
  looked.crowded(true)
  looked.set(true)
  expect([looked.is(), looked.open()]).toEqual(['shows, over its chat', false])
  looked.crowded(false)
  expect([looked.is(), looked.open()]).toEqual(['shows', true])
})

test('A panel that only waits keeps what is in it, like a running terminal, and one that closes lets it go', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] })
  const { holder, draw } = drawn(Slide, {
    ...{ open: true, side: 'right', width: 340 },
    children: createElement('input', { 'aria-label': 'terminal' }),
  })
  const field = holder.querySelector('input')
  const goes = () => act(() => void vi.advanceTimersByTime(SLIDE_MS * 5))
  draw({ open: false, keeps: true })
  goes()
  expect(holder.querySelector('input')).toBe(field)
  // Nobody reaches it meanwhile.
  expect(field?.closest('[inert]')).not.toBeNull()
  draw({ open: true, keeps: false })
  goes()
  expect([holder.querySelector('input') === field, field?.closest('[inert]')]).toEqual([true, null])
  draw({ open: false })
  goes()
  expect(holder.querySelector('input')).toBeNull()
  // One that waited, and whose chat goes for good.
  draw({ open: true })
  goes()
  draw({ open: false, keeps: true })
  goes()
  draw({ keeps: false })
  goes()
  expect(holder.querySelector('input')).toBeNull()
})

test('The window shows one page of the browser, and a tool puts away only its own', () => {
  const at: Bounds = { x: 0, y: 0, width: 400, height: 300 }
  const [left, right] = [{}, {}]
  expect([isFree(), isTaken(left)]).toEqual([true, false])
  placePage(left, 'tab-a', at)
  expect([isFree(), isTaken(left), isTaken(right)]).toEqual([false, false, true])
  // The chat beside it shows its own page now, which that of the other one does not take away when it closes.
  placePage(right, 'tab-b', at)
  putPageAway(left)
  expect([places, isTaken(left)]).toEqual([
    [
      ['tab-a', at],
      ['tab-b', at],
    ],
    true,
  ])
  putPageAway(right)
  expect([places.at(-1), isFree()]).toEqual([[null, null], true])
  // Under a menu only its picture shows, and it is still that of this tool.
  placePage(left, 'tab-a', null)
  expect([places.at(-1), isFree()]).toEqual([['tab-a', null], false])
  putPageAway(left)
})
