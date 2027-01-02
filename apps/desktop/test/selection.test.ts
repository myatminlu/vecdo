// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Place } from '../src/renderer/selection/store.ts'
import { TaskSelection } from '../src/renderer/selection/store.ts'

// Choosing tasks to do something with all of them (selection/): with the pointer, with the keys and by all that is there,
// in each list the same. What the screen does not show is never acted on, and is chosen again once it is there again.
// What is then done with them is in many.test.ts.

/** Two lists on one screen, like the sidebar and the Board, which can lose rows to a filter. */
function screen(lists: Record<string, string[]>) {
  const shown = structuredClone(lists)
  const selection = new TaskSelection(() => [...new Set(Object.values(shown).flat())])
  const places = Object.keys(lists).map((name): Place => ({ name, shown: () => shown[name] ?? [] }))
  const [first, second] = places
  for (const place of places) selection.add(place)
  /** Another filter: these are there now. */
  const show = async (name: string, ids: string[]) => {
    shown[name] = ids
    selection.changed()
    await Promise.resolve()
  }
  if (!first) throw new Error('a list')
  return { selection, first, second: second ?? first, shown, show, ids: () => selection.now().ids }
}

describe('the selection', () => {
  test('has what was picked one by one, in the order of the screen, and lets go what is picked again', () => {
    const { selection, first, ids } = screen({ sidebar: ['a', 'b', 'c', 'd'] })
    for (const id of ['c', 'a', 'd', 'c']) selection.toggle(id, first)
    expect(ids()).toEqual(['a', 'd'])
    selection.clear()
    expect(selection.now()).toMatchObject({ ids: [], asked: false, there: { count: 0, every: false } })
  })

  test('a range goes from the one picked last, and another one from there makes it longer or shorter', () => {
    const { selection, first, shown, ids } = screen({ sidebar: ['a', 'b', 'c', 'd', 'e', 'f'] })
    const list = shown.sidebar ?? []
    selection.toggle('f', first)
    selection.toggle('b', first)
    selection.reach('d', list, first)
    expect(ids()).toEqual(['b', 'c', 'd', 'f'])
    selection.reach('c', list, first)
    expect(ids()).toEqual(['b', 'c', 'f'])
    // To the other side of where it began, and what was picked before stays.
    selection.reach('a', list, first)
    expect(ids()).toEqual(['a', 'b', 'f'])
  })

  test('a range into another list, where nothing was picked, is only the one that was pressed', () => {
    const { selection, first, second, shown, ids } = screen({ sidebar: ['a', 'b'], board: ['x', 'y', 'z'] })
    selection.toggle('a', first)
    selection.reach('y', shown.board ?? [], second)
    expect(ids()).toEqual(['a', 'y'])
    selection.reach('z', shown.board ?? [], second)
    expect(ids()).toEqual(['a', 'y', 'z'])
  })

  test('what a filter leaves out is not acted on, is told, and is there again with the row', async () => {
    const { selection, first, ids, show } = screen({ sidebar: ['a', 'b', 'c'] })
    selection.chooseAll(first)
    expect(selection.now().there).toEqual({ count: 3, every: true })
    await show('sidebar', ['b'])
    expect([ids(), selection.now().all.size]).toEqual([['b'], 3])
    await show('sidebar', ['a', 'b', 'c'])
    expect(ids()).toEqual(['a', 'b', 'c'])
    // Once something was done with what was there, what was out of sight meanwhile is not chosen any more.
    await show('sidebar', ['b', 'c'])
    selection.keepShown()
    await show('sidebar', ['a', 'b', 'c'])
    expect(ids()).toEqual(['b', 'c'])
  })

  test('"Select all" is about the list in which the user chose last', () => {
    const { selection, first, second, ids } = screen({ sidebar: ['a', 'b'], board: ['b', 'c', 'd'] })
    selection.toggle('b', first)
    expect(selection.now().there).toEqual({ count: 2, every: false })
    selection.toggle('d', second)
    expect(selection.now().there).toEqual({ count: 3, every: false })
    selection.chooseAll()
    expect(ids()).toEqual(['b', 'c', 'd'])
    selection.chooseAll(first)
    expect(ids()).toEqual(['a', 'b', 'c', 'd'])
  })

  test('a list that draws only the first of its tasks chooses all that it found, and draws them', () => {
    const shown = ['a', 'b']
    const selection = new TaskSelection(() => shown)
    const draw = vi.fn(() => void shown.push('c'))
    selection.add({ name: 'archive', shown: () => shown, whole: { ids: ['a', 'b', 'c'], draw } })
    selection.toggle('a')
    expect(selection.now().there).toEqual({ count: 3, every: false })
    selection.chooseAll()
    expect(draw).toHaveBeenCalledOnce()
    expect(selection.now()).toMatchObject({ ids: ['a', 'b', 'c'], there: { every: true } })
  })

  test('is over once the last one is gone or done, and says a change once', async () => {
    const { selection, first, show } = screen({ sidebar: ['a', 'b', 'c'] })
    const heard = vi.fn()
    selection.ask('sidebar')
    selection.toggle('a', first)
    selection.toggle('b', first)
    selection.take(true)
    selection.subscribe(heard)
    selection.drop(['a', 'nothing'])
    expect([selection.now().ids, selection.now().asked, selection.now().along]).toEqual([['b'], true, true])
    selection.drop(['nothing'])
    expect(heard).toHaveBeenCalledOnce()
    selection.drop(['b'])
    expect(selection.now()).toMatchObject({ ids: [], asked: false, along: false })
    // While nothing is chosen, rows that come and go are nobody's business.
    heard.mockClear()
    await show('sidebar', ['c'])
    expect(heard).not.toHaveBeenCalled()
  })
})

const load = async () => ({
  ...(await import('../src/renderer/selection/Selection.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

/** Lists of tasks as each place draws them: a line of a box and the button that opens the task. */
function List({ name, columns, onOpen }: { name: string; columns: string[][]; onOpen: (id: string) => void }) {
  // The list of the sidebar opens a page, and every other one a chat beside it.
  const place = app.usePlace(name, { beside: name !== 'sidebar' })
  const line = (id: string): ReactNode =>
    createElement(
      'div',
      { key: id, className: app.SELECT_LINE },
      createElement(app.SelectBox, { id, title: `Task ${id}` }),
      createElement('button', { type: 'button', 'data-select': id, onClick: () => onOpen(id) }, id),
      createElement('button', { type: 'button', 'data-more': id }, 'More'),
    )
  const lists = columns.map((ids, at) => createElement('div', { key: String(at), 'data-column': '' }, ids.map(line)))
  return createElement('div', place, lists)
}

async function drawn(lists: Record<string, string[][]>) {
  const selection = app.createSelection()
  const opened: string[] = []
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  const draw = (now: Record<string, string[][]>) =>
    act(async () => {
      const all = Object.entries(now).map(([name, columns]) =>
        createElement(List, { key: name, name, columns, onOpen: (id) => void opened.push(id) }),
      )
      root.render(createElement(app.SelectionContext.Provider, { value: selection }, all))
    })
  await draw(lists)
  const find = (what: string) => {
    const found = document.querySelector<HTMLElement>(what)
    if (!found) throw new Error(`no ${what}`)
    return found
  }
  const row = (id: string) => find(`[data-select="${id}"]`)
  const box = (id: string) => {
    const found = row(id).parentElement?.querySelector<HTMLElement>('[role="checkbox"]')
    if (!found) throw new Error(`no box of ${id}`)
    return found
  }
  const click = (on: HTMLElement, more: MouseEventInit = {}) =>
    act(
      async () =>
        void on.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...more })),
    )
  /** The key of a system for one more, as a Mac or any other has it. */
  const { onMac } = await import('../src/renderer/where.ts')
  const more = onMac ? { metaKey: true } : { ctrlKey: true }
  const key = (name: string, of: KeyboardEventInit = {}) =>
    act(async () => {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...of })
      document.activeElement?.dispatchEvent(event)
    })
  return { selection, opened, draw, row, box, find, click, key, more, ids: () => [...selection.now().ids] }
}

describe('a list', () => {
  test('opens a task with a plain click, also while some are chosen, and chooses with ⌘-click, Shift-click or the box', async () => {
    const { row, box, click, more, ids, opened } = await drawn({ sidebar: [['a', 'b', 'c', 'd']] })
    await click(row('a'))
    expect([opened, ids()]).toEqual([['a'], []])
    await click(row('b'), more)
    expect([opened, ids()]).toEqual([['a'], ['b']])
    await click(row('d'), { shiftKey: true })
    expect(ids()).toEqual(['b', 'c', 'd'])
    await click(box('c'))
    expect(ids()).toEqual(['b', 'd'])
    await click(row('c'))
    expect([opened, ids()]).toEqual([
      ['a', 'c'],
      ['b', 'd'],
    ])
    // On the box Shift goes up to there too.
    await click(box('d'))
    await click(box('a'), { shiftKey: true })
    expect(ids()).toEqual(['a', 'b', 'c', 'd'])
  })

  test('whose chats come in over it opens one only while none is chosen, with the mouse and with the keys', async () => {
    const { row, box, click, ids, opened, selection } = await drawn({ board: [['a', 'b', 'c']] })
    await click(row('a'))
    expect([opened, ids()]).toEqual([['a'], []])
    await click(box('b'))
    await click(row('c'))
    expect([opened, ids()]).toEqual([['a'], ['b', 'c']])
    // The same press takes it out again, and with the last one that goes a press opens as before.
    await click(row('c'))
    await click(row('b'))
    expect(ids()).toEqual([])
    await click(row('b'))
    expect([opened, ids()]).toEqual([['a', 'b'], []])
    // "Select" was asked for and nothing is ticked yet: the first one is ticked, not opened.
    await act(async () => selection.ask('board'))
    // As Enter and Space press it.
    await click(row('a'), { detail: 0 })
    expect([opened, ids()]).toEqual([['a', 'b'], ['a']])
  })

  test('leaves the other buttons of a row alone', async () => {
    const { find, click, more, ids } = await drawn({ sidebar: [['a', 'b']] })
    await click(find('[data-more="a"]'), more)
    expect(ids()).toEqual([])
  })

  test('has a box for each task that a screen reader hears by the name of the task, ticked or not', async () => {
    const { box, click, selection } = await drawn({ sidebar: [['a', 'b']] })
    const said = (id: string) => [box(id).getAttribute('aria-label'), box(id).getAttribute('aria-checked')]
    expect([said('a'), said('b')]).toEqual([
      ['Select Task a', 'false'],
      ['Select Task b', 'false'],
    ])
    await click(box('a'))
    expect(said('a')).toEqual(['Select Task a', 'true'])
    // Tab goes from task to task as always, and to the boxes too once the user asked to select.
    expect(box('b').tabIndex).toBe(-1)
    await act(async () => selection.ask('sidebar'))
    expect(box('b').tabIndex).toBe(0)
  })

  test('chooses by the keys alone: one, up to here, on with the arrows and back, and all of them', async () => {
    const { row, key, more, ids, opened } = await drawn({ sidebar: [['a', 'b', 'c', 'd', 'e']] })
    row('b').focus()
    await key('Enter', more)
    expect(ids()).toEqual(['b'])
    await key('ArrowDown', { shiftKey: true })
    await key('ArrowDown', { shiftKey: true })
    expect([ids(), document.activeElement === row('d')]).toEqual([['b', 'c', 'd'], true])
    await key('ArrowUp', { shiftKey: true })
    expect(ids()).toEqual(['b', 'c'])
    row('e').focus()
    await key('Enter', { shiftKey: true })
    expect(ids()).toEqual(['b', 'c', 'd', 'e'])
    await key('a', { code: 'KeyA', ...more })
    expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(opened).toEqual([])
    // Enter alone opens, which is what the button does itself.
  })

  test('begins a range anew with the arrows at a row that was picked before, and takes nothing far away along', async () => {
    const { row, key, more, click, ids } = await drawn({ sidebar: [['a', 'b', 'c', 'd', 'e', 'f']] })
    await click(row('a'), more)
    await click(row('f'), more)
    row('a').focus()
    await key('ArrowDown', { shiftKey: true })
    expect(ids()).toEqual(['a', 'b', 'f'])
    // Where a range ended the arrows go on with it, also after Shift-click.
    await click(row('d'), { shiftKey: true })
    await key('ArrowDown', { shiftKey: true })
    expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    await key('ArrowUp', { shiftKey: true })
    await key('ArrowUp', { shiftKey: true })
    expect(ids()).toEqual(['a', 'b', 'c', 'f'])
  })

  test('keeps a range in its column, and one selection for all lists', async () => {
    const { row, box, click, more, ids, draw } = await drawn({
      sidebar: [['a', 'x']],
      board: [
        ['a', 'b'],
        ['x', 'y', 'z'],
      ],
    })
    const card = (id: string) => {
      const [, second] = document.querySelectorAll<HTMLElement>(`[data-select="${id}"]`)
      return second ?? row(id)
    }
    await click(row('a'), more)
    await click(card('z'), { shiftKey: true })
    // It was picked in another list, so a range has no beginning here.
    expect(ids()).toEqual(['a', 'z'])
    await click(card('x'), { shiftKey: true })
    expect(ids()).toEqual(['a', 'x', 'y', 'z'])
    expect(box('x').getAttribute('aria-checked')).toBe('true')
    // The other page has none of these any more: what is left is what the sidebar shows.
    await draw({ sidebar: [['a', 'x']] })
    expect(ids()).toEqual(['a', 'x'])
  })
})
