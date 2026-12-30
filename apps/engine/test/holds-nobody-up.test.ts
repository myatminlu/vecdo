import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TurnEvent } from '@vecdo/protocol'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Context } from '../src/context.ts'
import { startEngine } from '../src/engine.ts'
import { atOnce, inPieces, OnceAtATime } from '../src/in-pieces.ts'
import { withoutSecrets } from '../src/masking.ts'
import { type DoneTurn, writesConversation, writesProgress } from '../src/reports.ts'
import { Store } from '../src/store.ts'
import { addAccount, collect, connect, ended, newChat, temporaryFolder } from './helpers.ts'
import { counted, longChat, writeChat } from './long-chat.ts'

// The engine has one thread. While it waits for a program, or writes the notes of a long chat, a message and an answer of
// the user wait too, in every chat. These tests count what it does then, and never how long that takes.

/** The programs that something waited for while nothing else could go on. */
const waitedFor = vi.hoisted(() => [] as string[])
vi.mock('../src/processes.ts', async (original) => {
  const real = await original<typeof import('../src/processes.ts')>()
  const told =
    <T extends (...all: never[]) => unknown>(start: T) =>
    (...all: Parameters<T>) => {
      waitedFor.push([all[0], ...(Array.isArray(all[1]) ? all[1] : [])].join(' '))
      return start(...all)
    }
  return { ...real, execFileSync: told(real.execFileSync as never), spawnSync: told(real.spawnSync as never) }
})

afterEach(() => vi.restoreAllMocks())

const adapters = () => {
  const echo = echoAdapter({ delayMs: 0 })
  return { echo, claude: echo, codex: echo, antigravity: echo }
}

/** The database of an engine that has ended, with tasks of one project whose chats have so many turns. */
async function tasksOf(...turns: number[]) {
  const dataDir = join(temporaryFolder(), 'data')
  const engine = await startEngine(dataDir, adapters())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const { project, ...first } = await newChat(client)
  const tasks = [first]
  while (tasks.length < turns.length) {
    const id = randomUUID()
    const workspace = await client.request('workspace.create', { id, projectId: project.id, name: `Task ${id}` })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Test' })
    tasks.push({ workspace, chat })
  }
  await engine.close()
  const events = tasks.map(({ chat }, n) => longChat(chat.id, turns[n] ?? 1, n + 1))
  for (const [n, { chat }] of tasks.entries()) writeChat(dataDir, chat.id, accountId, events[n] ?? [])
  const store = new Store(join(dataDir, 'data.db'))
  onTestFinished(() => store.close())
  return { store, context: new Context(store, join(dataDir, 'notes')), tasks, events }
}

test('the engine waits for no program while a turn starts and ends', async () => {
  const engine = await startEngine(join(temporaryFolder(), 'data'), adapters())
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const say = (text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text })
  await say('hello')
  await ended(events)
  waitedFor.length = 0
  await say('hello again')
  await ended(events, 2)
  await vi.waitFor(async () => {
    const [now] = await client.request('chat.list', {})
    expect(now?.status).toBe('finished')
  })
  expect(waitedFor).toEqual([])
})

/** The notes of a task as its agent finds them, and what it cost to write them. */
async function notesOf(context: Context, workspaceId: string) {
  const [folder = ''] = (await context.prepare(workspaceId)).writable
  const { work } = await counted(() => context.refresh(workspaceId))
  return { work, text: (name: string) => readFileSync(join(folder, name), 'utf8') }
}

test('the notes of a long task are those of all that it has, and reading it costs little', async () => {
  const { store, context, tasks, events } = await tasksOf(1_200, 12)
  const [long, short] = tasks
  if (!long || !short) throw new Error('Two tasks were made')
  const [ofLong, ofShort] = [await notesOf(context, long.workspace.id), await notesOf(context, short.workspace.id)]

  // The same as with all events of all turns.
  const done = store.listTurns(long.workspace.id).map(
    (turn): DoneTurn => ({
      ...{ turn, who: `${store.getAccount(turn.accountId).family} ${turn.model}`, commits: [] },
      events: store.readTurn(turn.id),
    }),
  )
  const progress = ofLong.text('progress.md')
  expect(progress).toBe(atOnce(writesProgress(done, { branch: long.workspace.branch, changed: [] })))
  for (const words of ['Also wrote while it worked', 'Checks run by Vecdo', 'Commands:'])
    expect(progress).toContain(words)
  expect(ofLong.text('conversation.md')).toBe(atOnce(writesConversation(done)))
  expect(ofLong.text('brief.md')).toContain('Question 1\n')

  // Of thousands of events a few for each turn, and all of only the last turns.
  const all = events[0]?.length ?? 0
  expect(all).toBeGreaterThan(20_000)
  expect(ofLong.work.rows).toBeLessThan(all / 2)
  expect(ofShort.work.rows).toBeLessThan(1_500)
})

test('no password stays in the notes because they are looked through part by part', async () => {
  const { store, context, tasks } = await tasksOf(1, 1)
  const [{ chat, workspace }, other] = tasks as [(typeof tasks)[number], (typeof tasks)[number]]
  const [last] = store.listTurns(workspace.id)
  if (!last) throw new Error('It has a turn')
  const says = (chatId: string, text: string) => {
    const id = randomUUID()
    const turn = store.startTurn({ id, chatId, accountId: last.accountId, model: 'any', text }, [], 'user')
    const events: TurnEvent[] = [
      { type: 'text.delta', text: `It says ${text}` },
      { type: 'message.added', id: randomUUID(), text: `Also: ${text}` },
      { type: 'tool.started', id, kind: 'command', title: `login --password ${'Sunshine77!'}` },
      { type: 'turn.finished' },
    ]
    for (const event of events) store.append(turn, event)
  }
  for (const text of [
    'The password is',
    'hunter-two!9 is what I meant',
    'Log in with password: Sunshine77! please',
    `my key:\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\nAAAA\n-----END OPENSSH PRIVATE KEY-----`,
    `${'long words '.repeat(700)}and DB_PASSWORD=Tr0ub4dor&3`,
    'password က Qwerty99!ပါ',
  ])
    says(chat.id, text)
  // Of each task the list of the project has the last result, in one line.
  says(other.chat.id, 'Log in with password: Sunshine77! please')
  const { text } = await notesOf(context, workspace.id)
  const ofProject = await context.read({ projectId: workspace.projectId })
  const project = ofProject.find(({ name }) => name === 'tasks.md')?.text ?? ''
  for (const note of [text('brief.md'), text('conversation.md'), text('progress.md'), project]) {
    expect(note).toContain('[hidden')
    for (const secret of ['Sunshine77', 'Tr0ub4dor', 'b3BlbnNzaC1rZXk', 'Qwerty99']) expect(note).not.toContain(secret)
    // Looked through once more as a whole, there is nothing more to hide.
    expect(withoutSecrets(note)).toBe(note)
  }
})

test('tasks that start together write the notes of their project once, not each its own time', async () => {
  const { store, context, tasks } = await tasksOf(...Array.from({ length: 12 }, () => 1))
  const looked = vi.spyOn(store, 'endsOfTurns')
  await Promise.all(tasks.map(({ workspace }) => context.refresh(workspace.id)))
  expect(looked).toHaveBeenCalledTimes(tasks.length)
})

test('long work lets everything else go on between its pieces, also several of them together', async () => {
  // Each piece takes 5 ms by this clock.
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const did: string[] = []
  function* work(name: string, pieces: number) {
    for (let piece = 0; piece < pieces; piece++) {
      now += 5
      did.push(name)
      yield
    }
    return name
  }
  let over = false
  const others = (async () => {
    while (!over) {
      did.push('-')
      await new Promise((resolve) => setImmediate(resolve))
    }
  })()
  expect(await Promise.all([inPieces(work('a', 7)), inPieces(work('b', 7))])).toEqual(['a', 'b'])
  over = true
  await others
  const line = did.join('')
  expect(line.replaceAll('-', '')).toHaveLength(14)
  // Never more than two pieces, 10 ms, before everything else had its turn.
  for (const together of line.split('-')) expect(together.length).toBeLessThanOrEqual(2)
  expect(atOnce(work('c', 3))).toBe('c')
})

test('work that is done once at a time has all that was there when it was asked for', async () => {
  const once = new OnceAtATime()
  let there = 0
  const saw: number[] = []
  const write = () =>
    once.do('notes', async () => {
      const now = there
      await new Promise((resolve) => setImmediate(resolve))
      saw.push(now)
      if (now === 2) throw new Error('The disk is full')
    })
  there = 1
  const first = [write(), write()]
  await new Promise<void>((resolve) => queueMicrotask(resolve))
  await Promise.resolve()
  // It runs now, and may have looked already: who asks from here on gets another one, together.
  there = 2
  const second = [write(), write(), write()].map((each) => each.catch((error: Error) => error.message))
  await Promise.all(first)
  expect(saw).toEqual([1])
  expect(await Promise.all(second)).toEqual(Array(3).fill('The disk is full'))
  // That it failed says nothing about the next one.
  there = 3
  await write()
  expect(saw).toEqual([1, 2, 3])
})
