// @vitest-environment jsdom
import { act, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import type { MenuRow } from '../src/renderer/parts/Menu.tsx'

// Who works with the keys keeps their place in a list: the menu of a row gives them back to that row, and when the row
// goes by what was picked in it, like Hide, to the one beside it. Without that they would start again at the top of the
// window after each task that they hide.

const load = async () => ({
  ...(await import('../src/renderer/parts/useRowMenu.tsx')),
  ...(await import('../src/renderer/parts/Confirm.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  HTMLElement.prototype.scrollIntoView ??= () => {}
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

/** What the test does with the list from outside, as the engine would: which rows it has. */
let setRows: (names: string[]) => void = () => {}

/** Rows as in the sidebar: a line that holds the button of its name and the one that opens its menu. */
function Rows({ names, actions }: { names: string[]; actions: (name: string) => MenuRow[] }): ReactNode {
  const [rows, set] = useState(names)
  setRows = set
  const menu = app.useRowMenu()
  return createElement(
    'div',
    null,
    rows.map((name) =>
      createElement(
        'div',
        { key: name },
        createElement('button', { type: 'button' }, name),
        createElement(
          'button',
          {
            type: 'button',
            'aria-label': `Menu of ${name}`,
            onClick: (event: { currentTarget: HTMLElement }) =>
              menu.open(name, actions(name), event.currentTarget.parentElement as HTMLElement),
          },
          '…',
        ),
      ),
    ),
    menu.menu,
  )
}

/** The dialog that a row of a menu opens, like that of an archive that would lose files. */
function Asking({ hand, onConfirm }: { hand: (ask: () => void) => void; onConfirm: () => void }): ReactNode {
  const [open, setOpen] = useState(false)
  hand(() => setOpen(true))
  if (!open) return null
  const more = { title: 'Sure?', children: 'It goes.', action: 'Yes', onConfirm: async () => onConfirm() }
  return createElement(app.Confirm, { ...more, onClose: () => setOpen(false) })
}

async function list(names: string[], actions: (name: string) => MenuRow[], beside: ReactNode = null) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(createElement('div', null, createElement(Rows, { names, actions }), beside)))
  const button = (words: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (one) => one.textContent === words || one.getAttribute('aria-label') === words,
    ) as HTMLButtonElement
  return {
    button,
    /** Opens the menu of a row from its button, as Enter on it does. */
    openMenu: (name: string) =>
      act(async () => {
        button(`Menu of ${name}`).focus()
        button(`Menu of ${name}`).click()
      }),
    key: (name: string) =>
      act(
        async () =>
          void document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
          ),
      ),
    /** A press with the pointer, which a click by a key is not (`detail`). */
    point: (words: string) =>
      act(async () => void button(words).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))),
    now: (rows: string[]) => act(async () => setRows(rows)),
    has: () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent,
    menus: () => document.querySelectorAll('[role="menu"]').length,
  }
}

const NAMES = ['Footer', 'Login', 'Icons', 'Search']
const row = (name: string, onPick: () => void = () => {}): MenuRow => ({ key: name, name, onPick })

test('Escape and a row that was picked with the keys give them back to what opened the menu', async () => {
  const pick = vi.fn()
  const { openMenu, key, has, menus } = await list(NAMES, () => [row('Mark as unread', pick)])
  await openMenu('Login')
  expect(menus()).toBe(1)
  await key('Escape')
  expect([menus(), has()]).toEqual([0, 'Menu of Login'])
  await openMenu('Login')
  await key('ArrowDown')
  await key('Enter')
  expect(pick).toHaveBeenCalledTimes(1)
  expect([menus(), has()]).toEqual([0, 'Menu of Login'])
})

test('a row that goes gives the keys to the next one that is still there, or to the one before at the end', async () => {
  const { openMenu, key, now, has } = await list(NAMES, () => [row('Hide')])
  await openMenu('Login')
  await key('ArrowDown')
  await key('Enter')
  // The engine says it a moment later, and takes another one with it, like a task of a main chat.
  expect(has()).toBe('Menu of Login')
  await now(['Footer', 'Search'])
  expect(has()).toBe('Search')
  await openMenu('Search')
  await key('ArrowDown')
  await key('Enter')
  await now(['Footer'])
  expect(has()).toBe('Menu of Footer')
})

test('they stay where the user went on to meanwhile, and where what was picked put them', async () => {
  const { openMenu, key, now, has, button } = await list(NAMES, () => [
    row('Hide'),
    row('Write', () => button('Icons').focus()),
  ])
  await openMenu('Login')
  await key('ArrowDown')
  await key('ArrowDown')
  await key('Enter')
  expect(has()).toBe('Icons')
  await openMenu('Login')
  await key('ArrowDown')
  await key('Enter')
  await act(async () => button('Footer').focus())
  await now(['Footer', 'Icons', 'Search'])
  expect(has()).toBe('Footer')
})

test('a dialog between the pick and the end does not lose the place', async () => {
  let ask = () => {}
  const done = vi.fn()
  const { openMenu, key, now, has, button } = await list(
    NAMES,
    () => [row('Archive', () => ask())],
    createElement(Asking, {
      hand: (open) => {
        ask = open
      },
      onConfirm: done,
    }),
  )
  await openMenu('Login')
  await key('ArrowDown')
  await key('Enter')
  expect(has()).toBe('Yes')
  // The list is drawn again while the dialog stands there.
  await now([...NAMES])
  await act(async () => button('Yes').click())
  expect(done).toHaveBeenCalledTimes(1)
  await now(['Footer', 'Icons', 'Search'])
  expect(has()).toBe('Icons')
})

test('the menu is as wide as its longest name needs, and never narrower than it was asked for', async () => {
  const { openMenu } = await list(NAMES, () => [row('Hide'), row('Change account of 24 tasks…')])
  await openMenu('Login')
  const menu = document.querySelector<HTMLElement>('[role="menu"]')
  // No layout is worked out here: with a width of its own, the name would be cut in the app.
  expect(menu?.style).toMatchObject({ minWidth: '230px', width: '' })
  expect(menu?.className).toContain('fits')
})

test('with the pointer nothing gets the keys, and a second press on the same button closes the menu', async () => {
  const { openMenu, point, now, has, menus, button } = await list(NAMES, () => [row('Hide')])
  await openMenu('Login')
  await point('Hide')
  expect(menus()).toBe(0)
  await now(['Footer', 'Icons', 'Search'])
  expect(document.activeElement).toBe(document.body)
  expect(has()).not.toBe('Icons')
  await openMenu('Icons')
  expect(menus()).toBe(1)
  await act(async () => button('Menu of Icons').click())
  expect(menus()).toBe(0)
})
