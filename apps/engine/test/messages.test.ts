import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type ChatEvent, CONTINUE, type Family, type Turn } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { Background, ClaudeAdapter, Inbox } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Backups } from '../src/backups.ts'
import { startEngine } from '../src/engine.ts'
import { conversation } from '../src/reports.ts'
import { ASKED_INSTRUCTIONS } from '../src/vecdo-bot-words.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'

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

/** Echo that is the independent check too, which finds in "Go on" that they want the work to go on after a stop. */
const letsGoOn = (): AgentAdapter => {
  const echo = echoAdapter({ delayMs: 40 })
  const text = JSON.stringify({ says: 'yes', words: 'Go on', why: 'They want it to go on.' })
  return { ...echo, run: (input) => echo.run(input.instructions === ASKED_INSTRUCTIONS ? { ...input, text } : input) }
}

/** Echo that takes messages as `echo`, echo that cannot as `antigravity`, and the stand-ins for Claude and Codex. */
async function setup({
  echo = echoAdapter({ delayMs: 40 }),
  silenceMs,
  wakeMs,
}: {
  echo?: AgentAdapter
  silenceMs?: number
  wakeMs?: number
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
        checkDir: join(folder, 'data/cli'),
        tmpDir: join(folder, 'data/claude-tmp'),
        command: fake('claude'),
        ...(wakeMs ? { wakeMs } : {}),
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
  /** What the CLIs said, as the engine keeps it. */
  const heard = () => {
    const logs = join(folder, 'data/logs')
    return readdirSync(logs).map((name) => readFileSync(join(logs, name), 'utf8'))
  }
  return { client, account, chat, events, send, seen, heard }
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

const { settleEnv } = Backups.prototype

/** In the moment in which the next turn ends: its agent is done, and Vecdo still looks what became of the env files. */
function asItEnds(events: ChatEvent[], does: (turnId: string) => Promise<unknown>) {
  // Vecdo looks once more after a turn has ended, which on a slow computer comes only now for the turn before.
  const before = new Set(events.map(({ turnId }) => turnId))
  let next = true
  const settles = vi.spyOn(Backups.prototype, 'settleEnv').mockImplementation(async function (this: Backups, id) {
    if (next && !before.has(id)) {
      next = false
      await does(id)
    }
    return settleEnv.call(this, id)
  })
  onTestFinished(() => settles.mockRestore())
}

test('what the user writes in the moment in which a turn ends is read in it too, and never left there', async () => {
  const { account, events, send } = await setup()
  const echo = await account('echo')
  const message = randomUUID()
  asItEnds(events, () => send(echo, 'And use tabs', message))
  const turn = await send(echo, 'Use pnpm')
  await ended(events)

  expect(added(events)).toEqual([{ type: 'message.added', id: message, text: 'And use tabs' }])
  expect(events.every(({ turnId }) => turnId === turn.id)).toBe(true)
  expect(read(events)).toEqual([message])
  expect(textOf(events)).toContain('the user wrote this. Take it into account and go on:\n\nAnd use tabs')
  expect(events.at(-1)?.event.type).toBe('turn.finished')
})

test.each([
  ['Pause', 'turn.paused'],
  ['Stop', 'turn.stopped'],
])(
  'what they write there is not left behind by a turn that says "Done" when they press %s right after it',
  async (press, end) => {
    const { client, account, chat, events, send } = await setup({ echo: letsGoOn() })
    const echo = await account('echo')
    const stops: Promise<unknown>[] = []
    const presses = async (id: string) => {
      if (press === 'Pause') return client.request('pause.start', { id: randomUUID(), chatIds: [chat.id] })
      // Stop is answered when the turn has ended, which waits for this: only until the engine has heard of it.
      stops.push(client.request('turn.stop', { id }))
      await client.request('pause.look', { chatIds: null })
    }
    asItEnds(events, async (id) => {
      await send(echo, 'And use tabs')
      await presses(id)
    })
    await send(echo, 'Use pnpm')
    await ended(events)
    expect(read(events)).toEqual([])
    expect(events.at(-1)?.event.type).toBe(end)

    const from = events.length
    if (press === 'Pause') await client.request('pause.resume', { id: randomUUID(), chatIds: [chat.id] })
    else await send(echo, 'Go on')
    await ended(events, 2)
    expect(textOf(events.slice(from))).toContain('And use tabs')

    // With nothing left to read it is done, whatever they press then, and Resume does not start it again. Their press
    // stands all the same, so nobody else begins there by itself.
    asItEnds(events, presses)
    await send(echo, 'Thanks')
    await ended(events, 3)
    expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
    await Promise.all(stops)
    const [now] = (await client.request('chat.list', {})).filter(({ id }) => id === chat.id)
    expect(now).toMatchObject({ status: 'finished', enough: { now: true } })
    await client.request('pause.resume', { id: randomUUID(), chatIds: null })
    expect(starts(events)).toHaveLength(3)
  },
)

test('what the agent has not taken in when the turn is stopped goes with the next message', async () => {
  const slowly = echoAdapter({ delayMs: 60_000 })
  // Its CLI has taken up what the turn began with, as the real ones say at once.
  const echo: AgentAdapter = {
    ...slowly,
    run: (input) => {
      const run = slowly.run(input)
      const events = async function* () {
        yield { type: 'session.started' as const, nativeSessionId: 'slow' }
        yield* run.events
      }
      return { ...run, events: events() }
    },
  }
  const { client, account, events, send, seen } = await setup({ echo })
  const slow = await account('echo')
  const turn = await send(slow, 'a long answer that takes its time')
  await seen((event) => event.type === 'session.started')
  await send(slow, 'Never mind the colours')
  await client.request('turn.stop', { id: turn.id })
  await ended(events)
  expect(added(events)).toHaveLength(1)
  expect(read(events)).toEqual([])

  const next = events.length
  await send(await account('antigravity'), 'Go')
  await ended(events, 2)
  const stopped =
    'at … the user had stopped the work here. When this message only asks something, answer it, change nothing, and it stays so. Go on with the work only as far as the message asks for it.'
  expect(textOf(events.slice(next)).replace(/\bat \d{4}(-\d\d){2} \d\d:\d\d /, 'at … ')).toBe(
    `(While the last turn ran, the user also wrote this, which the agent did not get before it ended:\n\nNever mind the colours)\n\n(Vecdo, the app: ${stopped})\n\nGo`,
  )
})

/** An agent whose CLI does not start while `is.broken`, with all that it was given. */
function breaks(works = echoAdapter({ delayMs: 1 })) {
  const inputs: TurnInput[] = []
  const is = { broken: true }
  const echo: AgentAdapter = {
    ...works,
    run: (input) => {
      inputs.push(input)
      const events = async function* () {
        yield { type: 'turn.failed' as const, reason: 'invalid' as const, message: 'It did not start' }
      }
      return is.broken ? { events: events(), stop: () => {} } : works.run(input)
    },
  }
  return { echo, is, inputs }
}

/** What a text has of these words: all of them, each once and in this order. */
function hasInOrder(text: string, words: string[]) {
  const places = words.map((each) => {
    expect(text.split(each), each).toHaveLength(2)
    return text.indexOf(each)
  })
  expect(places).toEqual(places.toSorted((a, b) => a - b))
}

test('what no agent had begun with comes again with its files, however many turns ended before that', async () => {
  const { echo, is, inputs } = breaks()
  const { client, account, chat, events, send } = await setup({ echo })
  const id = await account('echo')
  await send(id, 'Paint the door')
  await ended(events)
  const data = Buffer.from('a picture').toString('base64')
  const picture = { id: randomUUID(), name: 'door.png', mediaType: 'image/png', data }
  const second = { id: randomUUID(), chatId: chat.id, accountId: id, model: 'any', text: 'Like this' }
  await client.request('turn.start', { ...second, attachments: [picture] })
  await ended(events, 2)
  await send(id, CONTINUE)
  await ended(events, 3)
  is.broken = false
  await send(id, 'And the wall')
  await ended(events, 4)

  const { text = '', attachments = [] } = inputs.at(-1) ?? {}
  hasInOrder(text, ['Paint the door', 'Like this', 'door.png: ', 'This comes now:', 'And the wall'])
  expect(text.match(/cut off before any agent had begun with it, by an error: It did not start\./g)).toHaveLength(2)
  // Vecdo's words to go on say nothing of their own.
  expect(text).not.toContain(CONTINUE)
  expect(attachments).toEqual([expect.objectContaining({ name: 'door.png', mediaType: 'image/png' })])
  expect(readFileSync(attachments[0]?.path ?? '', 'utf8')).toBe('a picture')

  // This one took it all up, so nothing of it comes a second time.
  await send(id, 'Thanks')
  await ended(events, 5)
  expect(inputs.at(-1)?.text).toBe('Thanks')
  expect(inputs.at(-1)?.attachments).toEqual([])
})

test('the same words about other lines or in reply to another message are another message, and none of them is lost', async () => {
  const { echo, is, inputs } = breaks()
  const { client, account, chat, events, send } = await setup({ echo })
  const id = await account('echo')
  const say = (text: string, more: object) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: id, model: 'any', text, ...more })
  await say('Fix this', { about: { path: 'door.ts', from: 1, to: 2 } })
  await ended(events)
  is.broken = false
  await say('Fix this', { about: { path: 'wall.ts', from: 5, to: 9 } })
  await ended(events, 2)
  hasInOrder(inputs.at(-1)?.text ?? '', ['door.ts', 'This comes now:', 'wall.ts'])
  expect(inputs.at(-1)?.text.split('Fix this')).toHaveLength(3)

  await send(id, 'Shall I paint the door?')
  await ended(events, 3)
  await send(id, 'Shall I paint the wall?')
  await ended(events, 4)
  const seqOf = (words: string) =>
    events.find(({ event }) => event.type === 'turn.started' && event.text.includes(words))?.seq
  is.broken = true
  await say('Yes, do that', { replyTo: { seq: seqOf('the door') } })
  await ended(events, 5)
  is.broken = false
  await say('Yes, do that', { replyTo: { seq: seqOf('the wall') } })
  await ended(events, 6)
  hasInOrder(inputs.at(-1)?.text ?? '', ['Shall I paint the door?', 'This comes now:', 'Shall I paint the wall?'])
  expect(inputs.at(-1)?.text.split('Yes, do that')).toHaveLength(3)

  // Nor is one that nobody can tell from the first: only that it says the same is told.
  is.broken = true
  await send(id, 'One more row')
  await ended(events, 7)
  is.broken = false
  await send(id, 'One more row')
  await ended(events, 8)
  expect(inputs.at(-1)?.text.split('One more row')).toHaveLength(3)
  expect(inputs.at(-1)?.text).toContain('have the same words')
})

test('a message that a client says is an earlier one sent once more comes once, but for what only the first one had', async () => {
  const { echo, is, inputs } = breaks()
  const { client, account, chat, events, send } = await setup({ echo })
  const id = await account('echo')
  const say = async (text: string, again?: string, more: object = {}) => {
    const turn = { id: randomUUID(), chatId: chat.id, accountId: id, model: 'any', text, ...more }
    await client.request('turn.start', { ...turn, ...(again ? { again } : {}) })
    return turn.id
  }
  const about = { path: 'door.ts', from: 1, to: 2 }
  const first = await say('Paint the door', undefined, { about })
  await ended(events)
  const second = await say('Paint the door', first, { about })
  await ended(events, 2)
  is.broken = false
  await say('Paint the door', second, { about })
  await ended(events, 3)
  expect(inputs.at(-1)?.text.split('Paint the door')).toHaveLength(2)
  expect(inputs.at(-1)?.text).not.toContain('This comes now:')

  // The one that is sent once more may lack what came with the first, like its picture: then both come.
  is.broken = true
  const data = Buffer.from('a picture').toString('base64')
  const attachments = [{ id: randomUUID(), name: 'wall.png', mediaType: 'image/png', data }]
  const third = await say('Like this', undefined, { attachments })
  await ended(events, 4)
  is.broken = false
  await say('Like this', third)
  await ended(events, 5)
  hasInOrder(inputs.at(-1)?.text ?? '', ['wall.png: ', 'This comes now:'])
  expect(inputs.at(-1)?.attachments).toEqual([expect.objectContaining({ name: 'wall.png' })])

  // And another message is never left out because one says that it is that one.
  is.broken = true
  const fourth = await send(id, 'Paint the fence')
  await ended(events, 6)
  is.broken = false
  await say('Paint the gate', fourth.id)
  await ended(events, 7)
  hasInOrder(inputs.at(-1)?.text ?? '', ['Paint the fence', 'This comes now:', 'Paint the gate'])
})

test('to go on says nothing of its own, but the lines that the user had selected with it are not lost', async () => {
  const { echo, is, inputs } = breaks()
  const { client, account, chat, events, send } = await setup({ echo })
  const id = await account('echo')
  const goOn = { id: randomUUID(), chatId: chat.id, accountId: id, model: 'any', text: CONTINUE }
  await client.request('turn.start', { ...goOn, about: { path: 'door.ts', from: 1, to: 2 } })
  await ended(events)
  is.broken = false
  await send(id, 'And the wall')
  await ended(events, 2)
  hasInOrder(inputs.at(-1)?.text ?? '', ['door.ts', 'This comes now:', 'And the wall'])
})

test('what the user wrote meanwhile counts as read only once the agent goes on with it, so a run that does not start loses nothing', async () => {
  const { echo, is, inputs } = breaks(deaf(40))
  is.broken = false
  const { account, events, send, seen } = await setup({ echo })
  const id = await account('echo')
  await send(id, 'one two three four five six')
  await seen((event) => event.type === 'text.delta')
  await send(id, 'Also add a test')
  is.broken = true
  await ended(events)
  expect(inputs.at(-1)?.text).toContain('Also add a test')
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.failed', message: 'It did not start' })
  expect(read(events)).toEqual([])

  is.broken = false
  await send(id, 'Go')
  await ended(events, 2)
  hasInOrder(inputs.at(-1)?.text ?? '', ['Also add a test', 'Go'])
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
  expect(brief?.text).toContain('While it worked: Use the key 🔑 anthropic-key (hidden)')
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

// The CLI first reports the commands as stopped, in a round without the message, and answers it in the next round. That
// first round is over before it has read the message at all, or while the message is in its queue. The first is how a
// task said "Done" after Resume and had done nothing.
test.each([
  ['before it has read the message', 'background Render the frames'],
  ['of several commands', 'background Render the frames\nWatch the CI'],
  ['while the message is in its queue', 'background Render the frames, read first'],
])('claude: a round of the CLI for what was left in the background is not the end: %s', async (_, first) => {
  const { account, events, send } = await setup()
  const claude = await account('claude')
  await send(claude, first)
  await ended(events)
  const turn = await send(claude, 'Is it done?')
  await ended(events, 2)

  const second = events.filter(({ turnId }) => turnId === turn.id)
  expect(textOf(second)).toBe(`${first.replaceAll('\n', '|')}|Is it done?`)
  expect(second.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(1)
  expect(second.some(({ event }) => event.type === 'retry')).toBe(false)
})

test('claude: what it had not read yet when the task was paused comes again, also after that round of the CLI', async () => {
  const { account, client, chat, events, send, heard } = await setup()
  const claude = await account('claude')
  await send(claude, 'background Render the frames, no answer')
  await ended(events)
  // The CLI has reported the command, and waits for Anthropic before it reads the message.
  await send(claude, 'Use pnpm, not npm')
  await vi.waitFor(() => expect(heard().join('\n')).toContain('unfinished_at_resume'), { timeout: 10_000 })
  await client.request('pause.start', { id: randomUUID(), chatIds: [chat.id] })
  await ended(events, 2)
  expect(events.at(-1)?.event.type).toBe('turn.paused')

  const from = events.length
  await client.request('pause.resume', { id: randomUUID(), chatIds: [chat.id] })
  await ended(events, 3)
  const words = textOf(events.slice(from))
  expect(words).toContain('Use pnpm, not npm')
  expect(words).toContain('cut off before any agent had begun with it')
  expect(words).toContain(CONTINUE)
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

/** What "leaves" of the stand-in for Claude says of its commands in the background and of the CLI. */
const leaves = (plan: object) => `leaves ${JSON.stringify(plan)}`
const said = (events: ChatEvent[]) => textOf(events).replace(/\s+/g, ' ')
const ends = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (/^turn\.(finished|failed|stopped|paused)$/.test(event.type) ? [event.type] : []))

test('claude: a turn goes on when its command in the background ends while the agent writes its last answer', async () => {
  const { client, account, chat, events, send } = await setup()
  const report = '```vecdo-status\n{"deliver": {"items": [{"link": "https://example.com/pull/31"}]}}\n```'
  const plan = {
    jobs: ['Watch the checks'],
    end: 'during',
    runs: 'echo on',
    says: `I go on when it ends.\n\n${report}\n`,
  }
  await send(await account('claude'), leaves(plan))
  await ended(events)

  // The CLI began another round right after its result, in which the agent could still use its tools.
  expect(said(events)).toMatch(/^I go on when it ends\. .* and it went on$/)
  expect(ends(events)).toEqual(['turn.finished'])
  expect((await client.request('chat.list', {})).find(({ id }) => id === chat.id)?.status).toBe('finished')
  // What the first answer handed over is not lost with the second, which names nothing.
  const handed = events.flatMap(({ event }) => (event.type === 'delivered' ? [event.items] : []))
  expect(handed.at(-1)).toMatchObject([{ kind: 'link', url: 'https://example.com/pull/31' }])
})

test.each(['during', 'after'])(
  'claude: several commands that end together %s the answer wake the agent',
  async (end) => {
    // The CLI ends a round for each of them, of which only the last asks the model: none of those is the end of the turn.
    const { account, events, send } = await setup()
    await send(await account('claude'), leaves({ jobs: ['Build', 'Lint', 'Test'], end, runs: 'echo on' }))
    await ended(events)
    expect(said(events)).toBe('it runs in the background and it went on')
    expect(ends(events)).toEqual(['turn.finished'])
  },
)

// Longer than a test may take: a turn that waited for this would not end in time.
const NEVER_MS = 60 * 60_000

test.each([true, false])(
  'claude: what the agent has heard of is not waited for, when the CLI says its state: %s',
  async (states) => {
    const { account, events, send } = await setup({ wakeMs: NEVER_MS })
    await send(await account('claude'), leaves({ jobs: ['Build'], end: 'before', states }))
    await ended(events)
    expect(said(events)).toBe('it runs in the background')
    expect(ends(events)).toEqual(['turn.finished'])
    expect(events.some(({ event }) => event.type === 'jobs' && event.waiting)).toBe(false)
  },
)

test('claude: a CLI that does not say its state goes on too, and one that lists no commands ends as before', async () => {
  const { account, events, send } = await setup({ wakeMs: NEVER_MS })
  const claude = await account('claude')
  await send(claude, leaves({ jobs: ['Build', 'Test'], end: 'during', runs: 'echo on', states: false }))
  await ended(events)
  expect(said(events)).toBe('it runs in the background and it went on')

  const from = events.length
  await send(claude, leaves({ jobs: ['Build'], end: 'during', runs: 'echo on', states: false, lists: false }))
  await ended(events, 2)
  expect(said(events.slice(from))).toBe('it runs in the background')
  expect(ends(events)).toEqual(['turn.finished', 'turn.finished'])
})

test.each(['during', 'after'])(
  'claude: a CLI that does not go on after a command that ended %s the answer does not hold the turn',
  async (end) => {
    const { account, events, send } = await setup({ wakeMs: 300 })
    await send(await account('claude'), leaves({ jobs: ['Build'], end, wakes: false }))
    await ended(events)
    expect(said(events)).toBe('it runs in the background')
    expect(ends(events)).toEqual(['turn.finished'])
    // Nothing is left that a client would show as running.
    expect(events.findLast(({ event }) => event.type === 'jobs')?.event).toEqual({
      type: 'jobs',
      jobs: [],
      waiting: false,
    })
  },
)

test('claude: a message written while a command ends is answered in the same turn, after what the command brought', async () => {
  const { account, events, send, seen } = await setup()
  const claude = await account('claude')
  const turn = await send(claude, leaves({ jobs: ['Build'], end: 'during', until: 'message' }))
  await seen((event) => event.type === 'text.delta')
  const message = randomUUID()
  expect((await send(claude, 'and lint it', message)).id).toBe(turn.id)
  await ended(events)
  expect(said(events)).toBe('it runs in the background and it has ended heard and lint it')
  expect(read(events)).toEqual([message])
  expect(ends(events)).toEqual(['turn.finished'])
})

test('claude: a turn whose agent is about to go on can be stopped, paused and written to', async () => {
  const { client, account, chat, events, send, seen } = await setup({ wakeMs: NEVER_MS })
  const claude = await account('claude')
  const waits = leaves({ jobs: ['Build'], end: 'during', wakes: false })
  const waiting = (from: number) =>
    vi.waitFor(
      () => expect(events.slice(from).some(({ event }) => event.type === 'jobs' && event.waiting)).toBe(true),
      {
        timeout: 10_000,
      },
    )
  const { id } = await send(claude, waits)
  await waiting(0)
  await client.request('turn.stop', { id })
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })

  const from = events.length
  await send(claude, waits)
  await waiting(from)
  await client.request('pause.start', { id: randomUUID(), chatIds: [chat.id], except: [] })
  await seen((event) => event.type === 'turn.paused')
  expect(ends(events)).toEqual(['turn.stopped', 'turn.paused'])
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
  expect(works.waiting()).toEqual([
    { type: 'jobs', jobs: [{ id: 'b1', title: 'Run the tests', since: 5 }], waiting: true },
  ])
  // What an agent that it started says is no other round of its own.
  expect(works.read('{"type":"stream_event","event":{},"parent_tool_use_id":"t1"}')).toEqual([])
  // The agent works again: the CLI started another round.
  expect(works.read('{"type":"stream_event","event":{}}')).toEqual([
    { type: 'jobs', jobs: [{ id: 'b1', title: 'Run the tests', since: 5 }], waiting: false },
  ])
  expect(works.ended()).toEqual([{ type: 'jobs', jobs: [], waiting: false }])
  expect(new Background(true).ended()).toEqual([])
  // Nor for the end of one of them that the agent has not heard of.
  const none = JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })
  for (const one of [looks, works]) {
    one.read(line)
    one.read(none)
  }
  expect([looks.waits, works.waits]).toEqual([false, true])
})

test('claude: an agent that it started itself works in the background, and a command there may only wait', () => {
  const task = (task_type: string, n: number) => ({
    task_id: `t${n}`,
    task_type,
    description: task_type,
    start_time: n,
  })
  const tasks = ['local_bash', 'local_agent', 'monitor'].map(task)
  const events = new Background(true).read(
    JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks }),
  )
  expect(events).toMatchObject([{ type: 'jobs', jobs: [{ id: 't0' }, { id: 't1', works: true }, { id: 't2' }] }])
  expect(events.flatMap((event) => (event.type === 'jobs' ? event.jobs.map(({ works }) => works) : []))).toEqual([
    ...[undefined, true, undefined],
  ])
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

test('claude: a CLI that names what it can do has a message from the moment it was sent, also before it has read it', () => {
  const start = JSON.stringify({ type: 'system', subtype: 'init', capabilities: ['x', 'msg_lifecycle_v1'], tools: [] })
  const inbox = new Inbox()
  inbox.sent('u1', null)
  // Words of a command that only name it are no such line.
  const summary = 'grep "msg_lifecycle_v1" src'
  expect(inbox.read(JSON.stringify({ type: 'system', subtype: 'task_notification', summary }))).toBeNull()
  expect(inbox.pending).toBe(false)
  expect(inbox.read(start)).toBeNull()
  expect([inbox.pending, inbox.begun]).toEqual([true, false])
  const frame = (state: string) => JSON.stringify({ type: 'command_lifecycle', command_uuid: 'u1', state })
  inbox.read(frame('queued'))
  expect([inbox.pending, inbox.begun]).toEqual([true, false])
  inbox.read(frame('started'))
  expect([inbox.pending, inbox.begun]).toEqual([false, true])
  // The next round names it again, and nothing waits any more.
  inbox.read(start)
  expect(inbox.pending).toBe(false)
})

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test('files come with a message: kept outside the project, named in it, and shown in the chat', async () => {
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
  expect(said).toMatch(/- screen shot\.png: \S+[\\/]attachments[\\/][\w-]+[\\/]screen shot\.png/)
  expect(await client.request('attachment.read', { id: picture.id })).toMatchObject({
    name: 'screen shot.png',
    mediaType: 'image/png',
    data: PIXEL,
    path: expect.stringMatching(/screen shot\.png$/),
  })
  const tooLarge = { ...notes, id: randomUUID(), data: Buffer.alloc(11 * 1024 * 1024).toString('base64') }
  await expect(
    client.request('turn.start', {
      ...{ id: randomUUID(), chatId: chat.id, accountId: echo, model: 'any', text: 'Big' },
      attachments: [tooLarge],
    }),
  ).rejects.toMatchObject({ code: 'invalid' })
})

test.each(['claude', 'codex'] as const)('%s: a picture goes to the model itself', async (family) => {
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
