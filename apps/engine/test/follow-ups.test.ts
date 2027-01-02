import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type ChatEvent, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { isDue, WAITS_FOR_THEM } from '../src/enough-words.ts'
import { timeOf } from '../src/follow-ups.ts'
import { ASKED_INSTRUCTIONS } from '../src/vecdo-bot-words.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

// What an agent looks at again later: Vecdo goes on in the same chat at its time, once, and one that only reads can
// change nothing, also when a limit comes in between.

const DAY = 24 * 60 * 60_000
const PATIENTLY = { timeout: 15_000, interval: 50 }
const tool = (name: string, args: object) => `tool ${name} ${JSON.stringify(args)}`
const local = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

async function setup() {
  const clock = { now: Date.now() }
  const inputs: TurnInput[] = []
  const limit = { next: false }
  const broken = { next: false }
  /** What the independent check finds in words of the user, once that is known. */
  const check = { finds: null as Promise<string> | null }
  const echo = echoAdapter({ delayMs: 0 })
  const adapter: AgentAdapter = {
    ...echo,
    run(input) {
      inputs.push(input)
      const { finds } = check
      if (finds && input.instructions === ASKED_INSTRUCTIONS) {
        const events = (async function* () {
          yield { type: 'text.delta' as const, text: await finds }
          yield { type: 'turn.finished' as const }
        })()
        return { events, stop() {} }
      }
      if (!limit.next && !broken.next) return echo.run(input)
      const end = limit.next
        ? { reason: 'limit' as const, message: 'At the limit' }
        : { reason: 'invalid' as const, message: 'It broke' }
      Object.assign(limit.next ? limit : broken, { next: false })
      const events = (async function* () {
        yield { type: 'turn.failed' as const, ...end }
      })()
      return { events, stop() {} }
    },
  }
  const data = join(temporaryFolder(), 'data')
  const open = () =>
    startEngine(
      data,
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      {
        ...{
          guard: (command: string[]) => command,
          secrets: memorySecrets(),
          goOnRetryMs: 50,
          startLine: { gapMs: 0 },
        },
        automations: { tickMs: 40, now: () => clock.now },
      },
    )
  const engine = await open()
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'echo', 'Main')
  await client.request('account.check', { id: accountId })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Memory' },
  })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Memory' })
  const events: ChatEvent[] = await collect(client, chat.id)
  const start = (text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  const say = async (text: string) => {
    const from = events.length
    const turns = events.filter(({ event }) => event.type === 'turn.started').length
    await start(text)
    await ended(events, turns + 1)
    return textOf(events.slice(from))
  }
  const list = () => client.request('followup.list', {})
  const followUp = (task = 'cat README.md', changes = false) =>
    say(tool('follow_up', { when: local(clock.now + 6 * DAY), title: 'Check the logs', task, changes }))
  return { client, clock, inputs, limit, broken, check, accountId, workspace, chat, events, start, say, list, followUp }
}

test('a follow-up that only reads is planned without a question, and goes on in its chat once, at its time', async () => {
  const { client, clock, inputs, chat, events, list, followUp } = await setup()
  expect(await followUp('Read the logs of the server')).toContain('Vecdo starts it here by itself then')
  expect(await client.request('decision.list', {})).toEqual([])
  const [planned] = await list()
  expect(planned).toMatchObject({ chatId: chat.id, title: 'Check the logs', status: 'waiting', onlyReads: true })
  expect(events.some(({ event }) => event.type === 'followup' && event.id === planned?.id)).toBe(true)

  clock.now += 5 * DAY
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect((await list())[0]?.status).toBe('waiting')
  clock.now += 2 * DAY
  await ended(events, 2)
  const started = events.findLast(({ event }) => event.type === 'turn.started')?.event
  expect(started).toMatchObject({ text: 'Read the logs of the server', followUp: { title: 'Check the logs' } })
  const last = inputs.at(-1)
  expect(last).toMatchObject({ readOnly: true })
  expect(last?.text).toContain('the follow-up "Check the logs"')
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(inputs).toHaveLength(2)
  expect((await list())[0]?.status).toBe('started')
})

test('one that only reads changes nothing and plans none that may, also after a limit; the user writes as always', async () => {
  const { clock, inputs, events, say, list, followUp } = await setup()
  await followUp(tool('follow_up', { when: '2030-01-01', title: 'Again', task: 'again', changes: true }))
  clock.now += 7 * DAY
  await ended(events, 2)
  expect(textOf(events)).toContain('This run only reads and reports')
  expect(await list()).toHaveLength(1)

  const two = await setup()
  await two.followUp()
  two.limit.next = true
  two.clock.now += 7 * DAY
  // The limit stops it, and Vecdo goes on with it by itself.
  await ended(two.events, 3)
  expect(two.inputs.slice(1).map(({ readOnly }) => readOnly)).toEqual([true, true])
  await say('hello')
  expect(inputs.at(-1)?.readOnly).toBe(false)
})

test('one that may change something asks first, and nothing is planned without a yes', async () => {
  const { client, start, events, list, chat } = await setup()
  const asks = async (answer: string, turns: number) => {
    await start(tool('follow_up', { when: '2027-01-05', title: 'Remove the flag', task: 'Remove it', changes: true }))
    const asked = await vi.waitFor(async () => {
      const decision = (await client.request('decision.list', { status: 'waiting' }))[0]
      if (!decision) throw new Error('Nothing asked yet')
      return decision
    }, PATIENTLY)
    await client.request('decision.answer', { id: asked.id, answer })
    await ended(events, turns)
    return asked
  }
  expect((await asks(PERMISSION.no, 1)).title).toContain('that may change something')
  expect(await list()).toEqual([])
  await asks(PERMISSION.once, 2)
  expect(await list()).toMatchObject([{ chatId: chat.id, onlyReads: false, status: 'waiting' }])
})

test('one of a task that the user stopped starts nothing at its time: they are asked once, and only they let it go on', async () => {
  const { client, clock, inputs, chat, events, list, followUp } = await setup()
  await followUp()
  await client.request('pause.start', { id: randomUUID(), chatIds: [chat.id] })
  const stands = async () => {
    const found = (await client.request('chat.list', {})).find(({ id }) => id === chat.id)
    if (!found) throw new Error('The chat is gone')
    return found
  }
  const looked = () => new Promise((resolve) => setTimeout(resolve, 200))
  const [planned] = await list()
  const before = inputs.length

  clock.now += 6 * DAY + 60_000
  await vi.waitFor(async () => expect((await stands()).goOn).toBeDefined(), PATIENTLY)
  const { goOn } = await stands()
  expect([goOn?.why, goOn?.followUp]).toEqual([isDue('Check the logs'), planned?.id])
  expect(await list()).toMatchObject([{ status: 'waiting', reason: WAITS_FOR_THEM }])
  // They leave it as it is: nobody asks them the same again, also days later.
  await client.request('chat.enough', { id: chat.id, on: true, asked: goOn?.at ?? 0 })
  clock.now += 3 * DAY
  await looked()
  expect((await stands()).goOn).toBeUndefined()
  expect(inputs).toHaveLength(before)

  // It waits for them all the same, and what they start themselves goes on, once.
  await client.request('followup.start', { id: planned?.id ?? '' })
  await vi.waitFor(async () => expect(await list()).toMatchObject([{ status: 'started' }]), PATIENTLY)
  await ended(events, 2)
  await looked()
  expect(inputs).toHaveLength(before + 1)
  expect(await stands()).toMatchObject({ status: 'finished' })
  expect((await stands()).enough).toBeUndefined()
})

test('nor where they wrote something there since, and nobody could tell what they want before that failed', async () => {
  const { client, clock, inputs, chat, broken, say, list, followUp } = await setup()
  await followUp()
  await client.request('pause.start', { id: randomUUID(), chatIds: [chat.id] })
  broken.next = true
  await say('And a footer')
  const agents = () => inputs.filter(({ text }) => text.includes('cat README.md'))
  const before = agents().length
  clock.now += 6 * DAY + 60_000
  await vi.waitFor(async () => expect((await list())[0]?.reason).toBe(WAITS_FOR_THEM), PATIENTLY)
  expect(await list()).toMatchObject([{ status: 'waiting' }])
  const found = (await client.request('chat.list', {})).find(({ id }) => id === chat.id)
  expect(found?.goOn?.why).toBe(isDue('Check the logs'))
  expect(agents()).toHaveLength(before)
})

test('it waits while what they wrote there last is still read, and starts by itself when that asks for work', async () => {
  const { client, clock, chat, broken, check, say, list, followUp } = await setup()
  await followUp()
  await client.request('pause.start', { id: randomUUID(), chatIds: [chat.id] })
  let found = (_: string) => {}
  check.finds = new Promise((resolve) => (found = resolve))
  broken.next = true
  await say('And a footer')
  clock.now += 6 * DAY + 60_000
  await vi.waitFor(async () => expect((await list())[0]?.reason).toBe('It starts when its chat is done.'), PATIENTLY)
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(await list()).toMatchObject([{ status: 'waiting', reason: 'It starts when its chat is done.' }])
  found(JSON.stringify({ says: 'yes', words: 'And a footer', why: 'They ask for a footer.' }))
  await vi.waitFor(async () => expect((await list())[0]?.status).toBe('started'), PATIENTLY)
})

test('it waits while its chat works, comes back from the archive, and can be changed, started now and cancelled', async () => {
  const { client, clock, events, start, list, followUp } = await setup()
  await followUp('Read the logs')
  const [planned] = await list()
  const id = planned?.id ?? ''
  await client.request('followup.change', { id, prompt: 'Read the logs twice', dueAt: clock.now + DAY })
  await start('job 1500 the tests')
  clock.now += 2 * DAY
  await vi.waitFor(async () => expect((await list())[0]?.reason).toBe('It starts when its chat is done.'), PATIENTLY)
  await ended(events, 3)
  expect(events.findLast(({ event }) => event.type === 'turn.started')?.event).toMatchObject({
    text: 'Read the logs twice',
  })
  await expect(client.request('followup.change', { id, cancelled: true })).rejects.toThrow('has started already')

  const second = await setup()
  await second.followUp('Read the logs')
  await second.client.request('workspace.archive', { id: second.workspace.id })
  const [waiting] = await second.list()
  expect((await second.client.request('followup.start', { id: waiting?.id ?? '' })).status).toBe('started')
  await ended(second.events, 2)
  const back = (await second.client.request('workspace.list', {})).find((one) => one.id === second.workspace.id)
  expect(back?.archivedAt).toBeNull()

  const third = await setup()
  await third.followUp()
  expect(await third.say(tool('cancel_follow_up', { title: 'check the logs' }))).toBe('Cancelled "Check the logs".')
  third.clock.now += 9 * DAY
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect((await third.list())[0]?.status).toBe('cancelled')
  expect(third.inputs).toHaveLength(2)
})

test('started now while its chat works, it is no problem: it is due, and starts once by itself when the chat is done', async () => {
  const { client, clock, events, start, list, followUp } = await setup()
  await followUp('Read the logs')
  const id = (await list())[0]?.id ?? ''
  await start('job 1500 the tests')
  // Pressed twice, it is still one.
  for (let n = 0; n < 2; n++) {
    const queued = await client.request('followup.start', { id })
    expect(queued).toMatchObject({ status: 'waiting', reason: 'It starts when its chat is done.', dueAt: clock.now })
  }
  await ended(events, 3)
  expect(events.findLast(({ event }) => event.type === 'turn.started')?.event).toMatchObject({ text: 'Read the logs' })
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect((await list())[0]?.status).toBe('started')
  expect(events.filter(({ event }) => event.type === 'turn.started')).toHaveLength(3)

  // One that waits this way can still be cancelled, and then never starts.
  const other = await setup()
  await other.followUp()
  const waits = (await other.list())[0]?.id ?? ''
  await other.start('job 1000 the tests')
  await other.client.request('followup.start', { id: waits })
  await other.client.request('followup.change', { id: waits, cancelled: true })
  await ended(other.events, 2)
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect((await other.list())[0]?.status).toBe('cancelled')
  expect(other.inputs).toHaveLength(2)
  await expect(other.client.request('followup.start', { id: waits })).rejects.toThrow('was cancelled')
})

test('a paused account gives way to nobody of another agent, and a chat waits for five at most', async () => {
  const { client, clock, accountId, list, followUp, say } = await setup()
  for (let n = 0; n < 5; n++) await followUp()
  expect(await followUp()).toContain('This chat waits for 5 follow-ups already')
  expect(await say(tool('follow_up', { when: '2020-01-01', title: 'Old', task: 'x' }))).toContain('has passed already')
  expect(await say(tool('follow_up', { when: 'soon', title: 'Old', task: 'x' }))).toContain('Give the time like')
  await addAccount(client, 'claude', 'Other')
  await client.request('account.pause', { id: accountId, pause: { from: Date.now(), until: null } })
  clock.now += 7 * DAY
  await vi.waitFor(
    async () =>
      expect((await list()).map(({ reason }) => reason)).toContain('It waits for an account with something left.'),
    PATIENTLY,
  )
  expect((await list()).every(({ status }) => status === 'waiting')).toBe(true)
})

test('one whose agent has no account left any more says so, and does not wait for good', async () => {
  const { client, clock, accountId, list, followUp } = await setup()
  await followUp()
  await client.request('account.remove', { id: accountId })
  clock.now += 7 * DAY
  await vi.waitFor(async () => expect((await list())[0]?.status).toBe('failed'), PATIENTLY)
  expect((await list())[0]?.reason).toMatch(
    /^No account of .* is left that it may use\. Add one, and start it again\.$/,
  )
})

test('times are those of this computer, and a day without an hour is nine in the morning', () => {
  expect(timeOf('2026-12-23')).toBe(new Date(2026, 11, 23, 9).getTime())
  expect(timeOf('2026-12-23 14:30')).toBe(new Date(2026, 11, 23, 14, 30).getTime())
  expect(timeOf('2026-12-23T09:00Z')).toBe(Date.UTC(2026, 11, 23, 9))
  // As people say it, with the hours around noon and midnight, and with the space that a clock in English writes.
  for (const [said, ...at] of [
    ['2026-12-23 2:30 PM', 14, 30],
    ['2026-12-23 12:05 AM', 0, 5],
    ['2026-12-23 12:05\u202fPM', 12, 5],
    ['2026-12-23T9 a.m.', 9, 0],
  ] as const)
    expect([said, timeOf(said)]).toEqual([said, new Date(2026, 11, 23, ...at).getTime()])
  for (const said of ['2026-12-23 14:30 PM', '2026-12-23 0:30 AM', '2026-12-23 PM']) expect(timeOf(said)).toBeNull()
  expect(timeOf('next week')).toBeNull()
  expect(timeOf('2026-13-45')).toBeNull()
})
