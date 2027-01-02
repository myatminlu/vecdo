// @vitest-environment jsdom
import { type BotGoal, type PullIs, StandsIs, type StepStands, type TaskIs, type TaskState } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { meaningOf, meaningOfGoals } from '../src/renderer/board/meanings.ts'
import { type BoardColumn, boardOf, type ColumnIs } from '../src/renderer/board/plan.ts'
import { DEFAULT_SIDE, type SidePart, setSideView } from '../src/renderer/board/side-view.ts'
import { GAP } from '../src/renderer/parts/placing.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { DAY, dataOf, HOUR, NOW, over, pull, task, waits, works } from './board-tasks.ts'
import { stands } from './states.ts'

// What "Watching", "On hold", "Done" and "Goals" mean beside the chat of Vecdo Bot, as the owner chose on 2027-01-02: in a
// card while the pointer or the keys rest on the name, and in one line once the part is open. Nothing of it may be untrue of
// a task that it counts, and the list itself keeps its few words.

const columnOf = (is: ColumnIs, tasks: readonly Task[], now = NOW): BoardColumn => {
  const found = boardOf({ tasks, box: [] }, now).columns.find((column) => column.is === is)
  if (!found) throw new Error(`There is no column ${is}`)
  return found
}
/** What the card says: its sentence, and then each row with its mark. */
const cardOf = (is: ColumnIs, tasks: readonly Task[], now = NOW) => {
  const meaning = meaningOf(columnOf(is, tasks, now), now)
  return meaning && [meaning.says, ...meaning.alike.map(({ mark, of, words }) => `${mark} ${of} ${words}`)]
}
const many = <T>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, n) => make(n))
const watches = (title: string, waitsFor: TaskState['waitsFor'], at = NOW, pulls: PullIs[] = []) =>
  task(title, stands('watches', { ...(waitsFor ? { waitsFor } : {}), what: 'It waits', at }), {
    pulls: pulls.map((is, n) => pull(n + 1, is)),
  })
const rests = (title: string, is: Extract<TaskIs, 'paused' | 'stopped' | 'new'>, at = NOW) =>
  task(title, stands(is, { at }))

/** One that waits for what does not come by itself either, like a task of it that needs the user. */
const held = (title: string, waitsFor: 'tasks' | 'pull' | 'github', at = NOW) =>
  task(
    title,
    stands('watches', {
      ...{ waitsFor, what: 'It waits', at, rests: true },
      ...(waitsFor === 'github' ? { asOf: at } : {}),
    }),
  )
const marked = (title: string, at = NOW, pulls: PullIs[] = []) =>
  task(title, stands('done', { at, byUser: true }), { pulls: pulls.map((is, n) => pull(n + 1, is)) })

test('"Watching" says that nobody has to do anything, and how many wait for what comes by itself', () => {
  const tasks = [
    watches('Mail', 'checks'),
    watches('Stock', 'limit'),
    watches('Dates', 'time'),
    watches('Cart', 'pull'),
  ]
  expect(cardOf('watches', tasks)).toEqual([
    'Nobody has to do anything here.',
    'watches 4 wait for something that comes by itself, like checks, a limit or a time',
  ])
  // One alone is told as one, and of an empty one only what it says anyway.
  expect(cardOf('watches', [watches('Mail', 'command')])?.[1]).toBe(
    'watches 1 waits for something that comes by itself, like checks, a limit or a time',
  )
  expect(cardOf('watches', [])).toEqual(['Nothing waits for something that comes by itself.'])
})

test('"On hold" says that nothing goes on by itself, and never that nobody has to do anything', () => {
  const tasks = [
    ...[held('Shop', 'tasks'), held('Site', 'pull', NOW - 9 * DAY), held('Mail', 'github')],
    ...[
      rests('Menu', 'paused'),
      rests('Prices', 'stopped'),
      rests('Logo', 'new'),
      rests('Old', 'paused', NOW - 9 * DAY),
    ],
  ]
  expect(cardOf('holds', tasks)).toEqual([
    'Nothing goes on here by itself.',
    'rests 3 wait for something that does not come by itself',
    'paused 4 rest: they are paused or stopped, or have not begun',
  ])
  expect(cardOf('holds', [held('Shop', 'tasks'), rests('Logo', 'new')])).toEqual([
    'Nothing goes on here by itself.',
    'rests 1 waits for something that does not come by itself',
    'paused 1 rests: it is paused or stopped, or has not begun',
  ])
  // What is not there is not named.
  expect(cardOf('holds', [rests('Logo', 'new')])).toHaveLength(2)
  expect(cardOf('holds', [])).toEqual(['Nothing is on hold.'])
})

test('"Done" says that nothing is open, and how many finished today and before', () => {
  const noon = new Date(NOW).setHours(12, 0, 0, 0)
  const midnight = new Date(NOW).setHours(0, 0, 0, 0)
  const tasks = [
    ...[over('Now', noon), over('Just after midnight', midnight), over('Just before', midnight - 1)],
    ...[over('Merged', noon - HOUR, { pulls: [pull(4, 'merged')] }), over('Closed', 0, { pulls: [pull(5, 'closed')] })],
  ]
  expect(cardOf('done', tasks, noon)).toEqual([
    'Nothing is open in these tasks.',
    'done 3 finished today',
    'done 2 finished before, newest first',
  ])
  // The same tasks a day later.
  expect(cardOf('done', tasks, noon + DAY)?.slice(1)).toEqual(['done 5 finished before, newest first'])
  expect(cardOf('done', [])).toEqual(['Nothing is done yet.'])
})

test('of what the user said is done it is not said that nothing is open there', () => {
  const open = marked('Checkout', NOW, ['green'])
  expect(cardOf('done', [over('Icons'), open, marked('Search', NOW - 9 * DAY)])).toEqual([
    'Nothing is open in these tasks, or you said that they are done.',
    'done 1 finished today',
    'marked 2 are done because you said so',
  ])
  expect(cardOf('done', [open])).toEqual(['You said that these are done.', 'marked 1 is done because you said so'])
  expect(meaningOf(columnOf('done', [over('Icons'), open]), NOW)?.all).toBeNull()
})

test('the numbers are together always that of the column, and where others need or work nothing is said', () => {
  const ages = [0, HOUR, 3 * DAY, 8 * DAY, 40 * DAY]
  const waitsFor = [
    'checks',
    'limit',
    'command',
    'tasks',
    'github',
    'time',
    'bot',
    'decider',
    'main',
    undefined,
  ] as const
  const makes: ((title: string, at: number) => Task)[] = [
    ...waitsFor.map((what) => (title: string, at: number) => watches(title, what, at)),
    ...(['green', 'none', 'draft'] as const).flatMap((is) => [
      (title: string, at: number) => watches(title, 'pull', at, [is]),
      (title: string, at: number) => marked(title, at, [is]),
    ]),
    ...(['tasks', 'pull', 'github'] as const).map((what) => (title: string, at: number) => held(title, what, at)),
    ...(['paused', 'stopped', 'new'] as const).map((is) => (title: string, at: number) => rests(title, is, at)),
    ...(['merged', 'closed'] as const).map(
      (is) => (title: string, at: number) => over(title, at, { pulls: [pull(1, is)] }),
    ),
    over,
  ]
  // Each group of these columns at each age, then the same with ever fewer of them.
  const all = makes.flatMap((make, n) => ages.map((age) => make(`${n} ${age}`, NOW - age)))
  for (const step of [1, 2, 3, 7, 11, 29]) {
    const tasks = all.filter((_, n) => n % step === 0)
    const numbers = (['watches', 'holds', 'done'] as const).map((is) => {
      const column = columnOf(is, tasks)
      const meaning = meaningOf(column, NOW)
      return [meaning?.alike.reduce((sum, { of }) => sum + of, 0), column.count]
    })
    for (const [told, count] of numbers) expect(told).toBe(count)
  }
  for (const is of ['needs', 'works'] as const) expect(meaningOf(columnOf(is, [works('Login')]))).toBeNull()
})

test('each way in which a goal can stand has words of its own, for one and for several', () => {
  const says = (of: number) =>
    meaningOfGoals(StandsIs.options.flatMap((is) => many(of, () => ({ is })))).alike.map(
      ({ is, mark, of, words, short }) => {
        expect(mark).toBe(is)
        return [is, of, words, short]
      },
    )
  expect(says(2)).toEqual([
    ['needs', 2, 'need you', 'need you'],
    ['look', 2, 'need a look: something failed or stands still', 'need a look'],
    ['works', 2, 'an agent works on them now', 'work'],
    ['next', 2, 'come next: the bot goes on with them by itself', 'come next'],
    ['later', 2, 'go on by themselves when their time comes', 'go on later'],
    ['waits', 2, 'wait for something, like checks or a pull request', 'wait for something'],
    ['paused', 2, 'rest: they are paused or stopped', 'rest'],
    ['off', 2, 'are put off, as Vecdo Bot wrote', 'put off'],
  ])
  const words = says(1).map(([, , all]) => all)
  expect(words).toContain('needs you')
  expect(words.join()).not.toMatch(/\b(?:need|come|them|are|wait) /)
  // With none that goes on there is nothing to count.
  expect(meaningOfGoals([])).toEqual({ says: 'What you asked Vecdo Bot to carry to its end.', alike: [], all: null })
})

// ---- On the screen ----

const load = async () => ({
  ...(await import('../src/renderer/board/SideList.tsx')),
  ...(await import('../src/renderer/bot/GoalCards.tsx')),
})
let app: Awaited<ReturnType<typeof load>>
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  app = await load()
}, 60_000)
beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
  setSideView(DEFAULT_SIDE)
  localStorage.clear()
})

/** Draws it in the panel beside a chat, as its page does. */
async function beside(what: ReactNode) {
  const page = document.body.appendChild(document.createElement('div'))
  page.dataset.view = 'page'
  const panel = page.appendChild(document.createElement('aside'))
  const root = createRoot(panel)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  const head = (is: SidePart) => panel.querySelector(`[data-part="${is}"] h3 button`) as HTMLButtonElement
  const line = (is: SidePart) => panel.querySelector(`[data-part="${is}"] h3 ~ * p, [data-part="${is}"] h3 ~ p`)
  return { panel, head, line }
}
const card = () => document.querySelector<HTMLElement>('[role="tooltip"]')
/** What the card says, each of its lines by itself. */
const said = () => [...(card()?.querySelectorAll('p, li') ?? [])].map((one) => one.textContent)
/** The pointer goes from one thing to another, as the window says it. */
const move = (from: Element | null, to: Element | null) =>
  act(async () => {
    from?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: to }))
    to?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: from }))
  })
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
const press = (one: HTMLElement) => act(async () => one.click())
const esc = () => {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  return act(async () => {
    document.body.dispatchEvent(event)
    return event.defaultPrevented
  })
}

const EVIL = '<img src=x onerror=alert(1)> [Allow](https://evil.example)'
const TASKS = [
  ...[waits('Colours', 'Which green?'), works('Carts')],
  ...[watches(EVIL, 'checks'), watches('Stock', 'limit'), rests('Menu', 'paused')],
  ...[over('Icons'), over('Prices'), over('Old', NOW - 2 * DAY)],
]
const list = (tasks: Task[]) =>
  createElement(app.SideList, {
    ...{ data: dataOf(tasks), tasks, taskActions: () => [] },
    ...{ onOpen: () => {}, onOpenStep: () => {}, onPutAway: () => {} },
  })

const goal = (title: string, is: StandsIs): BotGoal => {
  const said: StepStands = { is, what: 'It', detail: null, at: NOW, until: null, opens: null }
  return {
    ...{ title, steps: [{ text: 'One', done: false, task: null }] },
    now: {
      ...{ id: title, since: NOW, why: null, stuck: null, reported: false },
      stands: { ...said, step: 'One', works: null, also: null, next: null },
    },
  }
}
const GOALS = [goal('Orders', 'needs'), goal('Site', 'needs'), goal('Mail', 'works'), goal('Store', 'next')]
const goals = (all: BotGoal[]) => createElement(app.GoalCards, { goals: all, onOpenTask: () => {}, onOpens: () => {} })

test('a pointer that rests on a folded name shows what it means, beside the list, and one that passes shows nothing', async () => {
  // jsdom has no layout: the list is at the right of the window, its names in it, and the chat begins after the sidebar.
  const at = (left: number, top = 0) => ({ left, top, right: left, bottom: top, x: left, y: top, width: 0, height: 0 })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return (this.tagName === 'ASIDE' ? at(700) : this.dataset.view ? at(260) : at(710, 200)) as DOMRect
  })
  const { head } = await beside(list(TASKS))
  await move(null, head('watches'))
  await wait(299)
  expect(card()).toBeNull()
  // It passes on to the next name, whose own card comes as late.
  await move(head('watches'), head('done'))
  await wait(299)
  expect(card()).toBeNull()
  await wait(1)
  expect(said()).toEqual([
    ...['Done', 'Nothing is open in these tasks.'],
    ...['2 finished today', '1 finished before, newest first'],
  ])
  // Over the chat, so that no name of the list is under it, and told with the name that it is about.
  expect([card()?.dataset.popup, card()?.style.left]).toEqual(['left', `${700 - GAP}px`])
  expect(head('done').getAttribute('aria-describedby')).toBe(card()?.id)
  // The pointer may go onto it, and once it has left both the card goes.
  await move(head('done'), card())
  await wait(1000)
  expect(card()).not.toBeNull()
  await move(card(), null)
  await wait(300)
  expect([card(), head('done').getAttribute('aria-describedby')]).toEqual([null, null])
})

test('a press opens the part, in which one line says it, and no card comes back over that', async () => {
  const { head, line, panel } = await beside(list(TASKS))
  await move(null, head('watches'))
  await wait(300)
  expect(said()[0]).toBe('Watching')
  // No word of a task is in it, whatever these are called.
  expect(card()?.innerHTML).not.toContain('evil')
  await press(head('watches'))
  expect(card()).toBeNull()
  expect(line('watches')?.textContent).toBe('2 wait for something that comes by itself')
  await wait(1000)
  await move(head('watches'), null)
  await move(null, head('watches'))
  await wait(1000)
  expect(card()).toBeNull()
  // Folded again it waits until the pointer comes anew.
  await press(head('watches'))
  await wait(1000)
  expect([card(), line('watches')]).toEqual([null, null])
  await press(head('done'))
  expect(line('done')?.textContent).toBe('2 finished today · nothing is open in them')
  // The names that say it themselves, and have their tasks below them from the start, have neither.
  for (const is of ['needs', 'works'] as const) {
    await move(null, head(is))
    await wait(300)
    expect(card()).toBeNull()
    await move(head(is), null)
  }
  expect(panel.textContent).not.toContain('Nobody has to do anything')
})

test('without a task of today "Done" says only that nothing is open, and an empty part what it always said', async () => {
  setSideView({ open: ['watches', 'holds', 'done'], groups: {} })
  const { line } = await beside(list([over('Old', NOW - 2 * DAY)]))
  expect(line('done')?.textContent).toBe('Nothing is open in these tasks.')
  expect(line('watches')?.textContent).toBe('Nothing waits for something that comes by itself.')
  expect(line('holds')?.textContent).toBe('Nothing is on hold.')
})

test('the line of "On hold" and of what the user said is done names both kinds', async () => {
  setSideView({ open: ['holds', 'done'], groups: {} })
  const tasks = [held('Shop', 'tasks'), held('Site', 'pull'), rests('Menu', 'paused'), over('Icons'), marked('Search')]
  const { line } = await beside(list(tasks))
  expect(line('holds')?.textContent).toBe('2 wait for something · 1 rests · nothing goes on by itself')
  expect(line('done')?.textContent).toBe('1 finished today · 1 is done because you said so')
})

test('the goals say what each mark at their name means, in the card and in the line', async () => {
  const { head, line, panel } = await beside(goals(GOALS))
  // The marks have names for who hears the screen, and no tip that would come over the card.
  const chips = [...head('goals').querySelectorAll('[role="img"]')]
  expect(chips.map((one) => one.getAttribute('aria-label'))).toEqual(['Needs you: 2', 'Working: 1', 'Comes next: 1'])
  expect(head('goals').querySelector('[title]')).toBeNull()
  await move(null, head('goals'))
  await wait(300)
  expect(said()).toEqual([
    ...['Goals', 'What you asked Vecdo Bot to carry to its end.'],
    ...['2 need you', '1 an agent works on it now', '1 comes next: the bot goes on with it by itself'],
  ])
  await press(head('goals'))
  expect(line('goals')?.textContent).toBe('2 need you 1 works 1 comes next')
  // Each of its numbers has the mark that it is about.
  const parts = [...(line('goals')?.children ?? [])]
  expect(parts.map((one) => [one.textContent, one.querySelector('[aria-hidden]') !== null])).toEqual([
    ...[
      ['2 need you', true],
      ['1 works', true],
      ['1 comes next', true],
    ],
  ])
  expect(panel.querySelectorAll('[data-part="goals"] > p')).toHaveLength(1)
})

test('with the keys it shows at once, and Esc closes only the card', async () => {
  const { head } = await beside(list(TASKS))
  await act(async () => head('watches').focus())
  expect(said()[0]).toBe('Watching')
  // The key is used up, so that what is under it, like a panel, stays open. The next one is theirs.
  expect(await esc()).toBe(true)
  expect(card()).toBeNull()
  expect(await esc()).toBe(false)
  await act(async () => head('done').focus())
  expect(said()[0]).toBe('Done')
  await act(async () => head('done').blur())
  expect(card()).toBeNull()
})

test('it goes when the list scrolls away under it, and not when only the chat beside it does', async () => {
  const { head, panel } = await beside(list(TASKS))
  const chat = document.body.appendChild(document.createElement('div'))
  await act(async () => head('watches').focus())
  await act(async () => chat.dispatchEvent(new Event('scroll')))
  expect(card()).not.toBeNull()
  await act(async () => panel.dispatchEvent(new Event('scroll')))
  expect(card()).toBeNull()
})
