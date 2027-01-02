// @vitest-environment jsdom
import type { Decision } from '@vecdo/protocol'
import { act } from 'react'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { COLUMNS, DEFAULT_BOARD } from '../src/renderer/board/plan.ts'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import { setBoardView } from '../src/renderer/board/view.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { account, botTask, engineOf, fillPage, openWindow, settle, taskOf } from './chat-window.ts'
import { asking, stands } from './states.ts'

// How a task stands is said in many places of one window. The owner asked on 2027-01-01 that it is the same in all of them,
// and not only as a number: which tasks these are. So here one of each kind is there, and every place is read as the user
// reads it: the Decision Box and the list of the sidebar, the Board, the page "Needs you", what stands beside the chat of
// Vecdo Bot with the line above its message box, and the icon of the app. That it is so for whatever tasks there are is in
// box-and-board.test.ts, and that the engine says it right in apps/engine/test/task-states-open.test.ts.

const NOW = Date.now()

/**
 * The numbers that the icon of the app got. The window reads what it has of the computer when its first file is loaded, and
 * nothing else of that does anything here.
 */
const badges = vi.hoisted(() => {
  const numbers: number[] = []
  const only = (own: object): object =>
    new Proxy(own, { get: (target, key) => (key in target ? target[key as never] : () => () => {}) })
  window.vecdo = only({
    ...{ platform: 'darwin', home: '/Users/me', device: null, badge: (count: number) => void numbers.push(count) },
    updates: only({ status: async () => null }),
    ...{ browser: only({}), voice: only({}) },
  }) as typeof window.vecdo
  return numbers
})
beforeAll(async () => {
  fillPage()
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1100 })
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
afterAll(() => {
  window.vecdo = undefined
})
afterEach(() => {
  setSideView(DEFAULT_SIDE)
  setBoardView(DEFAULT_BOARD)
  localStorage.clear()
})

const pull = (number: number, is: 'green' | 'draft' | 'running' | 'merged') => ({
  pulls: [{ number, url: `https://github.com/me/shop/pull/${number}`, title: 'It', is, at: NOW }],
})
/** One whose agent waits for an answer, as the engine says it: for the user, or first for somebody who looks at it. */
const waits = (title: string, first: 'bot' | 'decider' | null = null) => {
  const state = first ? stands('works', { waitsFor: first, at: NOW }) : stands('needs', { waitsFor: 'answer', at: NOW })
  const waitingFor = { decisionId: `d-${title}`, title: `${title}?`, category: 'question' as const }
  return taskOf(title, title, { status: 'waiting', state, waitingFor, updatedAt: NOW })
}
const questionOf = (title: string, first: 'bot' | 'decider' | null = null): Decision => ({
  ...{ id: `d-${title}`, chatId: title, turnId: 't', accountId: account.id, category: 'question', title: `${title}?` },
  ...{ detail: null, about: null, options: [], multiple: false, status: 'waiting', answer: null, createdAt: NOW },
  ...{ answeredAt: null, byVecdo: false, byDecider: false, trash: null, also: [], consequence: null },
  deciding: first === 'decider',
  bot:
    first === 'bot'
      ? {
          did: 'looks',
          answer: null,
          why: null,
          left: null,
          changes: null,
          back: null,
          check: null,
          backup: null,
          at: 0,
        }
      : null,
})

const TASKS: Task[] = [
  waits('Colours'),
  waits('Bank', 'bot'),
  waits('Taxes', 'decider'),
  taskOf('Footer', 'Footer', { state: asking('Which text?', NOW) }),
  taskOf('Release', 'Release', { state: stands('needs', { waitsFor: 'step', detail: 'Push', at: NOW }) }),
  taskOf('Carts', 'Carts', {
    state: stands('needs', { waitsFor: 'pull', what: 'Merge #7', at: NOW }),
    ...pull(7, 'green'),
  }),
  taskOf('Banner', 'Banner', {
    ...{ state: stands('needs', { waitsFor: 'pull', what: '#8 is a draft', at: NOW }), ...pull(8, 'draft') },
  }),
  taskOf('Login', 'Login', { status: 'running', state: stands('works', { at: NOW }) }),
  taskOf('Soon', 'Soon', {
    ...{
      status: 'interrupted',
      lined: { since: NOW, before: 0, waitsFor: 'turn' },
      state: stands('works', { at: NOW }),
    },
  }),
  taskOf('Prices', 'Prices', { state: stands('watches', { waitsFor: 'checks', at: NOW }), ...pull(9, 'running') }),
  taskOf('Checkout', 'Checkout', { state: stands('watches', { waitsFor: 'tasks', rests: true, at: NOW }) }),
  taskOf('Letters', 'Letters', { status: 'paused', state: stands('paused', { at: NOW }) }),
  taskOf('Old idea', 'Old idea', { status: 'stopped', state: stands('stopped', { at: NOW }) }),
  taskOf('Search', 'Search', { status: 'failed', state: stands('problem', { what: 'Failed', at: NOW }) }),
  taskOf('Icons', 'Icons', { state: stands('done', { at: NOW }), ...pull(5, 'merged') }),
]

/** The window over them, with what each of its places says: a name and a number, and under it the titles of its tasks. */
async function everywhere() {
  // The list of the sidebar by how its tasks stand, and all of what stands beside the chat of the bot open.
  localStorage.setItem('vecdo.sidebar.view', JSON.stringify({ group: 'status' }))
  const looked = { 'd-Bank': 'bot', 'd-Taxes': 'decider' } as const
  const engine = engineOf({
    tasks: [botTask(), ...TASKS],
    answers: {
      'decision.list': ({ status }) =>
        status === 'answered'
          ? []
          : [questionOf('Colours'), questionOf('Bank', looked['d-Bank']), questionOf('Taxes', looked['d-Taxes'])],
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  const { holder, press, open } = window
  const all = (selector: string, within: ParentNode | null = holder) => [
    ...(within?.querySelectorAll<HTMLElement>(selector) ?? []),
  ]
  const titled = (rows: HTMLElement[]) => rows.map(({ title }) => title.split('\n')[0] ?? '').toSorted()
  const cards = (within: ParentNode | null) =>
    all('[data-card]', within)
      .map((one) => one.querySelector('[class*="title"]')?.textContent ?? '')
      .toSorted()

  /** The Decision Box, and under which heading of the list below it each task stands. */
  const sidebar = () => {
    const box = holder.querySelector('nav section[aria-label="Decision Box"]')
    const list = holder.querySelector('nav section[aria-label="Tasks"]')
    const groups = all('[class*="group"]', list).filter((one) => one.querySelector(':scope > [class*="groupName"]'))
    return {
      needs: titled(all('[data-select]', box)),
      count: box?.querySelector('[class*="boxCount"]')?.textContent,
      ...Object.fromEntries(
        groups.map((one) => [
          one.querySelector('[class*="groupName"]')?.textContent ?? '',
          titled(all('[data-select]', one)),
        ]),
      ),
    }
  }
  /** What a part of the Board says, there or beside the chat of the bot: what a problem stopped stands apart in it. */
  const partOf = (part: HTMLElement | null, name: string) => {
    const stopped = all('[data-is="problem"], section[aria-label="Stopped by a problem"]', part)[0] ?? null
    const own = cards(part).filter((title) => !cards(stopped).includes(title))
    const count = part?.querySelector(name)?.textContent?.replace(/^\D+/, '')
    return { count, own, stopped: cards(stopped) }
  }
  const board = async () => {
    await press('Board')
    return Object.fromEntries(
      COLUMNS.map((is) => [is, partOf(holder.querySelector(`[data-column="${is}"]`), 'h2 button')]),
    )
  }
  const beside = async () => {
    await act(async () => setSideView({ ...DEFAULT_SIDE, open: [...COLUMNS] }))
    await open('Vecdo Bot')
    const list = holder.querySelector('aside[aria-label="Tasks and Vecdo Bot"]')
    // A group of what needs the user is a line until it is pressed.
    for (const fold of all('[data-part="needs"] button[aria-expanded="false"]', list))
      await act(async () => fold.click())
    await settle()
    const line = all('button').find(({ title }) => title === 'Show them beside the chat')?.textContent
    return {
      line,
      ...Object.fromEntries(
        COLUMNS.map((is) => [is, partOf(list?.querySelector(`[data-part="${is}"]`) ?? null, 'h3')]),
      ),
    }
  }
  const page = async () => {
    await press('Open')
    return {
      tab: holder.querySelector('main [role="tab"][aria-selected="true"]')?.textContent,
      tasks: all('main [data-needs]')
        .map((one) => one.getAttribute('aria-label') ?? '')
        .toSorted(),
    }
  }
  /** All of them, which has to be this. */
  const expectAll = async (
    needs: string[],
    { works, watches, holds, done }: Record<'works' | 'watches' | 'holds' | 'done', string[]>,
    problem: string[],
  ) => {
    await settle()
    const count = String(needs.length)
    const list = sidebar() as Record<string, unknown>
    expect([list.needs, list.count], 'the Decision Box').toEqual([needs, count])
    const names = { works: ['Working', 'Goes on soon'], watches: ['Watching'], holds: ['On hold'], done: ['Done'] }
    const under = (...headings: string[]) => headings.flatMap((name) => (list[name] as string[]) ?? []).toSorted()
    expect(
      [...Object.values(names), ['Stopped by a problem'], ['Needs you']].map((headings) => under(...headings)),
      'the list of the sidebar',
    ).toEqual([works, watches, holds, done, problem, []])
    const columns = Object.entries({ works, watches, holds, done }).map(([is, own]) => [
      is,
      { count: String(own.length), own, stopped: [] },
    ])
    const same = { needs: { count, own: needs, stopped: problem }, ...Object.fromEntries(columns) }
    expect(await board(), 'the Board').toEqual(same)
    expect(await page(), 'the page "Needs you"').toEqual({ tab: `Needs you ${count}`, tasks: needs })
    const { line, ...rest } = await beside()
    expect(rest, 'beside the chat of Vecdo Bot').toEqual(same)
    expect(line?.startsWith(needs.length === 1 ? '1 task needs you' : `${count} tasks need you`), line).toBe(true)
    expect(badges.at(-1), 'the icon of the app').toBe(needs.length)
  }
  return { ...window, engine, expectAll }
}

test('each task stands the same in every place of the window, and every number is how many these are', async () => {
  const { engine, expectAll } = await everywhere()
  const rest = {
    works: ['Bank', 'Login', 'Soon', 'Taxes'],
    watches: ['Prices'],
    holds: ['Checkout', 'Letters', 'Old idea'],
    done: ['Icons'],
  }
  await expectAll(['Banner', 'Carts', 'Colours', 'Footer', 'Release'], rest, ['Search'])

  // Who looks at a question first leaves it to the user, a pull request went in, and the checks of another one passed.
  act(() => {
    engine.decides(questionOf('Taxes'))
    engine.chat('Taxes', { state: stands('needs', { waitsFor: 'answer', at: NOW }) })
    engine.chat('Carts', { state: stands('done', { what: '#7 was merged', at: NOW }), ...pull(7, 'merged') })
    engine.chat('Prices', {
      state: stands('needs', { waitsFor: 'pull', what: 'Merge #9', at: NOW }),
      ...pull(9, 'green'),
    })
  })
  const then = { ...rest, works: ['Bank', 'Login', 'Soon'], watches: [], done: ['Carts', 'Icons'] }
  await expectAll(['Banner', 'Colours', 'Footer', 'Prices', 'Release', 'Taxes'], then, ['Search'])
}, 60_000)
