import {
  type Account,
  type Backup,
  type BotAnswer,
  type BotAside,
  type BotFamily,
  type BotLeft,
  type Chat,
  type Decision,
  PERMISSION,
  type Project,
  type TaskState,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  actionName,
  agentsAt,
  agentsHint,
  agentsWords,
  answeredWords,
  asideMeanwhile,
  awayLines,
  botLogins,
  botQuestions,
  botRoute,
  botSaid,
  checkWords,
  daySummary,
  familyWord,
  haltedWords,
  headWords,
  lasted,
  ledByBot,
  logDetail,
  loginDetail,
  loginWord,
  lookedAfter,
  lookOf,
  noteName,
  problemHere,
  pullHint,
  pullPlace,
  sideOf,
  stoppedWords,
  taskWord,
  typedNumber,
  waitingLeft,
  whileLookedFirst,
  withoutBot,
} from '../src/renderer/bot/plan.ts'
import { markOf } from '../src/renderer/parts/task-marks.ts'
import { NO_PAUSE, pauseView } from '../src/renderer/shell/pause-plan.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { applyChange, applyDecision, type EngineData, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { listsOf } from '../src/renderer/state/same.ts'
import { stands } from './states.ts'

// What the app shows of Vecdo Bot. The app decides nothing: what it leads, what it may and what it is told are the
// engine's. These tests hold what the window makes of that: that its chat is no task, whose question it is, and what is
// said while it is stopped.

/** 2:02 pm of a day, here. */
const AT = new Date(2026, 11, 19, 14, 2).getTime()

const project = (name: string, computer = false): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: !computer, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer },
})

function task(of: Project, title: string, leadChatId: string | null = null, status: Chat['status'] = 'finished') {
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: of.id, name: title, branch: `vecdo/${title}`, path: `/tmp/${title}` },
    ...{ base: null, copy: false, repositories: [], leadChatId, automationId: null, createdAt: 0, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title, createdAt: 0, lastTurn: null, lastSeq: 5 },
    ...{ readSeq: 5, status, waitingFor: null, updatedAt: 0, context: null, continues: null },
  }
  return { workspace, chat }
}

const board: VecdoBot['board'] = {
  ...{ at: 0, tasks: 0, projects: 0, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
  ...{ logins: [], goals: [] },
  brakes: { agents: { used: 0, of: 6 }, tasks: { used: 0, of: 40 }, wakes: { used: 31, of: null } },
}

/** This computer with the chat of the bot, and a project with a task that it started, one that this split off, and one of the user. */
function world(bot: Partial<VecdoBot> = {}) {
  const [computer, shop] = [project('This computer', true), project('ဆိုင်')]
  const own = task(computer, 'Vecdo Bot')
  const started = task(shop, 'Checkout', own.chat.id, 'running')
  const split = task(shop, 'Checkout · tests', started.chat.id)
  const mine = task(shop, 'ကိုယ်ပိုင်')
  const all = [own, started, split, mine]
  const main: VecdoBot = {
    ...{ on: true, projectId: computer.id, workspaceId: own.workspace.id, chatId: own.chat.id, stopped: null },
    ...{ worksOn: null, problem: null, board },
    ...bot,
  }
  const data: EngineData = {
    ...NO_DATA,
    ...{ projects: [computer, shop], workspaces: all.map(({ workspace }) => workspace) },
    ...{ chats: all.map(({ chat }) => chat), bot: main, loaded: true },
  }
  return { computer, shop, own, started, split, mine, data, main }
}

const question = (chat: Chat, createdAt: number, more: Partial<Decision> = {}): Decision => ({
  ...{ id: crypto.randomUUID(), chatId: chat.id, turnId: 't', accountId: 'a', category: 'question', title: 'Which?' },
  ...{ detail: null, about: null, options: [], multiple: false, status: 'waiting', answer: null, createdAt },
  ...{ answeredAt: null, byVecdo: false, byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  ...more,
})

const account = (label: string, more: Partial<Account> = {}): Account => ({
  ...{ id: crypto.randomUUID(), family: 'claude', label, home: null, kind: 'login', budget: null, spent: 0 },
  ...{ keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null },
  info: { signedIn: true, models: [], limits: [] } as unknown as Account['info'],
  ...more,
})

test('its chat is no task: the lists of the app leave it out, and a way to it opens its own page', () => {
  const { own, started, data, main } = world()
  const without = withoutBot(data)
  expect(without.workspaces.map(({ name }) => name)).toEqual(['Checkout', 'Checkout · tests', 'ကိုယ်ပိုင်'])
  expect(without.chats.some(({ id }) => id === own.chat.id)).toBe(false)
  // Nothing to leave out: the same object, so that nothing is drawn again for it.
  expect(withoutBot(without)).toBe(without)
  expect(withoutBot({ ...data, bot: null }).chats).toHaveLength(4)

  expect(botRoute({ kind: 'task', workspaceId: own.workspace.id }, main)).toEqual({ kind: 'bot' })
  const other = { kind: 'task', workspaceId: started.workspace.id } as const
  expect(botRoute(other, main)).toBe(other)
  expect(botRoute(other, null)).toBe(other)
})

test('it leads what it started and what that split off, not the tasks of the user, and nothing while it is off', () => {
  const { started, split, mine, data, main } = world()
  const led = ledByBot(data)
  expect([...led].toSorted()).toEqual([started.workspace.id, split.workspace.id].toSorted())
  expect(led.has(mine.workspace.id)).toBe(false)
  expect(ledByBot({ ...data, bot: { ...main, on: false } }).size).toBe(0)
  expect(ledByBot({ ...data, bot: null }).size).toBe(0)

  // One that the user handed over, with what it split off, also where another chat is its main chat.
  const of = task(data.projects[1] as Project, 'Of mine', mine.chat.id)
  const all = (one: string) =>
    [...data.workspaces, of.workspace].map((each) => (each.id === one ? { ...each, handedAt: 1 } : each))
  const chats = [...data.chats, of.chat]
  const ledWith = (one: string) => ledByBot({ ...data, workspaces: all(one), chats })
  expect([...ledWith(mine.workspace.id)]).toEqual(expect.arrayContaining([mine.workspace.id, of.workspace.id]))
  expect(ledWith(of.workspace.id).has(of.workspace.id)).toBe(true)
  expect(ledWith(of.workspace.id).has(mine.workspace.id)).toBe(false)

  // Two tasks that name each other as their main chat, as a broken store could say it, do not hang the window.
  const [a, b] = [task(data.projects[1] as Project, 'A'), task(data.projects[1] as Project, 'B')]
  a.workspace.leadChatId = b.chat.id
  b.workspace.leadChatId = a.chat.id
  expect(ledByBot({ ...data, workspaces: [a.workspace, b.workspace], chats: [a.chat, b.chat] }).size).toBe(0)
})

test('it leads all tasks of a project that the user handed over, but not what they keep there', () => {
  const { shop, started, split, mine, computer, data } = world()
  const projects = data.projects.map((each) => (each.id === shop.id ? { ...each, handedAt: 1 } : each))
  const own = task(computer, 'Of this computer')
  const more = { projects, workspaces: [...data.workspaces, own.workspace], chats: [...data.chats, own.chat] }
  const of = (...tasks: { workspace: Workspace }[]) => new Set(tasks.map(({ workspace }) => workspace.id))
  expect(ledByBot({ ...data, ...more })).toEqual(of(started, split, mine))
  const workspaces = more.workspaces.map((each) => (each.id === mine.workspace.id ? { ...each, keptAt: 2 } : each))
  expect(ledByBot({ ...data, ...more, workspaces })).toEqual(of(started, split))
  // The end of one of its tasks is no news either.
  expect(lookedAfter({ ...data, ...more }).has(mine.chat.id)).toBe(true)
  expect(lookedAfter({ ...data, ...more, workspaces }).has(mine.chat.id)).toBe(false)
})

test('that it or a task of it is done is no news, unless the user asked it themselves or leads the task', () => {
  const { data, main, own, started, split, mine } = world()
  const of = (byUser: boolean | undefined, bot: VecdoBot = main) =>
    lookedAfter({
      ...data,
      bot,
      chats: data.chats.map((chat) => (chat.id === own.chat.id ? { ...chat, byUser } : chat)),
    })
  // Vecdo woke it.
  expect(of(false)).toEqual(new Set([own, started, split].map(({ chat }) => chat.id)))
  // The user wrote to it, and went away: they hear of the end of that, and not of the tasks that it started for it.
  expect(of(true)).toEqual(new Set([started, split].map(({ chat }) => chat.id)))
  expect(of(true).has(mine.chat.id)).toBe(false)
  // Off: its tasks are the user's own.
  expect(of(true, { ...main, on: false })).toEqual(new Set())
})

test('on its own settings page the problem says what to tick there, not on which page', () => {
  const { main } = world()
  const problem = 'No Claude account is ticked in Settings › Vecdo Bot.'
  const login = (id: string, more: Partial<Account> = {}) =>
    ({ id, label: id, family: 'claude', kind: 'login', ...more }) as Account
  const all = [login('work'), login('codex', { family: 'codex' }), login('key', { kind: 'key' })]
  const at = { ...main, problem }
  expect(problemHere(at, all, [])).toBe(
    'It works itself only on an account of Claude, and none is ticked. Tick one below.',
  )
  expect(problemHere(at, all, ['codex'])).toContain('Tick one below.')
  expect(problemHere(at, all.slice(1), [])).toContain('Connect one in Settings › Accounts, then tick it below.')
  // Just ticked, and the bot has not said yet that it can work: still nothing that sends the user to this page.
  expect(problemHere(at, all, ['work'])).toBe('No Claude account is ticked.')
  const full = 'It has no account to work on now: work is paused.'
  expect(problemHere({ ...main, problem: full }, all, ['work'])).toBe(full)
  expect(problemHere({ ...at, on: false }, all, [])).toBeNull()
  expect(problemHere(main, all, ['work'])).toBeNull()
})

test('the questions of its tasks come together, the first asked first, without those of the own tasks of the user', () => {
  const { started, split, mine, data } = world()
  const [late, early, own] = [question(started.chat, 30), question(split.chat, 10), question(mine.chat, 1)]
  const led = ledByBot(data)
  expect(botQuestions(led, [late, own, early], data.chats)).toEqual([early, late])
})

const said = (did: BotAnswer['did'], more: Partial<BotAnswer> = {}): BotAnswer => ({
  ...{ did, answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: 0 },
  ...more,
})

test('what the bot looks at first calls nobody: its task works on in the lists, and the question comes when it is the user’s', () => {
  const { started, split, data } = world()
  const asks = (chat: Chat, decision: Decision): Chat => ({
    ...{ ...chat, status: 'waiting' as const },
    waitingFor: { decisionId: decision.id, title: decision.title, category: decision.category },
  })
  const looked = question(started.chat, 10, { bot: said('looks') })
  const mine = question(split.chat, 20, { bot: said('left', { left: 'It is a release.' }) })
  const chats = [asks(started.chat, looked), asks(split.chat, mine)]
  const calm = whileLookedFirst({ chats, waiting: [looked, mine] })
  expect(calm.waiting).toEqual([mine])
  expect(calm.chats[0]).toMatchObject({ status: 'running', waitingFor: null })
  expect(calm.chats[1]).toBe(chats[1])
  // With another question that is the user's, the task waits for that one.
  const both = question(started.chat, 11)
  expect(whileLookedFirst({ chats, waiting: [looked, both] }).chats[0]).toMatchObject({
    ...{ status: 'waiting', waitingFor: { decisionId: both.id } },
  })
  // The same of one that the Decider thinks about.
  const thinks = question(started.chat, 12, { deciding: true })
  const decides = whileLookedFirst({ chats, waiting: [thinks, mine] })
  expect([decides.waiting, decides.chats[0]?.status]).toEqual([[mine], 'running'])
  expect(whileLookedFirst({ chats, waiting: [thinks, both] }).chats[0]?.waitingFor?.decisionId).toBe(both.id)
  // Nothing that it looks at: the same object, so that nothing is drawn again.
  const usual = { chats, waiting: [mine] }
  expect(whileLookedFirst(usual)).toBe(usual)

  const led = ledByBot(data)
  expect(botQuestions(led, [looked, mine], data.chats)).toEqual([mine])
})

test('the card says who looks first, and what the bot prepared with why it is the user’s', () => {
  const { started } = world()
  const of = (bot: BotAnswer | null, more: Partial<Decision> = {}) =>
    botSaid(question(started.chat, 1, { bot, ...more }))
  expect(of(null)).toBeNull()
  const looks = { title: 'Vecdo Bot looks at this first. You can answer it too.', rows: [] }
  expect(of(said('looks'))).toEqual({ ...looks, byBot: true })
  // What the bot left goes to the Decider next, where it is on, and is the user's only after that.
  const next = { ...looks, title: 'The Decider looks at this first. You can answer it too.', byBot: false }
  expect([null, said('left', { left: 'It is a release.' })].map((bot) => of(bot, { deciding: true }))).toEqual([
    next,
    next,
  ])
  const deploy = said('prepared', {
    ...{ answer: PERMISSION.once, why: 'All checks are green.', left: 'It puts something live.' },
    ...{ changes: 'Version 1.4 goes live.', back: 'Deploy 1.3 again.', check: { says: 'yes', why: 'As asked.' } },
  })
  expect(of(deploy)).toEqual({
    ...{ title: 'Prepared by Vecdo Bot · needs you', byBot: true },
    rows: [
      { name: 'What', text: 'Version 1.4 goes live.' },
      { name: 'Undo', text: 'Deploy 1.3 again.' },
      { name: 'It would', text: 'allow it once · All checks are green.' },
      { name: 'Checked', text: 'Independent check: agreed. As asked.' },
      { name: 'Why you', text: 'It puts something live.' },
    ],
  })
  // Nothing that it did not say is made up, and a check that did not agree is the reason, said once.
  const left = said('left', { left: 'The independent check said no.', check: { says: 'no', why: 'Not asked for.' } })
  expect(of(left)).toEqual({
    ...{ title: 'Vecdo Bot leaves this to you', byBot: true },
    rows: [{ name: 'Why you', text: 'The independent check said no.' }],
  })
  // What it only suggests stands in the card already, and an answered one says it in the chat.
  expect(of(left, { suggestion: { answer: 'Yes', why: 'So said the list.', at: 0 } })).toBeNull()
  expect(of(said('answered'), { status: 'answered' })).toBeNull()
})

test('its answers have words for people, with why, the check, and the backup as long as it can be put back', () => {
  expect([PERMISSION.once, PERMISSION.no, 'Round to 10'].map(answeredWords)).toEqual([
    ...['Allowed once', 'Not allowed', 'Round to 10'],
  ])
  expect(checkWords(null)).toBeNull()
  expect(checkWords({ says: 'unsure', why: '' })).toBe('Independent check: was not sure')
  const halted = { at: AT, why: 'it allowed 15 things within 10 minutes.' }
  expect(haltedWords(halted, false, AT + 24 * 60 * 60_000).strong).toBe(
    'Vecdo Bot answers nothing for you any more · Dec 19, 2:02 pm',
  )
  expect(haltedWords(halted, false, AT)).toEqual({
    strong: 'Vecdo Bot answers nothing for you any more · 2:02 pm',
    rest: 'It allowed 15 things within 10 minutes. That may mean that something is wrong, so what its tasks ask comes to you.',
  })

  const { started } = world()
  const now = new Date(2026, 11, 22, 12).getTime()
  const id = crypto.randomUUID()
  const deleted = question(started.chat, 1, {
    ...{ category: 'data', status: 'answered', answer: PERMISSION.once, byBot: true },
    bot: said('answered', { why: 'Old builds.', check: { says: 'yes', why: '' }, backup: id }),
  })
  const kept = { id, status: 'kept', expiresAt: new Date(2026, 11, 29, 12).getTime() } as Backup
  expect(logDetail(deleted, kept, now)).toBe('Old builds. · backup proven, until Dec 29 · Independent check: agreed')
  expect(logDetail(deleted, { ...kept, status: 'undone' }, now)).toContain('put back')
  expect(logDetail(deleted, kept, kept.expiresAt + 1)).toContain('no longer kept')
  const left = question(started.chat, 1, { bot: said('left', { left: 'It is a release.' }) })
  expect(logDetail(left, null, now)).toBe('It is a release. · waits for you')
  expect(logDetail({ ...left, status: 'answered' }, null, now)).toBe('It is a release. · you answered it')
  expect(logDetail({ ...left, status: 'dropped' }, null, now)).toBe('It is a release.')
  expect(logDetail(null, null, now)).toBeNull()
  expect(logDetail({ ...left, bot: null }, null, now)).toBeNull()
})

test('the window keeps what the bot answered, and forgets nothing of the terminal for it', () => {
  const { started, data } = world()
  const asked = question(started.chat, 1, { bot: said('looks') })
  const waits = applyDecision(data, asked)
  expect([waits.waiting, waits.byBot]).toEqual([[asked], []])
  const answered: Decision = { ...asked, status: 'answered', answer: 'Yes', byBot: true, bot: said('answered') }
  const done = applyDecision(waits, answered)
  expect([done.waiting, done.byBot, done.fromTerminal]).toEqual([[], [answered], []])
  const own = applyDecision(waits, { ...asked, status: 'answered', answer: 'Yes' })
  expect(own.byBot).toEqual([])
})

test('its row says first what the user has to do, then why it cannot work, then that it works', () => {
  const { main } = world()
  const stopped = { at: AT, by: 'user', tasks: 2, kept: 0, events: 0 } as const
  expect(lookOf({ ...main, on: false, problem: 'x' }, 3, true)).toBe('off')
  expect(lookOf({ ...main, stopped }, 3, true)).toBe('stopped')
  expect(lookOf({ ...main, problem: 'x' }, 1, true)).toBe('asking')
  expect(lookOf({ ...main, problem: 'x' }, 0, true)).toBe('problem')
  expect(lookOf(main, 0, true)).toBe('working')
  expect(lookOf(main, 0, false)).toBe('quiet')
})

test('the row counts the questions and agents of its tasks, and tells of what it wrote once the user looks away', () => {
  const { own, started, mine, data, main, computer, shop } = world()
  expect(sideOf({ ...data, bot: null }, false)).toBeNull()
  expect(sideOf(data, false)).toMatchObject({ look: 'working', asks: 0, words: '1 agent of its tasks works' })

  // One that only has a server left, or whose question the bot itself looks at, has no agent that works.
  for (const state of [stands('watches', { waitsFor: 'command' }), stands('works', { waitsFor: 'bot' })]) {
    const left = data.chats.map((chat) => (chat.id === started.chat.id ? { ...chat, state } : chat))
    expect(sideOf({ ...data, chats: left }, false)).toMatchObject({ look: 'quiet', words: 'Nothing to do now' })
  }

  const asked = { ...data, waiting: [question(started.chat, 1), question(mine.chat, 2)] }
  expect(sideOf(asked, false)).toMatchObject({
    look: 'asking',
    asks: 1,
    words: '1 question of its tasks waits for you',
  })

  const chats = data.chats.map((chat) => (chat.id === own.chat.id ? { ...chat, lastSeq: 9 } : chat))
  expect(sideOf({ ...data, chats }, false)?.unread).toBe(true)
  expect(sideOf({ ...data, chats }, true)?.unread).toBe(false)
  // While it still writes, there is nothing to read yet.
  const works = chats.map((chat) => (chat.id === own.chat.id ? { ...chat, status: 'running' as const } : chat))
  expect(sideOf({ ...data, chats: works }, false)).toMatchObject({
    unread: false,
    words: 'It works · 1 agent of its tasks works',
  })

  // None works yet, and it is not over either: they go on one after the other.
  const lined = { since: AT, before: 0, waitsFor: 'turn' as const }
  const soon = data.chats.map((chat) =>
    chat.id === started.chat.id ? { ...chat, status: 'interrupted' as const, lined } : chat,
  )
  expect(sideOf({ ...data, chats: soon }, false)).toMatchObject({ look: 'quiet', words: '1 task goes on soon' })

  // What is set aside in a task that goes on meanwhile. One that has ended and only waits for their yes is in the Decision
  // Box itself, so it does not count twice.
  const step = ({ workspace }: Task) => ({ workspaceId: workspace.id }) as BotAside
  const listed = { ...main, board: { ...board, aside: [step(started), step(mine), step(mine)] } }
  expect(asideMeanwhile(listed, [])).toBe(3)
  expect(asideMeanwhile(listed, [{ task: mine, need: 'Publish the page', updatedAt: AT }])).toBe(1)
  expect(asideMeanwhile(null, [])).toBe(0)

  // With full permission what tasks asked is only told, and the row says nothing of it. Else it says how many there are.
  const asks = { workspaceId: 'w', name: 'Checkout', project: 'Shop', asks: [], at: AT }
  const left: BotLeft[] = [
    { ...asks, chatId: 'a', told: true },
    { ...asks, chatId: 'b' },
  ]
  expect(waitingLeft(left).map(({ chatId }) => chatId)).toEqual(['b'])
  const none = { ...data, chats: [own.chat] }
  expect(sideOf(none, false, waitingLeft(left.slice(0, 1)).length)?.words).toBe('Nothing to do now')
  expect(sideOf(none, false, waitingLeft(left).length)).toMatchObject({ aside: 1, words: '1 set aside for you' })

  // This computer is hidden while only the bot has its chat there, and shows as soon as the user has one.
  expect(sideOf(data, false)?.hides).toBe(computer.id)
  const chatOfUser = task(computer, 'Free the disk')
  expect(sideOf({ ...data, workspaces: [...data.workspaces, chatOfUser.workspace] }, false)?.hides).toBeNull()
  // Never turned on: nothing of it is there to hide.
  const never = { on: false, projectId: null, workspaceId: null, chatId: null }
  expect(sideOf(world(never).data, false)).toMatchObject({ look: 'off', hides: null, led: [] })
  expect(shop.computer).toBe(false)
})

test('the sidebar is not drawn again for a step of the bot that changes nothing in its row', () => {
  const { data } = world()
  const tasks = data.workspaces.flatMap((workspace) => {
    const chat = data.chats.find(({ workspaceId }) => workspaceId === workspace.id)
    return chat ? [{ workspace, chat }] : []
  })
  const first = listsOf(undefined, data, tasks, sideOf(data, false))
  const moved = applyChange(data, { kind: 'bot', bot: { ...(data.bot as VecdoBot), board: { ...board, at: 7 } } })
  expect(moved.bot?.board.at).toBe(7)
  expect(listsOf(first, moved, tasks, sideOf(moved, false)).sidebar).toBe(first.sidebar)
  const off = applyChange(data, { kind: 'bot', bot: { ...(data.bot as VecdoBot), on: false } })
  expect(listsOf(first, off, tasks, sideOf(off, false)).sidebar.bot?.look).toBe('off')
})

test('how many agents have a place is told by how their tasks stand, with those that begin in a moment', () => {
  const chat = (id: string, more: Partial<Chat>) =>
    ({ id, workspaceId: id, updatedAt: 0, lastTurn: null, ...more }) as Chat
  const chats = [
    chat('a', { status: 'running', state: stands('works') }),
    chat('b', { status: 'running', state: stands('watches', { waitsFor: 'command' }) }),
    chat('c', { status: 'waiting', state: stands('needs', { waitsFor: 'answer' }) }),
    // It has ended, and the board of the bot comes a moment later.
    chat('d', { status: 'finished', state: stands('done') }),
    // The user started it themselves, so it has no place among these.
    chat('e', { status: 'running', state: stands('works') }),
  ]
  const at = (used: number, chatIds: string[] | undefined, of: number | null = 4) => {
    const agents = { used, of, ...(chatIds ? { chatIds } : {}) }
    const counts = agentsAt(agents, chats)
    return {
      counts: counts?.map(({ is, of }) => `${is} ${of}`),
      words: agentsWords(counts, agents),
      hint: agentsHint(counts, agents),
    }
  }
  expect(at(4, ['a', 'b', 'c', 'd'])).toMatchObject({
    counts: ['works 1', 'watches 1', 'needs 1'],
    words: '1 works and 2 only wait',
    hint: 'Now 1 works and 2 only wait. One that only waits, like for you, does not count, unless its tests or its build run. You allow 4 at once, so nothing new begins before one ends or only waits.',
  })
  // One that was started a moment ago has no chat yet.
  expect(at(2, ['a'])).toMatchObject({ counts: ['works 1', 'next 1'], words: '1 works and 1 only waits' })
  expect(at(0, [])).toMatchObject({ counts: [], words: 'none' })
  expect(at(1, ['a'], null).hint).toContain('Now 1 works. ')
  expect(at(1, ['a'], null).hint).toContain('Nothing limits how many they are.')
  // An older engine says only how many.
  expect(at(3, undefined)).toMatchObject({ counts: undefined, words: '3' })
})

test('while it is stopped, the banner says by whom, when, and what is held', () => {
  const by = (more: object, now = AT) => {
    const stopped = { at: AT, by: 'user', tasks: 5, kept: 2, events: 3, ...more }
    return stoppedWords(stopped as NonNullable<VecdoBot['stopped']>, true, now)
  }
  expect(by({}, AT + 24 * 60 * 60_000).strong).toBe('Vecdo Bot stopped by you · Dec 19, 2:02 pm')
  expect(by({})).toEqual({
    strong: 'Vecdo Bot stopped by you · 2:02 pm',
    rest: '5 tasks paused at a safe point · 2 questions kept · 3 events kept for it',
    action: 'Resume the bot and its tasks',
  })
  expect(by({ tasks: 0, kept: 0, events: 0 })).toMatchObject({
    rest: 'No task of it worked · what happens is still kept for it',
    action: 'Resume the bot',
  })
})

test('what the stop of the bot holds is not told or resumed with "Resume all"', () => {
  const { started, mine, data } = world()
  const paused = [started, mine].map(({ workspace, chat }) => ({
    workspace,
    chat: { ...chat, status: 'paused' as const },
  }))
  const led = ledByBot(data)
  expect(pauseView(paused, NO_PAUSE, led).paused.map(({ chat }) => chat.id)).toEqual([mine.chat.id])
  expect(pauseView(paused, NO_PAUSE).paused).toHaveLength(2)
})

test('a task whose turn ended is told on the board by what is still open in it, as in its lists', () => {
  const ended = (is: 'done' | 'watches' | 'needs' | 'problem') =>
    taskWord({ status: 'finished', state: { is, what: null, detail: null, at: AT } })
  expect([ended('done'), ended('watches'), ended('needs'), ended('problem')]).toEqual([
    { is: 'done', text: 'Done' },
    { is: 'watches', text: 'Watching' },
    { is: 'needs', text: 'Needs you now' },
    { is: 'problem', text: 'Stopped by a problem' },
  ])
  // What an answer that ended asks holds no agent up, so it has the other mark for that, as in every list.
  const asks = { is: 'needs' as const, what: null, detail: null, at: AT, asks: { count: 1, at: AT } }
  expect(taskWord({ status: 'finished', state: asks })).toEqual({ is: 'asks', text: 'Needs you' })
  // What only the bot is asked holds its agent up, so nothing may look as if it worked meanwhile.
  expect(taskWord({ status: 'finished', state: asks, asksBot: true })).toEqual({
    ...{ is: 'looks', text: 'Vecdo Bot looks at what it asks' },
  })
  // And so of one that the Decider thinks about, which says that it is that one.
  const thinks = stands('works', { waitsFor: 'decider', what: 'The Decider looks at what it asks' })
  expect(taskWord({ status: 'waiting', state: thinks })).toEqual({ is: 'looks', text: thinks.what })
  // The mark is the one that the same task has in every other list, also of one that only waits for a yes to a step.
  const states: TaskState[] = [
    ...(['new', 'works', 'needs', 'watches', 'problem', 'paused', 'stopped', 'done'] as const).map((is) => stands(is)),
    ...(['answer', 'you', 'step'] as const).map((waitsFor) => stands('needs', { waitsFor })),
    stands('needs', { waitsFor: 'answer', asks: { count: 2, at: AT } }),
  ]
  const { chat } = task(project('Shop'), 'Checkout')
  for (const status of ['finished', 'running', 'waiting'] as const) {
    const here = states.map((state) => taskWord({ status, state }).is)
    expect(here).toEqual(states.map((state) => markOf({ ...chat, status, state })))
  }
  const step = { status: 'finished' as const, state: stands('needs', { waitsFor: 'step' }) }
  expect(taskWord(step)).toEqual({ is: 'asks', text: 'Needs you' })
  // So its main chat does not look as if an agent waited either.
  const over = { status: 'finished' as const, state: stands('done') }
  const family = { main: over, tasks: [over, step], done: 1, of: 2 } as unknown as BotFamily
  // Every list shows the main chat itself by its own mark, so this one says whose it is.
  expect(familyWord(family)).toEqual({ is: 'asks', says: 'One of its tasks: needs you', text: '1 / 2 done' })
  expect(familyWord({ ...family, main: step } as unknown as BotFamily).says).toBe('Needs you')
  // An older engine says only how its turn is.
  expect(taskWord({ status: 'finished' }).text).toBe('Done')
  expect(taskWord({ status: 'interrupted' })).toEqual({ is: 'problem', text: 'Cut off' })
})

test('a task of a main chat that goes on soon says so, whatever its last turn became', () => {
  const lined = { since: AT, before: 0, waitsFor: 'turn' as const }
  expect(taskWord({ status: 'interrupted', lined })).toEqual({ is: 'next', text: 'Goes on soon' })
})

test('a pull request says in words only when it goes in, and never one that cannot', () => {
  const line = { place: 1, after: null, shares: [{ number: 9, files: 2 }] }
  expect(pullPlace({ state: 'green', line })).toBe('next')
  expect(pullPlace({ state: 'green', line: { ...line, place: 2 } })).toBeNull()
  expect(pullPlace({ state: 'green', line: { ...line, place: null, after: 7 } })).toBe('after #7')
  // How it stands says its mark, and by it none of these goes in next.
  expect(pullPlace({ state: 'green' })).toBeNull()
  expect(pullPlace({ state: 'green', conflicts: true, line })).toBeNull()
  expect(pullPlace({ state: 'green', draft: true, line })).toBeNull()
  for (const state of ['red', 'running', 'none', 'merged', 'closed'] as const)
    expect(pullPlace({ state, line })).toBeNull()
  expect(pullHint({ project: 'Shop', title: 'Pay by card', base: 'main', line })).toBe(
    'Shop · Pay by card\nThe best one to go into main next. This is advice: Vecdo merges nothing because of it.\nChanges some of the same files as #9 (2).',
  )
})

test('a login says what is left, and that what is left is kept for the user, in words to the user', () => {
  expect(loginWord({ left: 63.4, closed: null }, 20)).toEqual({ text: '63% left', closed: false, why: null })
  expect(loginWord({ left: 12, closed: 'the owner keeps it' }, 20)).toEqual({
    text: '12% left',
    closed: true,
    why: 'What is left is kept for you, so nothing new starts on it',
  })
  expect(loginWord({ left: null, closed: 'Paused' }, 20)).toEqual({
    text: 'not known yet',
    closed: true,
    why: 'Paused',
  })
})

test('only logins can be ticked for it, never an API key, and one that is signed out stays to be taken off', () => {
  const key = account('Key', { kind: 'key' })
  const [codex, saya, other] = [account('Codex', { family: 'codex' }), account('Saya'), account('Out', { info: null })]
  expect(botLogins([key, codex, saya, other], []).map(({ label }) => label)).toEqual(['Saya', 'Codex'])
  expect(botLogins([key, codex, saya, other], [other.id, key.id]).map(({ label }) => label)).toEqual([
    'Saya',
    'Out',
    'Codex',
  ])
  const { main } = world()
  expect(loginDetail(other, main, 20)).toBe('signed out')
  expect(loginDetail(saya, main, 20)).toBe('not known yet')
  const on = { ...main, worksOn: { accountId: saya.id, model: 'opus' } }
  expect(headWords(on, [saya])).toMatch(/^Saya · .+ · 31 wake-ups today$/)
  expect(headWords({ ...on, on: false }, [saya])).toBe('Off')
})

test('the card after a sleep says how long nothing ran, what reset and what happened meanwhile', () => {
  const day = (hour: number, minute: number) => new Date(2026, 11, 19, hour, minute).getTime()
  expect([lasted(20_000), lasted(40 * 60_000), lasted(60 * 60_000), lasted(388 * 60_000)]).toEqual([
    '1 min',
    '40 min',
    '1 h',
    '6 h 28 min',
  ])
  const away = { from: day(1, 12), to: day(7, 40), why: 'slept' as const, limits: ['Saya'], wentOn: 2 }
  const card = awayLines({ tasks: [], away })
  expect(card.title).toBe('While the computer slept · 1:12 am – 7:40 am')
  expect(card.lines).toEqual(['Nothing ran for 6 h 28 min. 2 tasks went on since.', '1 limit reset in that time: Saya'])
})

test('its log has a name for every kind, also for one of a newer engine, and its settings take whole numbers', () => {
  expect(['start', 'allow', 'script', 'left', 'something-new'].map(actionName)).toEqual([
    ...['Started', 'Allowed once', 'Allowed once', 'Left to you', 'Did'],
  ])
  const kinds = ['wake', 'wake', 'start', 'suggest', 'tell'].map((kind) => ({ kind }))
  expect(daySummary(kinds)).toBe('2 wake-ups · 1 task started · 1 answer suggested')
  const answers = ['answer', 'allow', 'script', 'deny', 'prepared', 'left', 'wake'].map((kind) => ({ kind }))
  expect(daySummary(answers)).toBe('4 answers · 2 left to you · 1 wake-up')
  expect([noteName('memory'), noteName('todo'), noteName('plans/shop.md')]).toEqual([
    'Memory',
    'Todo list',
    'Plan: shop',
  ])
  expect([typedNumber(' 12 ', 1, 20), typedNumber('99', 1, 20), typedNumber('0', 1, 20)]).toEqual([12, 20, 1])
  expect([
    typedNumber('', 1, 20),
    typedNumber('-3', 1, 20),
    typedNumber('1.5', 1, 20),
    typedNumber('ten', 1, 20),
  ]).toEqual([...[null, null, null, null]])
})
