import {
  type Account,
  type Automation,
  type Chat,
  type Decision,
  type FollowUp,
  PERMISSION,
  type TaskState,
  type Turn,
  type VecdoBot,
} from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  answerOf,
  badgeOf,
  botNotes,
  budgetNotes,
  changesOf,
  DEFAULT_PREFS,
  decidedNote,
  type NotePrefs,
  placeOf,
  type Seen,
  together,
  waitingFor,
} from '../src/renderer/notify/plan.ts'
import { asking, stands } from './states.ts'

const [work, personal] = [crypto.randomUUID(), crypto.randomUUID()]

const turn = (fields: Partial<Turn> = {}): Turn => ({
  ...{ id: 'turn-1', chatId: 'chat-1', accountId: work, model: 'opus', effort: null, text: 'Fix the login' },
  ...{ about: null, status: 'running', createdAt: 0, endedAt: null, head: null, result: null, failure: null },
  byDecider: false,
  ...fields,
})

const chat = (fields: Partial<Chat> = {}): Chat => ({
  ...{ id: 'chat-1', workspaceId: 'workspace-1', title: 'Login page', createdAt: 0, lastTurn: turn(), lastSeq: 1 },
  ...{ status: 'running', waitingFor: null, updatedAt: 0, context: null, continues: null },
  ...fields,
})

const decision = (fields: Partial<Decision> = {}): Decision => ({
  ...{ id: 'decision-1', chatId: 'chat-1', turnId: 'turn-1', accountId: work, category: 'question' },
  ...{ title: 'Which colour for the button?', detail: null, about: null, multiple: false, status: 'waiting' },
  answer: null,
  ...{
    createdAt: 0,
    answeredAt: null,
    byVecdo: false,
    byDecider: false,
    deciding: false,
    trash: null,
    also: [],
    consequence: null,
  },
  options: [
    { label: 'Teal (Recommended)', description: null },
    { label: 'Red', description: null },
  ],
  ...fields,
})

const account = (fields: Partial<Account> = {}): Account => ({
  ...{ id: work, family: 'claude', label: 'Work', home: null, kind: 'login', budget: null, spent: 0 },
  ...{ keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null, info: null },
  ...fields,
})

const seen = (fields: Partial<Seen> = {}): Seen => ({
  ...{ waiting: [], chats: [chat()], accounts: [account()], automations: [], followUps: [] },
  ...fields,
})
const prefs = (fields: Partial<NotePrefs> = {}): NotePrefs => ({ ...DEFAULT_PREFS, ...fields })

test('a decision that comes says what it is about, with its answers as buttons where that is safe', () => {
  const asked = changesOf(seen(), seen({ waiting: [decision()] }), prefs())
  expect(asked).toEqual({
    show: [
      {
        id: 'decision:chat-1:decision-1',
        title: 'Login page asks you',
        body: 'Which colour for the button?',
        ...{ sound: true, actions: ['Teal (Recommended)', 'Red'], reply: true, group: 'chat-1' },
      },
    ],
    close: [],
  })
  const push = decision({ category: 'push', title: 'Merge the pull request?', detail: 'gh pr merge 2', options: [] })
  expect(changesOf(seen(), seen({ waiting: [push] }), prefs()).show[0]).toMatchObject({
    title: 'Login page needs a decision',
    body: 'Merge the pull request? gh pr merge 2',
    actions: ['Allow', "Don't allow"],
    reply: true,
  })
  // Deleting, passwords and money are only answered in the window.
  for (const category of ['data', 'history', 'secret', 'spend'] as const) {
    const shown = changesOf(seen(), seen({ waiting: [decision({ category })] }), prefs()).show[0]
    expect(shown).toMatchObject({ actions: [], reply: false })
  }
  expect(changesOf(seen(), seen({ waiting: [decision({ multiple: true })] }), prefs()).show[0]?.actions).toEqual([])
  expect(changesOf(seen(), seen({ waiting: [decision()] }), prefs({ answers: false })).show[0]).toMatchObject({
    actions: [],
    reply: false,
  })
  const off = prefs({ kinds: { ...DEFAULT_PREFS.kinds, needs: false }, sound: false })
  expect(changesOf(seen(), seen({ waiting: [decision()] }), off).show).toEqual([])
})

test('a decision that no longer waits takes its notification away', () => {
  const two = [decision(), decision({ id: 'decision-2' })]
  expect(changesOf(seen({ waiting: two }), seen({ waiting: [two[0] as Decision] }), prefs()).close).toEqual([
    'decision:chat-1:decision-2',
  ])
  expect(changesOf(seen({ waiting: two }), seen(), prefs()).close).toEqual([
    'decision:chat-1:decision-1',
    'decision:chat-1:decision-2',
    'waiting',
  ])
})

test('a task that is done or stops says so, but not one that the user stopped', () => {
  const running = seen({ chats: [chat()] })
  const finished = chat({
    status: 'finished',
    lastTurn: turn({ status: 'finished', result: '\nAdded the page.\nMore' }),
  })
  expect(changesOf(running, seen({ chats: [finished] }), prefs()).show).toEqual([
    {
      id: 'done:chat-1:turn-1',
      title: 'Login page is done',
      body: 'Added the page.',
      ...{ sound: false, actions: [], reply: false, group: 'chat-1' },
    },
  ])
  const limit = { reason: 'limit' as const, message: 'Every Claude account has reached its limit. It resets at 15:40.' }
  const failed = chat({ status: 'failed', lastTurn: turn({ status: 'failed', failure: limit }) })
  expect(changesOf(running, seen({ chats: [failed] }), prefs()).show[0]).toMatchObject({
    title: 'Login page stopped',
    body: limit.message,
  })
  expect(changesOf(running, seen({ chats: [chat({ status: 'stopped' })] }), prefs()).show).toEqual([])
  // Nor one in which they ended the work themselves, or let it rest. But one that answered them there meanwhile does.
  const ended = { ...finished, enough: { at: 5, left: [] }, state: stands('done') }
  expect(changesOf(running, seen({ chats: [ended] }), prefs()).show).toEqual([])
  // "Stop and leave it as it is", where its checks went on failing: they were there and said so.
  const checks = { reason: 'checks' as const, message: 'These checks fail: lint' }
  const broken = chat({ status: 'failed', lastTurn: turn({ status: 'failed', failure: checks }) })
  expect(changesOf(running, seen({ chats: [broken] }), prefs()).show).toHaveLength(1)
  const left = { ...broken, enough: { at: 5, left: [], now: true as const }, state: stands('paused') }
  expect(changesOf(running, seen({ chats: [left] }), prefs()).show).toEqual([])
  // What they ask there after that is answered as anywhere, and so is said when it could not be.
  const asked = (more: Partial<Chat>) => changesOf(running, seen({ chats: [chat(more)] }), prefs()).show
  const later = turn({ status: 'finished', result: 'Three files.', createdAt: 6 })
  const since = { enough: { at: 5, left: [] }, state: stands('done') }
  expect(asked({ status: 'finished', lastTurn: later, ...since })).toMatchObject([
    { title: 'Login page has answered', body: 'Three files.' },
  ])
  const unanswered = { status: 'failed' as const, lastTurn: { ...later, status: 'failed' as const, failure: limit } }
  expect(asked({ ...unanswered, ...since })).toMatchObject([{ body: limit.message }])
  const rests = chat({ status: 'paused', lastTurn: turn({ status: 'paused', result: 'Three files.' }) })
  expect(changesOf(running, seen({ chats: [rests] }), prefs()).show).toEqual([])
  const answered = changesOf(running, seen({ chats: [{ ...rests, answered: true, state: stands('paused') }] }), prefs())
  expect(answered.show).toMatchObject([{ title: 'Login page has answered', body: 'Three files.', sound: false }])
  // Another turn of the chat is not this one finishing.
  const next = chat({ status: 'finished', lastTurn: turn({ id: 'turn-2', status: 'finished' }) })
  expect(changesOf(running, seen({ chats: [next] }), prefs()).show).toEqual([])
})

/** The task after its turn, as the engine says that it stands. */
const over = (state: TaskState, more: Partial<Chat> = {}) =>
  chat({
    status: 'finished',
    lastTurn: turn({ status: 'finished', endedAt: 5, result: 'It is built.' }),
    state,
    ...more,
  })
/** The titles of what is shown for a change from the one to the other. */
const told = (before: Partial<Seen>, after: Partial<Seen>, wants = prefs()) =>
  changesOf(seen(before), seen(after), wants).show.map(({ title }) => title)

test('of a turn that ended the user hears once, by what is open in its task then', () => {
  const asks = { chats: [over(asking('Which green?', 5, 3))] }
  expect(changesOf(seen(), seen(asks), prefs()).show).toEqual([
    {
      ...{ id: 'asks:chat-1:5', title: 'Login page needs you', body: 'Which green? (and 2 more)' },
      ...{ sound: true, actions: [], reply: false, group: 'chat-1' },
    },
  ])
  const quiet = prefs({ kinds: { ...DEFAULT_PREFS.kinds, needs: false } })
  expect(told({}, asks, quiet)).toEqual([])
  const step = over(stands('needs', { waitsFor: 'step', detail: 'Publish the page', at: 7 }))
  expect(changesOf(seen(), seen({ chats: [step] }), prefs()).show[0]).toMatchObject({
    ...{ id: 'asks:chat-1:7', title: 'Login page needs you', body: 'Publish the page' },
  })

  // Its pull request is still open: its agent has answered, and the task is not done.
  const pull = over(stands('watches', { waitsFor: 'pull', what: '#12 is not merged yet' }))
  expect(told({}, { chats: [pull] })).toEqual(['Login page has answered'])
  expect(told({}, { chats: [over(stands('problem', { what: 'Checks failed on #12' }))] })).toEqual([
    'Login page has answered',
  ])
  expect(told({}, { chats: [over(stands('done'))] })).toEqual(['Login page is done'])

  // It is not known yet: GitHub is asked first, or Vecdo Bot looks at the question before them. Then it is told, once.
  for (const waitsFor of ['github', 'bot', 'decider', 'main'] as const) {
    const looks = { chats: [over(stands('watches', { waitsFor }))] }
    expect(told({}, looks)).toEqual([])
    expect(told(looks, looks)).toEqual([])
    expect(told(looks, asks)).toEqual(['Login page needs you'])
    expect(told(looks, { chats: [over(stands('done'))] })).toEqual(['Login page is done'])
  }

  // One that waits for its limit has not stopped, and one that nothing goes on with needs them.
  const limit = turn({ status: 'failed', failure: { reason: 'limit', message: 'It is used up.' } as Turn['failure'] })
  const at = (state: TaskState) => ({ chats: [chat({ status: 'failed', lastTurn: limit, state })] })
  expect(told({}, at(stands('watches', { waitsFor: 'limit' })))).toEqual(['Login page waits for its limit to reset'])
  expect(told({}, at(stands('needs', { waitsFor: 'you' })))).toEqual(['Login page needs you'])
  expect(told({}, at(stands('problem')))).toEqual(['Login page stopped'])
})

test('a task that asks says when it goes on without the user, so that they know whether they have to hurry', () => {
  const now = new Date(2026, 11, 31, 15, 30).getTime()
  const goesOn = { at: now + 15 * 60_000, turnId: 'turn-1', asks: [1] }
  const asks = (more: object, text = 'Which green?', count = 1) =>
    changesOf(seen(), seen({ chats: [over({ ...asking(text, 5, count), ...more })] }), prefs(), now).show[0]
  expect(asks({ goesOn: { ...goesOn, asks: [1, 2, 3] } }, 'Which green?', 3)).toMatchObject({
    ...{ id: 'asks:chat-1:5', title: 'Login page asks you', sound: true },
    body: 'Which green? (and 2 more) Goes on by itself at 3:45 pm.',
  })
  // Where something of it waits for them, they are needed, and what goes on meanwhile stands behind it.
  expect(asks({ goesOn }, 'Release it?', 3)).toMatchObject({
    title: 'Login page needs you',
    body: 'Release it? (and 2 more) 1 of 3 goes on at 3:45 pm, the rest waits for you.',
  })
  // A long question leaves room for it, because that is what they look for.
  const { body = '' } = asks({ goesOn }, 'ခလုတ်အရောင် ဘာထားမလဲ '.repeat(20)) ?? {}
  expect(body).toMatch(/… Goes on by itself at 3:45 pm\.$/)
  expect(body.length).toBeLessThanOrEqual(180)
  const { body: part = '' } = asks({ goesOn }, 'ခလုတ်အရောင် ဘာထားမလဲ '.repeat(20), 2) ?? {}
  expect(part).toMatch(/… 1 of 2 goes on at 3:45 pm, the rest waits for you\.$/)
  expect(part.length).toBeLessThanOrEqual(180)
  // Its time is over by then, like after a night without the app: then it is as any question.
  expect(asks({ goesOn: { ...goesOn, at: now } })).toMatchObject({
    title: 'Login page needs you',
    body: 'Which green?',
  })

  // That it does not go on by itself any more, or later, is no news.
  const later = { chats: [over({ ...asking('Which green?', 5), goesOn: { ...goesOn, at: goesOn.at + 60_000 } })] }
  const first = { chats: [over({ ...asking('Which green?', 5), goesOn })] }
  expect(changesOf(seen(first), seen(later), prefs(), now)).toEqual({ show: [], close: [] })
  expect(changesOf(seen(first), seen({ chats: [over(asking('Which green?', 5))] }), prefs(), now).show).toEqual([])
})

test('that tasks stand otherwise later calls nobody: not after an update, nor when a question is settled', () => {
  // As it was on 2026-12-30: 35 tasks from before that ask something, which an older app had under "Done".
  const names = Array.from({ length: 35 }, (_, at) => `chat-${at}`)
  const before = names.map((id) => chat({ id, title: id, status: 'finished', lastTurn: turn({ status: 'finished' }) }))
  const after = before.map((one) => ({ ...one, state: asking('Merge it?', 5) }))
  expect(changesOf(seen({ chats: before }), seen({ chats: after }), prefs())).toEqual({ show: [], close: [] })

  // Its pull request was merged, so the question is gone: its notification goes from the screen, and none comes for it.
  const [asks, done] = [seen({ chats: [over(asking('Merge #12?', 5))] }), seen({ chats: [over(stands('done'))] })]
  expect(changesOf(asks, done, prefs())).toEqual({ show: [], close: ['asks:chat-1:5'] })
  const watched = seen({ chats: [over(stands('watches', { waitsFor: 'pull' }))] })
  expect(changesOf(watched, done, prefs())).toEqual({ show: [], close: [] })
  expect(changesOf(watched, seen({ chats: [over(stands('problem'))] }), prefs())).toEqual({ show: [], close: [] })
})

test('while everything is handed over what tasks ask is only counted: nothing calls the user', () => {
  const unasked = { chats: new Set(['chat-1']), projects: new Set<string>() }
  const asks = { chats: [over(asking('Which green?', 5))], unasked }
  expect(changesOf(seen({ unasked }), seen(asks), prefs())).toEqual({ show: [], close: [] })
  const looks = { chats: [over(stands('watches', { waitsFor: 'bot' }))], unasked }
  expect(told(looks, asks)).toEqual([])
  // One of a goal that asks the user calls them as any other, and that it is done does not.
  const goals = new Set(['chat-1'])
  expect(told({ goals }, { chats: [over(asking('Which green?', 5))], goals })).toEqual(['Login page needs you'])
  expect(told({ goals }, { chats: [over(stands('done'))], goals })).toEqual([])
  const looked = new Set(['chat-1'])
  expect(told({ looked }, { chats: [over(asking('Which green?', 5))], looked })).toEqual(['Login page needs you'])
  // A click opens the task.
  expect(placeOf('asks:chat-1:5', [chat()])).toEqual({ kind: 'task', workspaceId: 'workspace-1' })
})

test('another account at a limit is told only when the user wants it', () => {
  const accounts = [account(), account({ id: personal, label: 'Personal' })]
  const before = seen({ accounts })
  const after = seen({ accounts, chats: [chat({ lastTurn: turn({ accountId: personal }) })] })
  expect(changesOf(before, after, prefs()).show).toEqual([])
  const wanted = prefs({ kinds: { ...DEFAULT_PREFS.kinds, switched: true } })
  expect(changesOf(before, after, wanted).show[0]).toMatchObject({
    title: 'Login page goes on with Personal',
    body: 'Work worked on it before.',
  })
})

const NOON = new Date(2026, 11, 30, 12, 0).getTime()
/** A key with what the engine says that it told of its budget. */
const spending = (spent: number, part: 80 | 100 | null, at = NOON - 1000, budget = 50) =>
  account({
    ...{ id: 'key', kind: 'key', label: 'Main key', budget, spent },
    budgetTold: part && { part, at, month: new Date(2026, 11, 1).getTime(), budget },
  })

test('a key says once that 80% of its budget is used, and once that all of it is, as the engine says it', () => {
  const [at80, at100] = [NOON - 60_000, NOON - 1000]
  // What it has spent alone says nothing: the engine tells when, and other apps of the user hear the same.
  expect(budgetNotes([spending(45, null)], {}, prefs(), false, NOON)).toEqual({ show: [], last: {} })
  const first = budgetNotes([spending(41, 80, at80)], {}, prefs(), false, NOON)
  expect(first).toEqual({
    show: [
      {
        id: 'budget:key:80',
        title: 'Main key has used 80% of its budget',
        body: '$41 of $50 spent this month.',
        ...{ sound: true, actions: [], reply: false, group: 'budget' },
      },
    ],
    last: { key: at80 },
  })
  // Not again with each cent, nor after a restart of the app, which keeps when it told the last one.
  expect(budgetNotes([spending(44.5, 80, at80)], first.last, prefs(), false, NOON)).toEqual({
    show: [],
    last: { key: at80 },
  })
  // An agent stops before the last of it: what is spent then says so, and rounds down.
  const all = budgetNotes([spending(49.128, 100, at100)], first.last, prefs(), false, NOON)
  expect(all.show).toEqual([
    {
      id: 'budget:key:100',
      title: 'Main key has used its budget',
      body: '$49.12 of $50 spent this month. Its tasks stopped, and nothing is lost.',
      ...{ sound: true, actions: [], reply: false, group: 'budget' },
    },
  ])
  expect(budgetNotes([spending(49.5, 100, at100)], all.last, prefs(), false, NOON).show).toEqual([])
})

test('what is told of a budget waits for no later moment: not when it is off, handed over or old news', () => {
  const at = NOON - 1000
  const off = prefs({ kinds: { ...DEFAULT_PREFS.kinds, budget: false } })
  const none = { show: [], last: { key: at } }
  expect(budgetNotes([spending(50, 100, at)], {}, off, false, NOON)).toEqual(none)
  expect(budgetNotes([spending(50, 100, at)], {}, prefs(), true, NOON)).toEqual(none)
  // Turned on, or taken back, a moment later: it is not told after all.
  expect(budgetNotes([spending(50, 100, at)], none.last, prefs(), false, NOON).show).toEqual([])
  const yesterday = NOON - 25 * 60 * 60_000
  expect(budgetNotes([spending(50, 100, yesterday)], {}, prefs(), false, NOON)).toEqual({
    show: [],
    last: { key: yesterday },
  })
  // A new month or another budget: the engine has told nothing of it yet, and what it tells then is told.
  const quiet = budgetNotes([spending(50, null, at, 100)], none.last, prefs(), false, NOON)
  expect(quiet).toEqual(none)
  expect(budgetNotes([spending(81, 80, NOON, 100)], quiet.last, prefs(), false, NOON).show).toHaveLength(1)
  // A key that is gone, and one that is new, are told of each for itself.
  expect(budgetNotes([], none.last, prefs(), false, NOON).last).toEqual({})
  // A silent app shows it without a sound.
  expect(budgetNotes([spending(41, 80)], {}, prefs({ sound: false }), false, NOON).show[0]).toMatchObject({
    sound: false,
  })
})

test('an automation that Vecdo turned off says why, once, and its click opens it', () => {
  const automation: Automation = {
    ...{ id: 'automation-1', projectId: 'project-1', name: 'Dependency check', prompt: 'Check.' },
    ...{ schedule: { days: [1], times: ['09:00'] }, trigger: { kind: 'schedule' }, mode: 'ask' },
    ...{ from: null, branch: null, repositories: [] },
    ...{ accountId: work, model: 'opus', effort: null, on: true, stopped: null, since: 0, createdAt: 0, lastRun: null },
  }
  const off = { ...automation, on: false, stopped: 'The run could not start: nightly is not a branch.' }
  expect(changesOf(seen({ automations: [automation] }), seen({ automations: [off] }), prefs()).show).toEqual([
    {
      ...{ id: 'automation:automation-1', title: 'Dependency check is turned off' },
      ...{ body: 'The run could not start: nightly is not a branch.', sound: true, actions: [], reply: false },
      group: 'automation',
    },
  ])
  // Turned off by the user, or off already, it says nothing.
  expect(
    changesOf(seen({ automations: [automation] }), seen({ automations: [{ ...automation, on: false }] }), prefs()).show,
  ).toEqual([])
  expect(changesOf(seen({ automations: [off] }), seen({ automations: [off] }), prefs()).show).toEqual([])
  expect(placeOf('automation:automation-1', [])).toEqual({ kind: 'automation', id: 'automation-1' })
})

test('a question that Vecdo answered says what it chose', () => {
  const answered = decision({ status: 'answered', answer: 'Teal (Recommended)', byVecdo: true })
  expect(decidedNote(answered, [chat()], prefs())).toMatchObject({
    id: 'decided:chat-1:decision-1',
    title: 'Vecdo answered for you',
    body: 'Login page: Which colour for the button? Teal (Recommended)',
  })
  expect(decidedNote({ ...answered, byVecdo: false }, [chat()], prefs())).toBeNull()
  expect(decidedNote({ ...answered, byVecdo: false, byDecider: true }, [chat()], prefs())?.title).toBe(
    'The Decider answered for you',
  )
  expect(decidedNote(answered, [chat()], prefs({ kinds: { ...DEFAULT_PREFS.kinds, decided: false } }))).toBeNull()
})

test('a question waits for the Decider first, and is told when the Decider leaves it to the user', () => {
  const thinking = decision({ deciding: true })
  expect(changesOf(seen(), seen({ waiting: waitingFor([thinking]) }), prefs()).show).toEqual([])
  const left = { ...thinking, deciding: false }
  expect(
    changesOf(seen({ waiting: waitingFor([thinking]) }), seen({ waiting: waitingFor([left]) }), prefs()).show,
  ).toEqual([expect.objectContaining({ id: 'decision:chat-1:decision-1', title: 'Login page asks you' })])
})

test('a question that Vecdo Bot looks at first is told only when it is the user’s', () => {
  const bot = { answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: 0 }
  const looks = decision({ bot: { ...bot, did: 'looks' } })
  expect(changesOf(seen(), seen({ waiting: waitingFor([looks]) }), prefs()).show).toEqual([])
  const left = decision({ bot: { ...bot, did: 'left', left: 'It is a release.' } })
  expect(
    changesOf(seen({ waiting: waitingFor([looks]) }), seen({ waiting: waitingFor([left]) }), prefs()).show,
  ).toEqual([expect.objectContaining({ id: 'decision:chat-1:decision-1' })])
})

test('decisions that come together become one notification', () => {
  const waiting = [decision(), decision({ id: 'decision-2', chatId: 'chat-2' })]
  const chats = [chat(), chat({ id: 'chat-2', title: 'Coupons' })]
  const shown = changesOf(seen({ chats }), seen({ chats, waiting }), prefs()).show
  const done = {
    id: 'done:chat-3:turn-9',
    title: 'Blog is done',
    body: '',
    sound: false,
    actions: [],
    reply: false,
    group: 'chat-3',
  }
  expect(together([...shown, done], waiting, chats, prefs())).toEqual([
    done,
    {
      id: 'waiting',
      title: '2 decisions wait for you',
      body: 'Login page and Coupons',
      ...{ sound: true, actions: [], reply: false, group: 'waiting' },
    },
  ])
  expect(together(shown.slice(0, 1), waiting, chats, prefs())).toEqual(shown.slice(0, 1))
})

test('a button or a written answer answers the decision, a click opens what it is about', () => {
  const question = decision()
  const push = decision({ id: 'decision-2', category: 'push', options: [] })
  const waiting = [question, push]
  const id = (d: Decision) => `decision:${d.chatId}:${d.id}`
  expect(answerOf({ id: id(question), kind: 'action', index: 1 }, waiting, prefs())).toEqual({
    decisionId: 'decision-1',
    answer: 'Red',
  })
  expect(answerOf({ id: id(push), kind: 'action', index: 0 }, waiting, prefs())?.answer).toBe(PERMISSION.once)
  expect(answerOf({ id: id(push), kind: 'action', index: 1 }, waiting, prefs())?.answer).toBe(PERMISSION.no)
  expect(answerOf({ id: id(push), kind: 'reply', text: ' Not before Monday ' }, waiting, prefs())?.answer).toBe(
    'Not before Monday',
  )
  expect(answerOf({ id: id(question), kind: 'click' }, waiting, prefs())).toBeNull()
  expect(answerOf({ id: id(question), kind: 'reply', text: '  ' }, waiting, prefs())).toBeNull()
  // A decision that no longer waits, or one that is only answered in the window.
  expect(answerOf({ id: 'decision:chat-1:gone', kind: 'action', index: 0 }, waiting, prefs())).toBeNull()
  const data = decision({ id: 'decision-3', category: 'data' })
  expect(answerOf({ id: id(data), kind: 'action', index: 0 }, [data], prefs())).toBeNull()

  expect(placeOf(id(question), [chat()])).toEqual({ kind: 'task', workspaceId: 'workspace-1' })
  expect(placeOf('done:chat-1:turn-1', [chat()])).toEqual({ kind: 'task', workspaceId: 'workspace-1' })
  expect(placeOf('waiting', [])).toEqual({ kind: 'decisions' })
  expect(placeOf('budget:key:100', [])).toEqual({ kind: 'accounts' })
  expect(badgeOf(seen({ waiting }), prefs())).toBe(2)
  expect(badgeOf(seen({ waiting }), prefs({ badge: false }))).toBe(0)
})

test('that Vecdo Bot or a task that it leads is done is no news: it looks after them. A question and a failure are', () => {
  const looked = new Set(['chat-1'])
  const done = chat({ status: 'finished', lastTurn: turn({ status: 'finished', endedAt: 1, result: 'All green.' }) })
  expect(changesOf(seen(), seen({ chats: [done] }), prefs()).show).toHaveLength(1)
  expect(changesOf(seen(), seen({ chats: [done], looked }), prefs()).show).toEqual([])
  expect(changesOf(seen(), seen({ waiting: [decision()], looked }), prefs()).show).toHaveLength(1)
  const broken = turn({
    status: 'failed',
    endedAt: 1,
    failure: { reason: 'invalid', message: 'The build broke' } as Turn['failure'],
  })
  const failed = chat({ status: 'failed', lastTurn: broken })
  expect(changesOf(seen(), seen({ chats: [failed], looked }), prefs()).show).toHaveLength(1)
})

test('while everything is handed over nothing of it calls the user, but a decision that waits for them does', () => {
  const unasked = { chats: new Set(['chat-1']), projects: new Set(['project-1']) }
  const broken = turn({ status: 'failed', endedAt: 1, failure: { reason: 'invalid', message: 'It broke' } })
  const failed = chat({ status: 'failed', lastTurn: broken })
  const rests = chat({
    status: 'finished',
    rests: { since: 5, todo: { text: 'Sign in', count: 1, at: 5 } },
  } as Partial<Chat>)
  const automation = { id: 'a-1', projectId: 'project-1', name: 'Nightly', on: true, stopped: null } as Automation
  const off = { ...automation, on: false, stopped: 'It could not start.' }
  const look = { id: 'f-1', chatId: 'chat-1', title: 'Look at the deploy', status: 'waiting', reason: null } as FollowUp
  const lost = { ...look, status: 'failed' as const, reason: 'No login.' }
  const all = { ...DEFAULT_PREFS.kinds, switched: true }
  const before = seen({ automations: [automation], followUps: [look] })
  const told = (more: Partial<Seen>) => {
    const after = seen({ automations: [off], followUps: [lost], ...more })
    return changesOf(before, after, prefs({ kinds: all })).show.map(({ id }) => id.split(':')[0])
  }
  expect(told({ chats: [failed] })).toEqual(['failed', 'automation', 'followup'])
  expect(told({ chats: [failed], unasked })).toEqual([])
  const moved = chat({ lastTurn: turn({ accountId: personal }) })
  expect(told({ chats: [moved] })).toContain('switched')
  expect(told({ chats: [moved], unasked })).toEqual([])
  // The number on the icon still counts it: that is quiet, and it is so.
  expect(badgeOf(seen({ chats: [rests], unasked }), prefs())).toBe(badgeOf(seen({ chats: [rests] }), prefs()))
  // Like one of This computer, or of a project that they took back: the engine asks them, so it is told.
  expect(told({ waiting: [decision()], unasked })).toEqual(['decision'])
  // What is not handed over is told as always.
  const other = { chats: new Set(['chat-9']), projects: new Set(['project-9']) }
  expect(told({ chats: [failed], unasked: other })).toEqual(['failed', 'automation', 'followup'])
  const answered = decision({ status: 'answered', answer: 'Red', byVecdo: true })
  expect(decidedNote(answered, [chat()], prefs(), unasked)).toBeNull()
  expect(decidedNote(answered, [chat()], prefs(), other)).not.toBeNull()
})

test('the summary of a day is told once, silently, and that the bot stopped itself with a sound, both without a word of a task', () => {
  const now = new Date(2026, 11, 24, 9, 1).getTime()
  const day = { at: now - 60_000, title: 'Vecdo Bot: 2 failed', text: '7 tasks finished, 6 pull requests green' }
  const halted = { at: now - 1000, why: 'the gate refused it 3 times in an hour in “Checkout”.' }
  const bot = (more: Partial<VecdoBot>) => ({ on: true, told: null, halted: null, ...more }) as VecdoBot
  const none = { day: null, halted: null, goals: null }
  const first = botNotes(bot({ told: day }), none, prefs(), now)
  expect(first).toEqual({
    show: [
      {
        ...{ id: `bot:day:${day.at}`, title: day.title, body: day.text, sound: false, actions: [], reply: false },
        ...{ group: 'bot', whenIdle: true },
      },
    ],
    last: { day: day.at, halted: null, goals: null },
  })
  // Said again by the engine, or after a restart of the app: known by its time.
  expect(botNotes(bot({ told: day }), first.last, prefs(), now).show).toEqual([])
  const both = botNotes(
    bot({ told: day, halted, everything: { at: 0, until: null, kept: [] } }),
    first.last,
    prefs(),
    now,
  )
  expect(both.show).toHaveLength(1)
  expect(both.show[0]).toMatchObject({ title: 'Vecdo Bot answers nothing for you any more', sound: true })
  expect(both.show[0]?.body).toContain('you are still not asked')
  expect(JSON.stringify(both.show)).not.toContain('Checkout')
  expect(botNotes(bot({ halted }), none, prefs(), now).show[0]?.body).toContain('what they ask comes to you')
  expect(botNotes(bot({ told: day, halted }), both.last, prefs(), now).show).toEqual([])
  // Another stop is told again.
  expect(botNotes(bot({ halted: { ...halted, at: now } }), both.last, prefs(), now).show).toHaveLength(1)
  // Nothing of days ago, nor what the user turned off, which does not come up when they turn it on again.
  expect(botNotes(bot({ told: day, halted }), none, prefs(), now + 25 * 3_600_000).show).toEqual([])
  const without = prefs({ kinds: { ...DEFAULT_PREFS.kinds, bot: false } })
  expect(botNotes(bot({ told: day }), none, without, now)).toEqual({
    show: [],
    last: { day: day.at, halted: null, goals: null },
  })
  expect(botNotes(null, none, prefs(), now)).toEqual({ show: [], last: none })
  expect(placeOf(`bot:day:${day.at}`, [])).toEqual({ kind: 'bot' })
})
