import { randomUUID } from 'node:crypto'
import { type Account, type Chat, type Family, goesOnAt, type Model, type TaskState } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  cutOffTasks,
  endTask,
  goOnAsAsked,
  inSight,
  leftStopped,
  needsOf,
  pauseTasks,
  resumeTasks,
  standsNow,
  startingFamilies,
  startWith,
  type Task,
} from '../src/tasks.ts'

/** A login that is signed in, with this much left of its plan. */
function login(label: string, left: number, family: Family = 'claude'): Account {
  return {
    ...{
      id: randomUUID(),
      family,
      label,
      home: null,
      kind: 'login',
      budget: null,
      spent: 0,
      keyHint: null,
      createdAt: 0,
    },
    ...{ checkedAt: 0, removedAt: null },
    info: {
      ...{ signedIn: true, email: null, plan: null },
      models: [{ id: 'opus', name: 'Opus', isDefault: true, efforts: ['high'], defaultEffort: null }],
      limits: [{ period: 'session', model: null, usedPercent: 100 - left, resetsAt: null, minutes: 300 }],
    },
  }
}

const use = (account: Account, at: number) => ({ accountId: account.id, model: 'opus', effort: 'high' as const, at })
const none = { lastUsed: {}, defaults: {} }

test('a client starts with the login of the last message, not with the one that has the most left', () => {
  const [first, second, third] = [login('Claude 1', 40), login('Claude 2', 88), login('Claude 3', 97)]
  const accounts = [first, second, third]
  // Nothing is set and nothing was used yet: the default model of its CLI, as the app shows it.
  expect(startWith(accounts, none)).toEqual({ account: third, model: 'opus', effort: null })
  expect(startWith(accounts, { lastUsed: { claude: use(second, 1) }, defaults: {} })).toEqual({
    account: second,
    model: 'opus',
    effort: 'high',
  })
})

test('at its limit, the login of the same agent with the most left goes on, and an older agent counts less', () => {
  const [used, other] = [login('Claude 1', 0), login('Claude 2', 60)]
  const codex = login('Codex', 70, 'codex')
  expect(startWith([used, other, codex], { lastUsed: { claude: use(used, 2) }, defaults: {} })).toMatchObject({
    account: other,
    model: 'opus',
  })
  expect(
    startWith([used, other, codex], { lastUsed: { claude: use(other, 1), codex: use(codex, 2) }, defaults: {} }),
  ).toMatchObject({
    account: codex,
  })
  // A login that is gone does not count.
  expect(startWith([other], { lastUsed: { claude: use(used, 2) }, defaults: {} })).toEqual({
    account: other,
    model: 'opus',
    effort: null,
  })
})

test('the model for new tasks of an agent wins over the model of the last message', () => {
  const second = login('Claude 2', 88)
  const settings = { lastUsed: { claude: use(second, 1) }, defaults: { claude: { model: 'opus', effort: null } } }
  expect(startWith([second], settings)).toEqual({ account: second, model: 'opus', effort: null })
  // A model that the account does not offer is no choice.
  const unknown = { ...settings, defaults: { claude: { model: 'haiku', effort: null } } }
  expect(startWith([second], unknown)).toEqual({ account: second, model: 'opus', effort: 'high' })
  // Nor does an effort go along that the model does not have, so that the CLI is never told one.
  const max = { lastUsed: { claude: { ...use(second, 1), effort: 'max' as const } }, defaults: {} }
  expect(startWith([second], max)).toEqual({ account: second, model: 'opus', effort: null })
})

test('new tasks start on the login that the user set, also after a message on another one', () => {
  const [work, home] = [login('Claude 1', 40), login('Claude 2', 88)]
  const codex = login('Codex', 70, 'codex')
  const accounts = [work, home, codex]
  const settings = { startsOn: work.id, lastUsed: { claude: use(home, 1), codex: use(codex, 2) }, defaults: {} }
  // The model and effort of the last message to its agent come along, also from another login of it.
  expect(startWith(accounts, settings)).toEqual({ account: work, model: 'opus', effort: 'high' })
  // Not where the login does not have that model, and never one of another agent.
  const strange = { ...settings, lastUsed: { ...settings.lastUsed, claude: { ...use(home, 1), model: 'haiku' } } }
  expect(startWith(accounts, strange)).toEqual({ account: work, model: 'opus', effort: null })
  const none = { ...settings, lastUsed: { codex: use(codex, 2) } }
  expect(startWith(accounts, none)).toEqual({ account: work, model: 'opus', effort: null })
  // Every agent it may choose from is asked first what it has left.
  expect(startingFamilies(accounts, { ...settings, lastUsed: {} })).toEqual(new Set(['claude']))
  expect(startingFamilies(accounts, { startsOn: codex.id, lastUsed: {}, defaults: {} })).toEqual(
    new Set(['claude', 'codex']),
  )
  // While it has nothing left, is paused or signed out, another one of its agent does, and never a key.
  const paused = { ...work, pause: { from: 0, until: null } }
  const signedOut = { ...work, info: work.info && { ...work.info, signedIn: false } }
  for (const gone of [{ ...login('Claude 1', 0), id: work.id }, paused, signedOut])
    expect(startWith([gone, home, codex], settings).account).toEqual(home)
  const key: Account = { ...work, kind: 'key' }
  expect(startWith([key, home, codex], settings).account).toEqual(codex)
  // One that is gone counts no more.
  expect(startWith([home, codex], settings).account).toEqual(codex)
})

test('what is left counts for the model that new tasks start with', () => {
  const only = (account: Account, model: string): Account => ({
    ...account,
    info: account.info && {
      ...{ ...account.info, models: ['opus', 'sonnet'].map((id) => ({ ...account.info?.models[0], id }) as Model) },
      limits: [{ period: 'week', model, usedPercent: 100, resetsAt: null, minutes: 10_080 }],
    },
  })
  const [work, home] = [only(login('Claude 1', 100), 'opus'), only(login('Claude 2', 100), 'sonnet')]
  const lastUsed = { claude: { ...use(work, 1), model: 'sonnet' } }
  expect(startWith([work, home], { lastUsed, defaults: {} }).account).toEqual(work)
  const defaults = { claude: { model: 'opus', effort: null } }
  expect(startWith([work, home], { lastUsed, defaults })).toEqual({ account: home, model: 'opus', effort: null })
})

test('going on with everything that was cut off leaves out what goes on by itself, one after the other', () => {
  const task = (status: string, lined?: object) =>
    ({ workspace: {}, chat: { lastTurn: { status }, ...(lined ? { lined } : {}) } }) as unknown as Task
  const waits = { since: 0, before: 0, waitsFor: 'turn' }
  const mine = task('interrupted')
  expect(cutOffTasks([task('finished'), mine, task('interrupted', waits), task('failed', waits)])).toEqual({
    ...{ cutOff: [mine], soon: 1, stopped: [] },
  })
  expect(cutOffTasks([])).toEqual({ cutOff: [], soon: 0, stopped: [] })
  // Also one that they ended but for one more thing, which nobody has to let go on by its name.
  const more = task('interrupted', waits)
  const last = { ...more, chat: { ...more.chat, enough: { at: 1, left: [] } } }
  expect(cutOffTasks([mine, last])).toEqual({ cutOff: [mine], soon: 1, stopped: [] })
  // Nor one that was cut off, and whose pull request went in meanwhile: nothing is left to go on with.
  const wentIn = { ...mine, chat: { ...mine.chat, state: { is: 'done', what: '#12 was merged', detail: null, at: 1 } } }
  expect(cutOffTasks([wentIn as Task, mine])).toEqual({ cutOff: [mine], soon: 0, stopped: [] })
})

test('nor does it go on with one that the user stopped or ended, but says how that goes on', () => {
  const cut = (name: string, enough?: Chat['enough']) => {
    const task = stands(name, 'interrupted')
    return { ...task, chat: { ...task.chat, lastTurn: { status: 'interrupted' }, enough } } as unknown as Task
  }
  const [mine, ended, rests] = [cut('mine'), cut('a', { at: 1, left: [] }), cut('b', { at: 1, left: [], now: true })]
  expect(cutOffTasks([mine, ended, rests])).toEqual({ cutOff: [mine], soon: 0, stopped: [ended, rests] })
  expect(leftStopped([])).toBeNull()
  expect(leftStopped([ended])).toBe('Left as it is, because you stopped it: a. Go on with it: vecdo continue a')
  expect(leftStopped([ended, rests])).toContain('a, b. Go on with it: vecdo continue <task>')
  expect(leftStopped([ended], true)).toContain('open it with /tasks, then /continue')
})

/** A task as the engine says that it stands. */
const stands = (name: string, status: Chat['status'], state?: Partial<TaskState>): Task =>
  ({
    workspace: { id: name, name, branch: `vecdo/${name}` },
    chat: {
      ...{ id: name, status, title: name, lastTurn: null, waitingFor: null, updatedAt: 1 },
      ...(state && { state: { is: 'done', what: null, detail: null, at: 1, ...state } }),
    },
  }) as unknown as Task

test('a task stands in words as the app shows it by a mark, with what is left of it in one line', () => {
  const says = (...task: Parameters<typeof stands>) => {
    const { is, left } = standsNow(stands(...task).chat)
    return left === null ? is : `${is}: ${left}`
  }
  const asks = { is: 'needs', waitsFor: 'answer', detail: 'Which\n runner?', asks: { count: 3, at: 1 } } as const
  expect(says('a', 'finished', asks)).toBe('needs you: Which runner? +2')
  expect(says('a', 'finished', { is: 'watches', what: 'Checks run on #12' })).toBe('watching: Checks run on #12')
  expect(says('a', 'finished', { is: 'problem', what: 'Checks failed on #12' })).toBe(
    'stopped by a problem: Checks failed on #12',
  )
  // What nobody brings on is not watched: one that the user paused, stopped or never began, and one that waits for what
  // does not come by itself either.
  const rests = { is: 'watches', waitsFor: 'tasks', rests: true, what: 'Of its 3 tasks, 1 needs you' } as const
  expect(says('a', 'finished', rests)).toBe('on hold: Of its 3 tasks, 1 needs you')
  expect(says('a', 'paused', { is: 'paused' })).toBe('paused')
  // Its turn has ended, and nothing is open: only then it is done.
  expect(says('a', 'finished', { is: 'done', what: '#12 was merged' })).toBe('done')
  expect(says('a', 'running')).toBe('working')
  const lined = stands('a', 'interrupted')
  lined.chat.lined = { since: 1, before: 0, waitsFor: 'turn' }
  expect(standsNow(lined.chat)).toEqual({ is: 'goes on soon', left: null })
})

test('besides the decisions, what an answer asks and what only the user can do need them, what holds a task up first', () => {
  const asks = (count: number) => ({ asks: { count, at: 1 } })
  const tasks = [
    stands('asks', 'finished', { is: 'needs', waitsFor: 'answer', detail: 'Which runner?', ...asks(3) }),
    stands('one', 'finished', { is: 'needs', waitsFor: 'answer', detail: 'Merge #12?', ...asks(1) }),
    stands('todo', 'running', { is: 'needs', waitsFor: 'you', detail: 'Allow the dialog', ...asks(1) }),
    stands('limit', 'failed', { is: 'needs', waitsFor: 'you', what: 'At its limit, and does not go on by itself' }),
    // These have their own lists: `vecdo decisions` asks what waits for an answer, and `vecdo aside` what is set aside.
    stands('waits', 'waiting', { is: 'needs', waitsFor: 'answer', detail: 'Red?' }),
    stands('step', 'finished', { is: 'needs', waitsFor: 'step', detail: 'Publish the page' }),
    stands('watches', 'finished', { is: 'watches', what: 'Checks run on #12' }),
    stands('done', 'finished', { is: 'done', notes: 2 }),
  ]
  // A pull request that nobody brings on but them comes last, wherever it stands: no agent waits for it.
  const merge = { is: 'needs', waitsFor: 'pull', what: 'Merge #12', detail: 'Its checks passed' } as const
  expect(
    needsOf([stands('merge', 'finished', merge), ...tasks]).map(({ task, text, about }) => [
      ...[task.workspace.name, text, about],
    ]),
  ).toEqual([
    ['todo', 'Allow the dialog', 'For you to do'],
    ['limit', 'At its limit, and does not go on by itself', ''],
    ['asks', 'Which runner?', 'Asked at the end of its answer, and 2 more'],
    ['one', 'Merge #12?', 'Asked at the end of its answer'],
    ['merge', 'Merge #12', 'Its checks passed'],
  ])
  // Work that they stopped and that would have to go on: that is asked too, with why.
  const why = 'The checks of #12 failed after you stopped it.'
  const stopped = stands('stopped', 'stopped', {
    ...{ is: 'needs', waitsFor: 'answer', what: 'You stopped it. Does it go on?', detail: why },
  })
  stopped.chat.goOn = { why, at: 1 }
  expect(needsOf([stopped]).map(({ text, about }) => [text, about])).toEqual([['You stopped it. Does it go on?', why]])
})

/** An engine that answers what the test says, and what it was asked. */
function engine(answers: Record<string, unknown>) {
  const asked: [string, unknown][] = []
  const request = async (method: string, params: unknown) => {
    asked.push([method, params])
    return answers[method] ?? []
  }
  return { client: { request } as unknown as Parameters<typeof resumeTasks>[0], asked }
}

test('what the user paused by its name goes on by its name, and "vecdo resume" says which ones that are', async () => {
  const paused = { all: null, pausing: [], kept: 0 }
  const answer = { resumed: [], offline: false, keys: [], pause: paused }
  const own = (title: string) => ({ chatId: title, title, reason: 'own', why: 'You paused or stopped it by itself.' })
  const says = async (failed: object[], chosen: Task[] | null = null, screen = false) => {
    const { client } = engine({ 'pause.get': paused, 'pause.resume': { ...answer, failed } })
    return (await resumeTasks(client, chosen, { anyway: false, keys: false, screen })).join('\n')
  }
  expect(await says([own('login')])).toBe(
    'Still paused, because you paused it by itself: login. Go on with it: vecdo resume login',
  )
  expect(await says([own('login'), own('docs')])).toContain('login, docs. Go on with them: vecdo resume login docs')
  expect(await says([own('login')], null, true)).toContain('Go on with it: open it with /tasks, then /unpause')
  // Another reason is said as before, also beside them, and by its name whatever kept it.
  const login = { chatId: 'work', title: 'work', reason: 'login', why: 'Main is paused' }
  expect(await says([login, own('docs')])).toMatch(/^work could not go on: Main is paused\nStill paused, .*: docs\./)
  expect(await says([own('login')], [stands('login', 'paused')])).toContain('login could not go on: You paused')

  const task = stands('login', 'running')
  const looked = { tasks: [{ chatId: 'login', workspaceId: 'login', title: 'login', jobs: [] }] }
  const pauses = async (chosen: Task[] | null, screen = false) => {
    const { client } = engine({ 'pause.look': looked, 'pause.get': paused, 'workspace.list': [task.workspace] })
    return (await pauseTasks(client, chosen, { anyway: false, screen })).at(-1)
  }
  expect(await pauses([task])).toBe('Go on: vecdo resume login')
  expect(await pauses([task], true)).toBe('Go on: /unpause')
  expect(await pauses(null)).toBe('Go on with everything: vecdo resume')
})

test('"vecdo enough" ends the work of one task, says what stays as it is, and takes it back', async () => {
  const task = stands('login', 'finished')
  const { client, asked } = engine({ 'chat.enough': { enough: { at: 1, left: ['The review was cut off'] } } })
  expect(await endTask(client, task, { on: true })).toBe(
    'Ended the work of login. Left as it is: The review was cut off. It goes on only when you write there what you want. Take it back: vecdo enough login undo',
  )
  const says = async (on: boolean, now: Partial<Chat>) => {
    const { client, asked } = engine({ 'chat.enough': {}, 'chat.list': [{ ...task.chat, ...now }] })
    const said = await endTask(client, task, { on, screen: true })
    return { said, asked: asked.flatMap(([method, params]) => (method === 'chat.enough' ? [params] : [])) }
  }
  const enough = { at: 1, left: [] }
  expect(await says(false, { enough })).toEqual({
    said: 'The work of login is open again. What was cut off does not start by itself.',
    asked: [{ id: 'login', on: false }],
  })
  expect(await says(false, { status: 'stopped' })).toMatchObject({ asked: [{ id: 'login', on: false }] })
  // Where nothing was ended, nothing is taken back.
  expect(await says(false, {})).toEqual({ said: 'The work of login is open already.', asked: [] })
  // While its agent ends the step after which it would rest, the engine is asked, because no chat says that yet.
  expect(await says(false, { status: 'running' })).toEqual({
    said: 'The work of login is open.',
    asked: [{ id: 'login', on: false }],
  })
  // To the question whether it goes on it is the other answer, which the terminal recommends there.
  expect(await says(true, { enough, goOn: { why: 'The checks of #12 failed.', at: 7 } })).toEqual({
    said: 'login stays as it is. It goes on only when you write there what you want.',
    asked: [{ id: 'login', on: true, asked: 7 }],
  })
  expect(asked.at(-1)).toEqual(['chat.enough', { id: 'login', on: true }])
})

test('"vecdo continue" goes on with what was stopped as the question about it says', async () => {
  const goesOn = async (goOn: Task['chat']['goOn'], status: Chat['status'] = 'stopped') => {
    const { client, asked } = engine({})
    const task = stands('login', status)
    if (goOn) task.chat.goOn = goOn
    return { says: await goOnAsAsked(client, task), asked }
  }
  const planned = await goesOn({ why: 'Its time has come.', at: 1, followUp: 'later' }, 'paused')
  expect(planned).toEqual({
    ...{ says: 'What was planned for login starts now.', asked: [['followup.start', { id: 'later' }]] },
  })
  const opens = await goesOn({ why: 'It was not clear.', at: 1, opens: true }, 'finished')
  expect(opens.asked).toEqual([['chat.enough', { id: 'login', on: false }]])
  // Like any other: a paused one is resumed, and a stopped one gets the message for it.
  for (const status of ['paused', 'stopped'] as const)
    expect(await goesOn({ why: 'The checks failed.', at: 1 }, status)).toEqual({ says: null, asked: [] })
  expect(await goesOn(undefined)).toEqual({ says: null, asked: [] })
})

test('what the user hid is out of the lists until it needs them for something new, and goes on with all the others', () => {
  const hidden = (task: Task, hiddenNeeds = false): Task => ({
    ...task,
    workspace: { ...task.workspace, hiddenAt: 5, hiddenNeeds },
  })
  const asks = (at: number) =>
    ({ is: 'needs', waitsFor: 'answer', detail: 'Which?', at, asks: { count: 1, at } }) as const
  const tasks = [
    stands('plain', 'finished'),
    hidden(stands('works', 'running')),
    hidden(stands('known', 'finished', asks(4)), true),
    hidden(stands('again', 'finished', asks(6)), true),
    hidden(stands('failed', 'failed')),
    hidden(stands('cut off', 'interrupted')),
  ]
  const names = (list: Task[]) => list.map(({ workspace }) => workspace.name)
  expect(names(inSight(tasks))).toEqual(['plain', 'again', 'failed', 'cut off'])
  expect(needsOf(inSight(tasks)).map(({ task }) => task.workspace.name)).toEqual(['again'])
  // Hiding is no pause: "continue" takes what was cut off, wherever it is.
  const cut = { ...hidden(stands('cut off', 'interrupted')) }
  const ended = { ...cut, chat: { ...cut.chat, lastTurn: { status: 'interrupted' } as Chat['lastTurn'] } }
  expect(cutOffTasks([ended]).cutOff).toEqual([ended])
})

test('going on with paused tasks says which of them wait first, for what and until when', async () => {
  const until = Date.now() + 3 * 60 * 60_000
  const pause = { all: null, pausing: [], kept: 0 }
  const answer = {
    ...{ pause, offline: false, keys: [], resumed: ['shop', 'mail', 'pay'], workOn: ['map'] },
    waits: [
      { chatId: 'mail', title: 'Mail', reason: 'limit', why: 'Saya is at its limit', until },
      { chatId: 'pay', title: 'Pay', reason: 'card', why: 'It waits for your answer' },
    ],
    failed: [{ chatId: 'blog', title: 'Blog', why: 'Its account was removed' }],
  }
  const lines = async (of: object) => {
    const request = async (method: string) =>
      method === 'pause.get' ? pause : method === 'pause.resume' ? { ...answer, ...of } : []
    return resumeTasks({ request } as never, null, { anyway: false, keys: false })
  }
  expect(await lines({})).toEqual([
    'Going on: map, shop.',
    `Mail goes on later: Saya is at its limit. ${goesOnAt(until)}`,
    'Pay goes on later: It waits for your answer.',
    'Blog could not go on: Its account was removed',
  ])
  // An engine from before it says neither.
  expect(await lines({ waits: undefined, workOn: undefined, failed: [] })).toEqual(['Going on: shop, mail, pay.'])
})
