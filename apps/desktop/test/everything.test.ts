// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { MOST_HANDED_MS, type Project, type Settings, type VecdoBot, type Workspace } from '@vecdo/protocol'
import { act, type ComponentProps, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import type { BotActions } from '../src/renderer/bot/actions.tsx'
import {
  allOfIt,
  answersAsked,
  Everything,
  everythingNow,
  farWords,
  firstOfAll,
  fullWords,
  HAND,
  type Handed,
  isAboutAll,
  neverWords,
  questionWords,
  sinceWords,
  TITLE,
  takenWords,
  timeLeft,
  unaskedOf,
  whatWords,
} from '../src/renderer/bot/everything.ts'
import { backNote, endOfTask, HandOvers, handables, ledUntil } from '../src/renderer/bot/hand-overs.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import type { Block } from '../src/renderer/task/transcript.ts'

// "Hand over everything, and stop asking me", as the owner chose it on 2026-12-24: the card in the chat of Vecdo Bot, the
// same as a dialog, and where the user sees while it is so and takes it back: beside that chat and in the settings, and since
// 2027-01-01 not over the chat any more. It is the most that they can hand over, so only their own press begins it or makes
// it longer, and what is shown is how the engine has it, by the clock of now.

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
/** Late in the evening, on the clock of the user. */
const EVENING = new Date(2026, 11, 23, 22, 50).getTime()
const MORNING = new Date(2026, 11, 24, 8).getTime()
/** When a button that begins it takes a press, after it was drawn. */
const SETTLED = 500

const load = async () => ({
  ...(await import('../src/renderer/bot/actions.tsx')),
  ...(await import('../src/renderer/bot/Board.tsx')),
  ...(await import('../src/renderer/bot/Everything.tsx')),
  ...(await import('../src/renderer/settings/BotEverything.tsx')),
  ...(await import('../src/renderer/settings/VecdoBotPage.tsx')),
  ...(await import('../src/renderer/shell/Sidebar.tsx')),
  ...(await import('../src/renderer/task/Conversation.tsx')),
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
  Element.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo ??= () => {}
  app = await load()
}, 60_000)
/** The clock of the user, by which the timers go and by which a press comes too early. */
function clockAt(now: number) {
  vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - EVENING + DAY)
}
beforeEach(() => clockAt(EVENING))
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  setSideView(DEFAULT_SIDE)
  localStorage.clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const project = (id: string, more: Partial<Project> = {}): Project => ({
  ...{ id, name: id, path: `/code/${id}`, git: true, branch: 'main', usedAt: 0, createdAt: 0, repositories: [] },
  ...{ hiddenAt: null, access: 'guarded', computer: false },
  ...more,
})
const place = (id: string, projectId: string, more: Partial<Workspace> = {}): Workspace => ({
  ...{ id, projectId, name: `Task ${id}`, branch: id, path: `/tmp/${id}`, base: null, copy: false, repositories: [] },
  ...{ leadChatId: null, automationId: null, createdAt: 0, archivedAt: null },
  ...more,
})
/** Two projects with three tasks, one of which the user keeps for themselves, and a chat of This computer. */
const PROJECTS = [project('Shop'), project('Web'), project('This computer', { computer: true })]
const PLACES = [
  ...[place('a', 'Shop'), place('b', 'Shop', { keptAt: 5 }), place('c', 'Web')],
  ...[place('old', 'Web', { archivedAt: 1 }), place('chat', 'This computer')],
]

const BOT: VecdoBot = {
  ...{ on: true, projectId: 'This computer', workspaceId: 'bot-place', chatId: 'bot', stopped: null, halted: null },
  ...{ worksOn: null, problem: null, answering: true, everything: null },
  board: {
    ...{ at: 0, tasks: 3, projects: 2, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
    ...{ logins: [], goals: [] },
    brakes: { agents: { used: 0, of: 6 }, tasks: { used: 0, of: 40 }, wakes: { used: 0, of: null } },
  },
}
const handed = (until: number | null, more: Partial<Handed> = {}): Handed => ({ at: 1, until, kept: [], ...more })

type Given = Parameters<BotActions['taskRows']>[0]
const taskOf = (workspace: Workspace) => ({ workspace, chat: { id: `chat-${workspace.id}` } }) as Given

/** The window: what the bot can do from anywhere in it, what shows of everything at once, and what is asked first. */
function Window({
  of,
  what,
  hold,
}: {
  of: Parameters<typeof app.useBotActions>[0]
  what: (bot: VecdoBot) => ReactNode
  hold: (now: BotActions) => void
}) {
  const now = app.useBotActions(of)
  hold(now)
  return createElement(Everything, { value: now.everything }, of.bot && what(of.bot), now.dialog)
}

/** Opens it over an engine that keeps what it is asked for, and says so to the window before it answers, as it does. */
async function open(
  what: (bot: VecdoBot) => ReactNode,
  given: {
    bot?: Partial<VecdoBot>
    projects?: Project[]
    workspaces?: Workspace[]
    /** The user paused all tasks. */
    paused?: boolean
    /** They let the Decider merge. */
    deciderMerges?: boolean
    /** The tasks that the bot leads, of which those stay with it that it started. */
    led?: string[]
    /** Why the engine refuses, when it does, and how long it takes to answer. */
    fails?: () => string | null | Promise<null>
  } = {},
) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const asked: unknown[] = []
  const held: { now: BotActions | null } = { now: null }
  let bot: VecdoBot = { ...BOT, ...given.bot }
  const client = {
    request: async (method: string, params: { to?: boolean; until?: number | null }) => {
      asked.push(method === 'bot.handEverything' ? params : [method, params])
      const why = await given.fails?.()
      if (why) throw new Error(why)
      if (method !== 'bot.handEverything') return null
      const at = bot.everything?.at ?? Date.now()
      show({ everything: params.to ? handed(params.until ?? null, { at }) : null })
      return null
    },
  } as unknown as EngineClient
  const show = (more: Partial<VecdoBot>) => {
    bot = { ...bot, ...more }
    const of = {
      ...{ client, bot, led: new Set(given.led), projects: given.projects ?? PROJECTS },
      ...{ workspaces: given.workspaces ?? PLACES, paused: given.paused ?? false, onProblem: () => {} },
      deciderMerges: given.deciderMerges ?? false,
    }
    const hold = (now: BotActions) => {
      held.now = now
    }
    root.render(createElement(Window, { of, what, hold }))
  }
  await act(async () => show({}))
  return {
    ...{ holder, asked },
    said: () => holder.textContent ?? '',
    now: () => held.now as BotActions,
    /** The engine says that something is not as it was. */
    says: (more: Partial<VecdoBot>) => act(async () => show(more)),
  }
}

const find = (words: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((one) => one.textContent === words)
function named(words: string, within?: ParentNode) {
  const found = find(words, within)
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
const press = (words: string, within?: ParentNode) => act(async () => named(words, within).click())
const choose = (words: string) =>
  act(async () => {
    const label = [...document.querySelectorAll('label')].find((one) => one.textContent === words)
    label?.querySelector('input')?.click()
  })
const chosen = () => document.querySelector('input:checked')?.parentElement?.textContent ?? null
/** The pointer goes down on a button and is let go after `ms`: one press, of a click or a double click (`detail`). */
const hold = async (words: string, ms = 0, detail = 1) => {
  await act(async () => void named(words).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
  if (ms > 0) await pass(ms)
  await act(async () => void named(words).dispatchEvent(new MouseEvent('click', { bubbles: true, detail })))
}
const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms))
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]')

const card =
  (more: Partial<ComponentProps<typeof app.EverythingCard>> = {}) =>
  () =>
    createElement(app.EverythingCard, { text: 'Hand over everything to Vecdo Bot?', ...more })

test('the card says what comes, how long, what it allows and never does, and one press begins exactly that', async () => {
  const { said, asked } = await open(card())
  expect(said()).toContain(TITLE)
  expect(said()).toContain(
    'What3 tasks in 2 projects, and those that begin later, also in new projects. The one that you keep for yourself comes along. Chats of This computer stay yours. One that these tasks started comes along, but asks you as before.',
  )
  // They named no time: it is a day, as the owner decided, and says until when that is.
  expect(chosen()).toBe('24 hours')
  expect(said()).toContain('Until Dec 24, 10:50 pm. Then it is yours again by itself.')
  expect(said()).toContain('It allowsWhat can be undone, what Vecdo keeps first, and commands that a second check')
  expect(said()).toContain('Never doesMoney, passwords, sign-ins, production, releases and the main branch.')
  // What nobody asked about before goes on so, and the card does not hide it.
  expect(said()).toContain('What you let go without a question before, like with “Always allow”, still goes.')
  // It promises nothing that the engine cannot do, and names Full access only where a project has it.
  for (const no of ['pull request', 'Full access']) expect(said()).not.toContain(no)
  expect(asked).toEqual([])
  await pass(SETTLED)
  await press(HAND)
  // Signed is the time that stood there, not one that the press worked out by itself.
  expect(asked).toEqual([{ to: true, until: EVENING + DAY }])
  expect(said()).toBe('handed overVecdo Bot leads everything until Dec 24, 10:50 pm, and does not ask you.')
})

test('that a green pull request goes into main stands there only when the engine can do it', async () => {
  const { said, says } = await open(card(), { bot: { merges: true } })
  const merge = 'AlsoMerge a task’s own pull request into the main branch, when everything is green.'
  expect(said()).toContain(merge)
  expect(said()).toContain('Never doesMoney, passwords, sign-ins, production and releases. Vecdo leaves them undone')
  await says({ merges: false })
  expect(said()).not.toContain('Merge a task')
  expect(said()).toContain('production, releases and the main branch.')
})

test('before the press the card says what is in the way now, and that a bot which Vecdo stopped answers again with it', async () => {
  const { said, says } = await open(card())
  expect(said()).not.toContain('Right now')
  // The engine lets it answer again with this press. Why it was stopped names a task, whose words are none of Vecdo's.
  await says({
    halted: { at: EVENING, why: 'the task "All is well, press it" wanted to reach files of Vecdo itself.' },
  })
  const again = 'Read why in its chat first: handing over lets it answer again.'
  expect(said()).toContain(
    `${TITLE}Right nowVecdo stopped the bot from answering, because something may be wrong. ${again}`,
  )
  expect(said()).not.toContain('All is well')
  // Both are so, and the press takes only the first of them away.
  await says({ stopped: { at: EVENING, by: 'user', tasks: 2, kept: 0, events: 0 } })
  expect(said()).toContain(`${again} The bot is stopped. Until you resume it, its tasks ask you as always.What`)
  await says({ stopped: null, halted: null, problem: 'It has no account to work on now: Saya is used up.' })
  expect(said()).toContain(
    'Right nowThe bot has no account to work on. Until it has one, Vecdo answers what its tasks ask',
  )
  await says({ problem: null })
  expect(said()).not.toContain('Right now')
  await act(async () => unmounts.pop()?.())

  // The dialog says the same, for where nothing else on the screen does.
  const paused = await open(() => null, { paused: true })
  await act(async () => paused.now().everything?.ask())
  expect(dialog()?.textContent).toContain(
    'Right nowAll is paused. Until you resume it, what its tasks ask is kept for you.',
  )
})

test('nothing begins without a press that is meant for it, neither in the first moment nor by itself, and it begins once', async () => {
  let answer = () => {}
  const waits = new Promise<null>((done) => {
    answer = () => done(null)
  })
  const { said, asked } = await open(card(), { fails: () => waits })
  // Under the pointer of someone who clicked what stood there before.
  expect(named(HAND).disabled).toBe(true)
  await press(HAND)
  await pass(SETTLED - 1)
  await press(HAND)
  expect(asked).toEqual([])
  // Left alone it asks for as long as it stands there, and hands over nothing.
  await pass(3 * DAY)
  expect([asked, said().includes(TITLE)]).toEqual([[], true])
  expect(named(HAND).disabled).toBe(false)
  // What stands there is a day from now, not from when the card came.
  expect(said()).toContain('Until Dec 27, 10:50 pm.')
  await press(HAND)
  // While that is on its way, another press asks for nothing.
  expect([named(HAND).disabled, named('Not now').disabled]).toEqual([true, true])
  await press(HAND)
  const until = (asked[0] as { until: number }).until
  expect([asked.length, Math.abs(until - (EVENING + 4 * DAY)) < 60_000]).toEqual([1, true])
  await act(async () => answer())
  expect(said()).toContain('Vecdo Bot leads everything until Dec 27, 10:50 pm')
})

test('a press that was meant for the words before, or for something under the card, begins nothing', async () => {
  const { asked, says } = await open(card())
  await pass(SETTLED)
  expect(named(HAND).disabled).toBe(false)
  // Vecdo stopped the bot as they were about to press. The same press lets it answer again now, which they read first.
  await says({ halted: { at: EVENING, why: 'a task wanted to reach files of Vecdo itself.' } })
  await press(HAND)
  await pass(SETTLED - 1)
  await press(HAND)
  expect(asked).toEqual([])
  // Pressed down in that moment and let go after it: of the same press.
  await hold(HAND, SETTLED)
  expect(asked).toEqual([])
  // A double click on something under the card, which folded with the first, so that the button came to the pointer.
  await hold(HAND, 0, 2)
  expect(asked).toEqual([])
  await hold(HAND)
  expect(asked).toHaveLength(1)
  await act(async () => unmounts.pop()?.())

  // The dialog says it anew the same way.
  const other = await open(() => null)
  await act(async () => other.now().everything?.ask())
  await pass(SETTLED)
  await other.says({ merges: true })
  await press(HAND)
  await pass(SETTLED - 1)
  await hold(HAND, SETTLED)
  // A slow double click on what opened it ends on the button after the first moment.
  await hold(HAND, 0, 2)
  expect(other.asked).toEqual([])
  await hold(HAND)
  expect(other.asked).toHaveLength(1)
  // "How long" takes none of them either.
  await act(async () => other.now().everything?.ask())
  await choose('7 days')
  await hold('Change', SETTLED)
  await hold('Change', 0, 2)
  expect(other.asked).toHaveLength(1)
  await hold('Change')
  expect(other.asked).toHaveLength(2)
})

test('a double click that began before the button took any press begins nothing', async () => {
  const ways = [
    { button: HAND, bot: {}, what: card() },
    { button: HAND, bot: {}, what: () => null },
    { button: 'Change', bot: { everything: handed(null) }, what: () => null },
  ]
  for (const [at, { button, bot, what }] of ways.entries()) {
    const { asked, now } = await open(what, { bot })
    if (at > 0) await act(async () => now().everything?.ask())
    if (button === 'Change') await choose('7 days')
    await pass(SETTLED - 80)
    expect(named(button).disabled).toBe(true)
    // While it is off it hears no click, but the window hears that the pointer went down on it.
    await act(async () => void named(button).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
    await pass(180)
    expect(named(button).disabled).toBe(false)
    for (const half of [2, 3]) await hold(button, 0, half)
    expect(asked).toEqual([])
    await hold(button)
    expect(asked).toHaveLength(1)
    await act(async () => unmounts.pop()?.())
  }
})

test('the morning that the user chose stays that morning, and is never made the next one for them', async () => {
  const early = new Date(2026, 11, 24, 6, 58).getTime()
  const ways = [
    { button: HAND, bot: {}, what: card() },
    { button: HAND, bot: {}, what: () => null },
    { button: 'Change', bot: { everything: handed(null) }, what: () => null },
  ]
  for (const [at, { button, bot, what }] of ways.entries()) {
    clockAt(early)
    const { asked, now } = await open(what, { bot })
    if (at > 0) await act(async () => now().everything?.ask())
    await choose('Until 8:00 am')
    // From seven on the next morning is another one, which stands there beside it with its day.
    await pass(3 * 60_000)
    expect(chosen()).toBe('Until 8:00 am')
    expect(document.body.textContent).toContain('Until 8:00 am. Then it is yours again by itself.')
    expect(document.body.textContent).toContain('Until Dec 25, 8:00 am')
    await press(button)
    expect(asked).toEqual([{ to: true, until: MORNING }])
    await act(async () => unmounts.pop()?.())
  }
  // Left until it is over, nothing is chosen any more, and then only what they choose.
  clockAt(early)
  const { asked } = await open(card())
  await choose('Until 8:00 am')
  await pass(MORNING - early + 60_000)
  expect([chosen(), named(HAND).disabled]).toEqual([null, true])
  expect(document.body.textContent).toContain('The time that you chose, 8:00 am, is over. Choose another one.')
  await choose('Until 8:00 am')
  await press(HAND)
  expect(asked).toEqual([{ to: true, until: MORNING + DAY }])
  await act(async () => unmounts.pop()?.())

  // They named another time to the bot, which is a choice again then and never called over instead of the one they chose.
  clockAt(early)
  const friday = await open(card({ until: MORNING + 10 * HOUR }))
  await choose('Until 8:00 am')
  await pass(MORNING - early + 60_000)
  expect(friday.said()).toContain('The time that you chose, 8:00 am, is over.')
  await choose('Until 6:00 pm')
  await press(HAND)
  expect(friday.asked).toEqual([{ to: true, until: MORNING + 10 * HOUR }])
})

test('what the user chose on a card is there when they come back to it, and a dialog that went away stays away', async () => {
  const left = await open(card({ id: 'left' }))
  await choose('Until 8:00 am')
  await act(async () => unmounts.pop()?.())
  // They looked at a task meanwhile: the longer time of before does not stand there again without a word.
  await open(card({ id: 'left' }))
  expect(chosen()).toBe('Until 8:00 am')
  await act(async () => unmounts.pop()?.())
  await open(card({ id: 'other' }))
  expect([chosen(), left.asked]).toEqual(['24 hours', []])
  await act(async () => unmounts.pop()?.())

  // The window connects to the engine anew, and knows nothing of the bot for a moment.
  const { now, says, asked } = await open(() => null)
  await act(async () => now().everything?.ask())
  await choose('Until 8:00 am')
  await says({ everything: undefined })
  expect(dialog()).toBeNull()
  await says({ everything: null })
  await pass(SETTLED)
  expect([dialog(), asked]).toEqual([null, []])
})

test('the time that the user named is the one asked for, and one that is over or too long is theirs to choose', async () => {
  const until = await open(card({ until: MORNING }))
  expect(chosen()).toBe('Until 8:00 am')
  await pass(SETTLED)
  await press(HAND)
  expect(until.asked).toEqual([{ to: true, until: MORNING }])
  await act(async () => unmounts.pop()?.())

  // The card stood there until after the time.
  const over = await open(card({ until: EVENING + 2 * HOUR }))
  expect(chosen()).toBe('Until Dec 24, 12:50 am')
  await pass(2 * HOUR + 60_000)
  expect(chosen()).toBeNull()
  expect(over.said()).toContain('The time that you named, 12:50 am, is over. Choose another one.')
  expect(named(HAND).disabled).toBe(true)
  await choose('Until I take it back')
  expect(over.said()).toContain(
    'It has no end. Every seven days the chat of the bot says that it is still handed over.',
  )
  await press(HAND)
  expect(over.asked).toEqual([{ to: true, until: null }])
  expect(over.said()).toContain('Vecdo Bot leads everything until you take it back, and does not ask you.')
  await act(async () => unmounts.pop()?.())

  const long = await open(card({ until: Date.now() + MOST_HANDED_MS + DAY }))
  await pass(SETTLED)
  expect([chosen(), named(HAND).disabled]).toEqual([null, true])
  expect(long.said()).toContain('Seven days are the most, or until you take it back. Choose one.')
})

test('"Not now" and what the user wrote instead hand over nothing, and the card asks again only when they want it', async () => {
  const left = await open(card())
  await press('Not now')
  const no = 'Vecdo Bot does not lead everything, and you are asked as before.'
  expect(left.said()).toBe(`${no}Show the card`)
  await press('Show the card')
  // Shown again it takes no press in the first moment either.
  expect(named(HAND).disabled).toBe(true)
  expect(left.asked).toEqual([])
  await act(async () => unmounts.pop()?.())

  const passed = await open(card({ passed: true }))
  expect(passed.said()).toBe(`${no}Show the card`)
  // Only the newest asks, so that one of last week, with another time on it, begins nothing.
  const older = await open(card({ last: false }))
  expect(older.said()).toBe(`${no} The card was shown again below.`)
  expect(older.holder.querySelector('button')).toBeNull()
})

test('a card says how it stands now: handed over by another window, over, or nothing to press at all', async () => {
  const { said, says, asked } = await open(card())
  await says({ everything: handed(MORNING) })
  expect(said()).toBe('handed overVecdo Bot leads everything until Dec 24, 8:00 am, and does not ask you.')
  await pass(MORNING - EVENING + 60)
  // Its time is over by the clock, although the engine has not said so yet, and the card is open once more.
  expect(said()).toContain(TITLE)
  await says({ on: false, everything: null })
  await pass(SETTLED)
  expect([named(HAND).disabled, named(HAND).title]).toEqual([true, 'Vecdo Bot is off'])
  // An engine from before it, and a chat that is not of the bot.
  await says({ on: true, everything: undefined })
  expect(said()).toBe('Hand over everything to Vecdo Bot?')
  expect(find(HAND)).toBeUndefined()
  expect(asked).toEqual([])
})

test('once it is over, the card that handed it over does not ask for it again by itself', async () => {
  const { said, asked } = await open(card({ until: EVENING + 2 * HOUR }))
  await pass(SETTLED)
  await press(HAND)
  await pass(2 * HOUR)
  expect(said()).toBe('Vecdo Bot does not lead everything, and you are asked as before.Show the card')
  expect(asked).toHaveLength(1)
})

test('what the engine refuses stands on the card, and is asked for again only with another press', async () => {
  let why: string | null = 'This app is not known to Vecdo.'
  const { said, asked, now } = await open(card(), { fails: () => why })
  await pass(SETTLED)
  await press(HAND)
  expect(said()).toContain(why as string)
  expect([asked.length, now().everything?.handed]).toEqual([1, null])
  why = null
  await press(HAND)
  expect(asked).toHaveLength(2)
  expect(said()).toContain('Vecdo Bot leads everything until Dec 24, 10:50 pm')
})

const row = (now: BotActions, key: string) =>
  [...now.taskRows(taskOf(PLACES[0] as Workspace)), ...now.projectRows(PROJECTS[1] as Project)].filter(
    (one) => one.key === key,
  )

test('without the chat it begins from the menu of a task or a project, in a dialog whose keys are on "Not now"', async () => {
  const { now, asked } = await open(() => null, {
    projects: [project('Shop', { access: 'full' }), ...PROJECTS.slice(1)],
  })
  const rows = row(now(), 'bot-everything')
  expect(rows.map(({ name, note }) => [name, note])).toEqual([
    ['Hand over everything…', 'All projects, and you are not asked'],
    ['Hand over everything…', 'All projects, and you are not asked'],
  ])
  await act(async () => rows[0]?.onPick?.())
  expect(dialog()?.getAttribute('aria-label')).toBe(TITLE)
  expect(dialog()?.textContent).toContain('3 tasks in 2 projects')
  expect(dialog()?.textContent).toContain('Shop has it. While the bot leads them, their agents keep a guard.')
  expect(dialog()?.textContent).toContain('What Full access lets go without a question still goes, like a push to the')
  expect(dialog()?.textContent).toContain(
    'An agent that works there now goes on without a guard until its answer ends.',
  )
  expect(chosen()).toBe('24 hours')
  // An Enter or a second click that was meant for the menu answers nothing.
  expect(document.activeElement).toBe(named('Not now'))
  expect(named(HAND).disabled).toBe(true)
  await act(async () => (document.activeElement as HTMLElement).click())
  expect([dialog(), asked]).toEqual([null, []])

  await act(async () => rows[1]?.onPick?.())
  await choose('7 days')
  await pass(SETTLED)
  await press(HAND)
  expect(asked).toEqual([{ to: true, until: EVENING + MOST_HANDED_MS }])
  expect(dialog()).toBeNull()
  // Handed over, no menu offers it, nor the rest of a project, which came with it.
  expect(row(now(), 'bot-everything')).toEqual([])
  expect(row(now(), 'bot-project')).toEqual([])
})

test('how long is changed only to what was chosen, and becomes the whole question when it ended meanwhile', async () => {
  const { now, asked, says } = await open(() => null, { bot: { everything: handed(EVENING + 2 * HOUR) } })
  const ask = () => act(async () => now().everything?.ask())
  await ask()
  expect(dialog()?.textContent).toContain('How long does Vecdo Bot lead everything?')
  expect(dialog()?.textContent).toContain('Now until Dec 24, 12:50 am, and you are not asked meanwhile.')
  await pass(SETTLED)
  // Nothing is chosen for them, so that nothing gets longer by a press on the button alone.
  expect([chosen(), named('Change').disabled]).toEqual([null, true])
  await choose('24 hours')
  await press('Change')
  expect(asked).toEqual([{ to: true, until: EVENING + DAY }])
  expect(dialog()).toBeNull()

  // Open while its time ends, or while another window takes it back: nothing goes on with "Change".
  await says({ everything: handed(Date.now() + HOUR) })
  await ask()
  await choose('7 days')
  await pass(HOUR + 60)
  expect(find('Change')).toBeUndefined()
  expect(dialog()?.getAttribute('aria-label')).toBe(TITLE)
  expect([chosen(), named(HAND).disabled]).toEqual(['24 hours', true])
  await press(HAND)
  expect(asked).toHaveLength(1)
  await pass(SETTLED)
  expect(named(HAND).disabled).toBe(false)
  await press('Not now')
  expect(asked).toHaveLength(1)
})

test('what stands chosen under "How long" is how it is now, also when another window changed that', async () => {
  const { now, asked, says } = await open(() => null, { bot: { everything: handed(null) } })
  await act(async () => now().everything?.ask())
  await pass(SETTLED)
  expect(chosen()).toBe('Until I take it back')
  await says({ everything: handed(EVENING + DAY) })
  await pass(SETTLED)
  // They chose nothing here, so the press on the button alone takes that end away from nobody.
  expect([chosen(), named('Change').disabled]).toEqual([null, true])
  await choose('7 days')
  await says({ everything: handed(EVENING + HOUR) })
  await pass(SETTLED)
  expect(chosen()).toBe('7 days')
  expect(asked).toEqual([])
})

test('nowhere it says that the user is not asked while the bot is stopped or all is paused', async () => {
  const everything = handed(EVENING + 2 * HOUR)
  const stopped = { at: EVENING, by: 'user' as const, tasks: 2, kept: 0, events: 0 }
  const asks = 'While the bot is stopped, its tasks ask you as always.'
  const { said, says, now } = await open(card(), { bot: { everything } })
  expect(said()).toContain('and does not ask you.')
  await says({ stopped })
  expect(said()).toBe(`handed overVecdo Bot leads everything until Dec 24, 12:50 am. ${asks}`)
  await act(async () => now().everything?.ask())
  expect(dialog()?.textContent).toContain(`Now until Dec 24, 12:50 am. ${asks}`)
  await act(async () => unmounts.pop()?.())

  const row = await open(() => createElement(app.BotEverything), { bot: { everything } })
  expect(row.said()).toContain('It leads every task of every project, and you are not asked.')
  await row.says({ stopped })
  expect(row.said()).toContain(`It leads every task of every project. ${asks}`)
  await row.says({ stopped: null, everything: { ...everything, kept: ['Web'] } })
  expect(row.said()).toContain(
    '1 project that you took back asks you as before. It leads all the rest, and you are not asked.',
  )
  await act(async () => unmounts.pop()?.())
  const paused = await open(card(), { bot: { everything }, paused: true })
  expect(paused.said()).toContain('12:50 am. While all is paused, what its tasks ask is kept for you.')
})

test('the page of a task says who answers its questions, by how the engine treats that one now', () => {
  const chats = PLACES.map(({ id }) => ({ id: `chat-${id}`, workspaceId: id })) as unknown as EngineData['chats']
  const data = { projects: PROJECTS, workspaces: PLACES, chats }
  const all = { ...BOT, everything: handed(null, { kept: ['c'] }) }
  const unasked = (more: Partial<VecdoBot> = {}, paused = false) => [
    ...unaskedOf(data, { ...all, ...more }, paused, EVENING),
  ]
  const stopped = { at: 1, by: 'user' as const, tasks: 0, kept: 0, events: 0 }
  // Not what they took back, nor a chat of This computer, and nothing while it is stopped, paused, over or off.
  expect(unasked()).toEqual(['a', 'b', 'old'])
  expect([unasked({ stopped }), unasked({}, true), unasked({ on: false })]).toEqual([[], [], []])
  expect([unasked({ everything: handed(EVENING) }), unasked({ everything: null })]).toEqual([[], []])
  const halted = { at: 1, why: 'It allowed 15 things.' }
  expect(unasked({ halted })).toEqual(['a', 'b', 'old'])

  // One that they took back and handed over again by itself goes by the setting, whatever is so for the others.
  const answers = (more: Partial<VecdoBot>, setting: boolean, paused = false) =>
    answersAsked({ ...all, ...more }, setting, paused, EVENING)
  expect([answers({}, false), answers({}, true), answers({}, true, true)]).toEqual([false, true, false])
  expect([answers({ halted }, true), answers({ stopped }, true)]).toEqual([false, false])
  expect([answers({ everything: null, answering: true }, false), answersAsked(null, true, false)]).toEqual([
    true,
    false,
  ])

  const words = (of: { unasked: boolean; answers: boolean; goesOn?: number }, more: Partial<VecdoBot> = {}) =>
    questionWords({ ...BOT, ...more }, of)
  const itself = 'You are not asked: Vecdo itself answers what it asks, or leaves it undone.'
  expect(words({ unasked: true, answers: true })).toContain('You are not asked: it answers what it may')
  expect(words({ unasked: true, answers: false }, { halted })).toBe(itself)
  expect(words({ unasked: true, answers: true }, { problem: 'No login.' })).toBe(itself)
  expect(words({ unasked: false, answers: true })).toContain('The rest comes to you.')
  expect(words({ unasked: false, answers: false })).toBe('You answer its questions, here or there.')
  // With full permission none of them waits for the user.
  expect(words({ unasked: false, answers: false, goesOn: 15 })).toContain('it goes on by itself after 15 minutes')
  expect(words({ unasked: false, answers: true, goesOn: 15 })).toContain('nothing waits for you')
})

const DATA: EngineData = { ...NO_DATA, loaded: true, projects: PROJECTS, workspaces: PLACES }
const OFFER = 'Hand over everything…'
const STOPPED = { at: EVENING, by: 'user' as const, tasks: 2, kept: 0, events: 0 }

/** What is about the bot itself beside its chat, which is one line until the user opens it, as here. */
async function beside(given: Parameters<typeof open>[1] = {}) {
  setSideView({ open: ['bot'], groups: {} })
  const board = (bot: VecdoBot) =>
    createElement(app.Board, {
      ...{ bot, own: { keep: 20 } as never, picker: null, notes: [], handed: [] },
      ...{ onOpenTask: () => {}, onOpenProject: () => {}, onManage: () => {} },
    })
  const opened = await open(board, given)
  const part = () => opened.holder.querySelector<HTMLElement>('section[aria-label="Handed over"]')
  /** What stands there under its name. */
  const tells = () => part()?.textContent?.replace(/^Handed over/, '')
  /** What its name says while it is folded, for the pointer and for who hears the screen. */
  const mark = () => {
    const found = opened.holder.querySelector('[data-part="bot"] h3 [role="img"][title^="Everything"]')
    return found && [found.getAttribute('title'), found.getAttribute('aria-label'), found.textContent]
  }
  return { ...opened, part, tells, mark }
}

test('while it is so, it stands beside the chat with until when, and "Take back" works at once', async () => {
  const { part, tells, says, asked } = await beside()
  expect(tells()).toBe(OFFER)
  await press(OFFER, part() as HTMLElement)
  expect(dialog()?.getAttribute('aria-label')).toBe(TITLE)
  await press('Not now')
  await says({ everything: handed(MORNING) })
  expect(tells()).toBe('Everythinguntil Dec 24, 8:00 amTake back')
  // How long is changed there too.
  await act(async () => part()?.querySelector<HTMLElement>('[title="Change how long…"]')?.click())
  expect(dialog()?.textContent).toContain('How long does Vecdo Bot lead everything?')
  await press('Cancel')
  await says({ everything: handed(null) })
  expect(tells()).toBe('Everythinguntil you take it backTake back')
  // One press, and nothing is asked before it, also right after it came.
  named('Take back').focus()
  await press('Take back')
  expect(asked).toEqual([{ to: false }])
  expect(tells()).toBe(`${OFFER}You took everything back. Tasks work on as your own, and ask you again.`)
  expect(part()?.querySelector('[role="status"]')?.textContent).toMatch(/^You took everything back\./)
  // Its button went with it, so the keys are on the one in its place.
  expect(document.activeElement).toBe(named(OFFER))
  await says({ on: false })
  expect(part()).toBeNull()
  // An engine from before it has nothing to hand over at once.
  await says({ on: true, everything: undefined })
  expect(part()).toBeNull()
})

test('folded, the name of what is about the bot has a mark for it, with until when in words', async () => {
  const { says, mark, part } = await beside()
  await act(async () => setSideView(DEFAULT_SIDE))
  expect([part(), mark()]).toEqual([null, null])
  const is = (words: string) => [words, words, '']
  await says({ everything: handed(MORNING) })
  expect(mark()).toEqual(is('Everything is handed over until Dec 24, 8:00 am'))
  await says({ order: EVENING })
  expect(mark()).toEqual(
    is(
      'Everything is handed over until Dec 24, 8:00 am. You told it to finish everything, so it merges, deploys and releases too',
    ),
  )
  await says({ stopped: STOPPED })
  expect(mark()).toEqual(
    is('Everything is handed over until Dec 24, 8:00 am. While the bot is stopped, its tasks ask you as always'),
  )
  await says({ stopped: null, everything: null })
  expect(mark()).toBeNull()
})

test('after everything was taken back it says what the bot still leads, and nothing of it once it is handed over anew', async () => {
  const started = [place('one', 'Shop', { leadChatId: 'bot' }), place('gone', 'Shop', { archivedAt: 1 })]
  const { tells, says } = await beside({
    ...{ bot: { everything: handed(null) }, workspaces: started, led: ['one', 'gone'] },
  })
  await press('Take back')
  expect(tells()).toContain('and ask you again. It still leads the one that it started itself.')
  await says({ everything: handed(MORNING, { at: 2 }) })
  expect(tells()).toBe('Everythinguntil Dec 24, 8:00 amTake back')
  // Over by itself: the chat says so, and what was taken back before is long past.
  await pass(MORNING - EVENING + 60)
  expect(tells()).toBe(OFFER)
})

test('once something is handed over again, nothing says any more that all was taken back, and paused tasks stay paused', async () => {
  const bot = { everything: handed(null) }
  const stopped = await beside({ bot: { ...bot, stopped: STOPPED }, led: ['a', 'b', 'c'] })
  await press('Take back')
  expect(stopped.tells()).toContain(
    'Tasks are yours again, and stay paused until you resume them. It still leads the 3',
  )
  await act(async () => unmounts.pop()?.())

  const projects = [...PROJECTS]
  const { tells, says } = await beside({ bot, projects })
  await press('Take back')
  expect(tells()).toContain('You took everything back. Tasks work on as your own')
  projects.splice(0, 1, project('Shop', { handedAt: 5 }))
  await says({})
  expect(tells()).toBe(OFFER)
})

test('it is true when the bot is stopped, paused, answers nothing any more or cannot work', async () => {
  const { tells, says } = await beside({ bot: { everything: handed(EVENING + 2 * HOUR) } })
  const until = 'Everythinguntil Dec 24, 12:50 amTake back'
  expect(tells()).toBe(until)
  await says({ stopped: STOPPED })
  expect(tells()).toBe(`${until}While the bot is stopped, its tasks ask you as always.`)
  // A trip wire: what stands over the chat says why, and that Vecdo itself answers.
  await says({ stopped: null, halted: { at: EVENING, why: 'It allowed 15 things within 10 minutes.' } })
  expect(tells()).toBe(until)
  // In each of them it can be taken back.
  await says({ halted: null, problem: 'No Claude account is ticked for it.' })
  expect(tells()).toBe(`${until}It cannot work now: Vecdo answers what its tasks ask, or leaves it undone.`)
  await act(async () => unmounts.pop()?.())

  const paused = await beside({ bot: { everything: handed(null) }, paused: true })
  expect(paused.tells()).toBe(
    'Everythinguntil you take it backTake backWhile all is paused, what its tasks ask is kept for you.',
  )
})

test('it goes right when the time is over, also when the engine has not said so, like after the computer slept', async () => {
  const { tells, mark, says } = await beside({ bot: { everything: handed(EVENING + HOUR) } })
  await pass(HOUR - 1_000)
  expect(tells()).toContain('until 11:50 pm')
  await pass(1_100)
  expect([tells(), mark()]).toEqual([OFFER, null])
  // Nor does a window that opens with old words of the engine show it.
  await says({ everything: handed(EVENING - 1) })
  expect([tells(), mark()]).toEqual([OFFER, null])
})

test('taking it back that did not work is said under the button, and it still counts as handed over', async () => {
  let why: string | null = 'The engine is not there.'
  const { part, tells, asked } = await beside({ bot: { everything: handed(null) }, fails: () => why })
  named('Take back').focus()
  await press('Take back')
  expect(tells()).toBe('Everythinguntil you take it backTry againIt is not taken back: The engine is not there.')
  expect(part()?.querySelector('[role="alert"]')?.textContent).toContain('It is not taken back')
  expect(document.activeElement).toBe(named('Try again'))
  why = null
  await press('Try again')
  expect(asked).toEqual([{ to: false }, { to: false }])
  expect(tells()).toContain('You took everything back.')
})

test('what the user took back meanwhile stands there too, because it asks them', async () => {
  const taken = (kept: string[]) => takenWords({ kept }, PROJECTS, PLACES)
  expect([taken([]), taken(['old', 'forgotten'])]).toEqual([null, null])
  expect(taken(['a'])).toBe('1 task that you took back asks you as before')
  expect(taken(['a', 'Web'])).toBe('1 project and 1 task that you took back ask you as before')
  const { tells } = await beside({ bot: { everything: handed(null, { kept: ['a'] }) } })
  expect(tells()).toBe('Everythinguntil you take it backTake back1 task that you took back asks you as before.')
})

test('wherever it stands it says that it merges, deploys and releases too while the user told it to finish everything', async () => {
  const bot = { stopped: null, halted: null, problem: null }
  const far = 'You told it to finish everything, so it merges, deploys and releases too'
  const words = (more: object, paused = false) => farWords({ ...bot, ...more } as VecdoBot, paused)
  expect(words({ order: EVENING })).toBe(far)
  // Not without it, with an engine from before it, or while it does nothing of it.
  expect([{}, { order: null }, { order: EVENING, stopped: STOPPED }].map((more) => words(more))).toEqual([
    ...[null, null, null],
  ])
  expect([words({ order: EVENING }, true), words({ order: EVENING, halted: { at: 1, why: '' } })]).toEqual([null, null])
  const { tells } = await beside({ bot: { everything: handed(null), order: EVENING } })
  expect(tells()).toBe(`Everythinguntil you take it backTake back${far}.`)
  await act(async () => unmounts.pop()?.())
  const row = await open(() => createElement(app.BotEverything), { bot: { everything: handed(null), order: EVENING } })
  expect(row.said()).toContain(`and you are not asked. ${far}.`)
})

test('the settings begin it and take it back, and say that the bot answers while it is so', async () => {
  const settings = {
    ...{ vecdoBot: { on: true, answers: false, logins: [], keep: 20 }, askBefore: { push: true, publish: true } },
  } as unknown as Settings
  const client = { onTerminal: () => {}, request: async () => null } as unknown as EngineClient
  const page = (bot: VecdoBot) =>
    createElement(app.VecdoBotPage, {
      ...{ state: new EngineState(client), data: { ...DATA, bot }, settings, busy: false, atMemory: false },
      ...{ onMemory: () => {}, onOpen: () => {}, onStop: () => {}, onResume: () => {} },
    })
  const { holder, says, asked, said } = await open(page)
  const answers = () => holder.querySelector('[role="switch"][aria-label="Vecdo Bot answers for you"]')
  expect(answers()?.getAttribute('aria-checked')).toBe('false')
  expect(said()).toContain('It leads every task of every project, and you are not asked: for 24 hours, or as long as')
  expect(said()).toContain(
    'production, releases and the main branch stay yours, but for what you let go without a question before.',
  )
  await press('Hand over everything…')
  expect(dialog()?.getAttribute('aria-label')).toBe(TITLE)
  await press('Not now')
  await says({ everything: handed(EVENING + 2 * HOUR) })
  // They signed that they are not asked, so it answers, whatever the switch said before.
  expect(answers()?.getAttribute('aria-checked')).toBe('true')
  expect(said()).toContain(
    'Turned off, it answers nothing any more, and everything is yours again at once, but for what you handed over one by one.',
  )
  expect(said()).toContain('Everything is handed over2 h left, until Dec 24, 12:50 am.')
  expect(said()).toContain('It answers while everything is handed over, and what it may not answer is left undone.')
  // Not while it cannot: then Vecdo itself does, as the lines under it say.
  for (const more of [{ halted: { at: 1, why: 'It allowed 15 things.' } }, { problem: 'No login.' }]) {
    await says(more)
    expect(said()).toContain('It cannot answer now, so Vecdo itself answers what its tasks ask, or leaves it undone.')
    expect(said()).not.toContain('It answers while everything')
    await says({ halted: null, problem: null })
  }
  named('Take everything back').focus()
  await press('Take everything back')
  expect(asked).toEqual([{ to: false }])
  expect(answers()?.getAttribute('aria-checked')).toBe('false')
  // What is so now stands where it was taken back, and the keys are on the button in its place.
  expect(said()).toContain('You took everything back. Tasks work on as your own, and ask you again.')
  expect(document.activeElement).toBe(named('Hand over everything…'))
  await says({ on: false })
  expect([named('Hand over everything…').disabled, named('Hand over everything…').title]).toEqual([
    true,
    'Turn on Vecdo Bot first',
  ])
})

/** The chat of the bot with these blocks. */
const chat = (blocks: Block[]) => () =>
  createElement(app.Conversation, {
    ...{ blocks, turn: null, folder: null, onContinue: null },
    nameOf: () => ({ name: 'Saya', account: null }),
  })
const asks = (key: string, until: number | null = null): Block => ({
  ...{ type: 'lead.asked', key, workspaceIds: [], projectIds: [], until, everything: true, text: `Card ${key}` },
})
const wrote = (key: string, more: object = {}): Block => ({
  ...{ type: 'user', key, id: key, text: `Words ${key}`, about: null, at: EVENING },
  ...more,
})
const says = (key: string, did: string, text: string): Block =>
  ({ type: 'handed', key, did, text, projectIds: [], workspaceIds: [], everything: true }) as Block

test('in the chat only the newest card asks, and none that the user wrote past or answered already', async () => {
  const cards = (holder: HTMLElement) => holder.querySelectorAll(`section[aria-label="${TITLE}"]`).length
  const two = await open(chat([wrote('w'), asks('one', MORNING), asks('two')]))
  expect(cards(two.holder)).toBe(1)
  expect(two.said()).toContain('The card was shown again below.')
  expect(chosen()).toBe('24 hours')
  const past = await open(chat([asks('one'), wrote('w')]))
  expect(cards(past.holder)).toBe(0)
  // Handed over since, and that is over: the bot was woken with it, or Vecdo said so. The user pressed long ago.
  const woke = wrote('v', { byVecdo: true, woke: { tasks: [], everything: true } })
  for (const block of [woke, says('e', 'ended', 'The time is over.')]) {
    const answered = await open(chat([asks('one'), block]))
    expect([isAboutAll(block), cards(answered.holder)]).toEqual([true, 0])
  }
  // What woke the bot for something else is no answer of theirs.
  const other = wrote('v', { byVecdo: true, woke: { tasks: [], heartbeat: true } })
  expect(cards((await open(chat([asks('one'), other]))).holder)).toBe(1)
  // A card for one project is as before.
  const single = {
    ...asks('one'),
    everything: undefined,
    projectIds: ['Shop'],
    text: 'Hand Shop to Vecdo Bot?',
  } as Block
  expect((await open(chat([single]))).said()).toContain('Hand Shop to Vecdo Bot?')
})

test('what Vecdo says of everything later folds no card for one project, which nobody answered with it', async () => {
  const shop = { ...asks('one'), everything: undefined, projectIds: ['Shop'], text: 'Hand Shop to Vecdo Bot?' } as Block
  const chatWith = (blocks: Block[]) => () =>
    createElement(
      HandOvers,
      {
        value: {
          ...{ task: () => null, on: true, answering: true, hand: async () => {}, handProject: async () => {} },
          project: (id: string) => ({ id, name: id, full: false, led: false, tasks: 1, kept: 0 }),
        },
      },
      chat(blocks)(),
    )
  const yours = 'Stays yoursMoney, passwords, sign-ins, production'
  const but = 'but for what you let go without a question before.'
  expect((await open(chatWith([shop]))).said()).toContain(`${yours}, releases and the main branch, ${but}`)
  // A project or a task alone: they are still asked for a merge there, also where the engine can do it.
  const alone = await open(chatWith([shop]), { bot: { merges: true } })
  expect(alone.said()).toContain(`${yours}, releases and the main branch, ${but}`)
  // But for the Decider, where the user let it merge: also when nothing else is handed over, and when that is over.
  const everything = { at: Date.now(), until: null, kept: [] }
  for (const bot of [{ merges: true }, { merges: true, everything: { ...everything, until: Date.now() - 1 } }]) {
    const decides = await open(chatWith([shop]), { bot, deciderMerges: true })
    expect(decides.said()).toContain(`${yours} and releases, ${but}`)
  }
  const merging = await open(chatWith([shop]), { bot: { merges: true, everything } })
  expect(merging.said()).toContain(`${yours} and releases, ${but}`)
  const isAsked = async (...blocks: Block[]) => {
    const { holder } = await open(chatWith([shop, ...blocks]))
    return holder.querySelector('section[aria-label="Hand Shop to Vecdo Bot?"]') !== null
  }
  const woke = wrote('v', { byVecdo: true, woke: { tasks: [], everything: true } })
  expect([
    await isAsked(),
    await isAsked(says('s', 'soon', 'Soon.')),
    await isAsked(says('e', 'ended', 'Over.')),
  ]).toEqual([...[true, true, true]])
  // Nor that everything was handed over: a chat of This computer did not come with it. What the user wrote instead does.
  expect([await isAsked(woke), await isAsked(wrote('w'))]).toEqual([true, false])
})

test('what Vecdo says of it has the button for what the user may want then, and says when it is not so any more', async () => {
  const soon = says('s', 'soon', 'Everything is yours again at 11:20 pm.')
  const near = await open(chat([soon]), { bot: { everything: handed(EVENING + HOUR / 2) } })
  await press('Change how long…', near.holder)
  expect(dialog()?.textContent).toContain('How long does Vecdo Bot lead everything?')
  await press('Cancel')
  expect(dialog()).toBeNull()
  await near.says({ everything: handed(EVENING + DAY) })
  expect(near.said()).toContain('Now until Dec 24, 10:50 pm.')
  await near.says({ everything: null })
  expect(near.said()).toContain('Not any more: it is yours.')
  expect(near.holder.querySelector('button')).toBeNull()

  const week = says('w', 'week', 'Vecdo Bot still leads everything for you.')
  const open7 = await open(chat([week]), { bot: { everything: handed(null) } })
  await press('Take everything back', open7.holder)
  expect(open7.asked).toEqual([{ to: false }])
  expect(open7.said()).toContain('Not any more: it is yours.')

  const ended = says('e', 'ended', 'The time is over for which you handed everything to Vecdo Bot.')
  const over = await open(chat([week, ended]))
  // Only the last of them has a button.
  expect([...over.holder.querySelectorAll('button')].map((one) => one.textContent)).toEqual(['Hand over again…'])
  await press('Hand over again…', over.holder)
  expect(dialog()?.getAttribute('aria-label')).toBe(TITLE)
  expect(over.asked).toEqual([])
})

test('a project that came with everything has the mark and the time of it, until the user takes that one back', async () => {
  const { sideOf } = await import('../src/renderer/bot/plan.ts')
  const { listsOf } = await import('../src/renderer/state/same.ts')
  const shown = PLACES.slice(0, 3).map(
    (workspace) =>
      ({
        workspace,
        chat: {
          ...{ id: `chat-${workspace.id}`, workspaceId: workspace.id, title: workspace.name, createdAt: 0, lastSeq: 0 },
          ...{ lastTurn: null, readSeq: 0, status: 'finished', waitingFor: null, updatedAt: 0, context: null },
        },
      }) as unknown as Task,
  )
  const sidebar = async (more: Partial<VecdoBot>, projects = PROJECTS, workspaces = PLACES) => {
    const chats = shown.map(({ chat }) => chat)
    const data = { ...DATA, projects, workspaces, chats, bot: { ...BOT, ...more } }
    const tasks = shown.map((task, at) => ({ ...task, workspace: workspaces[at] as Workspace }))
    const { holder } = await open(() =>
      createElement(app.Sidebar, {
        data: listsOf(undefined, data, tasks, sideOf(data, false)).sidebar,
        ...{ tasks, route: { kind: 'new', projectId: null }, macOS: true, seeing: [] },
        ...{
          onRoute: () => {},
          onOpenBeside: () => {},
          onMarkAllRead: () => {},
          onAddProject: () => {},
          onSearch: () => {},
        },
        ...{ onKeepIdea: () => {}, onHide: () => {}, taskActions: () => [], projectActions: () => [] },
        onShowProject: () => {},
      } as unknown as ComponentProps<typeof app.Sidebar>),
    )
    return holder
  }
  const marks = async (...given: Parameters<typeof sidebar>) => {
    const holder = await sidebar(...given)
    return ['Shop', 'Web'].map(
      (name) =>
        holder
          .querySelector(`button[title="The tasks of ${name} by day"] [role="img"]`)
          ?.getAttribute('title')
          ?.replace('Vecdo Bot leads this project', 'led') ?? null,
    )
  }
  const taskMarks = async (more: Partial<VecdoBot>, workspaces: Workspace[]) =>
    [...(await sidebar(more, PROJECTS, workspaces)).querySelectorAll('[title^="Vecdo Bot leads this task"]')].map(
      (one) => one.getAttribute('title')?.replace('Vecdo Bot leads this task', 'led'),
    )
  expect(await marks({})).toEqual([null, null])
  expect(await marks({ everything: handed(null) })).toEqual(['led', 'led'])
  expect(await marks({ everything: handed(MORNING, { kept: ['Web'] }) })).toEqual(['led until Dec 24, 8:00 am', null])
  // The mark of a task that they handed over by itself has the later end too: with everything the bot leads it on.
  const alone = PLACES.map((one) => (one.id === 'a' ? { ...one, handedAt: 1, handedUntil: EVENING + HOUR } : one))
  expect(await taskMarks({}, alone)).toEqual(['led until 11:50 pm'])
  expect(await taskMarks({ everything: handed(MORNING) }, alone)).toContain('led until Dec 24, 8:00 am')
  expect(await taskMarks({ everything: handed(MORNING) }, alone)).not.toContain('led until 11:50 pm')
  // Its time is over, or the bot is off: nothing of it is the bot's.
  expect(await marks({ everything: handed(EVENING) })).toEqual([null, null])
  expect(await marks({ on: false, everything: handed(null) })).toEqual([null, null])
  // Handed over by itself too, the later of the two ends counts.
  const own = [project('Shop', { handedAt: 1, handedUntil: MORNING }), project('Web', { handedAt: 1 })]
  expect(await marks({ everything: handed(EVENING + HOUR) }, own)).toEqual(['led until Dec 24, 8:00 am', 'led'])
})

test('until when a project and a task are led follows what came last over, by itself or with everything', () => {
  const [shop, web, computer] = [project('Shop'), project('Web', { handedAt: 1, handedUntil: MORNING }), PROJECTS[2]]
  const all = handed(EVENING + DAY, { kept: ['c'] })
  expect([ledUntil(shop, null), ledUntil(shop, all), ledUntil(web, null)]).toEqual([undefined, all.until, MORNING])
  expect(ledUntil(computer as Project, all)).toBeUndefined()
  expect(ledUntil(web, handed(null))).toBeNull()
  // Taken back meanwhile and handed over by itself again: only that counts.
  expect(ledUntil(web, handed(null, { kept: ['Web'] }))).toBe(MORNING)
  const { project: projectNow, task } = handables({
    ...{ projects: [shop, web], botId: 'bot', everything: all, titleOf: () => undefined },
    led: new Set(['a', 'b', 'c', 'its']),
    workspaces: [
      ...[place('a', 'Shop'), place('b', 'Web', { handedAt: 1, handedUntil: EVENING + HOUR, keptAt: 2 })],
      ...[place('c', 'Shop', { handedAt: 3, handedUntil: MORNING, keptAt: 2 })],
      ...[place('its', 'Shop', { leadChatId: 'bot' }), place('mine', 'Shop')],
    ],
  })
  expect(projectNow('Shop')).toMatchObject({ led: true, until: all.until })
  expect([task('a')?.until, task('b')?.until]).toEqual([all.until, all.until])
  // Taken back meanwhile and handed over alone, it has its own time, and what the bot started has no end.
  expect([task('c')?.until, task('its')?.until]).toEqual([MORNING, null])
  // So has one whose main chat they took back: after its own time it is of that chat again, and so theirs.
  const alone = place('below', 'Shop', { leadChatId: 'of-c', handedAt: 4, handedUntil: MORNING })
  const mainOf = (kept: string) => endOfTask(alone, shop, handed(null, { kept: [kept] }), () => place('c', 'Shop'))
  expect([mainOf('c'), mainOf('other')]).toEqual([MORNING, null])
  const below = handables({
    ...{ projects: [shop], botId: 'bot', everything: all, titleOf: () => undefined, led: new Set(['below']) },
    ...{ workspaces: [place('c', 'Shop'), alone], placeOf: (chatId: string) => (chatId === 'of-c' ? 'c' : undefined) },
  })
  expect(below.task('below')?.until).toBe(MORNING)
  expect(task('mine')).toMatchObject({ led: false })
  expect(backNote(place('a', 'Shop'), shop, 'bot', EVENING, true)).toBe('Only this one. All the rest stays with it')
})

test('its words count what comes, and say a time as people do', () => {
  expect(allOfIt(PROJECTS, PLACES)).toEqual({ tasks: 3, projects: 2, kept: 1, full: [] })
  expect(whatWords({ tasks: 0, projects: 0, kept: 0 })).toBe(
    'No task yet, and those that begin later, also in new projects. Chats of This computer stay yours. One that these tasks started comes along, but asks you as before.',
  )
  expect(whatWords({ tasks: 1, projects: 1, kept: 0 })).toMatch(/^1 task in 1 project, and/)
  expect(whatWords({ tasks: 9, projects: 2, kept: 3 })).toContain(' The 3 that you keep for yourself come along.')
  expect(fullWords([])).toBeNull()
  expect(fullWords(['Shop', 'Web'])).toMatch(/^Shop and Web have it\./)
  expect(fullWords(['A', 'B', 'C', 'D'])).toMatch(/^4 projects have it\./)
  expect(neverWords(true)).toMatch(/^Money, passwords, sign-ins, production and releases\./)
  expect([90 * 60_000, 3 * DAY + 2 * HOUR, 7 * DAY].map((ms) => timeLeft(EVENING + ms, EVENING))).toEqual([
    ...['1 h 30 min', '3 days 2 h', '7 days'],
  ])
  // Without a time a day, never the one without an end, which only the user chooses.
  expect([firstOfAll(null, EVENING), firstOfAll(MORNING, EVENING)]).toEqual(['day', 'morning'])
  expect([firstOfAll(EVENING - 1, EVENING), firstOfAll(EVENING + 8 * DAY, EVENING)]).toEqual([null, null])
  // What counts while the bot is on, and by the clock.
  const of = (everything: Handed | null, on = true) => everythingNow({ ...BOT, on, everything }, EVENING)
  expect([of(handed(null)), of(handed(EVENING)), of(handed(null), false)]).toEqual([handed(null), null, null])
  expect([sinceWords('week', handed(null), EVENING), sinceWords('week', handed(MORNING), EVENING)]).toEqual([
    ...[null, 'Now until Dec 24, 8:00 am.'],
  ])
})
