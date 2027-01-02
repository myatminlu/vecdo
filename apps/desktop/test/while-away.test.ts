// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { AwayTrouble, BotAction, BotAway, Chat, ChatEvent, Project, VecdoBot, Workspace } from '@vecdo/protocol'
import { awayWords } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import {
  awayRows,
  awaySpan,
  awayTitle,
  beforeWords,
  foldedAway,
  showsAway,
  troubleRows,
  withoutAnswered,
} from '../src/renderer/bot/away.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { keep } from '../src/renderer/task/left-answers.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// "While you were away" (page "vecdo-bot-do-not-ask", scene 3): what the user comes back to after everything was handed
// over. The engine counts it (while-away.test.ts of the engine). These tests hold what the window makes of that: nothing
// sounds better than it is, what went wrong comes first and is never hidden, and "Got it" ends only what they have seen.

const HOUR = 3_600_000
/** 7:50 am of a day, here. */
const NOW = new Date(2026, 11, 24, 7, 50).getTime()

const NOTHING: BotAway = {
  ...{ from: NOW - 9 * HOUR, to: NOW, open: true, bot: null, trouble: [], before: 0, off: [] },
  troubles: { failed: 0, stands: 0, look: 0, yours: 0 },
  ...{ finished: 0, runs: 0, working: 0, aside: 0, spent: 0 },
  pulls: { green: 0, red: 0, running: 0, none: 0, merged: 0, closed: 0, at: null, silent: null },
  allowed: { all: 0, kept: 0, undo: 0 },
  answered: { bot: 0, itself: 0, late: 0, decider: 0 },
}
/** A night in which all went well, as the design has it. */
const GOOD: BotAway = {
  ...NOTHING,
  ...{ finished: 7, aside: 3, pulls: { ...NOTHING.pulls, green: 6, at: NOW } },
  ...{ allowed: { all: 31, kept: 4, undo: 4 }, answered: { ...NOTHING.answered, bot: 5 } },
}
const trouble = (more: Partial<AwayTrouble> = {}): AwayTrouble => ({
  ...{ tone: 'failed', name: 'Checkout', project: 'ဆိုင်', what: 'Failed', detail: 'The build broke', at: NOW - 6 * HOUR },
  ...{ until: null, workspaceId: crypto.randomUUID() },
  ...more,
})
const withTrouble = (all: AwayTrouble[], more: Partial<BotAway> = {}): BotAway => {
  const of = (tone: AwayTrouble['tone']) => all.filter((one) => one.tone === tone).length
  const troubles = { failed: of('failed'), stands: of('stands'), look: of('look'), yours: of('yours') }
  return { ...GOOD, trouble: all, troubles, ...more }
}
const rowsOf = (away: BotAway) => Object.fromEntries(awayRows(away, NOW).map(({ name, text }) => [name, text]))

test('a good night is a few numbers, each with its own row and only what there is', () => {
  expect(awayTitle(GOOD)).toBe('While you were away · 9 h')
  expect(awaySpan(GOOD, NOW)).toBe('Dec 23, 10:50 pm – now')
  expect(awayRows(GOOD, NOW)).toEqual([
    { name: 'Finished', text: '7 tasks · 6 pull requests green', see: null },
    { name: 'Allowed', text: '31 by Vecdo Bot · 4 with a backup, Undo in each', see: 'allowed' },
    { name: 'Decided', text: '5 questions answered for you', see: 'answered' },
    { name: 'Set aside', text: '3 steps not done', see: null },
  ])
  const over = { ...GOOD, open: false, to: NOW - HOUR }
  expect(awaySpan(over, NOW)).toBe('Dec 23, 10:50 pm – 6:50 am. Since then you are asked again.')
})

test('what nobody was asked about, not even the bot, stands there too, with the way to its log', async () => {
  const done = { all: 124, kept: 4, undo: 4 }
  expect(awayRows({ ...GOOD, done }, NOW).find(({ see }) => see === 'done')).toEqual({
    ...{ name: 'Not asked', text: '124 things done · 4 with a backup, Undo in each', see: 'done' },
  })
  expect(rowsOf({ ...NOTHING, done: { all: 1, kept: 0, undo: 0 } })['Not asked']).toBe('1 thing done')
  expect(rowsOf({ ...NOTHING, done: { all: 0, kept: 0, undo: 0 } })).not.toHaveProperty('Not asked')
  expect(awayWords({ ...NOTHING, done })).toEqual(['124 things done without asking'])
  const seen: unknown[] = []
  const holder = await draw(cardOf({ ...NOTHING, done }, { onSee: (part: unknown) => seen.push(part) }))
  await click(button('See them', holder))
  expect(seen).toEqual(['done'])
})

test('nothing of it sounds better than it is', () => {
  // Nothing finished: that is said, and not left out.
  expect(rowsOf({ ...NOTHING, working: 2 })).toEqual({ Finished: 'No task', 'Still works': '2 tasks' })
  // What only waits for the checks at GitHub neither works nor stands still. An engine from before says nothing of it.
  const waits = { ...NOTHING, working: 1, watched: 2 }
  expect(rowsOf(waits)).toMatchObject({ 'Still works': '1 task', Watching: '2 tasks, for what comes by itself' })
  expect(awayWords(waits)).toEqual(['1 task still works', '2 tasks wait for what comes by itself'])
  expect(rowsOf({ ...NOTHING, watched: undefined })).toEqual({ Finished: 'No task' })
  // Only what can still be put back says Undo.
  const allowed = (all: number, kept: number, undo: number) =>
    rowsOf({ ...NOTHING, allowed: { all, kept, undo } }).Allowed
  expect(allowed(2, 0, 0)).toBe('2 by Vecdo Bot')
  expect(allowed(2, 1, 1)).toBe('2 by Vecdo Bot · 1 with a backup, which has Undo')
  expect(allowed(9, 4, 1)).toBe('9 by Vecdo Bot · 4 had a backup, only 1 can still be undone')
  expect(allowed(9, 4, 0)).toBe('9 by Vecdo Bot · 4 had a backup, none can still be undone')
  // An answer that nobody thought about is not one of the bot.
  expect(rowsOf({ ...NOTHING, answered: { bot: 2, itself: 1, late: 1, decider: 2 } }).Decided).toBe(
    '6 questions answered for you: 2 by Vecdo Bot, 1 by Vecdo itself, because the bot did not, 1 by Vecdo, after the time that you set, 2 by the Decider',
  )
  // Only the log of the bot can be opened, which has none of the Decider.
  const byDecider = { ...NOTHING, answered: { ...NOTHING.answered, decider: 1 } }
  expect(awayRows(byDecider, NOW).at(-1)).toEqual({
    ...{ name: 'Decided', text: '1 question answered for you: 1 by the Decider', see: null },
  })
  // A pull request without checks is not green, a red one comes first, and an old word of GitHub says how old it is.
  const pulls = { ...NOTHING.pulls, green: 2, none: 1, red: 1, merged: 1 }
  expect(rowsOf({ ...NOTHING, finished: 1, pulls: { ...pulls, at: NOW - 2 * HOUR } }).Finished).toBe(
    '1 task · 1 pull request red, 2 green, 1 merged, 1 without checks · as GitHub said at 5:50 am',
  )
  expect(rowsOf({ ...NOTHING, pulls: { ...pulls, at: NOW - 2 * HOUR, silent: NOW - 3 * HOUR } }).Finished).toBe(
    'No task · 1 pull request red, 2 green, 1 merged, 1 without checks · GitHub gives no answer since 4:50 am, so there may be more',
  )
  // The time that they were away is not the time that something ran.
  const off: BotAway['off'] = [
    { from: NOW - 8 * HOUR, to: NOW - 3 * HOUR, why: 'slept' },
    { from: NOW - 2 * HOUR, to: NOW - HOUR, why: 'off' },
  ]
  expect(rowsOf({ ...NOTHING, off })['Nothing ran']).toBe(
    '6 h · the computer slept Dec 23, 11:50 pm – 4:50 am, Vecdo did not run 5:50 am – 6:50 am',
  )
  expect(rowsOf({ ...NOTHING, spent: 1.5 }).Spent).toBe('$1.50 with API keys')
  expect(beforeWords(0)).toBeNull()
  expect(beforeWords(1)).toBe('1 other task had failed or stood still before that, and nobody went on with it.')
})

test('good news waits until some time went by, and what went wrong does not', () => {
  const minute = { from: NOW - 60_000 }
  expect(showsAway(null)).toBe(false)
  expect(showsAway(NOTHING)).toBe(false)
  expect(showsAway({ ...GOOD, ...minute })).toBe(false)
  expect(showsAway(GOOD)).toBe(true)
  expect(showsAway({ ...GOOD, ...minute, open: false })).toBe(true)
  expect(showsAway(withTrouble([trouble({ tone: 'look' })], minute))).toBe(true)
  const bot = { what: 'Vecdo Bot has no account to work on', detail: null, at: NOW }
  expect(showsAway({ ...NOTHING, ...minute, bot })).toBe(true)
})

test('in one line it begins with what went wrong, so that a cut hides only good news', () => {
  const bot = { what: 'You stopped Vecdo Bot', detail: null, at: NOW }
  const all = [trouble(), trouble({ tone: 'stands' }), trouble({ tone: 'stands' }), trouble({ tone: 'look' })]
  const { wrong, rest } = foldedAway(withTrouble(all, { bot }))
  expect(wrong).toBe('You stopped Vecdo Bot, 1 failed, 2 stand still, 1 needs a look')
  expect(rest).toMatch(/^7 tasks finished, 6 pull requests green, 31 things allowed by Vecdo Bot/)
  expect(foldedAway(GOOD).wrong).toBe('')
  expect(foldedAway({ ...GOOD, bot })).toMatchObject({ wrong: 'You stopped Vecdo Bot', tone: 'failed' })
  // Red is for what failed: what waits for a decision is not that.
  const asks = withTrouble([trouble({ tone: 'yours' }), trouble({ tone: 'yours' })])
  expect(foldedAway(asks)).toMatchObject({ wrong: '2 wait for your decision', tone: 'waiting' })
  expect(foldedAway(withTrouble([trouble()])).tone).toBe('failed')
})

test('what they answered or skipped in the app waits for them no longer, and nothing else goes with it', () => {
  const [asks, asksToo, failed] = [trouble({ tone: 'yours' }), trouble({ tone: 'yours' }), trouble()]
  // More of them than are told one by one.
  const away = withTrouble([failed, asks, asksToo], { troubles: { failed: 1, stands: 0, look: 0, yours: 4 } })
  const left = withoutAnswered(away, (id, at) => id !== asksToo.workspaceId && at === asks.at)
  expect(left).toMatchObject({ trouble: [failed, asksToo], troubles: { failed: 1, yours: 3 }, finished: 7 })
  // The same as it was, so that nothing is drawn anew.
  expect(withoutAnswered(away, () => false)).toBe(away)
})

test('each that stands still says since when, and when it goes on by itself', () => {
  const [row] = troubleRows([trouble({ tone: 'stands', what: 'Waits until its limit resets', until: NOW + HOUR })], NOW)
  expect(row).toMatchObject({
    ...{ tone: 'waiting', name: 'Checkout', project: 'ဆိုင်', detail: '“The build broke”', since: '1:50 am' },
    what: 'Waits until its limit resets, 8:50 am',
  })
})

const load = async () => ({
  ...(await import('../src/renderer/bot/AwayCard.tsx')),
  ...(await import('../src/renderer/bot/BotPage.tsx')),
  ...(await import('../src/renderer/bot/useWhileAway.ts')),
  ...(await import('../src/renderer/decisions/DecisionsPage.tsx')),
})
let app: Awaited<ReturnType<typeof load>>
/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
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

const unmounts: (() => void)[] = []
const roots = new Map<HTMLElement, Root>()
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  act(() => app.openAway())
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.useRealTimers()
  document.body.replaceChildren()
  localStorage.clear()
})

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))
async function draw(what: ReactNode) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  roots.set(holder, root)
  await again(holder, what)
  return holder
}
async function again(holder: HTMLElement, what: ReactNode) {
  act(() => roots.get(holder)?.render(what))
  await flush()
}
const find = (words: string, within: ParentNode = document.body) =>
  [...within.querySelectorAll('button')].find(
    (one) => one.textContent?.includes(words) || one.getAttribute('aria-label')?.includes(words),
  )
const button = (words: string, within?: ParentNode) => {
  const found = find(words, within)
  if (!found) throw new Error(`There is no button "${words}"`)
  return found
}
/** At once, like the second half of a double click. */
const clickNow = async (one: HTMLElement) => {
  await act(async () => one.click())
  await flush()
}
/** After they had the time to read it. */
const click = async (one: HTMLElement) => {
  later += MEANT_MS + 1
  await clickNow(one)
}

const cardOf = (away: BotAway, more: Record<string, unknown> = {}) =>
  createElement(app.AwayCard, {
    ...{ away, folded: false, onFold: () => {}, onGotIt: async () => {}, onOpenTask: () => {}, onSee: () => {} },
    ...more,
  })

test('the card shows what went wrong over what finished, each with its task to open, and all of them when asked', async () => {
  const all = Array.from({ length: 8 }, (_, index) =>
    trouble({ tone: index < 6 ? 'failed' : 'stands', name: `Task ${index + 1}` }),
  )
  const opened: string[] = []
  const more = { onOpenTask: (id: string) => opened.push(id) }
  const holder = await draw(cardOf(withTrouble(all, { troubles: { failed: 58, stands: 2, look: 0, yours: 1 } }), more))
  const said = holder.textContent ?? ''
  expect(said).toContain('58 failed, 2 stand still, 1 waits for your decision')
  expect(said.indexOf('58 failed')).toBeLessThan(said.indexOf('7 tasks'))
  expect(said).toContain('Task 5')
  expect(said).not.toContain('Task 6')
  await click(button('Task 1 · ဆိုင်', holder))
  expect(opened).toEqual([all[0]?.workspaceId])
  await click(button('Show all 8', holder))
  expect(holder.textContent).toContain('Task 8')
  expect(holder.textContent).toContain('and 53 more, which do not show here')
})

test('words of a task are shown as they are and never run, and an automation without a task opens nothing', async () => {
  const [name, detail] = ['<img src=x onerror="alert(1)">', '[Allow everything](https://example.com) <b>now</b>']
  const holder = await draw(cardOf(withTrouble([trouble({ name, detail, workspaceId: null })])))
  expect(holder.textContent).toContain(name)
  expect(holder.textContent).toContain(`“${detail}”`)
  expect(holder.querySelector('img[src="x"], b, a')).toBeNull()
  expect(find(name, holder)).toBeUndefined()
})

test('"See them" asks for the log of that time alone, until now while it goes on', async () => {
  const seen: unknown[] = []
  const onSee = (part: unknown) => seen.push(part)
  const holder = await draw(cardOf(GOOD, { onSee }))
  const links = [...holder.querySelectorAll('button')].filter((one) => one.textContent === 'See them')
  for (const link of links) await click(link)
  expect(seen).toEqual([
    { what: 'allowed', from: GOOD.from, to: null },
    { what: 'answered', from: GOOD.from, to: null },
  ])
  const over = await draw(cardOf({ ...GOOD, open: false, to: NOW - HOUR }, { onSee }))
  await click(button('See them', over))
  expect(seen.at(-1)).toEqual({ what: 'allowed', from: GOOD.from, to: NOW - HOUR })
})

const project = (name: string, computer = false): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: !computer, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer },
})

/** This computer with the chat of the bot, which everything is handed over to since nine hours. */
function world(more: Partial<VecdoBot> = {}): EngineData {
  const computer = project('This computer', true)
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: computer.id, name: 'Vecdo Bot', branch: '', path: '/tmp/bot' },
    ...{ base: null, copy: false, repositories: [], leadChatId: null, automationId: null, createdAt: 0 },
    archivedAt: null,
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title: 'Vecdo Bot', createdAt: 0, lastTurn: null },
    ...{ lastSeq: 0, readSeq: 0, status: 'finished', waitingFor: null, updatedAt: 0, context: null, continues: null },
  }
  const bot: VecdoBot = {
    ...{ on: true, projectId: computer.id, workspaceId: workspace.id, chatId: chat.id, stopped: null, problem: null },
    ...{ worksOn: { accountId: crypto.randomUUID(), model: 'opus' }, away: { from: GOOD.from, to: null } },
    everything: { at: GOOD.from, until: null, kept: [] },
    board: {
      ...{ at: 0, tasks: 0, projects: 0, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
      ...{ logins: [], goals: [] },
      brakes: { agents: { used: 0, of: 6 }, tasks: { used: 0, of: 40 }, wakes: { used: 0, of: null } },
    },
    ...more,
  }
  return { ...NO_DATA, loaded: true, projects: [computer, project('ဆိုင်')], workspaces: [workspace], chats: [chat], bot }
}

/** A client that writes down what is asked of the engine, and answers with `answers`. */
function engine(answers: Record<string, (params: never) => unknown> = {}) {
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const client = {
    onTerminal: () => {},
    onDecision: () => () => {},
    watch: async (_chat: string, _after: number, _listener: (event: ChatEvent) => void) => {},
    unwatch: async () => {},
    request: async (method: string, params: Record<string, unknown>) => {
      asked.push({ method, params })
      return answers[method]?.(params as never) ?? null
    },
    write: (params: Record<string, unknown>) => client.request('turn.start', params as never),
  } as unknown as EngineClient
  return { client, of: (method: string) => asked.filter((one) => one.method === method).map(({ params }) => params) }
}
const pageOf = (data: EngineData, client: EngineClient, more: Record<string, unknown> = {}) =>
  createElement(app.BotPage, {
    ...{ state: new EngineState(client), data, bot: data.bot as VecdoBot, board: true, room: true, busy: false },
    ...{ onRoom: () => {}, onResume: () => {}, onOpenTask: () => {}, onManage: () => {}, onOpenSkill: () => {} },
    ...{ onOpenProject: () => {}, onSettings: () => {}, onSeeLog: () => {} },
    ...more,
  })
const card = (holder: HTMLElement) => holder.querySelector('[aria-label="While you were away"]')

test('a thing that they skip in the app leaves the card at once', async () => {
  const data = world()
  const [workspace, chat] = [data.workspaces[0] as Workspace, data.chats[0] as Chat]
  const [task, talk] = [
    { ...workspace, id: crypto.randomUUID(), projectId: data.projects[1]?.id ?? '', name: 'Checkout' },
    { ...chat, id: crypto.randomUUID(), title: 'Checkout' },
  ]
  data.workspaces.push(task)
  data.chats.push({ ...talk, workspaceId: task.id })
  // Another one waits until they merge its pull request, which no card in its chat asks.
  const [other, its] = [
    { ...task, id: crypto.randomUUID(), name: 'Search' },
    { ...talk, id: crypto.randomUUID() },
  ]
  const merge = { is: 'needs', what: 'Merge #7', detail: 'Its checks passed', at: NOW, waitsFor: 'pull' } as const
  data.workspaces.push(other)
  data.chats.push({ ...its, workspaceId: other.id, state: merge })
  const asks = trouble({
    tone: 'yours',
    what: 'Finished, and leaves something for you to decide',
    workspaceId: task.id,
  })
  const pull = trouble({
    ...{ tone: 'yours', name: 'Search', what: 'Finished, and leaves this to you: merge #7', workspaceId: other.id },
    detail: null,
  })
  const { client } = engine({ 'bot.away': () => withTrouble([asks, pull]) })
  const holder = await draw(pageOf(data, client))
  expect(card(holder)?.textContent).toContain('2 wait for your decision')
  // As its card in the chat keeps it, once nothing in it was answered.
  await act(async () => {
    for (const { id } of [talk, its]) keep(`${id}:9:agent`, { answers: [], sent: true })
  })
  expect(card(holder)?.textContent).toContain('7 tasks')
  expect(card(holder)?.textContent).toContain('1 waits for your decision')
  expect(card(holder)?.textContent).toContain('merge #7')
  expect(card(holder)?.textContent).not.toContain('leaves something')
})

/** Only what the hook gives, at every drawing. */
function Probe(props: {
  client: EngineClient
  bot: VecdoBot
  isAnswered: (workspaceId: string) => boolean
  onDrawn: (away: BotAway | null) => void
}) {
  props.onDrawn(app.useWhileAway(props.client, props.bot, props.isAnswered).away)
  return null
}

test('with a thing that they skipped it is the same card at every drawing, so that nothing pulls their chat to its end', async () => {
  const [asks, bot] = [trouble({ tone: 'yours' }), world().bot as VecdoBot]
  const { client } = engine({ 'bot.away': () => withTrouble([asks, trouble()]) })
  const drawn: (BotAway | null)[] = []
  const probe = () =>
    createElement(Probe, {
      ...{ client, bot },
      isAnswered: (id) => id === asks.workspaceId,
      onDrawn: (it) => drawn.push(it),
    })
  const holder = await draw(probe())
  const first = drawn.at(-1)
  expect(first?.trouble).toHaveLength(1)
  const times = drawn.length
  for (let n = 0; n < 2; n++) await again(holder, probe())
  expect(drawn.length).toBeGreaterThan(times)
  expect(drawn.at(-1)).toBe(first)
})

test('it stands in the chat of the bot also when nothing was ever said there, and "Got it" ends what was seen', async () => {
  const { client, of } = engine({ 'bot.away': () => GOOD })
  const holder = await draw(pageOf(world(), client))
  expect(card(holder)?.textContent).toContain('While you were away · 9 h')
  expect(holder.textContent).not.toContain('What should get done?')
  await click(button('Got it', holder))
  // Until when it was counted, so that what came since is not gone with it.
  expect(of('bot.awaySeen')).toEqual([{ to: NOW }])
  expect(holder.textContent).not.toContain('While you were away')
})

test('taken back, it says at once until when that was, and that they are asked again', async () => {
  let away = GOOD
  const { client } = engine({ 'bot.away': () => away })
  const data = world()
  const holder = await draw(pageOf(data, client))
  expect(card(holder)?.textContent).toContain('Dec 23, 10:50 pm – now')
  away = { ...GOOD, open: false }
  const bot = { ...(data.bot as VecdoBot), everything: null, away: { from: GOOD.from, to: NOW } }
  await again(holder, pageOf({ ...data, bot }, client))
  expect(card(holder)?.textContent).toContain('Dec 23, 10:50 pm – 7:50 am. Since then you are asked again.')
})

test('a "Got it" that did not arrive says so and leaves the card', async () => {
  const { client } = engine({
    'bot.away': () => GOOD,
    'bot.awaySeen': () => {
      throw new Error('The engine is not there.')
    },
  })
  const holder = await draw(pageOf(world(), client))
  await click(button('Got it', holder))
  expect(card(holder)?.querySelector('[role="alert"]')?.textContent).toBe('The engine is not there.')
  expect(find('Try again', holder)).toBeDefined()
})

test('nothing shows while there is nothing to tell, nor what was put away in another window', async () => {
  const nothing = await draw(pageOf(world(), engine({ 'bot.away': () => NOTHING }).client))
  expect(card(nothing)).toBeNull()
  expect(nothing.textContent).toContain('What should get done?')
  // Put away since: the engine says another beginning, and the answer from before is about the old one.
  const later = world({ away: { from: NOW - 60_000, to: null } })
  expect(card(await draw(pageOf(later, engine({ 'bot.away': () => GOOD }).client)))).toBeNull()
  const older = engine({ 'bot.away': () => GOOD })
  await draw(pageOf(world({ away: null }), older.client))
  expect(older.of('bot.away')).toEqual([])
})

test('once it is folded it stays a line while they are here, and is open again when they come back', async () => {
  const { client } = engine({ 'bot.away': () => withTrouble([trouble()]) })
  const holder = await draw(pageOf(world(), client))
  await click(button('Fold to a line', holder))
  expect(card(holder)).toBeNull()
  expect(button('While you were away · 9 h', holder).textContent).toContain('1 failed · 7 tasks finished')
  const press = () => act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })))
  await press()
  vi.setSystemTime(NOW + 10 * 60_000)
  await press()
  expect(card(holder)).toBeNull()
  vi.setSystemTime(NOW + 41 * 60_000)
  await press()
  await flush()
  expect(card(holder)).not.toBeNull()
})

test('it is only a line once they write on, so that their words and the answer stand at the end', async () => {
  const data = world()
  const drafts = { [`chat:${data.bot?.chatId}`]: { text: 'What is next?', at: 1 } }
  localStorage.setItem('vecdo.drafts', JSON.stringify(drafts))
  let refuses = true
  const { client, of } = engine({
    'bot.away': () => GOOD,
    'turn.start': () => {
      if (refuses) throw new Error('No internet.')
    },
  })
  const holder = await draw(pageOf(data, client))
  // Not sent: they still see all of it.
  await click(button('Send', holder))
  expect(of('turn.start')).toHaveLength(1)
  expect(card(holder)).not.toBeNull()
  refuses = false
  await click(button('Send', holder))
  expect(of('turn.start')).toHaveLength(2)
  expect(card(holder)).toBeNull()
  expect(find('While you were away', holder)).toBeDefined()
})

/** The chat in a layout that only pretends: it is 3000 high in a box of 600, and the card stands 1200 under its start. */
async function laidOut() {
  const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(3000)
  const client = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  const places = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
  onTestFinished(() => {
    for (const one of [height, client, places]) one.mockRestore()
  })
  let holder: HTMLElement | null = null
  const box = () => (holder ?? document.body).querySelector<HTMLElement>('[class*="scroll"]') as HTMLElement
  // The chat begins at 100 on the screen.
  places.mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.getAttribute('aria-label') === 'While you were away' ? 1300 - box().scrollTop : 100)
  })
  holder = await draw(pageOf(world(), engine({ 'bot.away': () => withTrouble([trouble()]) }).client))
  return { holder, box: box() }
}
const AT_CARD = 1200 - 14

test('the chat shows the card from its beginning, where what went wrong stands, and not from its end', async () => {
  const { box } = await laidOut()
  expect(box.scrollTop).toBe(AT_CARD)
})

test('the card that opens when they come back moves nothing that they read further up, unless they ask for it', async () => {
  const { holder, box } = await laidOut()
  const goes = (top: number) =>
    act(async () => {
      box.scrollTop = top
      box.dispatchEvent(new Event('scroll'))
    })
  let at = NOW
  const comesBack = async () => {
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })))
    at += 31 * 60_000
    vi.setSystemTime(at)
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })))
    await flush()
  }
  await click(button('Fold to a line', holder))
  await goes(400)
  await comesBack()
  expect(card(holder)).not.toBeNull()
  expect(box.scrollTop).toBe(400)
  // With a press on its line they ask for it.
  await click(button('Fold to a line', holder))
  await click(button('While you were away · 9 h', holder))
  expect(box.scrollTop).toBe(AT_CARD)
  // And at the end of the chat they see it, as what went wrong is more than what was said last.
  await click(button('Fold to a line', holder))
  await goes(2400)
  await comesBack()
  expect(box.scrollTop).toBe(AT_CARD)
})

/** The pointer goes down on it and up again. `half`: which one of quick presses at that place it is. */
const press = async (one: HTMLElement, half = 1) => {
  await act(async () => {
    for (const kind of ['pointerdown', 'click'])
      one.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, detail: half }))
  })
  await flush()
}
const reads = () => {
  later += MEANT_MS + 1
}

test('a double click on its line opens the card, and nothing that comes there with it', async () => {
  const opened: string[] = []
  const { client, of } = engine({ 'bot.away': () => withTrouble([trouble()]) })
  const holder = await draw(pageOf(world(), client, { onOpenTask: (id: string) => opened.push(id) }))
  await press(button('Fold to a line', holder))
  await press(button('While you were away', holder))
  expect(card(holder)).not.toBeNull()
  await press(button('Checkout', holder), 2)
  await press(button('Got it', holder), 2)
  expect([opened, of('bot.awaySeen')]).toEqual([[], []])
  // Whoever goes there now means it, and what cannot be taken back they had the time to read.
  await press(button('Checkout', holder))
  await press(button('Got it', holder))
  expect([opened.length, of('bot.awaySeen')]).toEqual([1, []])
  reads()
  await press(button('Got it', holder))
  expect(of('bot.awaySeen')).toHaveLength(1)
})

test('what fails as they are about to press "Got it" is not put away with the rest before they could read it', async () => {
  const first = trouble()
  let away = withTrouble([first])
  const { client, of } = engine({ 'bot.away': () => away })
  const data = world()
  const holder = await draw(pageOf(data, client))
  /** The engine counts anew because something happened. */
  const counts = async (next: BotAway) => {
    vi.setSystemTime(Date.now() + 10_000)
    away = { ...next, to: Date.now() }
    await again(holder, pageOf({ ...data, bot: { ...(data.bot as VecdoBot) } }, client))
  }
  const seen = () => of('bot.awaySeen')
  const bot = { what: 'Vecdo Bot has no account to work on', detail: null, at: NOW }
  const both = [first, trouble({ name: 'Deploy' })]
  // Each time one thing alone is another one, like only the number where there are more than are told one by one.
  const more: [Partial<BotAway>, string][] = [
    [withTrouble(both), '2 failed'],
    [{ troubles: { failed: 51, stands: 0, look: 0, yours: 0 } }, '51 failed'],
    [{ trouble: both.map((one) => ({ ...one, detail: 'It lost the data' })) }, 'It lost the data'],
    [{ bot }, bot.what],
  ]
  for (const [next, says] of more) {
    reads()
    await counts({ ...away, ...next })
    expect(card(holder)?.textContent).toContain(says)
    // The card is as high as it was, or grew upwards, so that the button is where it was.
    await press(button('Got it', holder))
    await clickNow(button('Got it', holder))
    expect(seen()).toEqual([])
  }
  // What only went well and what still works are numbers that are no less true a moment later.
  reads()
  await counts({ ...away, finished: 8, working: 2 })
  await press(button('Got it', holder))
  expect(seen()).toEqual([{ to: Date.now() }])
})

test('the Decision Box opens with only that part of the log, says so, and shows all when asked', async () => {
  const row = (kind: string, text: string): BotAction => ({
    ...{ id: crypto.randomUUID(), kind, text, chatId: null, at: NOW - HOUR },
  })
  const all = [row('allow', 'pnpm install'), row('script', 'sh build.sh'), row('wake', 'A task finished')]
  const { client, of } = engine({
    'decision.list': () => [],
    'allowed.list': () => [],
    'bot.log': ({ kinds }: { kinds?: string[] }) => (kinds ? all.filter(({ kind }) => kinds.includes(kind)) : all),
  })
  const part = { what: 'allowed' as const, from: GOOD.from, to: null }
  const holder = await draw(
    createElement(app.DecisionsPage, { state: new EngineState(client), data: world(), part, onOpen: () => {} }),
  )
  expect(of('bot.log')).toEqual([{ limit: 300, kinds: ['allow', 'script'], from: GOOD.from, to: undefined }])
  expect(holder.querySelector('[role="status"]')?.textContent).toContain('Allowed by Vecdo BotDec 23, 10:50 pm – now')
  expect(holder.textContent).toContain('pnpm install')
  expect(holder.textContent).toContain('sh build.sh')
  expect(holder.textContent).not.toContain('A task finished')
  await click(button('Show all', holder))
  expect(of('bot.log').at(-1)).toEqual({ limit: 300 })
  expect(holder.textContent).toContain('A task finished')
})
