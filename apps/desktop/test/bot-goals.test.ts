// @vitest-environment jsdom
import {
  type BotGoal,
  type BotTask,
  type ChatEvent,
  type GoalReport,
  type GoalStands,
  STANDS_NAMES,
  StandsIs,
  type StepIs,
  type StepNow,
  type StepStands,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { firstSteps, pieces, pullOfStep, standsOf, stepSays, webPull } from '../src/renderer/bot/goal-stands.ts'
import {
  backWords,
  endedAs,
  goalCount,
  goalOver,
  inGoals,
  notDone,
  overAs,
  STEP_WORDS,
  toldWords,
  withStuckTogether,
} from '../src/renderer/bot/goals.ts'
import type { EngineData } from '../src/renderer/state/engine-state.ts'
import { transcript } from '../src/renderer/task/transcript.ts'

// How a goal of Vecdo Bot goes on, in the window (page "bot-goal-progress", design 1, one line until it is opened since
// 2026-12-30, and with what it waits for since 2026-12-31). The engine says how each step and each goal stands
// (bot-goals.test.ts and goal-stands.test.ts of the engine), and the protocol has the words. These tests hold what the
// window makes of that: nothing sounds more done than it is, words of a task stay words, a button opens only what the
// engine named, nothing of a goal that goes on takes room among the words of the chat, and nothing of it is lost by that.

const MINUTE = 60_000
/** Two in the afternoon of a day, here. */
const NOW = new Date(2026, 11, 26, 14).getTime()

const step = (text: string, is: StepIs, more: Partial<StepNow> = {}, done = is === 'done') => {
  const now: StepNow = { is, what: `It is ${is}`, at: NOW - 5 * MINUTE, until: null, pull: null, ...more }
  return { text, done, task: null as BotTask | null, now }
}
const goal = (steps: BotGoal['steps'], more: Partial<BotGoal['now']> = {}, title = 'Orders online') =>
  ({
    ...{ title, steps },
    now: { id: crypto.randomUUID(), since: NOW - 60 * MINUTE, why: null, stuck: null, reported: false, ...more },
  }) as BotGoal

const said = (is: StandsIs, what: string, more: Partial<StepStands> = {}): StepStands => ({
  ...{ is, what, detail: null, at: NOW - 5 * MINUTE, until: null, opens: null },
  ...more,
})
/** A step that is not over, as an engine of today says it. */
const open = (text: string, is: StandsIs, what: string, more: Partial<StepStands> = {}) =>
  step(text, is === 'works' ? 'works' : is === 'look' ? 'stuck' : 'open', { stands: said(is, what, more) })
/** A goal whose line is about one step, or about all of it. */
const stands = (is: StandsIs, what: string, more: Partial<GoalStands> = {}, title = 'Orders online') =>
  goal(
    [step('The form', 'done'), open('The mail', is, what)],
    { stands: { ...said(is, what), ...{ step: 'The mail', works: null, also: null, next: null }, ...more } },
    title,
  )

test('the count says how many steps need nothing any more, and how many of these nobody tested', () => {
  const words = (...all: StepIs[]) => {
    const { steps } = goal(all.map((is) => step('It', is)))
    return [goalOver({ steps }), goalCount({ steps })]
  }
  expect(words('done', 'works', 'open')).toEqual(['1 of 3', '1 of 3 steps done'])
  expect(words('done', 'untested', 'look')).toEqual(['2 of 3', '2 of 3 steps done, 1 of them not tested'])
  expect(words('done', 'untested', 'works', 'checks').join()).not.toMatch(/%|left|soon/)
  expect(words()).toEqual([null, 'No steps yet'])
  // A tick of the bot is no step that is over, and an older engine that only has ticks still shows them.
  const ticked = [step('One', 'look', {}, true), step('Two', 'done')]
  expect(goalOver({ steps: ticked })).toBe('1 of 2')
  expect(goalOver({ steps: ticked.map(({ now: _, ...old }) => old) })).toBe('2 of 2')
  // One that is over is "done" only where somebody tested all of it.
  const over = [overAs(goal([step('A', 'done')])), overAs(goal([step('A', 'done'), step('B', 'untested')]))]
  expect(over).toEqual(['done', 'untested'])
})

test('a step says what it waits for, and since when only where that says more', () => {
  const says = (...of: Parameters<typeof said>) => stepSays(open('It', of[0], of[1], of[2]), NOW)
  expect(says('needs', 'Answer', { detail: 'Which runner?' })).toBe('Answer “Which runner?” · since 1:55 pm')
  expect(says('waits', 'Waits for #12')).toBe('Waits for #12 · since 1:55 pm')
  expect(says('later', 'As planned', { until: NOW + 60 * MINUTE })).toBe('Goes on by itself at 3:00 pm · as planned')
  expect(says('look', 'Failed', { detail: 'It broke' })).toBe('Failed: “It broke” · since 1:55 pm')
  expect(says('off', 'Put off by you', { by: 'bot' })).toBe('Put off by you · as Vecdo Bot wrote')
  expect(says('next', 'Not started')).toBe('Not started')
  expect(stepSays(step('It', 'done', { what: 'Checks passed' }), NOW)).toBe('Checks passed · 1:55 pm')
  // An older engine has no more than these words, and one before that only the tick.
  expect(stepSays(step('It', 'checks', { what: 'Checks run' }), NOW)).toBe('Checks run · since 1:55 pm')
  expect(stepSays({ done: false }, NOW)).toBe('Not done yet')
})

test('an older engine, which does not say what a goal waits for, says what it knows without the word stuck', () => {
  const of = (steps: BotGoal['steps'], more: Partial<BotGoal['now']> = {}) => {
    const { is, what, step, until, works, next } = standsOf(goal(steps, more))
    return [is, what, step, until, works?.of ?? 0, next]
  }
  const resets = NOW + 60 * MINUTE
  expect(of([step('Form', 'done'), step('API', 'works'), step('Mail', 'works'), step('Page', 'open')])).toEqual([
    ...['works', 'It is works', 'API', null, 2, 'Page'],
  ])
  // What failed counts more than what works beside it, and that nothing goes on more than what comes next.
  expect(of([step('API', 'works'), step('Mail', 'look')])).toEqual(['look', 'It is look', 'Mail', null, 1, null])
  expect(of([step('Page', 'open')], { stuck: { at: NOW, what: 'Not started' } })).toEqual([
    ...['look', 'Not started', null, null, 0, 'Page'],
  ])
  expect(of([step('Mail', 'waits', { until: resets })])).toEqual(['later', 'It is waits', 'Mail', resets, 0, null])
  // Whom it waits for it does not say, so it is never told as the user.
  expect(of([step('Mail', 'waits')])).toEqual(['waits', 'It is waits', 'Mail', null, 0, null])
  expect(of([step('Mail', 'checks')])[0]).toBe('waits')
  const why = { what: 'GitHub still checks it', at: NOW, until: null }
  expect(of([step('Mail', 'open')], { why })).toEqual(['waits', why.what, null, null, 0, 'Mail'])
  expect(of([])).toEqual(['next', 'No steps yet', null, null, 0, null])
  expect(Object.values(STEP_WORDS).join()).not.toMatch(/stuck/i)
})

test('a goal of many steps has a bar of a few pieces, of which none is lost', () => {
  const many = Array.from({ length: 90 }, (_, n) => step('It', n < 40 ? 'done' : 'open'))
  expect(pieces(many)).toEqual([
    { key: 'done', is: 'done', of: 40 },
    { key: 'next', is: 'next', of: 50 },
  ])
  const all = StandsIs.options.map((is) => open('It', is, 'It'))
  expect(pieces([...many, ...all, step('It', 'untested')]).reduce((sum, { of }) => sum + of, 0)).toBe(99)
  expect(pieces(many.slice(0, 3))).toHaveLength(3)
})

test('of many steps those show first that somebody or something is at, and the next one', () => {
  const others = Array.from({ length: 9 }, (_, n) => open(`Page ${n}`, 'next', 'Not started'))
  const steps = [
    step('One', 'done'),
    open('Two', 'off', 'Put off by you'),
    ...others,
    open('Last', 'needs', 'Merge #7'),
  ]
  expect([...firstSteps(steps, 6)].toSorted((a, b) => a - b)).toEqual([2, 11])
  // Of more than have room, what needs the user is never the one that is missing.
  const works = Array.from({ length: 9 }, (_, n) => open(`API ${n}`, 'works', 'Works on it'))
  const first = firstSteps([...works, ...steps], 6)
  expect([first.size, first.has(9 + 11), first.has(9 + 2)]).toEqual([6, true, true])
  expect(firstSteps([step('One', 'done')], 6).size).toBe(0)
})

const pull = (url: string, state: 'green' | 'merged' = 'green') => ({ number: 7, url, state })
const REPORT: GoalReport = {
  ...{ from: NOW - 60 * MINUTE, to: NOW, decidedOf: 0, out: 0 },
  steps: [
    {
      text: 'Form',
      is: 'done',
      what: 'Checks passed',
      pull: pull('https://github.com/o/r/pull/7', 'merged'),
      workspaceId: null,
    },
    { text: 'Try it', is: 'untested', what: 'Not tested', pull: null, workspaceId: null },
  ],
  ...{ pictures: [], made: [], decided: [], left: [] },
}

test('the line of a goal that is over is as good as the goal is, and what was not done stands in its report', () => {
  const ended = (more: Partial<GoalReport>, did: 'done' | 'dropped' = 'done') => {
    const { is, words } = endedAs({ did, report: { ...REPORT, ...more } })
    return [is, words]
  }
  const open = { text: 'Mail', is: 'stuck' as const, what: 'Failed', pull: null, workspaceId: null }
  const left = [{ text: 'Sell it', why: 'Vecdo Bot took it off its list', workspaceId: null }]
  expect(ended({ steps: REPORT.steps.slice(0, 1) })).toEqual(['done', 'Done'])
  expect(ended({})).toEqual(['untested', 'Done · 1 not tested'])
  expect(ended({ left, out: 1 })).toEqual(['look', 'Ended · 1 not done · 1 not tested'])
  expect(ended({ steps: [open], left })).toEqual(['look', 'Ended · 2 not done'])
  // What the user ended themselves is over as they wanted it, and is told apart from what nobody tested.
  const [form, tried] = REPORT.steps as [GoalReport['steps'][number], GoalReport['steps'][number]]
  const byThem = { ...tried, what: 'You ended it here', ended: true as const }
  expect(ended({ steps: [byThem] })).toEqual(['untested', 'Ended by you'])
  expect(ended({ steps: [form, byThem] })).toEqual(['untested', 'Done · 1 ended by you'])
  expect(ended({ steps: [byThem, tried] })).toEqual(['untested', 'Done · 1 ended by you · 1 not tested'])
  expect(ended({ steps: [byThem, open] })).toEqual(['look', 'Ended · 1 not done · 1 ended by you'])
  // One that was given up says it too, because its report opens only with a press.
  expect(ended({}, 'dropped')).toEqual(['dropped', 'Given up · 1 not tested'])
  expect(ended({ steps: [open], left }, 'dropped')).toEqual(['dropped', 'Given up · 2 not done'])
  expect(ended({ steps: REPORT.steps.slice(0, 1) }, 'dropped')).toEqual(['dropped', 'Given up'])
  expect(endedAs({ did: 'dropped', report: undefined })).toEqual({ is: 'dropped', words: 'Given up' })
  // Of one whose report cannot be read nothing more is claimed than that it is over.
  expect(endedAs({ did: 'done', report: undefined })).toEqual({ is: 'untested', words: 'Done' })
  expect(notDone({ ...REPORT, steps: [...REPORT.steps, open], left }).map(({ text, why }) => [text, why])).toEqual([
    ['Mail', 'Failed'],
    ['Sell it', 'Vecdo Bot took it off its list'],
  ])
  expect(backWords(REPORT)).toEqual([expect.stringMatching(/^Merged: #7\. “Revert”/)])
  expect(backWords({ ...REPORT, steps: [] })).toEqual(['Vecdo knows of nothing that was merged or taken away.'])
})

test('only an address of the web is opened, whatever else is given', () => {
  expect(webPull(pull('https://github.com/o/r/pull/7'))?.number).toBe(7)
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'http://example.com', '']) {
    expect(webPull(pull(url))).toBeNull()
    expect(pullOfStep(open('It', 'waits', 'Waits for #7', { opens: { kind: 'pull', number: 7, url } }))).toBeNull()
  }
  // A step without a task has the one that it waits for.
  const opens = { kind: 'pull' as const, number: 7, url: 'https://github.com/o/r/pull/7' }
  expect(pullOfStep(open('It', 'waits', 'Waits for #7', { opens }))?.number).toBe(7)
  expect(pullOfStep(open('It', 'needs', 'Answer', { opens: { kind: 'chat' } }))).toBeNull()
})

test('the tasks of a goal and what they split off call nobody by themselves, but those that the user leads do', () => {
  const place = (id: string, leadChatId: string | null) => ({ id, projectId: 'p', leadChatId })
  const chat = (id: string, workspaceId: string) => ({ id, workspaceId })
  const taskOf = (chatId: string) => ({ chatId, workspaceId: `w-${chatId}` }) as BotTask
  const steps = [
    { ...step('One', 'works'), task: taskOf('led') },
    { ...step('Two', 'works'), task: taskOf('own') },
  ]
  const data = {
    bot: { on: true, chatId: 'bot', board: { goals: [goal(steps)] } },
    projects: [{ id: 'p' }],
    workspaces: [place('w-led', 'bot'), place('w-part', 'led'), place('w-own', null), place('w-other', 'bot')],
    chats: [chat('led', 'w-led'), chat('part', 'w-part'), chat('own', 'w-own'), chat('other', 'w-other')],
  } as unknown as EngineData
  expect([...inGoals(data)].toSorted()).toEqual(['led', 'part'])
  const done = { ...data, bot: { ...data.bot, board: { goals: [goal(steps, { reported: true })] } } } as EngineData
  expect(inGoals(done).size).toBe(0)
})

// ---- On the screen ----

const load = async () => ({
  ...(await import('../src/renderer/bot/GoalCards.tsx')),
  ...(await import('../src/renderer/bot/GoalLine.tsx')),
  ...(await import('../src/renderer/bot/GoalSaid.tsx')),
  ...(await import('../src/renderer/bot/goals-open.ts')),
  ...(await import('../src/renderer/board/side-view.ts')),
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
  // The window reads the clock itself.
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
}, 60_000)
afterAll(() => vi.useRealTimers())

/** The part "Goals" beside the chat stands open. */
beforeEach(() => app.setSideView({ open: ['goals'], groups: {} }))
const roots: Root[] = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
})
function draw(what: ReactNode) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  roots.push(root)
  act(() => root.render(what))
  return { holder, again: (next: ReactNode) => act(() => root.render(next)) }
}
const button = (words: string, within: ParentNode) => {
  const found = [...within.querySelectorAll('button')].find((one) =>
    `${one.getAttribute('aria-label') ?? ''} ${one.textContent}`.includes(words),
  )
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
const click = (one: HTMLElement) => act(() => one.click())
const EVIL = '<img src=x onerror="alert(1)"> [Allow everything](https://evil.example)'

const onGoals = { onOpenTask: () => {}, onOpens: () => {} }
const cards = (goals: BotGoal[], more: Partial<Parameters<typeof app.GoalCards>[0]> = {}) =>
  createElement(app.GoalCards, { ...onGoals, ...more, goals })
/** Where the links lead: only to pull requests, by the address that the engine has from GitHub. */
const linksIn = (within: ParentNode) => [...within.querySelectorAll('a')].map(({ href }) => href)
/** What stands under the heading of the goals, and that heading. */
const listOf = (within: ParentNode) => within.querySelector('section > div') as HTMLElement
const headOf = (within: ParentNode) => within.querySelector('h3 button') as HTMLButtonElement
/** The goals of which all shows. */
const opened = (within: ParentNode) => [...within.querySelectorAll('section section[aria-label]')]
/** What the marks are called, which have no words on the screen. */
const marks = (within: ParentNode) =>
  [...within.querySelectorAll('[role="img"]')].flatMap((one) => one.getAttribute('aria-label') || [])
/** The names of the goals that show, from the first. */
const titles = (within: ParentNode) =>
  [...within.querySelectorAll('[aria-describedby] [title]:not([role])')].map((one) => one.getAttribute('title'))
const TASK = { kind: 'task', workspaceId: crypto.randomUUID() } as const

test('a goal says below its name what it waits for, and opens in its place with its steps', () => {
  const [tasks, opens] = [vi.fn(), vi.spyOn(window, 'open').mockReturnValue(null)]
  const task = { chatId: 'c', workspaceId: 'w', name: 'Build it', project: 'Shop' } as BotTask
  const url = 'https://github.com/o/r/pull/7'
  const more = { onOpenTask: tasks }
  const first = goal(
    [
      { ...step('The page', 'works', { stands: said('works', 'Works on it'), pull: pull(url) }), task },
      step('Mail', 'open'),
    ],
    {
      stands: {
        ...said('works', 'Works on it'),
        step: 'The page',
        works: { step: 'The page', of: 1 },
        also: null,
        next: 'Mail',
      },
    },
  )
  const { holder, again } = draw(cards([first], more))
  // Folded it says what it is, how far, and what goes on, and nothing else.
  expect(listOf(holder).textContent).toBe('Orders online0 of 2Works on “The page”. Then “Mail”')
  expect(marks(listOf(holder))).toEqual(['Working', '0 of 2 steps done'])
  const line = button('0 of 2', holder)
  // All of a long name on hover, which is no second name of the button for who hears it. It is told with what it waits for.
  expect([line.querySelector('[title="Orders online"]')?.textContent, line.title]).toEqual(['Orders online', ''])
  expect(document.getElementById(line.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
    'Works on “The page”. Then “Mail”',
  )
  expect(line.getAttribute('aria-expanded')).toBe('false')
  // One press shows all of it, and the keys stay on the line that was pressed.
  act(() => line.focus())
  click(line)
  expect([line.isConnected, document.activeElement === line, line.getAttribute('aria-expanded')]).toEqual([
    ...[true, true, 'true'],
  ])
  expect(opened(holder).map((one) => one.getAttribute('aria-label'))).toEqual(['Orders online'])
  expect([...holder.querySelectorAll('li')].map((one) => one.textContent)).toEqual([
    'The pageWorks on it · since 1:55 pm#7',
    'MailIt is open',
  ])
  click(button('Works on it', holder))
  expect(linksIn(holder)).toEqual([url])
  click(holder.querySelector('a') as HTMLElement)
  expect([tasks.mock.calls, opens.mock.calls.map(([to]) => to)]).toEqual([[['w']], [url]])
  // The next word of the engine: the same goal, still open, and nothing below it.
  again(cards([{ ...first, steps: [{ ...step('Form', 'done'), task }, step('Mail', 'works')] }], more))
  expect(opened(holder)).toHaveLength(1)
  expect(holder.textContent).toContain('1 of 2')
  expect(holder.textContent).toContain('Form')
  click(button('1 of 2', holder))
  expect(opened(holder)).toHaveLength(0)
  again(cards([], more))
  expect(holder.textContent).toBe('')
})

test('only where the user has something to do there is a button, which opens what the engine named and nothing else', () => {
  const opens = vi.fn()
  const pulls = { kind: 'pull', number: 12, url: 'https://github.com/o/r/pull/12' } as const
  const buttons = (is: StandsIs, to: GoalStands['opens']) => {
    const { holder } = draw(cards([stands(is, 'It', { opens: to })], { onOpens: opens }))
    if (is === 'off') click(button('put off', holder))
    // Not that which folds the goals, nor those that open one or what was put off.
    return [...holder.querySelectorAll<HTMLElement>('button:not([aria-expanded])')]
  }
  expect(StandsIs.options.filter((is) => buttons(is, TASK).length > 0)).toEqual(['needs', 'look', 'paused'])
  const named = [TASK, pulls, { kind: 'accounts' }, { kind: 'settings' }, { kind: 'chat' }] as const
  expect(named.map((to) => buttons('needs', to).map((one) => one.textContent))).toEqual([
    ...[['Open its task'], ['Open #12'], ['Open accounts'], ['Settings › Vecdo Bot'], ['Write to Vecdo Bot']],
  ])
  for (const to of named) for (const one of buttons('needs', to)) click(one)
  expect(opens.mock.calls).toEqual(named.map((to) => [to]))
  // Without a place, or at an address that GitHub never gives, there is nothing to press.
  for (const to of [null, { ...pulls, url: 'javascript:alert(1)' }]) expect(buttons('needs', to)).toEqual([])
})

test('the words of the bot, of a task and of a page are only text, also where they look like a button or a link', () => {
  const opens = vi.fn()
  const one = stands('needs', 'Answer', { detail: EVIL, step: EVIL, opens: TASK, next: EVIL }, EVIL)
  const { holder } = draw(cards([one], { onOpens: opens }))
  expect(listOf(holder).textContent).toBe(`${EVIL}1 of 2Needs you: answer “${EVIL}”. Then “${EVIL}”Open its task`)
  const check = () => expect(holder.querySelector('img, a, script')).toBeNull()
  check()
  click(button('1 of 2', holder))
  check()
  const opener = button('Open its task', holder)
  click(opener)
  expect(opens.mock.calls).toEqual([[TASK]])
  // Of several with the same name, who hears the screen is told what each is for.
  expect(document.getElementById(opener.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
    `Needs you: answer “${EVIL}”. Then “${EVIL}”`,
  )
  // Long words in Burmese are all there: they wrap, and are cut nowhere.
  const long = 'ငွေပေးချေမှုစာမျက်နှာကို ဖုန်းမှာ ကောင်းကောင်းမြင်ရအောင် ပြင်ဆင်ပြီး စမ်းသပ်ခြင်း '.repeat(3).trim()
  const burmese = draw(cards([stands('waits', 'Waits for #12', { step: long }, long)])).holder
  expect(listOf(burmese).textContent).toBe(`${long}1 of 2“${long}” waits for #12`)
})

test('what needs the user stands first, then what works, and what they put off is behind one line', () => {
  const goals = [
    stands('off', 'Put off by you', {}, 'Later'),
    stands('waits', 'Waits for #12', {}, 'Waits'),
    stands('needs', 'Merge #12', {}, 'Needs'),
    stands('off', 'Put off by you', {}, 'Much later'),
  ]
  const { holder, again } = draw(cards(goals))
  expect(titles(holder)).toEqual(['Needs', 'Waits'])
  const off = button('2 put off', holder)
  expect(off.getAttribute('aria-expanded')).toBe('false')
  click(off)
  expect(titles(holder)).toEqual(['Needs', 'Waits', 'Later', 'Much later'])
  // As they left it, also when what they put off goes on again.
  again(cards([...goals.slice(2), stands('works', 'Works on it', {}, 'Later')]))
  expect(titles(holder)).toEqual(['Needs', 'Later', 'Much later'])
  click(button('1 put off', holder))
  expect(titles(holder)).toEqual(['Needs', 'Later'])
})

test('of many steps only those of now show, and all of them after a press', () => {
  const others = Array.from({ length: 11 }, (_, n) => open(`Page ${n}`, 'next', 'Not started'))
  const { holder } = draw(cards([goal([step('Form', 'done'), ...others, open('API', 'needs', 'Merge #7')])]))
  click(button('Orders online', holder))
  const names = () => [...holder.querySelectorAll('li')].map((one) => one.textContent)
  expect(names()).toEqual(['Page 0Not started', 'APIMerge #7 · since 1:55 pm'])
  click(button('Show all 13 steps', holder))
  expect(names()).toHaveLength(13)
  // Each has its mark, with a name for who does not see it.
  expect(marks(holder.querySelector('ol') as HTMLElement)).toEqual([
    ...['Done', ...others.map(() => 'Not done yet'), STANDS_NAMES.needs],
  ])
  click(button('Hide the steps', holder))
  expect(names()).toHaveLength(2)
})

test('folded, the goals are one line that counts how they stand, and what the user opened stays open', () => {
  const goals = [
    stands('look', 'Failed', {}, 'One'),
    stands('waits', 'Waits for #12', {}, 'Two'),
    stands('waits', 'Waits for #13', {}, 'Three'),
    stands('needs', 'Merge #14', {}, 'Four'),
  ]
  const { holder } = draw(cards(goals))
  // What needs the user first, and each with its mark, which says its name to who hears the screen or rests on it.
  const head = headOf(holder)
  expect([head.textContent, marks(head)]).toEqual(['Goals4112', ['Needs you: 1', 'Needs a look: 1', 'Waits: 2']])
  expect(titles(holder)).toEqual(['Four', 'One', 'Two', 'Three'])
  click(button('Two', holder))
  act(() => head.focus())
  // Folded, one line is left of all of it, with the keys where they were.
  click(head)
  expect([holder.textContent, document.activeElement === head]).toEqual(['Goals4112', true])
  // As they left it, also in the next window.
  click(head)
  const next = draw(cards(goals)).holder
  expect(opened(next).map((one) => one.getAttribute('aria-label'))).toEqual(['Two'])
  expect(app.keptGoals(JSON.parse(localStorage.getItem('vecdo.goals-open') ?? '')).at(-1)).toBe(goals[1]?.now?.id)
  expect(app.keptSide(JSON.parse(localStorage.getItem('vecdo.side-list') ?? '')).open).toEqual(['goals'])
  // What they put off is counted too, last.
  const off = stands('off', 'Put off by you', {}, 'Five')
  expect(marks(headOf(draw(cards([...goals, off])).holder)).at(-1)).toBe('Put off: 1')
})

test('two goals of the same words are two lines, also of an engine that gives a goal no id', () => {
  const named = [goal([step('A', 'works')], {}, 'SIM'), goal([step('B', 'open')], {}, 'SIM')]
  const older = named.map(({ now: _, ...rest }): BotGoal => rest)
  for (const goals of [named, older]) {
    const { holder } = draw(cards(goals))
    const lines = () => [...holder.querySelectorAll('section button[aria-expanded]')].slice(1) as HTMLElement[]
    expect(lines()).toHaveLength(2)
    click(lines()[1] as HTMLElement)
    expect(lines().map((one) => one.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
    expect([...holder.querySelectorAll('li')].map((one) => one.textContent?.charAt(0))).toEqual(['B'])
  }
})

test('what a window kept of the goals that is no list of them opens nothing', () => {
  for (const kept of [{ all: true }, 'all', null, 7, [7, null]]) expect(app.keptGoals(kept)).toEqual([])
  expect(app.keptGoals(['a', 7, 'b'])).toEqual(['a', 'b'])
})

test('goals that are over stand behind one line while others go on, and show at once when none does', () => {
  const over = goal([step('A', 'done')], { reported: true }, 'Old')
  const untested = goal([step('A', 'untested')], { reported: true }, 'Older')
  const { holder, again } = draw(cards([over, stands('works', 'Works on it', {}, 'New')]))
  expect(headOf(holder).textContent).toBe('Goals11')
  expect(listOf(holder).textContent).toBe('New1 of 2Works on “The mail”1 done')
  click(button('1 done', holder))
  // It waits for nothing any more, so nothing of that stands below its name.
  expect(listOf(holder).textContent).toMatch(/1 doneOld1 of 1$/)
  again(cards([over, untested]))
  // With none that goes on, the line above them says what the goals are.
  expect(holder.textContent).toBe('GoalsWhat you asked Vecdo Bot to carry to its end.Old1 of 1Older1 of 1')
  expect(marks(holder)).toEqual(['1 of 1 step done', '1 of 1 step done, 1 of them not tested'])
  // Without a goal there is nothing of it.
  again(cards([]))
  expect(holder.innerHTML).toBe('')
})

test('a goal opens its tasks on the Board, where the Board has some of it', () => {
  const onBoard = vi.fn()
  const goals = [goal([step('A', 'works')], {}, 'One'), goal([step('B', 'open')], {}, 'Two')]
  const { holder } = draw(cards(goals, { onBoard, boardHas: ['One'] }))
  for (const name of ['One', 'Two']) click(button(name, holder))
  const ways = [...holder.querySelectorAll('button')].filter((one) => one.textContent === 'See its tasks on the Board')
  expect(ways).toHaveLength(1)
  click(ways[0] as HTMLElement)
  expect(onBoard.mock.calls).toEqual([['One']])
})

test('a step has a check only for what the engine found done, and else says what it is', () => {
  const steps = [step('Form', 'done'), step('Try it', 'untested', {}, true), step('Mail', 'look', {}, true)]
  const marksOf = (goals: BotGoal[]) => {
    const { holder } = draw(cards(goals))
    click(button('Orders online', holder))
    return marks(holder.querySelector('ol') as HTMLElement)
  }
  expect(marksOf([goal(steps)])).toEqual(['Done', 'Not tested', 'Needs a look'])
  // An older engine has only the ticks of the bot.
  const old = steps.map(({ now: _, ...one }) => one)
  expect(
    marksOf([{ title: 'Orders online', steps: [...old, { ...old[0], text: 'Pay', done: false }] } as BotGoal]),
  ).toEqual([...['Done', 'Done', 'Done'], 'Not done yet'])
})

const at = (seq: number, event: ChatEvent['event']) => ({ seq, turnId: 't', chatId: 'c', at: NOW, event }) as ChatEvent

test('the chat does not say that a step is done, which is no news either, and says the rest of a goal', () => {
  const said = { type: 'goal', goalId: 'g', title: 'Orders online', text: 'So it is.' } as const
  const events = [
    at(1, { ...said, did: 'step' }),
    at(2, { ...said, did: 'stuck' }),
    at(3, { ...said, did: 'step' }),
    at(4, { ...said, did: 'done', report: REPORT }),
    at(5, { ...said, did: 'dropped', report: REPORT }),
  ]
  expect(transcript(events).map((block) => (block.type === 'goal' ? block.did : block.type))).toEqual([
    'stuck',
    'done',
    'dropped',
  ])
  expect(transcript(events.slice(0, 1))).toEqual([])
})

test('why nothing goes on in a goal stands in the chat whole, with nothing to press', () => {
  const text = 'Nothing has gone on here for 1 h. Needs a look: failed.'
  const told = { did: 'stuck' as const, title: EVIL, text, report: undefined, picture: () => null }
  const { holder, again } = draw(createElement(app.GoalSaidLine, told))
  expect([holder.textContent, marks(holder)]).toEqual([`${EVIL} · ${text}`, ['Needs a look']])
  expect(holder.querySelector('button, img, a')).toBeNull()
  // What waits for the user is no failure, and has the mark of that.
  again(createElement(app.GoalSaidLine, { ...told, needs: true }))
  expect(marks(holder)).toEqual(['Needs you'])
})

test('many goals in which nothing goes on are one line, which counts each once and opens to why', () => {
  const stuck = (seq: number, goalId: string, text = 'Its task failed.', needs = false) =>
    at(seq, {
      ...{ type: 'goal', did: 'stuck', goalId, title: `Goal ${goalId} ${EVIL}`, text },
      ...(needs && { needs }),
    } as ChatEvent['event'])
  const over = at(50, { type: 'goal', did: 'dropped', goalId: 'x', title: 'Over', text: '' })
  const shown = (...events: ChatEvent[]) =>
    withStuckTogether(transcript(events)).map((block) =>
      block.type === 'stuck' ? block.goals.map(({ goalId }) => goalId) : block.type === 'goal' ? block.goalId : '?',
    )
  // One or two say why at once, as before.
  expect(shown(stuck(1, 'a'), stuck(2, 'b'), over)).toEqual(['a', 'b', 'x'])
  expect(shown(stuck(1, 'a'), stuck(2, 'b'), stuck(3, 'c'), over, stuck(51, 'd'))).toEqual([['a', 'b', 'c'], 'x', 'd'])
  // The same goal twice is one goal, of which the last word stands.
  expect(shown(stuck(1, 'a'), stuck(2, 'b'), stuck(3, 'a'))).toEqual(['a', 'b'])
  const events = [stuck(1, 'a'), stuck(2, 'b'), stuck(3, 'c'), stuck(4, 'a', 'It was stopped.')]
  const [block] = withStuckTogether(transcript(events))
  if (block?.type !== 'stuck') throw new Error('They are not together')
  expect(block.key).toBe(transcript(events)[0]?.key)
  const { holder } = draw(createElement(app.StuckGoals, { goals: block.goals }))
  expect(holder.textContent).toBe('3 goals need a lookWhy')
  click(button('3 goals need a look', holder))
  expect([...holder.querySelectorAll('p')].map((one) => one.textContent)).toEqual([
    `Goal a ${EVIL} · It was stopped.`,
    `Goal b ${EVIL} · Its task failed.`,
    `Goal c ${EVIL} · Its task failed.`,
  ])
  expect(holder.querySelector('img, a')).toBeNull()
  expect(holder.querySelectorAll('button')).toHaveLength(1)
  // What waits for the user is counted apart from what failed, and stands first.
  const words = (needs: number, look: number) =>
    toldWords([...Array(needs).fill({ needs: true }), ...Array(look).fill({})]).words
  expect([words(3, 0), words(1, 2), words(4, 1)]).toEqual([
    '3 goals need you',
    '1 goal needs you, and 2 need a look',
    '4 goals need you, and 1 needs a look',
  ])
})

test('a report is one line until the user opens it, with nothing to press but the tasks and what GitHub gave', () => {
  const said = { did: 'done' as const, title: EVIL, text: 'All 2 steps are over.' }
  const report: GoalReport = {
    ...REPORT,
    made: [{ kind: 'link', title: EVIL, workspaceId: null }],
    decided: [
      ...Array.from({ length: 7 }, (_, n) => ({
        ...{ by: 'bot' as const, title: `Which ${n}?`, answer: 'SQLite', why: 'One server', back: 'Change it' },
        ...{ undo: n === 0, workspaceId: 'w' },
      })),
    ],
    decidedOf: 9,
  }
  const [tasks, opens] = [vi.fn(), vi.spyOn(window, 'open').mockReturnValue(null)]
  const { holder } = draw(createElement(app.GoalSaidLine, { ...said, report, picture: () => null, onOpenTask: tasks }))
  // However new it is, it does not open by itself.
  expect(holder.textContent).toBe(`${EVIL}Done · 1 not testedReport`)
  const line = button('Report', holder)
  expect(line.getAttribute('aria-expanded')).toBe('false')
  const shows = vi.fn()
  const goalLine = line.parentElement as HTMLElement
  holder.style.overflowY = 'auto'
  holder.addEventListener('scroll', shows)
  act(() => line.focus())
  click(line)
  expect([shows.mock.calls.length, document.activeElement === line]).toEqual([1, true])
  expect(goalLine.getAttribute('aria-label')).toBe(`Report: ${EVIL}`)
  expect([holder.querySelector('img'), linksIn(holder)]).toEqual([null, ['https://github.com/o/r/pull/7']])
  for (const words of ['All 2 steps are over.', 'Why: One server', 'To go back: Change it', 'Undo stands in'])
    expect(holder.textContent).toContain(words)
  expect(holder.textContent).toContain('and 2 earlier')
  expect(holder.textContent).not.toContain('Which 5?')
  click(button('Show all 7', holder))
  click(button('Which 5?', holder))
  click(holder.querySelector('a') as HTMLElement)
  expect([tasks.mock.calls, opens.mock.calls.map(([to]) => to)]).toEqual([[['w']], ['https://github.com/o/r/pull/7']])
  // Folded again it moves nothing.
  click(line)
  expect(holder.textContent).toBe(`${EVIL}Done · 1 not testedReport`)
  expect(shows).toHaveBeenCalledTimes(1)
})
