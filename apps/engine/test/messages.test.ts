import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatEvent, Family, Turn } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { Background, ClaudeAdapter, Inbox } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { conversation } from '../src/reports.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  newChat,
  notOnWindowsYet,
  temporaryFolder,
  textOf,
} from './helpers.ts'

// What the user writes while an agent works goes to it at its next step, without stopping it.

const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`fakes/${name}.mjs`, import.meta.url))]

/** Like echo, for a CLI that cannot take a message while it works. */
const deaf = (delayMs: number): AgentAdapter => {
  const echo = echoAdapter({ delayMs })
  return {
    ...echo,
    run: (input) => {
      const { events, stop } = echo.run(input)
      return { events, stop }
    },
  }
}

/** Echo that takes messages as `echo`, echo that cannot as `antigravity`, and the stand-ins for Claude and Codex. */
async function setup({
  echo = echoAdapter({ delayMs: 40 }),
  silenceMs,
}: {
  echo?: AgentAdapter
  silenceMs?: number
} = {}) {
  const folder = temporaryFolder()
  const guard = (command: string[]) => command
  const engine = await startEngine(
    join(folder, 'data'),
    {
      echo,
      antigravity: deaf(40),
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(folder, 'data/history'), linkDir: join(folder, 'data/links') },
        command: fake('claude'),
      }),
      codex: new CodexAdapter({ guard, command: fake('codex') }),
    },
    { secrets: memorySecrets(), guard, ...(silenceMs ? { silenceMs } : {}) },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const account = (family: Family) => {
    const home = join(folder, `${family}-home`)
    mkdirSync(home)
    return addAccount(client, family, family, home)
  }
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const send = (accountId: string, text: string, id: string = randomUUID()) =>
    client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text })
  const seen = (test: (event: ChatEvent['event']) => boolean) =>
    vi.waitFor(() => expect(events.some(({ event }) => test(event))).toBe(true), { timeout: 10_000 })
  return { client, account, chat, events, send, seen }
}

const added = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'message.added' ? [event] : []))
const read = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'message.read' ? [event.id] : []))
const starts = (events: ChatEvent[]) => events.filter(({ event }) => event.type === 'turn.started')

test('a message while the agent works reaches it at its next step, in the same turn', async () => {
  const { account, events, send, seen } = await setup()
  const echo = await account('echo')
  const turn = await send(echo, 'work 6')
  await seen((event) => event.type === 'tool.started')
  const message = randomUUID()
  const same = await send(echo, 'Use pnpm, not npm', message)
  expect(same.id).toBe(turn.id)
  // Repeating the request does not add it twice.
  expect((await send(echo, 'Use pnpm, not npm', message)).id).toBe(turn.id)
  await ended(events)

  expect(starts(events)).toHaveLength(1)
  expect(added(events)).toEqual([{ type: 'message.added', id: message, text: 'Use pnpm, not npm' }])
  expect(read(events)).toEqual([message])
  expect(textOf(events)).toBe('Ran 6 steps. Heard while working: Use pnpm, not npm.')
  // Stored before the agent took it in, and the steps went on meanwhile.
  const at = (type: string) => events.findIndex(({ event }) => event.type === type)
  expect(at('message.added')).toBeLessThan(at('message.read'))
  expect(events.at(-1)?.event.type).toBe('turn.finished')
})

test('what an agent cannot take in while it works goes to it after its run, still in the same turn', async () => {
  const { account, events, send, seen } = await setup()
  const deafOne = await account('antigravity')
  const turn = await send(deafOne, 'one two three four five six')
  await seen((event) => event.type === 'text.delta')
  expect((await send(deafOne, 'Also add a test')).id).toBe(turn.id)
  await ended(events)

  expect(starts(events)).toHaveLength(1)
  expect(read(events)).toEqual([added(events)[0]?.id])
  expect(textOf(events)).toBe(
    'one two three four five six' +
      'While you worked, the user wrote this. Take it into account and go on:\n\nAlso add a test',
  )
})

test('what the agent has not taken in when the turn is stopped goes with the next message', async () => {
  const { client, account, events, send } = await setup({ echo: echoAdapter({ delayMs: 60_000 }) })
  const slow = await account('echo')
  const turn = await send(slow, 'a long answer that takes its time')
  await send(slow, 'Never mind the colours')
  await client.request('turn.stop', { id: turn.id })
  await ended(events)
  expect(added(events)).toHaveLength(1)
  expect(read(events)).toEqual([])

  const next = events.length
  await send(await account('antigravity'), 'Go')
  await ended(events, 2)
  expect(textOf(events.slice(next))).toBe(
    '(While the last turn ran, the user also wrote this, which the agent did not get before it ended:\n\nNever mind the colours)\n\nGo',
  )
})

test('the notes of the task have what the user wrote while the agent worked', async () => {
  const { client, account, chat, events, send, seen } = await setup()
  const echo = await account('echo')
  await send(echo, 'work 4')
  await seen((event) => event.type === 'tool.started')
  await send(echo, 'Keep the old API')
  await ended(events)
  const { workspaceId } = (await client.request('chat.list', {})).find(({ id }) => id === chat.id) ?? {}
  const files = await client.request('context.read', { workspaceId })
  const text = (name: string) => files.find((file) => file.name === name)?.text ?? ''
  expect(text('brief.md')).toContain('work 4\n\nWhile it worked: Keep the old API')
  expect(text('progress.md')).toContain('Also wrote while it worked: Keep the old API')
  const turn: Turn = {
    ...{ id: randomUUID(), chatId: chat.id, accountId: echo, model: 'echo', effort: null, text: 'work 4' },
    ...{ about: null, status: 'finished', createdAt: 0, endedAt: 1, head: null, result: null, failure: null },
    byDecider: false,
  }
  expect(conversation([{ turn, who: 'Echo echo', events: events.map(({ event }) => event), commits: [] }])).toContain(
    '**User, while it worked:** Keep the old API',
  )
})

test('a key in what the user writes while the agent works is hidden in the notes too', async () => {
  const { client, account, chat, events, send, seen } = await setup()
  const echo = await account('echo')
  await send(echo, 'work 4')
  await seen((event) => event.type === 'tool.started')
  const key = `sk-ant-api03-${'k1L2'.repeat(10)}`
  await send(echo, `Use the key ${key}`)
  await ended(events)
  const notices = events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(notices).toEqual([expect.stringMatching(/^This message seems to have a key in it\. /)])
  const { workspaceId } = (await client.request('chat.list', {})).find(({ id }) => id === chat.id) ?? {}
  const brief = (await client.request('context.read', { workspaceId })).find(({ name }) => name === 'brief.md')
  expect(brief?.text).toContain('While it worked: Use the key [hidden key]')
  expect(brief?.text).not.toContain(key)
})

test('claude: a message goes to the queue of the CLI, which takes it in at the next step or in a round after', async () => {
  const { account, events, send, seen } = await setup()
  const claude = await account('claude')
  const turn = await send(claude, 'steps 3')
  const step = (n: number) => (event: ChatEvent['event']) =>
    event.type === 'text.delta' && event.text.trim() === `step ${n}`
  await seen(step(1))
  const early = randomUUID()
  await send(claude, 'early', early)
  await seen(step(3))
  const late = randomUUID()
  expect((await send(claude, 'late', late)).id).toBe(turn.id)
  await ended(events)

  expect(read(events)).toEqual([early, late])
  // The CLI answered the late one after its result, and the turn waited for it.
  expect(textOf(events).replace(/\s+/g, ' ')).toMatch(/^step 1 (heard early )?step 2 (heard early )?step 3 .*late$/)
  expect(events.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(1)
})

test('claude: the next message is answered also after a command was left running in the background', async () => {
  const { account, events, send } = await setup()
  const claude = await account('claude')
  await send(claude, 'background Render the frames')
  await ended(events)
  const turn = await send(claude, 'Is it done?')
  await ended(events, 2)

  // The CLI first reported the command as stopped, in a round without the message, and answered it in the next round.
  const second = events.filter(({ turnId }) => turnId === turn.id)
  expect(textOf(second)).toBe('background Render the frames|Is it done?')
  expect(second.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(1)
})

test('claude: the turn waits for a command the agent left running in the background, and the agent goes on after it', async () => {
  const { account, events, send, seen } = await setup()
  const claude = await account('claude')
  await send(claude, 'job 400 Render the final frames')
  await seen((event) => event.type === 'jobs' && event.waiting)
  expect(events.some(({ event }) => event.type === 'turn.finished')).toBe(false)
  await ended(events)

  const jobs = events.flatMap(({ event }) => (event.type === 'jobs' ? [event] : []))
  expect(jobs.map(({ jobs, waiting }) => [jobs.map(({ title }) => title), waiting])).toEqual([
    [['Render the final frames'], false],
    [['Render the final frames'], true],
    [[], false],
  ])
  // A new paragraph, because it is another round.
  expect(textOf(events).replace(/\s+/g, ' ')).toBe('it runs in the background and it has ended')
  expect(events.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(1)
})

test('claude: an agent that waits for its job longer than an agent may be silent is not taken for one that hangs', async () => {
  // Long enough for the CLI to start on a slow computer, and the job takes twice as long.
  const { account, events, send } = await setup({ silenceMs: 2_500 })
  const claude = await account('claude')
  await send(claude, 'job 5000 Render the final frames')
  await ended(events)
  expect(textOf(events).replace(/\s+/g, ' ')).toBe('it runs in the background and it has ended')
  expect(events.filter(({ event }) => event.type === 'turn.started')).toHaveLength(1)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
})

test('claude: a turn that waits for a command in the background can be stopped', async () => {
  const { client, account, events, send, seen } = await setup()
  const claude = await account('claude')
  const turn = await send(claude, 'job 60000 Watch for the dialog to be allowed')
  await seen((event) => event.type === 'jobs' && event.waiting)
  await client.request('turn.stop', { id: turn.id })
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
})

test('claude: the agent of a task is told that Vecdo waits for its jobs, and to watch instead of asking', async () => {
  const { account, events, send } = await setup()
  await send(await account('claude'), 'jobs told')
  await ended(events)
  expect(textOf(events)).toBe('told')
})

test('claude: a reviewer or the Decider does not wait for what it left running', () => {
  const line = JSON.stringify({
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: [{ task_id: 'b1', description: 'Run the tests', start_time: 5 }],
  })
  const looks = new Background(false)
  expect(looks.read(line)).toEqual([
    { type: 'jobs', jobs: [{ id: 'b1', title: 'Run the tests', since: 5 }], waiting: false },
  ])
  expect(looks.waits).toBe(false)
  const works = new Background(true)
  works.read(line)
  expect(works.waits).toBe(true)
  expect(works.waiting()).toEqual({
    type: 'jobs',
    jobs: [{ id: 'b1', title: 'Run the tests', since: 5 }],
    waiting: true,
  })
  // The agent works again: the CLI started another round.
  expect(works.read('{"type":"stream_event","event":{}}')).toEqual([
    { type: 'jobs', jobs: [{ id: 'b1', title: 'Run the tests', since: 5 }], waiting: false },
  ])
  expect(works.ended()).toEqual([{ type: 'jobs', jobs: [], waiting: false }])
  expect(new Background(true).ended()).toEqual([])
})

test('codex: a message is steered into the turn that runs', async () => {
  const { account, events, send, seen } = await setup()
  const codex = await account('codex')
  const turn = await send(codex, 'wait')
  await seen((event) => event.type === 'session.started')
  const message = randomUUID()
  expect((await send(codex, 'and use tabs', message)).id).toBe(turn.id)
  await seen((event) => event.type === 'message.read')
  expect(read(events)).toEqual([message])
  expect(events.some(({ event }) => event.type === 'turn.finished')).toBe(false) // it works on
})

test('claude: what the CLI says about its queue decides whether the run waits for another round', () => {
  const inbox = new Inbox()
  const frame = (uuid: string, state: string) =>
    JSON.stringify({ type: 'command_lifecycle', command_uuid: uuid, state })
  inbox.sent('u1', 'm1')
  // A version that says nothing about its queue is not waited for.
  expect(inbox.pending).toBe(false)
  expect(inbox.read(frame('the first message', 'started'))).toBeNull()
  expect(inbox.pending).toBe(true)
  expect(inbox.read(frame('u1', 'queued'))).toBeNull()
  expect(inbox.read(frame('u1', 'started'))).toBe('m1')
  expect(inbox.read(frame('u1', 'completed'))).toBeNull() // read once
  expect(inbox.pending).toBe(false)
  // A message the CLI did not take is not read, so the engine gives it after the run.
  inbox.sent('u2', 'm2')
  expect(inbox.read(frame('u2', 'cancelled'))).toBeNull()
  expect(inbox.pending).toBe(false)
  expect(inbox.read('{"type":"command_lifecycle", broken')).toBeNull()
  // The message that starts a run is waited for while it is in the queue, and is no message of the user that was read.
  inbox.sent('u3', null)
  expect(inbox.read(frame('u3', 'queued'))).toBeNull()
  expect(inbox.pending).toBe(true)
  expect(inbox.read(frame('u3', 'started'))).toBeNull()
  expect(inbox.pending).toBe(false)
})

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

notOnWindowsYet('files come with a message: kept outside the project, named in it, and shown in the chat', async () => {
  const { client, account, chat, events } = await setup()
  const echo = await account('echo')
  const picture = { id: randomUUID(), name: 'screen shot.png', mediaType: 'image/png', data: PIXEL }
  const notes = {
    id: randomUUID(),
    name: 'notes.txt',
    mediaType: 'text/plain',
    data: Buffer.from('hi').toString('base64'),
  }
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId: echo, model: 'any', text: 'Look at these' },
    attachments: [picture, notes],
  })
  await ended(events)
  const [started] = events
  expect(started?.event).toMatchObject({
    type: 'turn.started',
    attachments: [
      { id: picture.id, name: 'screen shot.png', mediaType: 'image/png', size: 70 },
      { id: notes.id, name: 'notes.txt', mediaType: 'text/plain', size: 2 },
    ],
  })
  expect(JSON.stringify(started?.event)).not.toContain(PIXEL) // the content is not in the chat
  // The agent got the words with the files, where they are kept.
  const said = textOf(events)
  expect(said).toMatch(/^Look at these\n\nThe user attached these files, which are kept outside the project\./)
  expect(said).toMatch(/- screen shot\.png: \/\S+\/attachments\/[\w-]+\/screen shot\.png/)
  expect(await client.request('attachment.read', { id: picture.id })).toEqual({
    name: 'screen shot.png',
    mediaType: 'image/png',
    data: PIXEL,
  })
  const tooLarge = { ...notes, id: randomUUID(), data: Buffer.alloc(11 * 1024 * 1024).toString('base64') }
  await expect(
    client.request('turn.start', {
      ...{ id: randomUUID(), chatId: chat.id, accountId: echo, model: 'any', text: 'Big' },
      attachments: [tooLarge],
    }),
  ).rejects.toMatchObject({ code: 'invalid' })
})

// Codex on Windows does not run there yet in this test, like the tests marked notOnWindowsYet.
const seeing = process.platform === 'win32' ? (['claude'] as const) : (['claude', 'codex'] as const)
test.each(seeing)('%s: a picture goes to the model itself', async (family) => {
  const { client, account, chat, events } = await setup()
  const id = await account(family)
  const picture = { id: randomUUID(), name: 'logo.png', mediaType: 'image/png', data: PIXEL }
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId: id, model: 'any', text: 'pictures' },
    attachments: [picture],
  })
  await ended(events)
  expect(textOf(events)).toBe(family === 'claude' ? `pictures: image/png ${PIXEL.length}` : 'pictures: logo.png')
})
