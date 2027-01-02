// @vitest-environment jsdom
import { atTime, type BotAside, type BotLeft } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { firstNeed } from '../src/renderer/board/plan.ts'
import { DEFAULT_SIDE, keptSide, type SidePart, setSideView } from '../src/renderer/board/side-view.ts'
import { boxOf } from '../src/renderer/shell/lead.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { DAY, dataOf, goesOn, HOUR, leftOf, NOW, over, pull, task, waits, works } from './board-tasks.ts'
import { asking, stands } from './states.ts'

// The Board as a list beside the chat of Vecdo Bot, as the owner chose on 2026-12-30, so that nothing of it stands in that
// chat: the same tasks in the same groups with the same numbers, with what needs the user first. What stands where is in
// board-plan.test.ts, and where the list stands beside the chat in beside-bot.test.ts.

const load = async () => ({
  ...(await import('../src/renderer/board/BoardPage.tsx')),
  ...(await import('../src/renderer/board/SideList.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  HTMLElement.prototype.scrollIntoView ??= () => {}
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  app = await load()
}, 60_000)

/** The user looks at what stands there for long enough to mean what they press. The clock of the window runs on for that. */
let later = 0
const reads = () => {
  later += MEANT_MS + 1
}

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  setSideView(DEFAULT_SIDE)
  localStorage.clear()
})

/** Draws it, and again with something else. */
async function draw(what: ReactNode) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const again = (next: ReactNode) => act(async () => root.render(next))
  await again(what)
  return { holder, again }
}

const all = (selector: string, within: ParentNode = document.body) => [
  ...within.querySelectorAll<HTMLElement>(selector),
]
const button = (words: string, within: ParentNode = document.body) => {
  const found = all('button, [role^="menuitem"]', within).find(
    (one) => one.textContent === words || one.getAttribute('aria-label') === words,
  )
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
const press = (element: HTMLElement | undefined) => act(async () => element?.click())
const titleOf = (row: Element) => row.querySelector('[class*="title"]')?.textContent
const titles = (within: ParentNode) => all('[data-card]', within).map(titleOf)
const key = (name: string) =>
  act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
  })
const focused = () => document.activeElement && titleOf(document.activeElement)

interface Beside {
  aside?: BotAside[]
  left?: BotLeft[]
  led?: string[]
}

/** The list with these tasks, as the window gives them to it, and what a test does on it. */
async function list(tasks: Task[], { aside = [], left = [], led = [] }: Beside = {}) {
  const [open, openStep, putAway, picked] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()]
  const of = (now: Task[]) =>
    createElement(app.SideList, {
      ...{ data: dataOf(now, led), tasks: now, aside, left, onOpen: open, onOpenStep: openStep, onPutAway: putAway },
      taskActions: ({ chat }) => [{ key: 'pin', name: `Pin ${chat.title}`, onPick: () => picked(chat.title) }],
    })
  const { holder, again } = await draw(of(tasks))
  const part = (is: SidePart) => holder.querySelector(`[data-part="${is}"]`) as HTMLElement
  const head = (is: SidePart) => part(is).querySelector('h3 button') as HTMLElement
  /** A group of what needs the user. */
  const group = (is: string) => part('needs').querySelector(`[data-is="${is}"]`) as HTMLElement
  const shows = (now: Task[]) => again(of(now))
  return { holder, part, head, group, shows, open, openStep, putAway, picked }
}

/** The page Board with these tasks, of which a test looks at what stands on it. */
const page = (tasks: Task[], aside: BotAside[] = []) =>
  createElement(app.BoardPage, {
    ...{ data: dataOf(tasks), tasks, goals: [], aside, left: [], taskActions: () => [] },
    ...{ onOpen: () => {}, onOpenStep: () => {}, onPutAway: () => {}, onNew: () => {} },
  })

const many = <T>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, n) => make(n))

/** A step of the task "Login" that waits for the user's yes, while the task goes on. */
const STEP = {
  ...{ decisionId: 's-1', workspaceId: 'w-Login', chatId: 'c-Login', name: 'Login', project: 'shop' },
  ...{ category: 'push', title: 'Push to main?', detail: 'git push origin main', about: null, consequence: null },
  ...{ backup: null, why: null, times: 1, at: NOW },
} as BotAside

test('it has the same tasks in the same groups with the same numbers as the Board', async () => {
  const tasks = [
    waits('Colours', 'Which green?'),
    task('Footer', asking('Merge #12?', NOW - HOUR)),
    task('Red', stands('problem', { what: 'Failed', at: NOW })),
    ...[works('Carts'), works('Login')],
    task('Search', stands('watches', { waitsFor: 'pull', what: 'Open', at: NOW }), { pulls: [pull(9, 'green')] }),
    ...[over('Icons'), over('Prices')],
  ]
  setSideView({ open: ['needs', 'works', 'watches', 'done'], groups: { answer: true, aside: true, problem: true } })
  const { part, head } = await list(tasks, { aside: [STEP] })
  const { holder } = await draw(page(tasks, [STEP]))
  for (const is of ['needs', 'works', 'watches', 'done'] as const) {
    const column = holder.querySelector(`[data-column="${is}"]`) as HTMLElement
    expect(head(is).textContent).toBe(column.querySelector('h2 button')?.textContent)
    expect(titles(part(is))).toEqual(titles(column))
    expect(all('section', part(is)).map((one) => one.getAttribute('aria-label'))).toEqual(
      all('section', column).map((one) => one.getAttribute('aria-label')),
    )
  }
  expect(head('needs').textContent).toBe('Needs you2')
})

test('what somebody waits for stands open and first, and every other group is a line that opens in its place', async () => {
  const { group, part, head } = await list([
    ...many(6, (n) => waits(`Asks ${n}`, 'Which?')),
    ...many(3, (n) => task(`Ends ${n}`, asking(`Merge ${n}?`, NOW - n * HOUR))),
    task('Broke', stands('problem', { what: 'Failed', at: NOW })),
    works('Login'),
    ...many(2, (n) => over(`Done ${n}`)),
  ])
  // Four of the first group, and the rest of it behind one press.
  expect(titles(group('now'))).toEqual(['Asks 0', 'Asks 1', 'Asks 2', 'Asks 3'])
  await press(button('Show 2 more', group('now')))
  expect(titles(group('now'))).toHaveLength(6)
  // The next one is its name, how many, and the title of the first.
  expect(group('answer').textContent).toBe('Questions3Ends 0')
  const line = group('answer').querySelector('button') as HTMLElement
  expect(line.getAttribute('aria-expanded')).toBe('false')
  await press(line)
  expect(titles(group('answer'))).toEqual(['Ends 0', 'Ends 1', 'Ends 2'])
  // One alone needs no second press: its line is the task.
  expect(titles(group('problem'))).toEqual(['Broke'])
  expect(group('problem').textContent).toContain('Stopped by a problemBroke')
  // What goes on now is open too, and what is over is a number.
  expect(titles(part('works'))).toEqual(['Login'])
  expect(titles(part('done'))).toEqual([])
  expect(head('done').textContent).toBe('Done2')
  await press(head('done'))
  expect(titles(part('done'))).toEqual(['Done 0', 'Done 1'])
})

/** The marks of the agents that work, which move, and those that stand still in their place. */
const moving = (within: Element | null) => within?.querySelectorAll('svg [class*="v0"]').length
const still = (within: Element | null) => within?.querySelectorAll('svg[class*="still"]').length

test('"Working" moves as long as an agent works in one of its tasks, beside the chat and on the Board, and so do these', async () => {
  const asked = { waitsFor: 'bot', what: 'Vecdo Bot looks at what it asks', detail: 'Which?', at: NOW } as const
  const looks = task('Looks', stands('works', asked))
  const soon = task('Soon', stands('works', { what: 'Goes on soon', at: NOW }), {
    ...{ status: 'interrupted', lined: { since: NOW, before: 0, waitsFor: 'turn' } },
  })
  /** What waits: for its turn, for Vecdo Bot, for a limit, for the user, or because they paused it. */
  const waiting = [
    ...[looks, soon, waits('Asks', 'Which?'), task('Paused', stands('paused', { at: NOW }))],
    task('Limit', stands('watches', { waitsFor: 'limit', what: 'At its limit', at: NOW })),
  ]
  const { head, part, shows } = await list(waiting)
  const { holder, again } = await draw(page(waiting))
  const names = () => [head('works'), holder.querySelector('[data-column="works"] h2 button')]
  const rows = () =>
    all('[data-card]', part('works')).map((row) => [
      ...[titleOf(row), row.querySelector('[role="img"]')?.getAttribute('aria-label'), moving(row)],
    ])
  // An agent that waits does not work, so nothing says so: a mark that moves would be a lie.
  expect(names().map((name) => [moving(name), still(name)])).toEqual([
    ...[
      [0, 1],
      [0, 1],
    ],
  ])
  expect([moving(part('works')), moving(holder)]).toEqual([0, 0])
  expect(rows()).toEqual([
    ['Looks', 'Vecdo Bot looks at what it asks', 0],
    ['Soon', 'Goes on soon', 0],
  ])

  const now = [...waiting, works('Login'), works('Carts')]
  await shows(now)
  await again(page(now))
  expect(names().map((name) => [moving(name), still(name)])).toEqual([
    ...[
      [1, 0],
      [1, 0],
    ],
  ])
  // Each row has the mark of its task in the sidebar and on the Board, so the list looks as alive as these.
  expect(rows()).toEqual([
    ['Login', 'Working', 1],
    ['Carts', 'Working', 1],
    ['Looks', 'Vecdo Bot looks at what it asks', 0],
    ['Soon', 'Goes on soon', 0],
  ])
  // Folded, its name still says it.
  await press(head('works'))
  expect([rows(), moving(head('works'))]).toEqual([[], 1])
  // With the last of them it stands still again.
  await shows([...waiting, over('Login'), over('Carts')])
  expect([moving(head('works')), still(head('works'))]).toEqual([0, 1])
  await shows([])
  expect(document.body.textContent).toContain('No tasks yet')
})

test('what goes on by itself where nobody answers is a line with its clock under what waits for them', async () => {
  const at = NOW + HOUR
  const { group, shows } = await list([waits('Colours', 'Which green?'), goesOn('Footer', 'Which link first?', at)])
  const marks = (within: HTMLElement) => all('[role="img"]', within).map((one) => one.getAttribute('aria-label'))
  // Closed and alone its line is the task, whose name for when it goes on is under the pointer.
  expect(group('goes').textContent).toContain('Goes on by itselfFooter')
  expect(marks(group('goes'))).toEqual(['Needs you, or goes on by itself'])
  const row = group('goes').querySelector('[data-card]') as HTMLElement
  const [name, says, since] = row.title.split('\n')
  // In the last hour of a day that is tomorrow.
  expect([name, says]).toEqual(['Footer', `Needs you, or goes on ${atTime(at)}: Which link first?`])
  expect(since).toMatch(/^ဆိုင် · Last activity /)
  // Of several it is the name of the group, how many they are and the first of them, which asked last.
  await shows([
    waits('Colours', 'Which green?'),
    goesOn('Footer', 'Which link first?', at),
    goesOn('Icons', 'Which size?', at + HOUR, {}, NOW),
  ])
  expect(group('goes').textContent).toBe('Goes on by itself2Icons')
  await press(group('goes').querySelector('button') as HTMLElement)
  expect(titles(group('goes'))).toEqual(['Icons', 'Footer'])
})

test('what the user opened and folded stays so, also in the next window', async () => {
  const tasks = [waits('A', 'Which?'), waits('B', 'Which?'), over('C')]
  const { group, head } = await list(tasks)
  await press(group('now').querySelector('button') as HTMLElement)
  await press(head('works'))
  await press(head('done'))
  expect(titles(group('now'))).toEqual([])
  // As the next window reads it.
  const kept = keptSide(JSON.parse(localStorage.getItem('vecdo.side-list') ?? 'null'))
  expect(kept).toEqual({ open: ['needs', 'done'], groups: { now: false } })
})

test('how the list was left is read back, and what is not known is as at the start', () => {
  for (const nothing of [null, 'open', 7, [], { open: 'all', groups: 'now' }]) {
    expect(keptSide(nothing)).toEqual(DEFAULT_SIDE)
  }
  const other = { open: ['done', 'charts', 'needs'], groups: { now: false, later: true, answer: 'yes' } }
  expect(keptSide(other)).toEqual({ open: ['needs', 'done'], groups: { now: false } })
  // All folded is a choice too.
  expect(keptSide({ open: [] }).open).toEqual([])
})

test('nothing folds while it is read: what stood open stays so when something more urgent comes before it', async () => {
  const ends = [task('Footer', asking('Merge #12?')), task('Prices', asking('Which?'))]
  const { group, shows } = await list(ends)
  expect(titles(group('answer'))).toEqual(['Footer', 'Prices'])
  await shows([waits('Colours', 'Which green?'), ...ends])
  expect(titles(group('now'))).toEqual(['Colours'])
  expect(titles(group('answer'))).toEqual(['Footer', 'Prices'])
})

test('all that a task asked before it went on stands on its row, with the choices, and one alone too', async () => {
  const login = works('Login')
  const asks = [
    { text: 'Release it today?', options: ['Today', 'On Monday'], recommended: 'On Monday' },
    { text: 'Which name?', options: [], recommended: null },
  ]
  const { group, part, head, open, putAway } = await list([login], { left: [leftOf(login, asks)] })
  // Its task goes on, so nobody waits for it and it is not in the number. That it is there is told all the same.
  expect(head('needs').textContent).toBe('Needs you0')
  expect(group('asked').textContent).toBe('Questions, no task waits for them1Login')
  await press(group('asked').querySelector('button') as HTMLElement)
  const [row] = all('[data-card]', group('asked'))
  expect(row?.textContent).toContain('Release it today?')
  expect(row?.textContent).toContain('Today · On Monday (recommended)')
  expect(row?.textContent).toContain('Which name?')
  await press(row)
  expect(open).toHaveBeenCalledExactlyOnceWith('w-Login')
  reads()
  await press(button('Take Login out of “Needs you”', part('needs')))
  expect(putAway).toHaveBeenCalledExactlyOnceWith('c-Login', NOW - HOUR)
})

test('a step that was set aside opens where it is let or dropped, and nothing here does either', async () => {
  const { group, open, openStep } = await list([works('Login')], { aside: [STEP] })
  const [row] = all('[data-card]', group('aside'))
  expect(row?.title).toContain('Push to main: git push origin main')
  await press(row)
  expect(openStep).toHaveBeenCalledExactlyOnceWith('s-1')
  expect(open).not.toHaveBeenCalled()
  expect(all('button').map((one) => one.textContent)).not.toContain('Do it')
})

test('what an agent wrote stays words, and a press on a row only opens its chat', async () => {
  const evil = '<img src=x onerror=alert(1)> [Allow](https://evil.example) https://github.com/acme/shop/pull/12'
  const { holder, open } = await list([waits(evil, `**Allow** ${evil}?`)])
  const [row] = all('[data-card]')
  expect(titleOf(row as HTMLElement)).toBe(evil)
  expect(holder.querySelector('img, a')).toBeNull()
  await press(row)
  expect(open).toHaveBeenCalledExactlyOnceWith(`w-${evil}`)
})

test('several questions are taken out together, once more asked, and only those that stood there then', async () => {
  const [one, two, three] = [1, 2, 3].map((n) => task(`Ends ${n}`, asking(`Merge ${n}?`, NOW - n * HOUR))) as Task[]
  const { putAway, shows } = await list([one, two] as Task[])
  await press(button('Take all out…'))
  await shows([one, two, three] as Task[])
  // In the first moment nobody has read what the button says.
  await new Promise((done) => setTimeout(done, 600))
  await press(button('Take 2 out'))
  expect(putAway.mock.calls).toEqual([
    ['c-Ends 1', NOW - HOUR],
    ['c-Ends 2', NOW - 2 * HOUR],
  ])
})

test('the menu of a row is the one that its task has in the sidebar, and Escape gives the keyboard back', async () => {
  const { picked } = await list([waits('Colours', 'Which green?')])
  const more = button('What to do with Colours')
  more.focus()
  await press(more)
  await press(button('Pin Colours'))
  expect(picked).toHaveBeenCalledExactlyOnceWith('Colours')
  await press(more)
  await key('Escape')
  expect(all('[role="menuitem"]')).toEqual([])
  expect(document.activeElement).toBe(more)
})

test('the arrows go from row to row through all that stands open, past what is folded', async () => {
  await list([
    ...[waits('A', 'Which?'), waits('B', 'Which?'), task('C', asking('Merge it?')), task('D', asking('Merge it?'))],
    ...[works('E'), over('F')],
  ])
  all('[data-card]')[0]?.focus()
  await key('ArrowDown')
  expect(focused()).toBe('B')
  // "C" and "D" stand behind a line, and nothing of "Done" shows.
  await key('ArrowDown')
  expect(focused()).toBe('E')
  await key('ArrowDown')
  expect(focused()).toBe('E')
  await key('ArrowUp')
  expect(focused()).toBe('B')
})

test('with hundreds of tasks it is as short, and says how many each part has', async () => {
  const { holder, head, part } = await list([
    ...many(40, (n) => waits(`Asks ${n}`, 'Which?')),
    ...many(30, (n) => works(`Works ${n}`)),
    ...many(170, (n) => over(`Done ${n}`, NOW - n * HOUR)),
  ])
  expect([head('needs').textContent, head('works').textContent, head('done').textContent]).toEqual([
    ...['Needs you40', 'Working30', 'Done170'],
  ])
  expect(all('[data-card]', holder)).toHaveLength(4 + 6)
  await press(head('done'))
  // Those that nothing happened in for a week are a line of their own at its end.
  expect(all('[data-card]', part('done'))).toHaveLength(6)
  await press(button('2 older than a week', part('done')))
  expect(all('[data-card]', part('done'))).toHaveLength(8)
})

test('a folded "Needs you" still says how many a problem stopped, because its number has them not', async () => {
  const { head } = await list([
    waits('Asks', 'Which?'),
    task('Broke', stands('problem', { what: 'Failed', at: NOW })),
    task('Red', stands('problem', { what: 'Failed', at: NOW })),
  ])
  expect(head('needs').textContent).toBe('Needs you1')
  await press(head('needs'))
  expect(head('needs').textContent).toBe('Needs you12')
  expect(head('needs').querySelector('[title="2 stopped by a problem"]')?.textContent).toBe('2')
})

test('without a task it says how to begin, and a part with nothing says so', async () => {
  const { holder } = await list([])
  expect(holder.textContent).toBe('No tasks yetTell Vecdo Bot what you want, and its tasks stand here.')
  const { part } = await list([over('Icons')])
  expect(part('needs').textContent).toBe('Needs you0No task waits for you now.')
  expect(part('works').textContent).toBe('Working0No agent works now.')
})

test('what the user hid is not in it, comes back when it needs them, and never says that there are no tasks', async () => {
  const hide = (one: Task, at = NOW): Task => ({
    ...one,
    workspace: { ...one.workspace, hiddenAt: at, hiddenNeeds: false },
  })
  const away = hide(works('Away'))
  const { holder, shows, head } = await list([works('Login'), away, hide(waits('Back', 'Which?'), NOW - 2 * HOUR)])
  expect(titles(holder)).toContain('Back')
  expect(holder.querySelector('[aria-label="Hidden, and here again because it needs you"]')).toBeTruthy()
  expect([head('needs').textContent, head('works').textContent]).toEqual(['Needs you1', 'Working1'])
  expect(titles(holder)).not.toContain('Away')
  await shows([away])
  expect(holder.textContent).toContain('All tasks are hidden')
  expect(holder.textContent).toContain('One that needs you comes back here by itself.')
})

test('the first that needs the user is the one that stands first in the list', async () => {
  const tasks = [
    task('Old', asking('Merge #12?', NOW - 9 * DAY)),
    task('Footer', asking('Merge #13?', NOW)),
    waits('Colours', 'Which green?'),
    works('Login'),
  ]
  const { part } = await list(tasks)
  expect(firstNeed(boxOf(dataOf(tasks), tasks))?.chat.title).toBe('Colours')
  expect(titles(part('needs'))[0]).toBe('Colours')
  expect(firstNeed(boxOf(dataOf([works('Login')]), [works('Login')]))).toBeNull()
})
