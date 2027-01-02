// @vitest-environment jsdom
import { atTime, type BotAside, type BotGoal, type BotLeft } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { DEFAULT_BOARD } from '../src/renderer/board/plan.ts'
import { setBoardView } from '../src/renderer/board/view.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { DAY, dataOf, goal, goesOn, HOUR, leftOf, NOW, over, pull, task, waits, works } from './board-tasks.ts'
import { asking, stands } from './states.ts'

// The Board on the screen, as the owner chose on 2026-12-30: every task once by whose turn it is, a press on one opens its
// chat, and nothing on a card does or allows anything else. What stands where is in board-plan.test.ts, and that the
// Decision Box has the same tasks as its first column in box-and-board.test.ts. Nothing is laid out here: how it looks in
// wide and narrow windows was tried in the window itself.

const load = async () => ({
  ...(await import('../src/renderer/board/BoardPage.tsx')),
  ...(await import('../src/renderer/parts/TaskMark.tsx')),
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
  setBoardView(DEFAULT_BOARD)
  localStorage.clear()
})

async function draw(what: ReactNode): Promise<HTMLElement> {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return holder
}

/** The page with these tasks, as the window gives them to it, and what a test does on it. */
async function board(
  tasks: Task[],
  { goals = [] as BotGoal[], aside = [] as BotAside[], left = [] as BotLeft[], led = [] as string[] } = {},
) {
  const [open, openStep, putAway] = [vi.fn(), vi.fn(), vi.fn()]
  const [fresh, picked] = [vi.fn(), vi.fn()]
  const data = dataOf(tasks, led)
  const holder = await draw(
    createElement(
      'div',
      null,
      createElement(app.BoardBar, { data, tasks, goals }),
      createElement(app.BoardPage, {
        ...{ data, tasks, goals, aside, left, onOpen: open, onOpenStep: openStep, onPutAway: putAway, onNew: fresh },
        taskActions: ({ chat }) => [{ key: 'pin', name: `Pin ${chat.title}`, onPick: () => picked(chat.title) }],
      }),
    ),
  )
  const all = (selector: string, within: ParentNode = holder) => [...within.querySelectorAll<HTMLElement>(selector)]
  const column = (is: string) => holder.querySelector(`[data-column="${is}"]`) as HTMLElement
  const titleOf = (card: Element) => card.querySelector('[class*="title"]')?.textContent
  /** What every column shows, like `{ needs: ['Needs you 2', 'Questions: A, B'] }`. */
  const shows = () =>
    Object.fromEntries(
      all('[data-column]').map((one) => [
        one.dataset.column,
        [
          one.querySelector('h2 button')?.textContent,
          ...all('section', one).map((group) =>
            [
              group.querySelector('h3')?.textContent,
              all('[data-card]', group)
                .map((card) => titleOf(card))
                .join(', '),
            ]
              .filter(Boolean)
              .join(': '),
          ),
        ],
      ]),
    )
  const card = (title: string) => all('[data-card]').find((one) => titleOf(one) === title)
  const button = (words: string, within: ParentNode = document.body) =>
    all('button, [role^="menuitem"]', within).find(
      (one) => one.textContent === words || one.getAttribute('aria-label') === words,
    )
  const press = (element: HTMLElement | undefined) => {
    if (!element) throw new Error('Nothing to press')
    return act(async () => element.click())
  }
  const key = (name: string) =>
    act(
      async () =>
        void document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
        ),
    )
  const focused = () => (document.activeElement ? titleOf(document.activeElement) : undefined)
  return { holder, all, column, shows, card, button, press, key, focused, open, openStep, putAway, fresh, picked }
}

test('every task stands once under whose turn it is, and what a group has in common is said above it', async () => {
  const { shows, card, all } = await board([
    waits('Colours', 'Which green?'),
    task('Footer', asking('Merge #12?', NOW - HOUR, 3)),
    task('Search', stands('problem', { what: 'Checks failed on #9', at: NOW }), { pulls: [pull(9, 'red')] }),
    works('Login'),
    task('Carts', stands('needs', { waitsFor: 'pull', what: 'Merge #7', detail: 'Its checks passed', at: NOW }), {
      pulls: [pull(7, 'green')],
    }),
    task('Prices', stands('watches', { waitsFor: 'checks', what: 'Checks run on #8', at: NOW }), {
      pulls: [pull(8, 'running')],
    }),
    task('Letters', stands('paused', { at: NOW })),
    over('Icons'),
  ])
  expect(shows()).toEqual({
    needs: [
      ...['Needs you3', 'An agent waits: Colours', 'Questions: Footer', 'To merge: Carts'],
      // The number above leaves it out, so it has its own.
      'Stopped by a problem1: Search',
    ],
    works: ['Working1', 'Login'],
    watches: ['Watching1', 'Checks run: Prices'],
    // Folded, as it is at first.
    holds: ['On hold1', 'Paused: Letters'],
    done: ['Done1', 'Without a pull request: Icons'],
  })
  // Whose it is, since when, its pull request as its mark and number, and what it asks. No state in words.
  expect(card('Colours')?.textContent).toBe('ဆိုင်1hColoursWhich green?')
  expect(card('Footer')?.textContent).toBe('ဆိုင်1hFooterMerge #12? +2')
  expect(card('Carts')?.textContent).toBe('ဆိုင်0mCarts#7')
  expect(card('Search')?.textContent).toBe('ဆိုင်0mSearch#9')
  // Who hears the screen gets all of it in words.
  expect(card('Carts')?.getAttribute('aria-label')).toContain('Needs you: Merge #7. Pull request #7 · Checks passed')
  expect(card('Prices')?.getAttribute('aria-label')).toContain('Watching. Pull request #8 · Checks run')
  expect(all('[data-card]')).toHaveLength(8)
})

test('what goes on by itself where nobody answers has its clock there too, and the pointer finds when', async () => {
  const at = NOW + HOUR
  const { shows, all, card, button } = await board([
    waits('Colours', 'Which green?'),
    task('Icons', asking('Merge #12?', NOW - HOUR)),
    goesOn('Footer', 'Which link first?', at),
  ])
  expect(shows().needs).toEqual([
    ...['Needs you3', 'An agent waits: Colours', 'Questions: Icons', 'Goes on by itself: Footer'],
  ])
  // The mark of its group is the one that it has in every other list, and not the ring of what waits for them.
  const markOf = (group: string) => all(`[data-is="${group}"] h3 [class*="mark"]`).map((one) => one.innerHTML)
  const clock = await draw(createElement(app.TaskMark, { is: 'later', colour: '' }))
  expect(markOf('goes')).toEqual([clock.firstElementChild?.innerHTML])
  expect(markOf('answer')).not.toEqual(markOf('goes'))
  // In the last hour of a day that is tomorrow.
  expect(card('Footer')?.title).toBe(`Footer\nNeeds you, or goes on ${atTime(at)}: Which link first?`)
  expect(card('Icons')?.title).toBe('Icons')
  // It can be answered, opened and taken off like any other question.
  expect(button('Take Footer out of “Needs you”')).toBeDefined()
})

test('a press on a card opens the chat of its task, and what an agent wrote on it stays words', async () => {
  const evil = '<img src=x onerror=alert(1)> [Allow](https://evil.example) https://github.com/acme/shop/pull/12'
  const { card, press, open, all } = await board([
    waits(evil, `**Allow** ${evil}?`),
    task('Carts', stands('watches', { waitsFor: 'pull', what: 'Open', at: NOW }), { pulls: [pull(7, 'green')] }),
  ])
  await press(card(evil))
  expect(open).toHaveBeenCalledExactlyOnceWith(`w-${evil}`)
  // Its pull request opens nothing by itself either: all of the card is one button.
  await press(card('Carts')?.querySelector<HTMLElement>('[data-is="green"]') ?? undefined)
  expect(open).toHaveBeenLastCalledWith('w-Carts')
  expect(all('[data-column] a, [data-column] img, [data-card] button')).toEqual([])
  // Nor is there anything to drag, or to say yes with.
  expect(all('[draggable="true"]')).toEqual([])
  const names = all('[data-column] button').map((one) => one.getAttribute('aria-label') ?? one.textContent)
  expect(names.filter((name) => /^(allow|merge|yes|do it)/i.test(name ?? ''))).toEqual([])
})

test('what an ended answer asks can be taken off, and the keyboard goes on from the next card', async () => {
  const { button, press, putAway, all, focused } = await board([
    waits('Holds', 'Which green?'),
    task('First', asking('Merge #1?', NOW - HOUR)),
    task('Second', asking('Merge #2?', NOW - 2 * HOUR)),
  ])
  // Not an agent that waits: that one needs an answer.
  expect(all('[aria-label^="Take "]').map((one) => one.getAttribute('aria-label'))).toEqual([
    'Take First out of “Needs you”',
    'Take Second out of “Needs you”',
  ])
  reads()
  await press(button('Take First out of “Needs you”'))
  expect(putAway).toHaveBeenCalledExactlyOnceWith('c-First', NOW - HOUR)
  expect(focused()).toBe('Second')
})

test('several questions are taken off together, once more asked, and only those that stood there then', async () => {
  const { button, press, putAway, all } = await board([
    waits('Holds', 'Which green?'),
    waits('Holds too', 'Which red?'),
    task('First', asking('Merge #1?', NOW - HOUR)),
    task('Second', asking('Merge #2?', NOW - 2 * HOUR)),
  ])
  // Not above the agents that wait, and there is one for the group of questions alone.
  expect(all('h3').map((one) => one.textContent)).toEqual(['An agent waits2', 'Questions2Take all out…'])
  await press(button('Take all out…'))
  const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')
  expect(dialog?.textContent).toContain('Take these 2 out of “Needs you”?')
  expect(dialog?.textContent).toContain('None of them is answered.')
  // An Enter that was meant for something else keeps them.
  expect(document.activeElement?.textContent).toBe('Keep them')
  await press(button('Keep them'))
  expect(putAway).not.toHaveBeenCalled()
  await press(button('Take all out…'))
  await new Promise((done) => setTimeout(done, 600))
  await press(button('Take 2 out'))
  expect(putAway.mock.calls).toEqual([
    ['c-First', NOW - HOUR],
    ['c-Second', NOW - 2 * HOUR],
  ])
  expect(document.querySelector('[role="alertdialog"]')).toBeNull()
})

test('the menu of a card is the one that its task has in the sidebar, and Escape gives the keyboard back', async () => {
  const { button, press, key, picked, card } = await board([works('Login')])
  const more = button('What to do with Login')
  await press(more)
  expect(more?.getAttribute('aria-expanded')).toBe('true')
  await key('Escape')
  expect(more?.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(more)
  // With the right button too, like everywhere.
  await act(
    async () => void card('Login')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
  )
  await press(button('Pin Login'))
  expect(picked).toHaveBeenCalledExactlyOnceWith('Login')
})

test('a column folds to its name and stays so, and one always stays open', async () => {
  const { column, press } = await board([works('Login')])
  const fold = (is: string) => press(column(is).querySelector<HTMLElement>('h2 button') ?? undefined)
  const folded = () => ['needs', 'works', 'watches', 'holds', 'done'].filter((is) => 'folded' in column(is).dataset)
  // What is on hold is folded at first: nothing goes on there.
  expect(folded()).toEqual(['holds'])
  await fold('done')
  await fold('watches')
  expect(folded()).toEqual(['watches', 'holds', 'done'])
  expect(column('done').querySelector('h2 button')?.getAttribute('aria-expanded')).toBe('false')
  expect(JSON.parse(localStorage.getItem('vecdo.board') ?? '{}').open.toSorted()).toEqual(['needs', 'works'])
  await fold('watches')
  await fold('holds')
  expect(folded()).toEqual(['done'])
  await fold('holds')
  await fold('watches')
  await fold('needs')
  // With the last one all are as at the start.
  await fold('works')
  expect(folded()).toEqual(['holds'])
})

test('in a narrow window one other column stands beside "Needs you", the one that they press', async () => {
  const { column, press, all } = await board([works('Login'), over('Icons')])
  const beside = () => ['needs', 'works', 'watches', 'holds', 'done'].filter((is) => 'beside' in column(is).dataset)
  const tabs = all('[aria-label="The column beside “Needs you”"] button')
  expect(tabs.map(({ textContent }) => textContent)).toEqual(['Working 1', 'Watching 0', 'On hold 0', 'Done 1'])
  expect(beside()).toEqual(['works'])
  await press(tabs[3])
  expect(beside()).toEqual(['done'])
  expect(tabs.map((tab) => tab.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true'])
})

test('several projects and several goals can be chosen, and what needs the user elsewhere is still told', async () => {
  const [shop, app, web] = [works('Shop works'), works('App works', { in: 'app' }), works('Web works', { in: 'web' })]
  const tasks = [waits('Shop asks', 'Which?'), waits('App asks', 'Which one?', { in: 'app' }), shop, app, web]
  const { shows, button, press, all, key, holder, card } = await board(tasks, {
    goals: [goal('Checkout', shop, app), goal('Site', web)],
  })
  await press(button('Filter by project: all'))
  await press(button('website'))
  // The list stays open for the next one.
  await press(button('ဆိုင်'))
  await key('Escape')
  expect(all('[aria-label^="Filter by project"]').map((one) => one.getAttribute('aria-label'))).toEqual([
    'Filter by project: website and ဆိုင်',
  ])
  expect(shows()).toMatchObject({
    needs: ['Needs you1 of 2', 'An agent waits: Shop asks'],
    works: ['Working2', 'Shop works, Web works'],
  })
  // The one outside the filters is told, and opens in its place.
  const outside = button('1 more outside the filters')
  await press(outside)
  expect(card('App asks')?.textContent).toContain('mobile-app')
  expect(holder.textContent).toContain('1 other task filtered out')

  await press(button('Filter by goal: all'))
  await press(button('Checkout'))
  await key('Escape')
  expect(shows().works).toEqual(['Working1', 'Shop works'])
  await press(button('Clear filters'))
  expect(shows().works).toEqual(['Working3', 'Shop works, App works, Web works'])
  expect(all('[aria-label^="Filter by"]').map((one) => one.getAttribute('aria-label'))).toEqual([
    'Filter by project: all',
    'Filter by goal: all',
  ])
})

/** The same task, which the user hid. */
const hide = (one: Task, at = NOW): Task => ({
  ...one,
  workspace: { ...one.workspace, hiddenAt: at, hiddenNeeds: false },
})

test('what the user hid is not on the Board until its filter asks for it, but for what newly needs them', async () => {
  const { shows, card, button, press, key, holder } = await board([
    works('Login'),
    hide(works('Away')),
    hide(waits('Back', 'Which green?'), NOW - 2 * HOUR),
  ])
  expect(shows()).toMatchObject({ needs: ['Needs you1', 'An agent waits: Back'], works: ['Working1', 'Login'] })
  const mark = (title: string) => card(title)?.querySelector('[aria-label^="Hidden"]')?.getAttribute('aria-label')
  expect([mark('Login'), mark('Back')]).toEqual([undefined, 'Hidden, and here again because it needs you'])
  // They are no part of what the filters leave out.
  expect(holder.textContent).not.toContain('filtered out')

  await press(button('Filter by visibility: All but hidden'))
  await press(button('Hidden2'))
  expect(shows()).toMatchObject({ needs: ['Needs you1', 'An agent waits: Back'], works: ['Working1', 'Away'] })
  expect(mark('Away')).toBe('Hidden')
  expect(holder.textContent).toContain('1 other task filtered out')
  await press(button('Not hidden'))
  await key('Escape')
  expect(shows().works).toEqual(['Working2', 'Login, Away'])
  await press(button('Show all but hidden again'))
  expect(shows().works).toEqual(['Working1', 'Login'])
})

test('a Board whose tasks are all hidden says so, with one press that shows them', async () => {
  const { holder, button, press, shows } = await board([hide(works('Away')), hide(over('Rests'))])
  expect(holder.textContent).toContain('All tasks are hidden')
  expect(holder.textContent).not.toContain('No tasks yet')
  await press(button('Show the hidden tasks'))
  expect(shows()).toMatchObject({ works: ['Working1', 'Away'], done: ['Done1', 'Without a pull request: Rests'] })
})

test('with one project and no goal there is nothing to filter by', async () => {
  const { all } = await board([works('Login'), over('Icons')])
  expect(all('[aria-label^="Filter by"]')).toEqual([])
})

test('the arrows go from card to card and to the column beside, past one that has none', async () => {
  const { card, key, focused } = await board([
    waits('A', 'Which?'),
    task('B', asking('Merge it?')),
    over('C'),
    over('D', NOW - 1),
  ])
  card('A')?.focus()
  await key('ArrowDown')
  expect(focused()).toBe('B')
  // Nobody works or is watched, so the next one with cards is "Done".
  await key('ArrowRight')
  expect(focused()).toBe('C')
  await key('ArrowDown')
  await key('ArrowDown')
  expect(focused()).toBe('D')
  await key('ArrowLeft')
  expect(focused()).toBe('A')
})

test('a long group shows six and opens, but what needs the user is never cut', async () => {
  const many = <T>(make: (n: number) => T) => Array.from({ length: 9 }, (_, n) => make(n))
  const { column, all, button, press } = await board([
    ...many((n) => waits(`Asks ${n}`, 'Which?')),
    ...many((n) => over(`Done ${n}`)),
    // Seven are shown: one alone is not worth a press.
    ...many((n) => works(`Works ${n}`)).slice(0, 7),
  ])
  const count = (is: string) => all('[data-card]', column(is)).length
  expect([count('needs'), count('works'), count('done')]).toEqual([9, 7, 6])
  await press(button('Show 3 more'))
  expect(count('done')).toBe(9)
  await press(button('Show fewer'))
  expect(count('done')).toBe(6)
})

test('what nobody touched for a week is one line that says how many, and opens with a press', async () => {
  const { all, button, press, column } = await board([
    ...[1, 2, 3].map((n) => over(`New ${n}`)),
    ...[1, 2].map((n) => over(`Old ${n}`, NOW - (7 + n) * DAY)),
  ])
  expect(column('done').querySelector('h2 button')?.textContent).toBe('Done5')
  expect(all('[data-card]', column('done'))).toHaveLength(3)
  const older = button('2 older than a week')
  expect(older?.getAttribute('aria-expanded')).toBe('false')
  await press(older)
  expect(all('[data-card]', column('done'))).toHaveLength(5)
})

test('how many a problem stopped is told at the head of "Needs you", and a press goes there', async () => {
  const { button, press, focused } = await board([
    waits('Asks', 'Which?'),
    task('Broke', stands('problem', { what: 'Failed', at: NOW })),
    task('Red', stands('problem', { what: 'Failed', at: NOW - 1 })),
  ])
  await press(button('2 stopped by a problem: go there'))
  expect(focused()).toBe('Broke')
})

/** A step of the task "Login" that waits for the user's yes, while the task goes on. */
const STEP = {
  ...{ decisionId: 's-1', workspaceId: 'w-Login', chatId: 'c-Login', name: 'Login', project: 'shop' },
  ...{ category: 'push', title: 'Push to main?', detail: 'git push origin main', about: null, consequence: null },
  ...{ backup: null, why: null, times: 1, at: NOW },
} as BotAside

test('a step that was set aside stands with its command, and a task that Vecdo Bot leads has its mark', async () => {
  const { shows, all, open, openStep, press } = await board([works('Login')], { aside: [STEP], led: ['Login'] })
  expect(shows()).toMatchObject({
    // Its task goes on, so nobody waits for that yes.
    needs: ['Needs you0', 'Set aside, no task waits for it1: Login'],
    works: ['Working1', 'Login'],
  })
  const [step] = all('[data-card]')
  expect(step?.textContent).toContain('Push to main: git push origin main')
  expect(step?.getAttribute('aria-label')).toContain('Led by Vecdo Bot')
  // Its chat goes on, so the step stands far above there: it opens where it is let or dropped.
  await press(step)
  expect(openStep).toHaveBeenCalledOnce()
  expect(open).not.toHaveBeenCalled()
})

test('what a task asked before it went on stands there too, opens its chat and can be taken off', async () => {
  const login = works('Login')
  const left = leftOf(login, [{ text: 'Release it today?', options: [], recommended: null }])
  const { shows, all, open, openStep, press, putAway, button } = await board([login], { left: [left] })
  expect(shows()).toMatchObject({
    needs: ['Needs you0', 'Questions, no task waits for them1: Login'],
    works: ['Working1', 'Login'],
  })
  await press(all('[data-card]')[0])
  expect(open).toHaveBeenCalledExactlyOnceWith('w-Login')
  expect(openStep).not.toHaveBeenCalled()
  reads()
  await press(button('Take Login out of “Needs you”'))
  expect(putAway).toHaveBeenCalledExactlyOnceWith('c-Login', NOW - HOUR)
})

test('without a task it says what will stand there, and how to begin', async () => {
  const { holder, button, press, fresh, all } = await board([])
  expect(holder.textContent).toContain('No tasks yet')
  expect(all('[data-column]')).toEqual([])
  await press(button('New conversation'))
  expect(fresh).toHaveBeenCalledOnce()
})

test('an empty column says that it is empty, so that it does not look broken', async () => {
  const { column, press } = await board([works('Login')])
  await press(column('holds').querySelector<HTMLElement>('h2 button') ?? undefined)
  expect(['needs', 'watches', 'holds', 'done'].map((is) => column(is).querySelector('p')?.textContent)).toEqual([
    'No task waits for you now.',
    'Nothing waits for something that comes by itself.',
    'Nothing is on hold.',
    'Nothing is done yet.',
  ])
})

test('with a filter an empty column speaks only of what the filter shows, and counts a step outside it apart', async () => {
  const tasks = [works('Login'), waits('App asks', 'Which one?', { in: 'app' }), over('Icons', NOW, { in: 'web' })]
  const { all, press, button } = await board(tasks, { aside: [STEP] })
  const empty = () => all('[data-column] p').map((one) => one.textContent)
  await press(button('Filter by project: all'))
  await press(button('website'))
  expect(empty()).toEqual([
    'No task that the filters show waits for you.',
    'No agent works on what the filters show.',
    'Nothing that the filters show waits for something that comes by itself.',
    'Nothing that the filters show is on hold.',
  ])
  expect(button('1 more outside the filters, and 1 set aside')).toBeDefined()
  await press(button('mobile-app'))
  expect(empty()).toHaveLength(3)
  expect(button('1 set aside outside the filters')).toBeDefined()
})
