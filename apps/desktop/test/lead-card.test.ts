// @vitest-environment jsdom
import { MOST_HANDED_MS, type Project, type Workspace } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import {
  firstChoice,
  type HandedProject,
  type HandedTask,
  HandOvers,
  handables,
  howLongs,
  howMany,
} from '../src/renderer/bot/hand-overs.ts'
import { LeadCard } from '../src/renderer/bot/LeadCard.tsx'

// The card in the chat of Vecdo Bot for the tasks and projects that the user asked it to lead: what it says before, what
// one press asks of the engine, and that a time is never made longer for the user.

const HOUR = 60 * 60_000
const EVENING = new Date(2026, 11, 23, 22, 50).getTime()
const MORNING = new Date(2026, 11, 24, 8).getTime()
const NOON = new Date(2026, 11, 24, 12, 30).getTime()

const task = (id: string, more: Partial<HandedTask> = {}): HandedTask => ({
  ...{ id, name: `Task ${id}`, project: 'Shop', full: false, led: false },
  ...more,
})
const project = (name: string, more: Partial<HandedProject> = {}): HandedProject => ({
  ...{ id: name.toLowerCase(), name, full: false, led: false, tasks: 4, kept: 0 },
  ...more,
})

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
beforeEach(() => void vi.useFakeTimers({ now: EVENING, toFake: ['Date', 'setInterval', 'clearInterval'] }))
afterEach(() => void vi.useRealTimers())

type Asked = Omit<Parameters<typeof LeadCard>[0], 'text'>
/** The card over tasks and projects that change as the engine says it, with what it asks of the engine. */
async function card(
  things: { projects?: HandedProject[]; tasks?: HandedTask[] },
  more: Partial<Asked> & { on?: boolean; answering?: boolean; fails?: (id: string) => boolean } = {},
) {
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const { on = true, answering = true, fails = () => false, ...asked } = more
  const all = { projects: things.projects ?? [], tasks: things.tasks ?? [] }
  const requests: unknown[][] = []
  /** What is handed over and taken back changes at once, as the engine says it before it answers. */
  const does = (list: (HandedTask | HandedProject)[]) => async (id: string, to: boolean, until?: number | null) => {
    requests.push(until === undefined ? [id, to] : [id, to, until])
    if (fails(id)) throw new Error('This app is not known.')
    const one = list.find((each) => each.id === id)
    if (one) Object.assign(one, { led: to, until: to ? (until ?? null) : undefined })
    draw()
  }
  const draw = () =>
    root.render(
      createElement(
        HandOvers,
        {
          value: {
            ...{ on, answering },
            task: (id) => all.tasks.find((one) => one.id === id) ?? null,
            project: (id) => all.projects.find((one) => one.id === id) ?? null,
            hand: does(all.tasks),
            handProject: does(all.projects),
          },
        },
        createElement(LeadCard, {
          workspaceIds: [...all.tasks.map(({ id }) => id), 'gone'],
          projectIds: [...all.projects.map(({ id }) => id), 'forgotten'],
          text: 'Hand over to Vecdo Bot?',
          ...asked,
        }),
      ),
    )
  await act(async () => draw())
  const named = (name: string) => [...holder.querySelectorAll('button')].find((one) => one.textContent === name)
  return {
    ...{ holder, requests, named },
    said: () => holder.textContent ?? '',
    chosen: () => holder.querySelector('input:checked')?.parentElement?.textContent ?? null,
    press: (name: string) => act(async () => named(name)?.click()),
    choose: (name: string) =>
      act(async () => {
        const label = [...holder.querySelectorAll('label')].find((one) => one.textContent === name)
        label?.querySelector('input')?.click()
      }),
    redraw: () => act(async () => draw()),
  }
}

test('one card says which projects and tasks, how long, and what stays the user’s, and one press hands them over', async () => {
  const [shop, web] = [project('Shop', { kept: 1 }), project('Web', { full: true, tasks: 1 })]
  const { said, requests, press, chosen, named } = await card({ projects: [shop, web], tasks: [task('a')] })
  expect(said()).toContain('Hand over 2 projects and 1 task to Vecdo Bot?')
  expect(said()).toContain(
    'Shop · 4 tasks, and those that begin later, also the one that you keep for yourself until now',
  )
  expect(said()).toContain('Web · 1 task, and those that begin later')
  expect(said()).toContain('Shop · Task a')
  expect(said()).toContain(
    'Money, passwords, sign-ins, production, releases and the main branch, but for what you let go without a question before.',
  )
  expect(said()).toContain('Web has it. While the bot leads them, their agents keep a guard.')
  // They named no time: it has no end, as the owner chose it, and says so.
  expect(chosen()).toBe('Until I take it back')
  expect(said()).toContain('It has no end. Every seven days')
  expect(requests).toEqual([])
  await press('Hand over')
  expect(requests).toEqual([
    ['shop', true, null],
    ['web', true, null],
    ['a', true, null],
  ])
  expect(said()).toBe('handed overVecdo Bot leads Shop, Web and “Task a” until you take it back.Take back')
  // Taken back it does not ask again by itself.
  await press('Take back')
  expect(requests.slice(3)).toEqual([
    ['shop', false],
    ['web', false],
    ['a', false],
  ])
  expect(said()).toBe('Shop, Web and “Task a” are not handed over.Show the card')
  await press('Show the card')
  expect(named('Hand over')).toBeDefined()
})

test('the time that the user named is chosen, and exactly that is asked for', async () => {
  const until = await card({ tasks: [task('a')] }, { until: NOON })
  expect(until.said()).toContain('Hand “Task a” to Vecdo Bot?')
  expect(until.said()).toContain('It watches the task, writes to it and answers what can be undone.')
  expect(until.said()).not.toContain('Full access')
  expect(until.chosen()).toBe('Until Dec 24, 12:30 pm')
  expect(until.said()).toContain('Until Dec 24, 12:30 pm. Then it is yours again by itself.')
  await until.press('Hand over')
  expect(until.requests).toEqual([['a', true, NOON]])
  expect(until.said()).toContain('Vecdo Bot leads “Task a” until Dec 24, 12:30 pm.')
  // The next morning is one of the choices already, and stands there once.
  const morning = await card({ projects: [project('Shop')] }, { until: MORNING })
  expect(morning.chosen()).toBe('Until 8:00 am')
  expect([...morning.holder.querySelectorAll('label')]).toHaveLength(4)
  // Another one that the user chooses there counts.
  await morning.choose('24 hours')
  await morning.press('Hand over')
  expect(morning.requests).toEqual([['shop', true, EVENING + 24 * HOUR]])
})

test('a time that is over or too long is never made longer for the user: they choose one', async () => {
  const { said, requests, chosen, press, choose, named, redraw } = await card({ tasks: [task('a')] }, { until: NOON })
  // The card stood there until after the time.
  vi.setSystemTime(NOON + 1)
  await redraw()
  expect(chosen()).toBeNull()
  expect(said()).toContain('The time that you named, 12:30 pm, is over. Choose another one.')
  expect(named('Hand over')?.disabled).toBe(true)
  await press('Hand over')
  expect(requests).toEqual([])
  await choose('Until I take it back')
  await press('Hand over')
  expect(requests).toEqual([['a', true, null]])

  const long = await card({ tasks: [task('b')] }, { until: NOON + MOST_HANDED_MS + HOUR })
  expect([long.chosen(), long.named('Hand over')?.disabled]).toEqual([null, true])
  expect(long.said()).toContain('Seven days are the most, or until you take it back. Choose one.')
})

test('two mornings are told apart by their day, and the one that the user named stays the one that is chosen', () => {
  const early = MORNING - HOUR / 2
  expect(firstChoice(MORNING, EVENING).how).toBe('morning')
  expect(firstChoice(MORNING, early).how).toBe('asked')
  expect(howLongs(early, MORNING).map(({ label }) => label)).toEqual([
    'Until 8:00 am',
    'Until Dec 25, 8:00 am',
    '24 hours',
    '7 days',
    'Until I take it back',
  ])
})

test('what the user passed over with other words asks no more by itself, and "Not now" hands nothing over', async () => {
  const passed = await card({ projects: [project('Shop')] }, { passed: true })
  expect(passed.said()).toBe('Shop is not handed over.Show the card')
  await passed.press('Show the card')
  expect(passed.said()).toContain('Hand Shop to Vecdo Bot?')
  const left = await card({ tasks: [task('a')] })
  await left.press('Not now')
  expect(left.said()).toBe('“Task a” is not handed over.Show the card')
  expect([...passed.requests, ...left.requests]).toEqual([])
})

test('what the bot leads already is no longer asked for, and what went wrong keeps the rest on the card', async () => {
  const things = { projects: [project('Web', { led: true, until: NOON })], tasks: [task('a'), task('b')] }
  const { said, press, requests } = await card(things, { fails: (id) => id === 'b' })
  expect(said()).toContain('Vecdo Bot leads Web until Dec 24, 12:30 pm.')
  expect(said()).toContain('Hand over 2 tasks to Vecdo Bot?')
  await press('Hand over')
  expect(requests).toEqual([
    ['a', true, null],
    ['b', true, null],
  ])
  // Until different times: how each stands is on the board.
  expect(said()).toContain('Vecdo Bot leads Web and “Task a”.')
  expect(said()).toContain('Hand “Task b” to Vecdo Bot?')
  expect(said()).toContain('This app is not known.')
})

test('it does nothing while the bot is off, and has no button without a task or outside its chat', async () => {
  const off = await card({ tasks: [task('a')] }, { on: false, answering: false })
  expect(off.said()).toContain('What it asks stays yours.')
  await off.press('Hand over')
  expect(off.requests).toEqual([])
  const gone = await card({})
  expect(gone.said()).toBe('What this card is about is gone or archived.')
  expect(gone.holder.querySelector('button')).toBeNull()
  const holder = document.createElement('div')
  await act(async () => createRoot(holder).render(createElement(LeadCard, { workspaceIds: ['a'], text: 'Hand over?' })))
  expect(holder.innerHTML).toMatch(/^<p[^>]*>Hand over\?<\/p>$/)
})

test('a card reads how a task and a project stand now, and says no time that it cannot know', () => {
  const shop = { id: 'shop', name: 'Shop', access: 'full', handedAt: 1, handedUntil: NOON } as Project
  const web = { id: 'web', name: 'Web', access: 'guarded' } as Project
  const place = (id: string, more: Partial<Workspace> = {}) =>
    ({ id, name: `branch-${id}`, projectId: 'shop', leadChatId: null, archivedAt: null, ...more }) as Workspace
  const { task: taskOf, project: projectOf } = handables({
    projects: [shop, web],
    workspaces: [
      ...[place('a'), place('own', { handedAt: 5 }), place('kept', { keptAt: 5 }), place('old', { archivedAt: 5 })],
      ...[place('below', { leadChatId: 'chat-a' }), place('its', { leadChatId: 'bot', projectId: 'web' })],
      ...[place('before', { handedAt: 5, handedUntil: MORNING })],
      ...[place('after', { handedAt: 5, handedUntil: MORNING, keptAt: MORNING })],
    ],
    led: new Set(['a', 'own', 'below', 'its', 'before', 'after']),
    botId: 'bot',
    titleOf: (id) => (id === 'a' ? 'The title' : undefined),
  })
  expect(taskOf('a')).toEqual({ id: 'a', name: 'The title', project: 'Shop', full: true, led: true, until: NOON })
  expect(taskOf('own')).toMatchObject({ name: 'branch-own', led: true, until: null })
  expect(taskOf('its')).toMatchObject({ project: 'Web', full: false, led: true, until: null })
  expect(taskOf('below')).not.toHaveProperty('until')
  // Both by themselves until the morning: one before its project, with which it goes on, and one after it.
  expect([taskOf('before')?.until, taskOf('after')?.until]).toEqual([NOON, MORNING])
  expect(taskOf('kept')).toMatchObject({ led: false })
  expect([taskOf('old'), taskOf('nowhere'), projectOf('nowhere')]).toEqual([null, null, null])
  expect(projectOf('shop')).toEqual({ id: 'shop', name: 'Shop', full: true, led: true, tasks: 6, kept: 1, until: NOON })
  expect(projectOf('web')).toEqual({ id: 'web', name: 'Web', full: false, led: false, tasks: 1, kept: 0 })
  expect([howMany(1, 0), howMany(0, 2), howMany(2, 1)]).toEqual(['1 project', '2 tasks', '2 projects and 1 task'])
})
