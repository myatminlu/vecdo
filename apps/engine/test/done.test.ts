import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type ChatEvent, MARKED_DONE, type Params, STATUS_FENCE, type TaskIs } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { DONE_AGAIN, ENDS_THERE, ENOUGH_INSTRUCTIONS, endsJob, IS_GONE, NOTHING_YET } from '../src/enough-words.ts'
import { ASKED_INSTRUCTIONS } from '../src/vecdo-bot-words.ts'
import { addAccount, connect, isEnd, memorySecrets, temporaryFolder, temporaryRepository, textOf } from './helpers.ts'
import { agreed, does, gate, PATIENTLY, type Script, says, settled, works } from './vecdo-bot-setup.ts'

// "Done", which the user says themselves (marked-done.ts), in a whole engine: for one task or for many with one request, no
// agent begins, no AI is asked for anything, and nothing that waits is allowed. The agents are pretended, and each run of
// one is counted, whoever it is for. That nobody begins there later, by each way to begin, is in enough.test.ts, and what
// Vecdo Bot does with it in bot-app.test.ts and enough-bot.test.ts.

/** An answer that asks two things and leaves one. `changes`: a file, which it does not commit. */
const answers = ({ changes = false } = {}): Script =>
  async function* ({ cwd }) {
    if (changes) writeFileSync(join(cwd, 'shop.txt'), randomUUID())
    const items = ['Which colour?', 'Which size?'].map((text) => ({ text, options: ['One', 'Other'] }))
    const status = { decide: { title: 'Your decision', items }, left: { title: 'Left', items: ['The footer'] } }
    yield { type: 'text.delta', text: `Built.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify(status)}\n\`\`\`\n` }
    yield { type: 'turn.finished' }
  }
/**
 * The same answer, or another one, while a command of its own runs in the background, for which it waits. `lingers`: it is
 * gone only then, also after it was stopped.
 */
const waitsForJob = (title: string, answer: Script, lingers?: Promise<void>): Script =>
  async function* (input, stopped) {
    for await (const event of answer(input, stopped)) if (event.type !== 'turn.finished') yield event
    yield { type: 'jobs', jobs: [{ id: 'job-1', title, since: Date.now() }], waiting: true }
    await stopped
    await lingers
  }
const PUSH = 'git push origin main'
/** What an agent does, by the words that the user gives its task. */
const PLAN: Record<string, Script> = {
  'Build it': answers({ changes: true }),
  'Ask me': answers(),
  'Say hello': does('Hello'),
  'Work on and on': works,
  'Watch it': waitsForJob('Watch the CI', answers()),
  'Render it': waitsForJob('Render the film', does('It renders')),
  'Push it': does(`run ${PUSH}`),
}

/** `plan`: what an agent does by other words than those of `PLAN`, in one test alone. */
async function world({ checks = [] as string[], plan = {} as Record<string, Script> } = {}) {
  /** What each run of an agent was told: also one that would read the words of the user, review, or find a title. */
  const runs: string[] = []
  /** What the independent check says of words that the user wrote to work that they had ended, which a test may ask for. */
  const reads = new Map([
    [ENOUGH_INSTRUCTIONS, says('no')],
    [ASKED_INSTRUCTIONS, agreed('Build it')],
  ])
  const adapter: AgentAdapter = {
    ...echoAdapter({ delayMs: 1 }),
    run(input) {
      const { promise: stopped, resolve: stop } = Promise.withResolvers<void>()
      runs.push(input.text)
      const read = reads.get(input.instructions)
      const script = Object.entries({ ...plan, ...PLAN }).find(([words]) => input.text.includes(words))?.[1]
      return { stop, events: (read ? does(read) : (script ?? does('Hm')))(input, stopped) }
    },
  }
  const data = join(temporaryFolder(), 'data')
  const secrets = memorySecrets()
  const open = () =>
    startEngine(
      data,
      { claude: adapter, codex: adapter, echo: adapter, antigravity: adapter },
      {
        ...{ guard: (command: string[]) => command, secrets, goOnRetryMs: 50, startLine: { gapMs: 0 } },
        ...{ pauseGraceMs: 2_000, checkQueue: { crowded: () => false, lookMs: 20 }, retryWait: () => 5 },
        wakes: { soonMs: 20, finishedMs: 20 },
      },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'claude', 'Worker', temporaryFolder())
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  await client.request('checks.set', {
    projectId: project.id,
    checks: checks.map((command, n) => ({ name: `check ${n + 1}`, command })),
  })
  const writes = (chatId: string, text: string) =>
    client.write({ id: randomUUID(), chatId, accountId, model: 'w1', text })
  const task = async (name: string, text: string | null, leadChatId: string | null = null) => {
    const { id: workspaceId, path } = await client.request('workspace.create', {
      ...{ id: randomUUID(), projectId: project.id, name, leadChatId },
    })
    const { id } = await client.request('chat.create', { id: randomUUID(), workspaceId, title: name })
    if (text) await writes(id, text)
    return { id, workspaceId, path }
  }
  const chatOf = async (id: string) => {
    const chat = (await client.request('chat.list', {})).find((one) => one.id === id)
    if (!chat) throw new Error('It is gone')
    return chat
  }
  const statesOf = (ids: string[]) => Promise.all(ids.map(async (id) => (await chatOf(id)).state))
  const stands = (id: string, is: TaskIs) =>
    vi.waitFor(async () => expect((await chatOf(id)).state?.is).toBe(is), PATIENTLY)
  /** How many agents began until now, once all of these have: a turn works a moment before its agent does. */
  const began = async (times: number) => {
    await vi.waitFor(() => expect(runs).toHaveLength(times), PATIENTLY)
    return runs.length
  }
  const eventsOf = async (id: string) => {
    const events: ChatEvent[] = []
    await client.watch(id, 0, (event) => events.push(event))
    return events
  }
  const restart = async () => {
    await engine.close()
    engine = await open()
    client = await connect(engine)
  }
  const done = (params: Params<'chat.done'>) => client.request('chat.done', params)
  const notDone = (...chats: Params<'chat.notDone'>['chats']) => client.request('chat.notDone', { chats })
  return {
    ...{ runs, began, writes, task, chatOf, statesOf, stands, eventsOf, restart, done, notDone },
    ...{ client: () => client, engine: () => engine },
  }
}

/** What the chat has of it: how its turns began and ended, and each line that it is done or not any more. */
const kinds = (events: ChatEvent[]) =>
  events.flatMap((one): string[] => {
    const { event } = one
    if (event.type === 'turn.started' || isEnd(one)) return [event.type]
    return event.type === 'notice' && event.enough?.pressed ? [event.enough.on ? 'DONE' : 'NOT DONE'] : []
  })
const MARKED = { is: 'done', what: MARKED_DONE, byUser: true }

test('ten tasks that ask something are done with one request: no agent begins, no AI is asked, and an Undo brings all back', async () => {
  const { client, task, stands, statesOf, chatOf, eventsOf, runs, began, done, notDone } = await world()
  const all = await Promise.all(Array.from({ length: 10 }, (_, n) => task(`Shop ${n + 1}`, 'Build it')))
  const chatIds = all.map(({ id }) => id)
  await Promise.all(chatIds.map((id) => stands(id, 'needs')))
  const before = await statesOf(chatIds)
  expect(before).toMatchObject(chatIds.map(() => ({ is: 'needs', asks: { count: 2 } })))
  const agents = await began(10)
  // The user has read one of them, and none of the others.
  const [seen = ''] = chatIds
  await client().request('chat.read', { id: seen, seq: Number.MAX_SAFE_INTEGER })
  const unread = async () => {
    const all = (await client().request('chat.list', {})).filter(({ id }) => chatIds.includes(id))
    return all.filter(({ lastSeq, readSeq = 0 }) => readSeq < lastSeq).map(({ id }) => id)
  }
  expect((await unread()).toSorted()).toEqual(chatIds.slice(1).toSorted())

  const marked = await done({ chatIds })
  expect(marked).toEqual({ done: chatIds.map((id) => ({ id, at: marked.done[0]?.at })), left: [], asks: [] })
  // All of them at once, with the answer to the one request. Nothing of it is asked any more.
  const states = await statesOf(chatIds)
  expect(states).toMatchObject(chatIds.map(() => MARKED))
  for (const state of states) expect(state).not.toHaveProperty('asks')
  await vi.waitFor(async () => {
    for (const id of chatIds) expect((await chatOf(id)).enough?.left.length).toBeGreaterThan(1)
  }, PATIENTLY)
  // What is left is said there, and it is as it was: nothing is committed, thrown away or put elsewhere.
  expect((await chatOf(chatIds[0] ?? '')).enough?.left).toEqual([
    ...['its changes are only in its branch', '1 file is not committed', 'its 2 questions are not answered'],
  ])
  // For the sum of it, which an app says of many at once.
  expect((await chatOf(chatIds[0] ?? '')).enough).toMatchObject({ files: 1 })
  const git = (path: string, ...args: string[]) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' })
  for (const { path } of all) expect(git(path, 'status', '--short')).toBe('?? shop.txt\n')
  // They are through with these, so nothing in them is news, and what they had not read is when they take it back.
  expect(await unread()).toEqual([])

  expect(await notDone(...marked.done)).toEqual({ done: chatIds, left: [] })
  expect((await unread()).toSorted()).toEqual(chatIds.slice(1).toSorted())
  expect(await statesOf(chatIds)).toEqual(before)
  await settled()
  expect(runs).toHaveLength(agents)
  for (const id of chatIds)
    expect(kinds(await eventsOf(id))).toEqual(['turn.started', 'turn.finished', 'DONE', 'NOT DONE'])
})

test('of many at once the list of all that they ended is not written and told anew for each, and a restart knows every one', async () => {
  const { client, task, stands, statesOf, restart, done, notDone } = await world()
  const all = await Promise.all(Array.from({ length: 27 }, (_, n) => task(`Shop ${n + 1}`, 'Ask me')))
  const chatIds = all.map(({ id }) => id)
  await Promise.all(chatIds.map((id) => stands(id, 'needs')))
  let told = 0
  await client().watchEngine((change) => {
    if (change.kind === 'pause') told += 1
  })
  const marked = await done({ chatIds })
  expect(marked.done.map(({ id }) => id)).toEqual(chatIds)
  // In parts of 25: a thousand had held the engine for half a minute, in which it heard nobody.
  expect(told).toBe(2)
  await restart()
  expect(await statesOf(chatIds)).toMatchObject(chatIds.map(() => MARKED))
  expect(await notDone(...marked.done)).toEqual({ done: chatIds, left: [] })
  await restart()
  expect(await statesOf(chatIds)).toMatchObject(chatIds.map(() => ({ is: 'needs', asks: { count: 2 } })))
})

test('what runs they are told first, of every task and once, and only the turn of which they were told ends', async () => {
  const { client, task, stands, statesOf, chatOf, eventsOf, writes, runs, began, done, notDone } = await world({
    checks: ['sleep 100'],
  })
  const [works, job, film, checked, quiet] = await Promise.all([
    task('Works', 'Work on and on'),
    task('Waits', 'Watch it'),
    task('Film', 'Render it'),
    task('Checked', 'Build it'),
    task('Quiet', 'Ask me'),
  ])
  const chatIds = [works, job, film, checked, quiet].map(({ id }) => id)
  await stands(quiet.id, 'needs')
  await vi.waitFor(async () => {
    const { asks } = await done({ chatIds })
    expect(asks).toEqual([
      { id: works.id, ends: [ENDS_THERE.works], turnId: expect.any(String) },
      // What it asked at the end of its answer does not hide the command that still runs, and the other way round.
      { id: job.id, ends: [endsJob('Watch the CI')], turnId: expect.any(String) },
      { id: film.id, ends: [endsJob('Render the film')], turnId: expect.any(String) },
      { id: checked.id, ends: [ENDS_THERE.checks], turnId: expect.any(String) },
    ])
  }, PATIENTLY)
  const told = await done({ chatIds })
  // Until they say yes nothing at all is done, also not where nothing runs.
  expect([told.done, told.left]).toEqual([[], []])
  for (const id of chatIds) expect(await chatOf(id)).not.toHaveProperty('enough')

  const ends = told.asks.flatMap(({ turnId }) => turnId ?? [])
  const [first = '', ...others] = ends
  // A yes for all but one, and one for a turn in the place of which another one began since.
  expect((await done({ chatIds, ends: others })).asks).toEqual([told.asks[0]])
  await client().request('turn.stop', { id: first })
  await stands(works.id, 'stopped')
  await writes(works.id, 'Work on and on')
  const anew = await done({ chatIds, ends })
  expect(anew).toEqual({ done: [], left: [], asks: [{ ...told.asks[0], turnId: expect.any(String) }] })
  expect(anew.asks[0]?.turnId).not.toBe(first)

  const agents = await began(6)
  const marked = await done({ chatIds, ends: [...ends, anew.asks[0]?.turnId ?? ''] })
  expect(marked.done.map(({ id }) => id)).toEqual(chatIds)
  // They stand there at once, while the turns still end, and so they do once these have.
  expect(await statesOf(chatIds)).toMatchObject(chatIds.map(() => MARKED))
  await vi.waitFor(async () => {
    for (const id of chatIds) expect((await chatOf(id)).status).toMatch(/^(finished|stopped)$/)
  }, PATIENTLY)
  await settled()
  expect(await statesOf(chatIds)).toMatchObject(chatIds.map(() => MARKED))
  expect(runs).toHaveLength(agents)
  await vi.waitFor(async () => {
    expect((await chatOf(works.id)).enough?.left).toContain('its agent had not finished')
    expect((await chatOf(checked.id)).enough?.left).toContain('its checks were cut off')
  }, PATIENTLY)

  // The chat says so after the end of what ran, where a window had its own line of it.
  for (const id of chatIds) {
    const end = id === works.id ? 'turn.stopped' : 'turn.finished'
    await vi.waitFor(async () => expect(kinds(await eventsOf(id)).slice(-2)).toEqual([end, 'DONE']), PATIENTLY)
  }

  // Taken back, none of these passes for one that had finished: what was cut off stays so, and that is said.
  await notDone(...marked.done)
  await settled()
  expect(await statesOf(chatIds)).toMatchObject([
    { is: 'stopped' },
    { is: 'needs', asks: { count: 2 } },
    { is: 'problem', what: 'The command for which it waited was stopped' },
    { is: 'needs', asks: { count: 2 } },
    { is: 'needs', asks: { count: 2 } },
  ])
  expect(runs).toHaveLength(agents)
})

test('a permission that waits is never allowed by it, and an Undo neither allows it nor starts its agent', async () => {
  const { client, task, chatOf, eventsOf, runs, began, done, notDone } = await world()
  const { id } = await task('Shop', 'Push it')
  const [asked] = await vi.waitFor(async () => {
    const found = await client().request('decision.list', { status: 'waiting' })
    expect(found).toMatchObject([{ chatId: id, detail: PUSH }])
    return found
  }, PATIENTLY)
  const { turnId = '' } = asked ?? {}
  expect((await done({ chatIds: [id] })).asks).toEqual([{ id, ends: [ENDS_THERE.permits], turnId }])
  const agents = await began(1)
  const marked = await done({ chatIds: [id], ends: [turnId] })
  await vi.waitFor(async () => expect((await chatOf(id)).status).toBe('stopped'), PATIENTLY)
  expect((await chatOf(id)).state).toMatchObject(MARKED)
  await notDone(...marked.done)
  await settled()
  // It was closed without an answer, and it is not asked again either.
  const permits = (await client().request('decision.list', {})).filter((one) => one.chatId === id)
  expect(permits).toMatchObject([{ id: asked?.id, status: 'dropped', answer: null }])
  const events = await eventsOf(id)
  expect(textOf(events)).not.toContain('I would run it now')
  expect(events.flatMap(({ event }) => (event.type === 'tool.finished' ? [event.ok] : []))).not.toContain(true)
  expect((await chatOf(id)).state?.is).toBe('stopped')
  expect(runs).toHaveLength(agents)
})

test('a main chat is done with its tasks or without them, as they say, and nobody hears of these ends', async () => {
  const { client, task, stands, statesOf, chatOf, runs, began, done, notDone } = await world()
  // Else it would read what they ask, and be who asks the user about it.
  await client().request('settings.set', { wakeLeads: false })
  const main = await task('Main', 'Say hello')
  const asks = await task('Asks', 'Ask me', main.id)
  const works = await task('Works', 'Work on and on', main.id)
  const over = await task('Over', 'Say hello', main.id)
  await Promise.all([stands(asks.id, 'needs'), stands(works.id, 'works'), stands(over.id, 'done')])
  // From here on each end of these would wake their main chat.
  await client().request('settings.set', { wakeLeads: true })
  const agents = await began(4)
  const turnId = (await chatOf(works.id)).lastTurn?.id ?? ''
  const below = [
    { id: asks.id, ends: [], turnId: null, below: main.id },
    { id: works.id, ends: [ENDS_THERE.works], turnId, below: main.id },
  ]
  // They are told of each in which something is open, and not of the one that is over.
  expect(await done({ chatIds: [main.id] })).toEqual({ done: [], left: [], asks: below })

  // Alone: its tasks are as they were, and it says that one of them goes on.
  const alone = await done({ chatIds: [main.id], goOnChatIds: [asks.id, works.id] })
  expect(alone.done).toMatchObject([{ id: main.id }])
  expect(await statesOf([main.id, asks.id, works.id])).toMatchObject([
    { is: 'watches', what: '1 of its 3 tasks goes on, 1 needs you' },
    { is: 'needs' },
    { is: 'works' },
  ])
  await notDone(...alone.done)

  // With them: first those below, so that it hears of none.
  const all = [main.id, asks.id, works.id]
  expect((await done({ chatIds: all })).asks).toEqual([{ id: works.id, ends: [ENDS_THERE.works], turnId }])
  const marked = await done({ chatIds: all, ends: [turnId] })
  expect(marked.done.map(({ id }) => id)).toEqual([asks.id, works.id, main.id])
  expect(await statesOf(all)).toMatchObject([MARKED, MARKED, MARKED])
  await vi.waitFor(async () => expect((await chatOf(works.id)).status).toBe('stopped'), PATIENTLY)
  await settled()
  expect(runs).toHaveLength(agents)
  expect(await statesOf(all)).toMatchObject([MARKED, MARKED, MARKED])
})

test('a main chat that they take back starts nothing, and says which of its tasks ended meanwhile without a word to it', async () => {
  const { opened, open } = gate()
  const builds: Script = async function* () {
    await opened
    yield { type: 'text.delta', text: 'The shop is there.' }
    yield { type: 'turn.finished' }
  }
  const { task, stands, chatOf, eventsOf, began, runs, done, notDone } = await world({
    plan: { 'Build a shop': builds },
  })
  const main = await task('Main', 'Say hello')
  await stands(main.id, 'done')
  const below = await task('Below', 'Build a shop', main.id)
  await stands(below.id, 'works')
  const agents = await began(2)
  const alone = await done({ chatIds: [main.id], goOnChatIds: [below.id] })
  expect(alone.done).toMatchObject([{ id: main.id }])
  open()
  await vi.waitFor(async () => expect((await chatOf(below.id)).status).toBe('finished'), PATIENTLY)
  // By then its main chat would have been woken by that.
  await settled()
  expect(runs).toHaveLength(agents)

  await notDone(...alone.done)
  await settled()
  const last = (await eventsOf(main.id)).at(-1)?.event
  expect(last).toMatchObject({ type: 'notice', enough: { on: false, left: ['Below'] } })
  expect(last?.type === 'notice' && last.text).toContain('has not heard what became of "Below" meanwhile')
  expect(runs).toHaveLength(agents)
})

test('it holds after a restart, also where that comes before its agent has ended, and an Undo after it starts nothing', async () => {
  const { task, stands, statesOf, chatOf, runs, began, restart, done, notDone } = await world()
  const [asks, works] = await Promise.all([task('Asks', 'Ask me'), task('Works', 'Work on and on')])
  const chatIds = [asks.id, works.id]
  await Promise.all([stands(asks.id, 'needs'), stands(works.id, 'works')])
  const before = (await chatOf(asks.id)).state
  const ends = [(await chatOf(works.id)).lastTurn?.id ?? '']
  const agents = await began(2)
  const marked = await done({ chatIds, ends })
  await restart()
  await settled()
  expect(await statesOf(chatIds)).toMatchObject([MARKED, MARKED])
  expect(runs).toHaveLength(agents)

  expect(await notDone(...marked.done)).toEqual({ done: chatIds, left: [] })
  await settled()
  await restart()
  await settled()
  const [open, stopped] = await statesOf(chatIds)
  expect(open).toEqual(before)
  expect(stopped?.is).toBe('stopped')
  expect(runs).toHaveLength(agents)
})

test('what they write in one that they marked as done begins at once, and then it stands as any task', async () => {
  const { task, stands, chatOf, eventsOf, runs, began, done, writes } = await world()
  const [asks, works] = await Promise.all([task('Asks', 'Ask me'), task('Works', 'Ask me')])
  const chatIds = [asks.id, works.id]
  await Promise.all(chatIds.map((id) => stands(id, 'needs')))
  await began(2)
  await done({ chatIds })
  await vi.waitFor(async () => {
    for (const id of chatIds) expect(kinds(await eventsOf(id)).at(-1)).toBe('DONE')
  }, PATIENTLY)
  await writes(works.id, 'Work on and on')
  await stands(works.id, 'works')
  await writes(asks.id, 'Ask me')
  await stands(asks.id, 'needs')
  expect(await chatOf(asks.id)).not.toHaveProperty('enough')
  expect(kinds(await eventsOf(asks.id))).toEqual([
    ...['turn.started', 'turn.finished', 'DONE', 'turn.started', 'turn.finished'],
  ])
  // Its agent hears that they had ended it, and what was left, so that it does not go on with that too.
  const anew = runs.filter((text) => text.startsWith('(Vecdo, the app: ')).toSorted()
  expect(anew).toEqual([expect.stringMatching(/\n\nAsk me$/), expect.stringMatching(/\n\nWork on and on$/)])
  for (const text of anew) expect(text).toContain('do only what they ask for now, and nothing that was open before')
})

test('what they write while its agent still ends is work as any other, and its main chat hears how that ends', async () => {
  const { opened, open } = gate()
  const { client, task, stands, chatOf, eventsOf, began, writes, done } = await world({
    plan: { 'Watch slowly': waitsForJob('Watch the CI', answers(), opened) },
  })
  await client().request('settings.set', { wakeLeads: true })
  const main = await task('Main', 'Say hello')
  await stands(main.id, 'done')
  const below = await task('Below', 'Watch slowly', main.id)
  const [first] = await vi.waitFor(async () => {
    const { asks } = await done({ chatIds: [below.id] })
    expect(asks).toMatchObject([{ ends: [endsJob('Watch the CI')] }])
    return asks
  }, PATIENTLY)
  await began(2)
  expect((await done({ chatIds: [below.id], ends: [first?.turnId ?? ''] })).done).toHaveLength(1)
  // It comes into the same turn, which has not ended yet.
  await writes(below.id, 'Build it')
  open()
  await vi.waitFor(async () => expect((await chatOf(below.id)).status).toBe('finished'), PATIENTLY)
  expect((await chatOf(below.id)).lastTurn?.id).toBe(first?.turnId)
  expect(kinds(await eventsOf(below.id))).toEqual(['turn.started', 'turn.finished'])
  // Before this it had only said hello.
  await vi.waitFor(async () => {
    const told = (await eventsOf(main.id)).flatMap(({ event }) => (event.type === 'turn.started' ? [event.woke] : []))
    expect(told).toEqual([
      undefined,
      expect.objectContaining({ tasks: [expect.objectContaining({ chatId: below.id })] }),
    ])
  }, PATIENTLY)
})

test('pressed twice, or in two windows at once, it is one end with one line, and an old Undo takes back no newer one', async () => {
  const { client, engine, task, stands, chatOf, eventsOf, done, notDone } = await world()
  const { id } = await task('Asks', 'Ask me')
  await stands(id, 'needs')
  const other = await connect(engine())
  const both = await Promise.all([done({ chatIds: [id, id] }), other.request('chat.done', { chatIds: [id] })])
  const [first, ...more] = both.flatMap((one) => one.done)
  expect([more, both.flatMap(({ left, asks }) => [...left, ...asks])]).toEqual([[], []])
  await vi.waitFor(async () => expect(kinds(await eventsOf(id)).slice(2)).toEqual(['DONE']), PATIENTLY)
  const old = first ?? { id, at: 0 }
  // Taken back in both as well, it is open once.
  await Promise.all([notDone(old), other.request('chat.notDone', { chats: [old] })])
  await stands(id, 'needs')
  await sleep(5)
  const [again] = (await done({ chatIds: [id] })).done
  expect(again?.at).toBeGreaterThan(old.at)
  expect(await notDone(old)).toEqual({ done: [], left: [{ id, why: DONE_AGAIN }] })
  expect((await chatOf(id)).state).toMatchObject(MARKED)
  expect(kinds(await eventsOf(id)).slice(2, 4)).toEqual(['DONE', 'NOT DONE'])
  // The button of the message box does the same, and both know of each other.
  await client().request('chat.enough', { id, on: false })
  await stands(id, 'needs')
  await client().request('chat.enough', { id, on: true })
  expect(await done({ chatIds: [id] })).toEqual({ done: [], left: [], asks: [] })
  expect((await chatOf(id)).state).toMatchObject(MARKED)
})

test('an app hears at once that the line of it is to come, and has that line before it hears that it is there', async () => {
  const { client, task, stands, done, notDone } = await world()
  const { id } = await task('Shop', 'Build it')
  await stands(id, 'needs')
  const heard: string[] = []
  const hears = (what: string) => {
    if (heard.at(-1) !== what) heard.push(what)
  }
  await client().watchEngine((change) => {
    if (change.kind !== 'chat' || change.chat.id !== id) return
    const { enough } = change.chat
    hears(enough ? (enough.untold ? 'is to come' : 'is there') : 'open')
  })
  await client().watch(id, 0, ({ event }) => {
    if (event.type === 'notice' && event.enough?.on) hears('the line')
  })
  const marked = await done({ chatIds: [id] })
  await vi.waitFor(() => expect(heard.at(-1)).toBe('is there'), PATIENTLY)
  expect(heard).toEqual(['is to come', 'the line', 'is to come', 'is there'])
  await notDone(...marked.done)
  expect(heard.at(-1)).toBe('open')
})

test('an app that lost its connection before the answer came asks once more, and has the same Undo then', async () => {
  const { client, engine, task, stands, done } = await world()
  const { id } = await task('Asks', 'Ask me')
  await stands(id, 'needs')
  const next = await connect(engine())
  const [once, back] = [{ once: randomUUID() }, { once: randomUUID() }]
  const marked = await client().request('chat.done', { chatIds: [id] }, once)
  expect(marked.done).toEqual([{ id, at: expect.any(Number) }])
  expect(await next.request('chat.done', { chatIds: [id] }, once)).toEqual(marked)
  // Another request finds it marked already, and has nothing to take back.
  expect(await done({ chatIds: [id] })).toEqual({ done: [], left: [], asks: [] })
  const taken = await client().request('chat.notDone', { chats: marked.done }, back)
  expect(taken).toEqual({ done: [id], left: [] })
  expect(await next.request('chat.notDone', { chats: marked.done }, back)).toEqual(taken)
  await stands(id, 'needs')
})

test('one of many that cannot be marked says why, and the others are marked all the same', async () => {
  const { client, task, stands, statesOf, done, notDone } = await world()
  const [asks, fresh, old] = await Promise.all([task('Asks', 'Ask me'), task('New', null), task('Old', 'Say hello')])
  await Promise.all([stands(asks.id, 'needs'), stands(old.id, 'done')])
  const marked = await done({ chatIds: [old.id] })
  await client().request('workspace.archive', { id: old.workspaceId })
  const gone = randomUUID()
  expect(await done({ chatIds: [gone, fresh.id, old.id, asks.id] })).toEqual({
    done: [{ id: asks.id, at: expect.any(Number) }],
    left: [
      { id: gone, why: IS_GONE },
      { id: fresh.id, why: NOTHING_YET },
      { id: old.id, why: '"Old" is archived already' },
    ],
    asks: [],
  })
  expect(await statesOf([asks.id, fresh.id])).toMatchObject([MARKED, { is: 'new' }])
  expect(await notDone(...marked.done, { id: gone, at: 1 })).toEqual({
    done: [],
    left: [
      { id: old.id, why: '"Old" is archived already' },
      { id: gone, why: IS_GONE },
    ],
  })
})
