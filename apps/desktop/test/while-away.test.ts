// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { AwayTrouble, BotAction, BotAway, Chat, ChatEvent, Project, VecdoBot, Workspace } from '@vecdo/protocol'
import { awayWords } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import { awaySays, troubleRows } from '../src/renderer/bot/away.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// "While you were away": what the user comes back to after everything was handed over, a part beside the chat of Vecdo Bot
// since the owner asked for that on 2027-01-02. The engine counts it, and when they were away (while-away.test.ts and
// here.test.ts of the engine). These tests hold what the window makes of that: nothing of it stands in the chat, nothing is
// said twice beside it and nothing is lost by that, nothing sounds better than it is, and "Got it" ends only what they
// have seen.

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
/** Of a task that is in no list any more, unless a test says another one. */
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
const saysOf = (away: BotAway, listed: readonly (string | null)[] = []) =>
  awaySays(away, NOW, (id) => listed.includes(id))
const rowsOf = (away: BotAway) => Object.fromEntries(saysOf(away)?.rows.map(({ name, text }) => [name, text]) ?? [])

test('a good night is a few numbers, each with its own row and only what there is', () => {
  expect(saysOf(GOOD)).toEqual({
    ...{ ms: 9 * HOUR, span: 'Dec 23, 10:50 pm – now', trouble: [] },
    rows: [
      { name: 'Finished', text: '7 tasks · 6 pull requests green', see: null },
      { name: 'Allowed', text: '31 by Vecdo Bot · 4 with a backup, Undo in each', see: 'allowed' },
      { name: 'Decided', text: '5 questions answered for you', see: 'answered' },
    ],
  })
  // They came back at 6:50 am, and what went wrong since is told until now.
  const back = { ...GOOD, to: NOW - HOUR, at: NOW }
  expect(saysOf(back)).toMatchObject({ ms: 8 * HOUR, span: 'Dec 23, 10:50 pm – 6:50 am' })
  expect(saysOf({ ...back, open: false })?.span).toBe('Dec 23, 10:50 pm – 6:50 am. Since then you are asked again.')
})

test('nothing of it sounds better than it is', () => {
  // Nothing finished: that is said, and not left out.
  const done = (all: number, kept: number, undo: number) => ({ ...NOTHING, done: { all, kept, undo } })
  expect(rowsOf(done(124, 4, 4))).toEqual({
    ...{ Finished: 'No task', 'Not asked': '124 things done · 4 with a backup, Undo in each' },
  })
  expect(rowsOf(done(1, 0, 0))['Not asked']).toBe('1 thing done')
  expect(awayWords(done(124, 4, 4))).toEqual(['124 things done without asking'])
  // Which tasks still work or wait stands above it with the numbers of the Board: only the summary of a day tells it. An
  // engine from before says nothing of those that wait.
  const goesOn = { ...NOTHING, working: 1, watched: 2 }
  expect(rowsOf(goesOn)).toEqual({})
  expect(awayWords(goesOn)).toEqual(['1 task still works', '2 tasks wait for what comes by itself'])
  expect(awayWords({ ...NOTHING, working: 1, watched: undefined })).toEqual(['1 task still works'])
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
  expect(saysOf(byDecider)?.rows.at(-1)).toEqual({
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
  expect(rowsOf({ ...NOTHING, leftOut: 2 })['Left out']).toBe('2 steps that you did not ask for')
})

test('how tasks stand is in the lists beside it, so it says only what is in none of them', () => {
  const [listed, gone] = [trouble(), trouble({ name: 'Old run' })]
  const turnedOff = trouble({ name: 'Nightly', workspaceId: null })
  // A follow-up that could not run is said nowhere else, also of a task that is in a list.
  const lost = trouble({ name: 'Checkout', workspaceId: listed.workspaceId, alone: true })
  const away = withTrouble([listed, gone, turnedOff, lost], { working: 2, aside: 3 })
  expect(saysOf(away, [listed.workspaceId])?.trouble).toEqual([gone, turnedOff, lost])
  // Nor is that tasks work, wait for them or have a step set aside a reason to show anything.
  const going = { ...NOTHING, working: 2, aside: 3, trouble: [listed] }
  expect(saysOf(going, [listed.workspaceId])).toBeNull()
})

test('good news waits until they were away for some time, and what went wrong does not', () => {
  const minute = { from: NOW - 60_000 }
  expect(saysOf(NOTHING)).toBeNull()
  expect(saysOf({ ...GOOD, ...minute })).toBeNull()
  // They were not away at all.
  expect(saysOf({ ...GOOD, from: NOW, open: false })).toBeNull()
  expect(saysOf({ ...GOOD, ...minute, open: false })).toMatchObject({ ms: 60_000 })
  const one = trouble({ tone: 'look' })
  expect(saysOf(withTrouble([one], minute))).toEqual({ ms: null, span: null, trouble: [one], rows: [] })
  // Why the bot itself did nothing its chat says, until the time is over.
  const bot = { what: 'Vecdo Bot had no account to work on', detail: 'Tick one.', at: NOW }
  expect(saysOf({ ...NOTHING, bot })).toBeNull()
  expect(saysOf({ ...NOTHING, bot, open: false })?.trouble).toEqual([
    expect.objectContaining({
      name: 'Vecdo Bot',
      what: 'Vecdo Bot had no account to work on: Tick one.',
      detail: null,
    }),
  ])
})

test('each that stands still says since when, and when it goes on by itself', () => {
  const [row] = troubleRows([trouble({ tone: 'stands', what: 'Waits until its limit resets', until: NOW + HOUR })], NOW)
  expect(row).toMatchObject({
    ...{ tone: 'waiting', name: 'Checkout', project: 'ဆိုင်', detail: '“The build broke”', since: '1:50 am' },
    what: 'Waits until its limit resets, 8:50 am',
  })
})

const load = async () => ({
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
  setSideView({ ...DEFAULT_SIDE, open: ['away'] })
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
const reads = () => {
  later += MEANT_MS + 1
}
/** After they had the time to read it. */
const click = async (one: HTMLElement) => {
  reads()
  await clickNow(one)
}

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
/** What the part says, `null` while it is not there. */
const part = (holder: HTMLElement) => holder.querySelector<HTMLElement>('[data-part="away"]')
/** The line that it is while it is folded. */
const line = (holder: HTMLElement) => part(holder)?.querySelector<HTMLElement>('h3 button') ?? null
/** The chat itself, beside which it stands. */
const chatOf = (holder: HTMLElement) => holder.querySelector('[class*="view"]')

test('it is one line beside the chat and nothing in it, which opens to all of it and stays as they left it', async () => {
  setSideView(DEFAULT_SIDE)
  const { client } = engine({ 'bot.away': () => GOOD })
  const holder = await draw(pageOf(world(), client))
  expect(line(holder)?.textContent).toBe('While you were away9 h')
  expect(part(holder)?.textContent).toBe(line(holder)?.textContent)
  // Nobody ever wrote there, so the chat says what to do with it.
  expect(chatOf(holder)?.textContent).toContain('What should get done?')
  expect(chatOf(holder)?.textContent).not.toContain('away')
  await click(line(holder) as HTMLElement)
  expect(part(holder)?.textContent).toContain('Dec 23, 10:50 pm – now')
  expect(part(holder)?.textContent).toContain('7 tasks · 6 pull requests green')
  const again = await draw(pageOf(world(), client))
  expect(part(again)?.textContent).toContain('7 tasks')
})

test('a mark with a number stands on its line only for what no list beside it says', async () => {
  setSideView(DEFAULT_SIDE)
  const data = world()
  const [workspace, chat] = [data.workspaces[0] as Workspace, data.chats[0] as Chat]
  const id = crypto.randomUUID()
  data.workspaces.push({ ...workspace, id, projectId: data.projects[1]?.id ?? '', name: 'Checkout' })
  data.chats.push({ ...chat, id: crypto.randomUUID(), workspaceId: id, title: 'Checkout' })
  const inList = trouble({ workspaceId: id })
  let away = withTrouble([inList])
  const { client } = engine({ 'bot.away': () => away })
  const holder = await draw(pageOf(data, client))
  expect(line(holder)?.textContent).toBe('While you were away9 h')
  // Once its task is put away it is in no list.
  const archived = data.workspaces.map((one) => (one.id === id ? { ...one, archivedAt: NOW } : one))
  await again(holder, pageOf({ ...data, workspaces: archived }, client))
  expect(line(holder)?.textContent).toBe('While you were away9 h1')
  expect(line(holder)?.querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('failed')
  // While they were not away, it says only that.
  away = { ...NOTHING, since: GOOD.from, from: NOW, trouble: [trouble({ tone: 'look', workspaceId: null })] }
  const other = await draw(pageOf(world(), engine({ 'bot.away': () => away }).client))
  expect(line(other)?.textContent).toBe('You may have missed1')
  expect(line(other)?.querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('waiting')
})

test('what went wrong shows over what finished, each with its task to open, and all of them when asked', async () => {
  const all = Array.from({ length: 8 }, (_, index) =>
    trouble({ tone: index < 6 ? 'failed' : 'stands', name: `Task ${index + 1}` }),
  )
  const opened: string[] = []
  const { client } = engine({ 'bot.away': () => withTrouble(all) })
  const holder = await draw(pageOf(world(), client, { onOpenTask: (id: string) => opened.push(id) }))
  const said = part(holder)?.textContent ?? ''
  expect(said.indexOf('Task 1')).toBeLessThan(said.indexOf('7 tasks'))
  expect(said).toContain('Task 5')
  expect(said).not.toContain('Task 6')
  await click(button('Task 1 · ဆိုင်', holder))
  expect(opened).toEqual([all[0]?.workspaceId])
  await click(button('Show all 8', holder))
  expect(part(holder)?.textContent).toContain('Task 8')
})

test('words of a task are shown as they are and never run, and an automation without a task opens nothing', async () => {
  const [name, detail] = ['<img src=x onerror="alert(1)">', '[Allow everything](https://example.com) <b>now</b>']
  const { client } = engine({ 'bot.away': () => withTrouble([trouble({ name, detail, workspaceId: null })]) })
  const holder = await draw(pageOf(world(), client))
  expect(part(holder)?.textContent).toContain(name)
  expect(part(holder)?.textContent).toContain(`“${detail}”`)
  expect(part(holder)?.querySelector('img[src="x"], b, a')).toBeNull()
  expect(find(name, holder)).toBeUndefined()
})

test('"See them" asks for the log of that time alone, until now while it goes on', async () => {
  const seen: unknown[] = []
  const more = { onSeeLog: (one: unknown) => seen.push(one) }
  const seeAll = async (away: BotAway) => {
    const holder = await draw(pageOf(world(), engine({ 'bot.away': () => away }).client, more))
    for (const link of holder.querySelectorAll<HTMLElement>('button[aria-label^="See them"]')) await click(link)
    return seen.splice(0)
  }
  const { from } = GOOD
  expect(await seeAll({ ...GOOD, done: { all: 9, kept: 0, undo: 0 } })).toEqual([
    { what: 'allowed', from, to: null },
    'done',
    { what: 'answered', from, to: null },
  ])
  const until = [
    { what: 'allowed', from, to: NOW - HOUR },
    { what: 'answered', from, to: NOW - HOUR },
  ]
  // They came back then, or everything was theirs again.
  expect(await seeAll({ ...GOOD, to: NOW - HOUR, at: NOW })).toEqual(until)
  expect(await seeAll({ ...GOOD, open: false, to: NOW - HOUR })).toEqual(until)
})

test('"Got it" ends what was seen until then, and not what came since', async () => {
  // Counted until a moment ago, of a night that ended an hour before.
  let away: BotAway | null = { ...GOOD, since: GOOD.from - HOUR, to: NOW - HOUR, at: NOW - 1_000 }
  const { client, of } = engine({ 'bot.away': () => away })
  const data = world({ away: { from: GOOD.from - HOUR, to: null } })
  const holder = await draw(pageOf(data, client))
  away = null
  await click(button('Got it', holder))
  expect(of('bot.awaySeen')).toEqual([{ to: NOW - 1_000 }])
  expect(part(holder)).toBeNull()
  // An engine from before that says only one time.
  const older = engine({ 'bot.away': () => GOOD })
  await click(button('Got it', await draw(pageOf(world(), older.client))))
  expect(older.of('bot.awaySeen')).toEqual([{ to: NOW }])
})

test('with the keys "Got it" leaves them at what comes into its place, and not nowhere', async () => {
  const holder = await draw(pageOf(world(), engine({ 'bot.away': () => GOOD }).client))
  const own = button('Got it', holder)
  act(() => own.focus())
  await click(own)
  expect(part(holder)).toBeNull()
  expect(document.activeElement).toBe(holder.querySelector('[data-part="bot"] h3 button'))
})

test('taken back, it says at once until when that was, and that they are asked again', async () => {
  let away = GOOD
  const { client } = engine({ 'bot.away': () => away })
  const data = world()
  const holder = await draw(pageOf(data, client))
  expect(part(holder)?.textContent).toContain('Dec 23, 10:50 pm – now')
  away = { ...GOOD, open: false }
  const bot = { ...(data.bot as VecdoBot), everything: null, away: { from: GOOD.from, to: NOW } }
  await again(holder, pageOf({ ...data, bot }, client))
  expect(part(holder)?.textContent).toContain('Dec 23, 10:50 pm – 7:50 am. Since then you are asked again.')
})

test('a "Got it" that did not arrive says so and leaves all of it', async () => {
  const { client } = engine({
    'bot.away': () => GOOD,
    'bot.awaySeen': () => {
      throw new Error('The engine is not there.')
    },
  })
  const holder = await draw(pageOf(world(), client))
  await click(button('Got it', holder))
  expect(part(holder)?.querySelector('[role="alert"]')?.textContent).toBe('The engine is not there.')
  expect(find('Try again', holder)).toBeDefined()
})

test('nothing shows while there is nothing to tell, nor what was put away in another window', async () => {
  expect(part(await draw(pageOf(world(), engine({ 'bot.away': () => NOTHING }).client)))).toBeNull()
  // Put away since: the engine says another beginning, and the answer from before is about the old one.
  const later = world({ away: { from: NOW - 60_000, to: null } })
  expect(part(await draw(pageOf(later, engine({ 'bot.away': () => GOOD }).client)))).toBeNull()
  const older = engine({ 'bot.away': () => GOOD })
  await draw(pageOf(world({ away: null }), older.client))
  expect(older.of('bot.away')).toEqual([])
  // Nobody sees it, so nobody asks for it.
  const closed = engine({ 'bot.away': () => GOOD })
  await draw(pageOf(world(), closed.client, { board: false }))
  expect(closed.of('bot.away')).toEqual([])
})

/** The pointer goes down on it and up again. `half`: which one of quick presses at that place it is. */
const press = async (one: HTMLElement, half = 1) => {
  await act(async () => {
    for (const kind of ['pointerdown', 'click'])
      one.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, detail: half }))
  })
  await flush()
}

test('the second half of a double click that opened it does nothing that comes there with it', async () => {
  const opened: string[] = []
  const { client, of } = engine({ 'bot.away': () => withTrouble([trouble()]) })
  setSideView(DEFAULT_SIDE)
  const holder = await draw(pageOf(world(), client, { onOpenTask: (id: string) => opened.push(id) }))
  await press(line(holder) as HTMLElement)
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
  const both = [first, trouble({ name: 'Deploy' })]
  const more: [Partial<BotAway>, string][] = [
    [withTrouble(both), 'Deploy'],
    [{ trouble: both.map((one) => ({ ...one, detail: 'It lost the data' })) }, 'It lost the data'],
  ]
  for (const [next, says] of more) {
    reads()
    await counts({ ...away, ...next })
    expect(part(holder)?.textContent).toContain(says)
    await press(button('Got it', holder))
    await clickNow(button('Got it', holder))
    expect(seen()).toEqual([])
  }
  // What only went well is a number that is no less true a moment later.
  reads()
  await counts({ ...away, finished: 8 })
  await press(button('Got it', holder))
  expect(seen()).toEqual([{ to: Date.now() }])
})

test('the notification that is about it opens it beside the chat with the keys on it, and nothing does later', async () => {
  setSideView(DEFAULT_SIDE)
  const { client } = engine({ 'bot.away': () => GOOD })
  const shows: unknown[] = []
  const onBoard = (is: unknown) => shows.push(is)
  act(() => app.openAway())
  // The page comes with the press, and the list beside the chat was closed.
  const holder = await draw(pageOf(world(), client, { board: false, onBoard }))
  expect(shows).toEqual([true])
  await again(holder, pageOf(world(), client, { onBoard }))
  expect(part(holder)?.textContent).toContain('7 tasks')
  expect(document.activeElement).toBe(line(holder))
  expect(shows).toEqual([true])
  // They went on with something else meanwhile.
  vi.setSystemTime(NOW + 11_000)
  const other = await draw(pageOf(world(), client, { board: false, onBoard }))
  await again(other, pageOf(world(), client, { onBoard }))
  expect(part(other)).not.toBeNull()
  expect(document.activeElement).toBe(line(holder))
  expect(shows).toEqual([true])
  act(() => app.openAway())
  expect(document.activeElement).toBe(line(other))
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
