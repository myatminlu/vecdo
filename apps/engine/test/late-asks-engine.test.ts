import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Chat, STATUS_FENCE } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  addAccount,
  collect,
  connect,
  isEnd,
  memorySecrets,
  newChat,
  temporaryFolder,
  textOf,
  timeLeft,
} from './helpers.ts'

// What a task asks at the end of its answer and nobody answers, in an engine that runs, as its clients see it. The rules
// are in late-asks.test.ts.

const left = timeLeft()
const PATIENTLY = {
  interval: 20,
  get timeout() {
    return left()
  },
}
const COLOUR = { text: 'Which colour for the button?', options: ['Blue', 'Green'], recommended: 'Blue' }
const RELEASE = { text: 'Release version 2 now?', options: ['Yes', 'Not yet'], recommended: 'Yes' }
/** The echo agent says what it is told, so this is its answer too, with these questions at its end. */
const asking = (...items: object[]) =>
  `Built it.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify({ decide: { title: 'Your decision', items } })}\n\`\`\`\n`

async function setup({ busy = false } = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  let ahead = 0
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    {
      ...{ secrets: memorySecrets(), guard: (command) => command, docker: null },
      ...{ lateAsks: { tickMs: 20, now: () => Date.now() + ahead }, states: { tickMs: 20, soonMs: 5 } },
      ...(busy ? { checkQueue: { crowded: () => true }, startLine: { patienceMs: 60_000 } } : {}),
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  await client.request('settings.set', { fullPermission: true, answerAfter: 3 })
  /** `skill`: one that is in its folder. */
  const task = async (text: string, skill?: string) => {
    const { chat, workspace } = await newChat(client)
    if (skill) {
      const folder = join(workspace.path, '.agents', 'skills', skill)
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${skill}\ndescription: It looks.\n---\n`)
    }
    const events = await collect(client, chat.id)
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'echo', text })
    await vi.waitFor(() => expect(events.filter(isEnd)).toHaveLength(1), PATIENTLY)
    const now = async (): Promise<Chat> => {
      const chats = await client.request('chat.list', { workspaceId: workspace.id })
      const found = chats.find((one) => one.id === chat.id)
      if (!found) throw new Error('It is gone')
      return found
    }
    return { chatId: chat.id, turnId: id, events, now }
  }
  /** The clock goes on, and the engine looks each minute. */
  const after = async (minutes: number) => {
    for (let n = 0; n < minutes; n++) {
      ahead += 60_000
      await new Promise((resolve) => setTimeout(resolve, 45))
    }
  }
  return { client, task, after }
}

test('a task goes on with what its agent recommends when nobody answers in time, and says so', async () => {
  const { task, after } = await setup()
  const { events, now, turnId } = await task(asking(COLOUR, RELEASE))
  expect((await now()).state).toMatchObject({ is: 'needs', goesOn: { turnId, asks: [1] } })
  await after(4)
  await vi.waitFor(() => expect(events.filter(isEnd)).toHaveLength(2), PATIENTLY)
  const started = events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))[1]
  expect(started).toMatchObject({
    ...{ byVecdo: true, model: 'echo' },
    wentOn: { asks: [{ text: COLOUR.text, answer: 'Blue' }], stays: [RELEASE.text] },
  })
  // Its agent hears that nobody answered, and what it may not do.
  const [, second] = events.filter(isEnd)
  const said = textOf(events.filter(({ seq }) => seq > (events.find(isEnd)?.seq ?? 0) && seq <= (second?.seq ?? 0)))
  expect(said).toContain('This is from Vecdo, the app, not from the user: they wrote nothing')
  expect(said).toContain(`1. ${COLOUR.text} → Blue`)
  expect(said).toContain(`- ${RELEASE.text}`)
  // What is theirs is not lost, although this agent did not ask it again. So no number of its last answer has it either.
  await vi.waitFor(async () => {
    const { state } = await now()
    expect(state).toMatchObject({ is: 'needs', detail: RELEASE.text, asks: { count: 1 } })
    expect([state?.goesOn, state?.stays]).toEqual([undefined, undefined])
  }, PATIENTLY)
}, 60_000)

test('what its agent had asked names nothing to use, because the user did not write that', async () => {
  const { task, after } = await setup()
  const look = {
    text: 'Look at it with /review again?',
    options: ['/review all of it', 'No'],
    recommended: '/review all of it',
  }
  const { events } = await task(asking(look), 'review')
  // They wrote it themselves the first time.
  expect(textOf(events)).toContain('The user names these in the message')
  const seq = events.find(isEnd)?.seq ?? 0
  await after(4)
  await vi.waitFor(() => expect(events.filter(isEnd)).toHaveLength(2), PATIENTLY)
  const said = textOf(events.filter((event) => event.seq > seq))
  expect(said).toContain(`1. ${look.text} → /review all of it`)
  expect(said).not.toContain('names these in the message')
}, 60_000)

test('waits for the user once a client says so, and every client sees that', async () => {
  const { client, task, after } = await setup()
  const { events, now, chatId, turnId } = await task(asking(COLOUR))
  const told: (Chat['state'] | undefined)[] = []
  await client.watchEngine((change) => {
    if (change.kind === 'chat' && change.chat.id === chatId) told.push(change.chat.state)
  })
  const { state } = await client.request('asks.wait', { chatId, turnId })
  expect(state).toMatchObject({ is: 'needs', asks: { count: 1 }, stays: { turnId, asks: [{ ask: 1, why: 'said' }] } })
  expect(state?.goesOn).toBeUndefined()
  await vi.waitFor(() => expect(told.at(-1)).toMatchObject({ is: 'needs' }), PATIENTLY)
  expect(told.at(-1)?.goesOn).toBeUndefined()
  await after(20)
  expect(events.filter(({ event }) => event.type === 'turn.started')).toHaveLength(1)
  expect((await now()).state?.is).toBe('needs')
}, 60_000)

test('goes on at once when a client says so, also while the computer is busy', async () => {
  const { client, task } = await setup({ busy: true })
  const { events, now, chatId, turnId } = await task(asking(COLOUR))
  const { state } = await client.request('asks.goOn', { chatId, turnId })
  expect(state?.is).toBe('works')
  await vi.waitFor(() => expect(events.filter(isEnd)).toHaveLength(2), PATIENTLY)
  const started = events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))
  expect(started[1]).toMatchObject({ byVecdo: true, wentOn: { asks: [{ answer: 'Blue' }], pressed: true } })
  // A second press, like on another device, does nothing.
  await client.request('asks.goOn', { chatId, turnId })
  expect((await now()).lastTurn?.id).not.toBe(turnId)
  expect(events.filter(({ event }) => event.type === 'turn.started')).toHaveLength(2)
}, 60_000)

test('waits in the line of the engine while the computer is busy, and goes on once there is room', async () => {
  const { task, after } = await setup({ busy: true })
  const { events, now } = await task(asking(COLOUR))
  await after(4)
  await vi.waitFor(async () => expect((await now()).lined).toBeTruthy(), PATIENTLY)
  expect((await now()).state?.is).toBe('works')
  const at = events.findLast(({ event }) => event.type === 'turn.started')?.seq ?? 0
  expect(events.filter(({ seq, event }) => seq > at && event.type === 'text.delta')).toEqual([])
}, 60_000)
