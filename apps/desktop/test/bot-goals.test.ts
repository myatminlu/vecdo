// @vitest-environment jsdom
import {
  type BotGoal,
  type BotTask,
  type ChatEvent,
  type GoalReport,
  goalCounts,
  goalWords,
  type StepIs,
  type StepNow,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import {
  backWords,
  endedAs,
  goalCount,
  goalRows,
  goalsTone,
  inGoals,
  notDone,
  pieces,
  stepWhen,
  toLookAt,
  webPull,
  withStuckTogether,
} from '../src/renderer/bot/goals.ts'
import type { EngineData } from '../src/renderer/state/engine-state.ts'
import { transcript } from '../src/renderer/task/transcript.ts'

// How a goal of Vecdo Bot goes on, in the window (page "bot-goal-progress", design 1, and one line until it is opened since
// 2026-12-30). The engine says how each step stands (bot-goals.test.ts of the engine). These tests hold what the window
// makes of that: nothing sounds more done than it is, words of a task stay words, nothing of a goal that goes on takes room
// among the words of the chat, and nothing of it is lost by that.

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

test('the count says what is done and tested, and never counts what is not', () => {
  const words = (...all: StepIs[]) => goalWords(goalCounts(all.map((is) => ({ now: { is } }))))
  expect(words('done', 'works', 'open')).toBe('1 of 3 steps done')
  expect(words('done', 'untested', 'look')).toBe('1 of 3 steps done · 1 not tested')
  expect(words('done', 'done')).toBe('All 2 steps done')
  expect(words('untested', 'untested')).toBe('0 of 2 steps done · 2 not tested')
  expect([words('look'), words('done'), words()]).toEqual(['0 of 1 step done', 'Its step is done', 'No steps yet'])
  expect([words('done', 'untested'), words('works', 'checks')].join()).not.toMatch(/%|left|soon/)
})

test('a tick of the bot is no step that is over, and an older engine that only has ticks still shows them', () => {
  const ticked = [step('One', 'look', {}, true), step('Two', 'done')]
  expect(goalCount({ steps: ticked })).toBe('1 of 2 steps done')
  expect(goalCount({ steps: ticked.map(({ now: _, ...old }) => old) })).toBe('All 2 steps done')
})

test('all goals together are never better than the one that stands worst', () => {
  const [stuck, waits] = [
    goal([step('A', 'stuck')], { stuck: { at: NOW, what: 'Failed' } }),
    goal([step('B', 'waits')]),
  ]
  const [going, over] = [goal([step('C', 'works')]), goal([step('D', 'done')], { reported: true })]
  const untested = goal([step('E', 'untested')], { reported: true })
  expect(goalsTone([over, untested, going, waits, stuck])).toBe('stuck')
  expect(goalsTone([over, untested, going, waits])).toBe('waits')
  expect(goalsTone([over, untested, going])).toBeNull()
  expect(goalsTone([over, untested])).toBe('untested')
  expect(goalsTone([over])).toBe('done')
})

test('it says what happens now, what is next and why it takes long, each once', () => {
  const steps = [step('Form', 'done'), step('API', 'works'), step('Mail', 'waits'), step('Page', 'open')]
  const resets = { what: 'It is waits', at: NOW - 5 * MINUTE, until: NOW + 60 * MINUTE }
  expect(goalRows(goal(steps, { why: resets }), NOW)).toEqual([
    { name: 'Now', text: 'API', rest: 'It is works · since 1:55 pm · 1 more' },
    { name: 'Next', text: 'Page', rest: null },
    { name: 'Why', text: 'It is waits', rest: 'goes on at 3:00 pm' },
  ])
  // What holds up the only step that goes on stands below, and not twice.
  const [now, why] = goalRows(goal([step('Mail', 'waits')], { why: resets }), NOW)
  expect([now?.rest, why?.text]).toEqual([null, 'It is waits'])
  // A time that is over is no promise any more.
  expect(goalRows(goal([step('Mail', 'waits')], { why: resets }), NOW + 120 * MINUTE)[1]?.rest).toBe('since 1:55 pm')
  const stuck = goalRows(goal([step('API', 'stuck')], { stuck: { at: NOW - 55 * MINUTE, what: 'Failed' } }), NOW)
  expect(stuck.at(-1)).toEqual({ name: 'Stuck', text: 'Failed', rest: 'since 1:05 pm' })
  expect(goalRows(goal([step('API', 'open', { what: 'Not started' })]), NOW)).toEqual([
    { name: 'Next', text: 'API', rest: 'Not started' },
  ])
  expect([stepWhen(steps[0]?.now as StepNow, NOW), stepWhen(steps[3]?.now as StepNow, NOW)]).toEqual(['1:55 pm', null])
})

test('a goal of many steps has a bar of a few pieces, of which none is lost', () => {
  const many = Array.from({ length: 90 }, (_, n) => ({ now: { is: (n < 40 ? 'done' : 'open') as StepIs } }))
  expect(pieces(many)).toEqual([
    { key: 'done', is: 'done', of: 40 },
    { key: 'open', is: 'open', of: 50 },
  ])
  expect(pieces(many.slice(0, 3))).toHaveLength(3)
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
  }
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
}, 60_000)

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

const onGoals = { onOpenTask: () => {} }
/** Where the links lead: only to pull requests, by the address that the engine has from GitHub. */
const linksIn = (within: ParentNode) => [...within.querySelectorAll('a')].map(({ href }) => href)
/** What the marks in it say, which are no words on the screen. */
const signs = (within: ParentNode) =>
  [...within.querySelectorAll('[role="img"]')].map((one) => one.getAttribute('aria-label'))
/** The goals of which all shows. */
const opened = (within: ParentNode) => [...within.querySelectorAll('section section[aria-label]')]

test('a goal is one line, opens in its place with its steps, and a word of a task in it is only a word', () => {
  const [tasks, opens] = [vi.fn(), vi.spyOn(window, 'open').mockReturnValue(null)]
  const cards = (goals: BotGoal[]) => createElement(app.GoalCards, { goals, onOpenTask: tasks })
  const task = { chatId: 'c', workspaceId: 'w', name: EVIL, project: 'Shop' } as BotTask
  const url = 'https://github.com/o/r/pull/7'
  const first = goal([{ ...step(EVIL, 'works', { pull: pull(url) }), task }, step('Mail', 'open')], {}, EVIL)
  const { holder, again } = draw(cards([first]))
  expect(holder.querySelector('img, a')).toBeNull()
  // Folded it says what it is and how far, and nothing else.
  expect(holder.textContent).toBe(`Goals1${EVIL}0 of 2 steps done`)
  const line = button('0 of 2 steps done', holder)
  // All of a long name on hover, which is no second name of the button for who hears it.
  expect([line.querySelector('[title]')?.getAttribute('title'), line.title]).toEqual([EVIL, ''])
  expect(line.getAttribute('aria-expanded')).toBe('false')
  // One press shows all of it, and the keys stay on the line that was pressed.
  act(() => line.focus())
  click(line)
  expect([line.isConnected, document.activeElement === line, line.getAttribute('aria-expanded')]).toEqual([
    true,
    true,
    'true',
  ])
  expect([holder.querySelector('img'), linksIn(holder)]).toEqual([null, [url]])
  expect(opened(holder).map((one) => one.getAttribute('aria-label'))).toEqual([EVIL])
  click(button('It is works', holder))
  click(holder.querySelector('a') as HTMLElement)
  expect([tasks.mock.calls, opens.mock.calls.map(([to]) => to)]).toEqual([[['w']], [url]])
  // The next word of the engine: the same goal, still open, and nothing below it.
  again(cards([{ ...first, steps: [{ ...step('Form', 'done'), task }, step('Mail', 'works')] }]))
  expect(opened(holder)).toHaveLength(1)
  expect(holder.textContent).toContain('1 of 2 steps done')
  expect(holder.textContent).toContain('Form')
  click(button('1 of 2 steps done', holder))
  expect(opened(holder)).toHaveLength(0)
  again(cards([]))
  expect(holder.textContent).toBe('')
})

test('of many steps only what happens now shows, and all of them after a press, without saying a step twice', () => {
  const steps = [step('API', 'works'), ...Array.from({ length: 11 }, (_, n) => step(`Page ${n}`, 'open'))]
  const why = { what: 'GitHub still checks it', at: NOW, until: null }
  const { holder } = draw(createElement(app.GoalCards, { ...onGoals, goals: [goal(steps, { why })] }))
  click(button('Orders online', holder))
  const names = () => [...holder.querySelectorAll('dt')].map((one) => one.textContent)
  expect([names(), holder.querySelectorAll('li').length]).toEqual([['Now', 'Next', 'Why'], 0])
  click(button('Show all 12 steps', holder))
  expect([names(), holder.querySelectorAll('li').length]).toEqual([['Why'], 12])
  click(button('Hide the steps', holder))
  expect(holder.querySelectorAll('li')).toHaveLength(0)
})

test('folded, the goals are one line that says which to look at, and what the user opened stays open', () => {
  const stuck = { at: NOW, what: 'Failed' }
  const goals = [
    goal([step('A', 'stuck')], { stuck }, 'One'),
    goal([step('B', 'waits')], {}, 'Two'),
    goal([step('C', 'waits')], {}, 'Three'),
    goal([], {}, 'Four'),
  ]
  expect(toLookAt(goals).map(({ text }) => text)).toEqual(['1 stuck', '2 wait'])
  expect(toLookAt(goals.slice(1, 2)).map(({ text }) => text)).toEqual(['1 waits'])
  app.setSideView({ open: [], groups: {} })
  const cards = (some: BotGoal[]) => createElement(app.GoalCards, { ...onGoals, goals: some })
  const { holder } = draw(cards(goals))
  // Those to look at are a mark and how many, which says its name to who hears the screen or rests on it.
  expect([holder.textContent, signs(holder)]).toEqual(['Goals412', ['1 stuck', '2 wait']])
  expect(holder.querySelectorAll('button')).toHaveLength(1)
  const head = button('Goals', holder)
  act(() => head.focus())
  click(head)
  // Each is a line now, with the keys where they were.
  expect([head.getAttribute('aria-expanded'), document.activeElement === head]).toEqual(['true', true])
  expect([button('One', holder).textContent, signs(button('One', holder))]).toEqual(['One0 of 1 step done', ['Stuck']])
  click(button('Two', holder))
  expect(opened(holder).map((one) => one.getAttribute('aria-label'))).toEqual(['Two'])
  click(head)
  expect(holder.textContent).toBe('Goals412')
  // As they left it, also in the next window.
  click(head)
  const next = draw(cards(goals)).holder
  expect(opened(next).map((one) => one.getAttribute('aria-label'))).toEqual(['Two'])
  expect(app.keptGoals(JSON.parse(localStorage.getItem('vecdo.goals-open') ?? '')).at(-1)).toBe(goals[1]?.now?.id)
  expect(app.keptSide(JSON.parse(localStorage.getItem('vecdo.side-list') ?? '')).open).toEqual(['goals'])
})

test('that a step failed or needs a look stands on the line of its goal at once, also while another one works', () => {
  const beside = (is: StepIs, title: string) => goal([step('A', is), step('B', 'works')], {}, title)
  const goals = [beside('stuck', 'One'), beside('look', 'Two'), beside('waits', 'Three'), beside('open', 'Four')]
  // Nothing else calls the user for a task of a goal that failed (`inGoals`), and the engine calls the goal itself stuck
  // only once nothing goes on in it any more.
  const { holder } = draw(createElement(app.GoalCards, { ...onGoals, goals }))
  const lines = [...holder.querySelectorAll('button[aria-expanded]')].map((one) => [one.textContent, ...signs(one)])
  expect(goalsTone(goals)).toBe('look')
  expect(lines).toEqual([
    ['Goals421', '2 need a look', '1 waits'],
    ['One0 of 2 steps done', 'Needs a look'],
    ['Two0 of 2 steps done', 'Needs a look'],
    ['Three0 of 2 steps done', 'Waits'],
    ['Four0 of 2 steps done'],
  ])
  // Each has a shape of its own, so that no two differ by their colour alone.
  const shapes = ['stuck', 'look', 'waits'].map((is) => {
    const sign = draw(createElement(app.GoalSign, { is: is as 'stuck' })).holder
    return sign
      .querySelector<HTMLElement>('[style]')
      ?.getAttribute('style')
      ?.replace(/var\(--is\)/, '')
  })
  expect(new Set(shapes).size).toBe(3)
  // Once nothing goes on there, that is what it says.
  const stuck = goal([step('A', 'stuck'), step('B', 'open')], { stuck: { at: NOW, what: 'Failed' } }, 'Five')
  expect(toLookAt([stuck, ...goals.slice(0, 1)]).map(({ text }) => text)).toEqual(['1 stuck', '1 needs a look'])
  expect(goalsTone([...goals, stuck])).toBe('stuck')
})

test('two goals of the same words are two lines, also of an engine that gives a goal no id', () => {
  const named = [goal([step('A', 'works')], {}, 'SIM'), goal([step('B', 'open')], {}, 'SIM')]
  const older = named.map(({ now: _, ...rest }): BotGoal => rest)
  for (const goals of [named, older]) {
    const { holder } = draw(createElement(app.GoalCards, { ...onGoals, goals }))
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
  const cards = (some: BotGoal[]) => createElement(app.GoalCards, { ...onGoals, goals: some })
  const { holder, again } = draw(cards([over, goal([step('B', 'works')], {}, 'New')]))
  expect(holder.textContent).toBe('Goals1New0 of 1 step done1 done')
  click(button('1 done', holder))
  expect(holder.textContent).toContain('OldIts step is done')
  again(cards([over]))
  expect(holder.textContent).toBe('GoalsOldIts step is done')
  // Without a goal there is nothing of it.
  again(cards([]))
  expect(holder.innerHTML).toBe('')
})

test('a goal opens its tasks on the Board, where the Board has some of it', () => {
  const onBoard = vi.fn()
  const goals = [goal([step('A', 'works')], {}, 'One'), goal([step('B', 'open')], {}, 'Two')]
  const { holder } = draw(createElement(app.GoalCards, { ...onGoals, goals, onBoard, boardHas: ['One'] }))
  for (const name of ['One', 'Two']) click(button(name, holder))
  const ways = [...holder.querySelectorAll('button')].filter((one) => one.textContent === 'See its tasks on the Board')
  expect(ways).toHaveLength(1)
  click(ways[0] as HTMLElement)
  expect(onBoard.mock.calls).toEqual([['One']])
})

test('a step has a check only for what the engine found done, and else says what it is', () => {
  const steps = [step('Form', 'done'), step('Try it', 'untested', {}, true), step('Mail', 'look', {}, true)]
  const marks = (goals: BotGoal[]) => {
    const { holder } = draw(createElement(app.GoalCards, { ...onGoals, goals }))
    click(button('Orders online', holder))
    return [...holder.querySelectorAll('li [role="img"]')].map((one) => one.getAttribute('aria-label'))
  }
  expect(marks([goal(steps)])).toEqual(['Done', 'Not tested', 'Needs a look'])
  // An older engine has only the ticks of the bot.
  const old = steps.map(({ now: _, ...one }) => one)
  expect(
    marks([{ title: 'Orders online', steps: [...old, { ...old[0], text: 'Pay', done: false }] } as BotGoal]),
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
  const text = 'Nothing has gone on here for 1 h. Its task failed.'
  const said = { did: 'stuck' as const, title: EVIL, text, report: undefined, picture: () => null }
  const { holder } = draw(createElement(app.GoalSaidLine, said))
  expect(holder.textContent).toBe(`${EVIL} · ${text}`)
  expect(holder.querySelector('button, img, a')).toBeNull()
})

test('many goals that got stuck one after the other are one line, which counts each once and opens to why', () => {
  const stuck = (seq: number, goalId: string, text = 'Its task failed.') =>
    at(seq, { type: 'goal', did: 'stuck', goalId, title: `Goal ${goalId} ${EVIL}`, text })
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
  expect(holder.textContent).toBe('3 goals got stuckWhy')
  click(button('3 goals got stuck', holder))
  expect([...holder.querySelectorAll('p')].map((one) => one.textContent)).toEqual([
    `Goal a ${EVIL} · It was stopped.`,
    `Goal b ${EVIL} · Its task failed.`,
    `Goal c ${EVIL} · Its task failed.`,
  ])
  expect(holder.querySelector('img, a')).toBeNull()
  expect(holder.querySelectorAll('button')).toHaveLength(1)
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
