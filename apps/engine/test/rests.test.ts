import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type AgentEvent, type Change, type Chat, PERMISSION, todoOf, waitsForUser } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { todoIn } from '../src/store.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// A turn whose agent has ended its answer and only waits for its commands in the background: the engine says so of the
// chat, and what the agent left to the user, so that the apps show the task as waiting for them and not as working.

const status = (...points: string[]) =>
  `\n\n\`\`\`vecdo-status\n${JSON.stringify({ decide: { title: 'Your decision', items: points } })}\n\`\`\`\n`
const job = (id: string) => ({ id, title: `Job ${id}`, since: 1 })
const waits = (...ids: string[]): AgentEvent => ({ type: 'jobs', jobs: ids.map(job), waiting: ids.length > 0 })
const says = (text: string): AgentEvent => ({ type: 'text.delta', text })

/** An agent that does what the test says, when it says it. */
function played() {
  const steps: (AgentEvent | null)[] = []
  let wake = () => {}
  const push = (...events: (AgentEvent | null)[]) => {
    steps.push(...events)
    wake()
  }
  const adapter: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run: () => ({
      stop: () => push(null),
      say: ({ id }) => {
        push({ type: 'message.read', id })
        return true
      },
      events: (async function* () {
        for (;;) {
          const step = steps.shift()
          if (step === null) return
          if (step) yield step
          else
            await new Promise<void>((resolve) => {
              wake = resolve
            })
        }
      })(),
    }),
  }
  return {
    adapter,
    play: (...events: AgentEvent[]) => push(...events),
    end: () => push({ type: 'turn.finished' }, null),
  }
}

async function setup() {
  const { adapter, play, end } = played()
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: adapter, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const heard: Chat[] = []
  await client.watchEngine((change: Change) => {
    if (change.kind === 'chat' && change.chat.id === chat.id) heard.push(change.chat)
  })
  const send = (text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text })
  const now = async () => {
    const found = (await client.request('chat.list', {})).find(({ id }) => id === chat.id)
    if (!found) throw new Error('The chat is gone')
    return found
  }
  const until = (check: (chat: Chat) => void) => vi.waitFor(async () => check(await now()), { timeout: 20_000 })
  return { client, chat, events, heard, send, now, until, play, end, accountId }
}

test('what the user has to do comes from the status of the answer: its first point in one line, and how many', () => {
  expect(todoIn(null)).toBeNull()
  expect(todoIn('Done.')).toBeNull()
  expect(todoIn(`Done.${status()}`)).toBeNull()
  expect(todoIn(`Look.${status('Sign in  to\nGitHub', 'Then allow it')}`)).toEqual({
    text: 'Sign in to GitHub',
    count: 2,
  })
  // It goes with every change of the chat, so it stays short.
  expect(todoIn(`Look.${status('x'.repeat(2_000))}`)?.text).toHaveLength(300)
  // The next answer behind it counts, also when that leaves nothing.
  expect(todoIn(`Look.${status('Sign in')}Thanks.${status('Allow it')}`)?.text).toBe('Allow it')
  expect(todoIn(`Look.${status('Sign in')}Thanks.${status()}`)).toBeNull()
})

test('a chat says that its agent only waits, and what the user has to do, until the agent goes on', async () => {
  const { heard, send, now, until, play, end, events } = await setup()
  await send('Release it')
  play(says('Working on it.'))
  await until((chat) => expect(chat.status).toBe('running'))
  // While the agent works there is nothing to say, also when a command of its own runs beside it.
  play({ type: 'jobs', jobs: [job('a')], waiting: false })
  expect((await now()).rests).toBeNull()

  play(says(status('Allow the dialog of macOS')), waits('a', 'b'))
  await until((chat) => expect(todoOf(chat)).not.toBeNull())
  const first = await now()
  // The turn still runs: it goes on by itself.
  expect(first).toMatchObject({
    ...{ status: 'running', rests: { jobs: 2, todo: { text: 'Allow the dialog of macOS', count: 1 } } },
  })
  expect(first.rests?.todo?.at).toBe(first.rests?.since)
  expect(waitsForUser(first)).toBe(true)
  // The apps hear of it without asking.
  await vi.waitFor(() => expect(heard.at(-1)?.rests).toEqual(first.rests))

  // One of its commands ended, and nothing else is new.
  play(waits('a'))
  await until((chat) => expect(chat.rests?.jobs).toBe(1))
  expect((await now()).rests).toEqual({ ...first.rests, jobs: 1 })

  // It goes on, looks, and still needs the same: it is the same thing to do, and no news.
  await new Promise((resolve) => setTimeout(resolve, 5))
  play(waits(), says('Not yet.'))
  await until((chat) => expect(chat.rests).toBeNull())
  play(says(status('Allow the dialog of macOS')), waits('c'))
  await until((chat) => expect(todoOf(chat)).not.toBeNull())
  const again = await now()
  expect(again.rests?.todo?.at).toBe(first.rests?.todo?.at)
  expect(again.rests?.since).toBeGreaterThan(first.rests?.since ?? 0)

  play(waits(), says('It is allowed.'))
  end()
  await ended(events)
  expect(await now()).toMatchObject({ status: 'finished', rests: null })
})

test('what the user writes answers it, and asked again after that it is new', async () => {
  const { send, now, until, play, end, events } = await setup()
  await send('Release it')
  play(says(status('Plug in the phone')), waits('a'))
  await until((chat) => expect(todoOf(chat)).not.toBeNull())
  const before = await now()
  await new Promise((resolve) => setTimeout(resolve, 5))
  await send('It is plugged in')
  await until((chat) => expect(chat.rests).toBeNull())
  play(says(status('Plug in the phone')), waits('a'))
  await until((chat) => expect(todoOf(chat)).not.toBeNull())
  const after = await now()
  expect(after.rests?.todo?.at).toBeGreaterThan(before.rests?.todo?.at ?? 0)
  expect(after.rests?.todo?.at).toBe(after.rests?.since)

  // What it asks next is what the user sees, although the agent used no tool in between.
  await send('It really is')
  await until((chat) => expect(chat.rests).toBeNull())
  play(says(status('Unlock the phone')), waits('a'))
  await until((chat) => expect(todoOf(chat)?.text).toBe('Unlock the phone'))
  end()
  await ended(events)
})

test('an answer that leaves nothing to the user is only something to read, also after it was marked unread', async () => {
  const { client, chat, send, now, until, play, end, events } = await setup()
  await send('Run the tests')
  play(says('They run, and I look at them after.'), waits('a', 'b'))
  await until((chat) => expect(chat.rests).not.toBeNull())
  const rests = (await now()).rests
  expect(rests).toMatchObject({ jobs: 2, todo: null })
  expect(waitsForUser(await now())).toBe(false)
  await client.request('chat.read', { id: chat.id, seq: Number.MAX_SAFE_INTEGER })
  // One of the commands ends after the answer, so the newest event is not the one to read.
  play(waits('a'))
  await until((chat) => expect(chat.lastSeq).toBeGreaterThan(rests?.seq ?? 0))
  const unread = await client.request('chat.unread', { id: chat.id })
  expect(unread.readSeq).toBe((rests?.seq ?? 0) - 1)
  end()
  await ended(events)
})

test('the answered decisions of one chat come without those of the others', async () => {
  const { client, chat, accountId } = await setup()
  const other = await newChat(client)
  const echo = await addAccount(client, 'echo')
  for (const { id } of [chat, other.chat]) {
    const events = await collect(client, id)
    const text = 'run git push origin main — Publishes it'
    await client.request('turn.start', { id: randomUUID(), chatId: id, accountId: echo, model: 'echo', text })
    await vi.waitFor(() => expect(events.some(({ event }) => event.type === 'decision.asked')).toBe(true), {
      timeout: 20_000,
    })
    const [asked] = await client.request('decision.list', { status: 'waiting', chatId: id })
    if (!asked) throw new Error('Nothing asked')
    await client.request('decision.answer', { id: asked.id, answer: PERMISSION.no })
    await ended(events)
  }
  expect(accountId).not.toBe(echo)
  expect(await client.request('decision.list', { status: 'answered' })).toHaveLength(2)
  const own = await client.request('decision.list', { status: 'answered', chatId: chat.id })
  // With what the user allowed or refused, which the events of the chat do not have.
  expect(own).toMatchObject([
    { chatId: chat.id, about: 'Publishes it', detail: expect.stringContaining('git push origin main') },
  ])
})
