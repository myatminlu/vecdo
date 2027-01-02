// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Usage, UsageAmount } from '@vecdo/protocol'
import { act, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import {
  allOf,
  type Filter,
  type FilterOption,
  filterDetail,
  filterLabel,
  filterNames,
  filterOrder,
  keptChoice,
  lets,
  stillThere,
  toggled,
} from '../src/renderer/parts/filtering.ts'
import { EngineState } from '../src/renderer/state/engine-state.ts'

// The one filter of the app, of which several things can be chosen, as the owner asked on 2026-12-30: what a choice
// means, how it is said in a few letters, and its list, which stays open while the user chooses with the pointer or the
// keys. What the sidebar and the log of "Done without asking" do with it stands in their own tests.

const load = async () => ({
  ...(await import('../src/renderer/parts/Filter.tsx')),
  ...(await import('../src/renderer/settings/UsagePage.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = () => {}
  app = await load()
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))
async function draw(what: ReactNode) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  await settle()
  return holder
}

const option = (id: string): FilterOption => ({ id, name: id })
const names = (...ids: string[]) => ids.map(option)
const numbered = (count: number) => Array.from({ length: count }, (_, at) => `project-${at + 1}`)

test('what is chosen is "or", nothing chosen leaves everything, and what has no id only everything', () => {
  expect(['a', 'b', 'c'].filter((id) => lets(['c', 'a'], id))).toEqual(['a', 'c'])
  expect([lets([], 'a'), lets([], null), lets([], undefined)]).toEqual([true, true, true])
  expect([lets(['a'], null), lets(['a'], undefined)]).toEqual([false, false])
  // A press chooses a thing or lets it go, and the others stay as they are.
  expect(toggled(['a'], 'b')).toEqual(['a', 'b'])
  expect(toggled(['a', 'b', 'c'], 'b')).toEqual(['a', 'c'])
  expect(toggled(['a'], 'a')).toEqual([])
})

test('a choice kept as one id before 2026-12-30 is read as that one, and nonsense as none', () => {
  expect(keptChoice('shop')).toEqual(['shop'])
  expect(keptChoice(['shop', 'docs', 'shop'])).toEqual(['shop', 'docs'])
  for (const nonsense of [undefined, null, '', 3, true, {}, [], [null, 3, '', ['shop']]])
    expect(keptChoice(nonsense)).toEqual([])
})

test('what is gone is not chosen any more, and the rest stays the same array while nothing is gone', () => {
  const chosen = ['shop', 'docs']
  expect(stillThere(chosen, names('docs', 'shop', 'web'))).toBe(chosen)
  expect(stillThere(chosen, names('docs'))).toEqual(['docs'])
  expect(stillThere(chosen, [])).toEqual([])
})

test('a filter is said short, and never as if one were all of it', () => {
  const of = (...chosen: string[]) => ({ many: 'projects', options: names(...numbered(28)), chosen })
  expect(filterLabel(of())).toEqual({ name: 'All projects', more: 0 })
  expect(filterLabel(of('project-3'))).toEqual({ name: 'project-3', more: 0 })
  // The first that was chosen, whatever its place in the list.
  expect(filterLabel(of('project-3', 'project-1', 'project-2'))).toEqual({ name: 'project-3', more: 2 })
  expect([filterDetail(of()), filterDetail(of('project-3')), filterDetail(of('project-3', 'project-1'))]).toEqual([
    'All',
    'project-3',
    '2 of 28',
  ])
  // By name for a tooltip and for screen readers, but never a wall of names.
  expect(filterNames(of('project-1'))).toBe('project-1')
  expect(filterNames(of('project-1', 'project-2'))).toBe('project-1 and project-2')
  expect(filterNames(of(...numbered(9)))).toBe(`${numbered(8).join(', ')} and project-9`)
  expect(filterNames(of(...numbered(20)))).toBe(`${numbered(8).join(', ')} and 12 more`)
})

test('a kind of a few fixed things says what is shown while nothing is chosen, which need not be all of it', () => {
  const of = (...chosen: string[]) => ({
    ...{ many: 'tasks', options: names('Hidden', 'Not hidden'), chosen },
    usual: { name: 'All but hidden', label: '3 hidden' },
  })
  expect([filterLabel(of()).name, filterDetail(of()), allOf(of())]).toEqual(['3 hidden', '3 hidden', 'All but hidden'])
  expect([filterLabel(of('Hidden')).name, filterDetail(of('Hidden', 'Not hidden'))]).toEqual(['Hidden', '2 of 2'])
})

test('in a long list what was chosen comes first, and in a short one everything keeps its place', () => {
  const long = names(...numbered(28))
  const ordered = filterOrder(long, ['project-20', 'project-2'])
  expect(ordered.first.map(({ id }) => id)).toEqual(['project-2', 'project-20'])
  expect(ordered.rest).toHaveLength(26)
  expect(filterOrder(long, [])).toEqual({ first: [], rest: long })
  expect(filterOrder(long.slice(0, 5), ['project-2'])).toEqual({ first: [], rest: long.slice(0, 5) })
})

/** A page with the button, which keeps what is chosen as a page of the app does. */
function Page({
  options,
  first,
  hand,
}: {
  options: FilterOption[]
  first: string[]
  hand: (chosen: string[]) => void
}) {
  const [chosen, onChoose] = useState(first)
  hand(chosen)
  const filter: Filter = { one: 'project', many: 'projects', options, chosen, onChoose }
  return createElement(app.FilterButton, { filter })
}

/** The button on the screen with a list of its own, and what a test does with it. */
async function drawn(options: FilterOption[], first: string[] = []) {
  let chosen = first
  const hand = (now: string[]) => {
    chosen = now
  }
  const holder = await draw(createElement(Page, { options, first, hand }))
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitemcheckbox"]')]
  const field = () => document.querySelector<HTMLInputElement>('input[placeholder="Search projects"]')
  const button = () => holder.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]') as HTMLButtonElement
  return {
    ...{ holder, rows, field, button },
    chosen: () => [...chosen],
    open: () => act(async () => button().click()),
    /** The rows that have a tick. */
    ticked: () => rows().flatMap((row) => (row.getAttribute('aria-checked') === 'true' ? [row.textContent] : [])),
    /** The row that Enter means now, as a screen reader is told it. */
    lit: () => document.getElementById(field()?.getAttribute('aria-activedescendant') ?? '')?.textContent ?? null,
    key: (key: string) =>
      act(
        async () =>
          void document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
          ),
      ),
    type: (words: string) =>
      act(async () => {
        const input = field()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, words)
        input?.dispatchEvent(new Event('input', { bubbles: true }))
      }),
  }
}

test('its list stays open while several are chosen, "All" takes them away, and the button says what is set', async () => {
  const filter = await drawn(names('vecdo', 'shop', 'docs'))
  expect(filter.button().textContent).toBe('All projects')
  expect(filter.button().getAttribute('aria-label')).toBe('Filter by project: all')
  await filter.open()
  expect(filter.button().getAttribute('aria-expanded')).toBe('true')
  expect(filter.ticked()).toEqual(['All projects'])
  await act(async () => filter.rows()[2]?.click())
  await act(async () => filter.rows()[1]?.click())
  expect(filter.chosen()).toEqual(['shop', 'vecdo'])
  expect(filter.ticked()).toEqual(['vecdo', 'shop'])
  expect(filter.button().textContent).toBe('shop+1')
  expect(filter.button().getAttribute('aria-label')).toBe('Filter by project: shop and vecdo')
  await act(async () => filter.rows()[0]?.click())
  expect([filter.chosen(), filter.ticked()]).toEqual([[], ['All projects']])
  // Without a choice there is nothing to take away.
  expect(filter.holder.querySelectorAll('button')).toHaveLength(1)
})

test('× shows all again without opening the list, and the keys stay on the filter', async () => {
  const filter = await drawn(names('vecdo', 'shop'), ['shop', 'vecdo'])
  const clear = filter.holder.querySelector<HTMLButtonElement>('[aria-label="Show all projects again"]')
  clear?.focus()
  await act(async () => clear?.click())
  expect(filter.chosen()).toEqual([])
  expect(filter.rows()).toEqual([])
  expect(document.activeElement).toBe(filter.button())
})

test('with the keys: a word and Enter chooses what was found, never "All", and the next word is a new search', async () => {
  const filter = await drawn(names(...numbered(28)), ['project-20'])
  await filter.open()
  expect(document.activeElement).toBe(filter.field())
  // What was chosen is on top of a long list.
  expect(
    filter
      .rows()
      .map(({ textContent }) => textContent)
      .slice(0, 3),
  ).toEqual(['All projects', 'project-20', 'project-1'])
  await filter.type('project-27')
  expect(filter.lit()).toBe('project-27')
  await filter.key('Enter')
  expect(filter.chosen()).toEqual(['project-20', 'project-27'])
  // The list is still there, with the word selected, so that typing begins anew.
  const field = filter.field()
  expect([field?.selectionStart, field?.selectionEnd]).toEqual([0, 'project-27'.length])
  await filter.type('project-28')
  await filter.key('Enter')
  expect(filter.chosen()).toEqual(['project-20', 'project-27', 'project-28'])
  // A word that finds nothing chooses nothing.
  await filter.type('nobody')
  expect(filter.lit()).toBeNull()
  await filter.key('Enter')
  expect(filter.chosen()).toHaveLength(3)
  // Nothing has moved to the top meanwhile, and the arrows go from row to row.
  await filter.type('')
  expect(filter.rows()[2]?.textContent).toBe('project-1')
  await filter.key('ArrowDown')
  expect(filter.lit()).toBe('All projects')
  await filter.key('ArrowDown')
  await filter.key('Enter')
  expect(filter.chosen()).toEqual(['project-27', 'project-28'])
  await filter.key('Escape')
  expect(filter.rows()).toEqual([])
  expect(document.activeElement).toBe(filter.button())
  // Opened again, those that are chosen now are on top.
  await filter.open()
  expect(filter.rows()[1]?.textContent).toBe('project-27')
})

test('a row that was reached with Tab keeps the keys, and one pressed with the pointer gives them to the search', async () => {
  // As in Chromium, where selecting the words of a field takes the keys there.
  const select = vi.spyOn(HTMLInputElement.prototype, 'select').mockImplementation(function (this: HTMLInputElement) {
    this.focus()
  })
  onTestFinished(() => select.mockRestore())
  const filter = await drawn(names('vecdo', 'shop'))
  await filter.open()
  const row = () => filter.rows()[1]
  await act(async () => row()?.focus())
  expect(filter.lit()).toBe('vecdo')
  await filter.key('Enter')
  expect([filter.chosen(), document.activeElement === row()]).toEqual([['vecdo'], true])
  // Space is a click without a pointer.
  await act(async () => row()?.click())
  expect([filter.chosen(), document.activeElement === row()]).toEqual([[], true])
  await act(async () => void row()?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })))
  expect([filter.chosen(), document.activeElement === filter.field()]).toEqual([['vecdo'], true])
})

const amount = (hours: number): UsageAmount => ({
  ...{ seconds: hours > 0 ? { claude: hours * 3600 } : {}, dollars: {}, turns: hours > 0 ? 1 : 0 },
  tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
})

test('Usage: several days are picked in the chart or in the list, and the lists below are of these alone', async () => {
  const asked: { edges: number[]; columns?: number[] }[] = []
  const none = {
    projects: [],
    accounts: [],
    models: [],
    reviews: { count: 0, seconds: 0 },
    decider: { count: 0, seconds: 0 },
  }
  const client = {
    onTerminal: () => {},
    watch: async () => {},
    unwatch: async () => {},
    request: async (method: string, params: { edges: number[]; columns?: number[] }) => {
      if (method !== 'usage.get') return []
      asked.push(params)
      // Something was done on the first and on the third day: one hour and two.
      const columns = params.edges.slice(1).map((_, at) => amount(at === 0 ? 1 : at === 2 ? 2 : 0))
      return { ...none, columns, total: amount(3) } as unknown as Usage
    },
  } as unknown as EngineClient
  const holder = await draw(createElement(app.UsagePage, { state: new EngineState(client) }))
  const work = () => holder.querySelector('[title="Show the time in the chart"] b')?.textContent
  const button = () => holder.querySelector<HTMLButtonElement>('[aria-label^="Filter by day: "]')
  // Before this month there are more than three days only later in it, so the month before is always whole.
  await act(async () => holder.querySelector<HTMLButtonElement>('[aria-label="Before"]')?.click())
  await settle()
  expect([work(), button()?.textContent]).toEqual(['3.0 h', 'All days'])
  expect(asked.at(-1)?.columns).toBeUndefined()

  const bars = () => [...holder.querySelectorAll('svg rect[height="152"]')]
  const press = (at: number) =>
    act(async () => void bars()[at]?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await press(2)
  await settle()
  expect([work(), asked.at(-1)?.columns]).toEqual(['2.0 h', [2]])
  // A day on which nothing ran cannot be picked.
  await press(1)
  expect(work()).toBe('2.0 h')
  await press(0)
  await settle()
  expect([work(), asked.at(-1)?.columns]).toEqual(['3.0 h', [0, 2]])
  expect(button()?.textContent).toMatch(/\+1$/)
  // The same from its list, for the keys and for screen readers.
  await act(async () => button()?.click())
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')]
  expect(rows()).toHaveLength(3)
  await act(async () => rows()[1]?.click())
  await settle()
  expect([work(), asked.at(-1)?.columns]).toEqual(['1.0 h', [0]])
  // Another month begins with all of its days.
  await act(async () => holder.querySelector<HTMLButtonElement>('[aria-label="Before"]')?.click())
  await settle()
  expect(button()?.textContent).toBe('All days')
})
