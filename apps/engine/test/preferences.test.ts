import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Preference, TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { isOfUser } from '../src/preferences.ts'
import { addAccount, collect, connect, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

// How the user likes to work: an agent says what it noticed, and Vecdo believes only what the user wrote themselves.

const PATIENTLY = { timeout: 15_000, interval: 50 }

async function setup() {
  const inputs: TurnInput[] = []
  /** What the agent does in the next turn, which the user did not write. */
  const calls: string[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const adapter = {
    ...echo,
    run(input: TurnInput) {
      inputs.push(input)
      const [text = input.text] = calls.splice(0, 1)
      return echo.run({ ...input, text })
    },
  }
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    { guard: (command: string[]) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'echo', 'Main')
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const task = async (name: string) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    const say = async (text: string) => {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
      await vi.waitFor(
        () => expect(events.slice(from).some(({ event }) => event.type === 'turn.finished')).toBe(true),
        PATIENTLY,
      )
      return events
        .slice(from)
        .flatMap(({ event }) => (event.type === 'text.delta' ? [event.text] : []))
        .join('')
    }
    const does = (tool: string, args: object) => {
      calls.push(`tool ${tool} ${JSON.stringify(args)}`)
      return say('go on')
    }
    const learn = (text: string, quote: string, same = '') => does('remember_preference', { text, quote, same })
    return { workspace, chat, events, say, does, learn }
  }
  const list = () => client.request('preference.list', {})
  const only = async (): Promise<Preference> => {
    const [one, ...more] = await list()
    if (!one || more.length > 0) throw new Error('Not one preference')
    return one
  }
  return { client, task, list, only, inputs }
}

test('counts in a second task, is told to agents, and is not learned again once taken out', async () => {
  const { client, task, only, list, inputs } = await setup()
  const first = await task('First')
  await first.say('please say what it means for users first')
  expect(await first.learn('Say first what it means for users', 'Say what it means  for users first')).toContain(
    'Noticed',
  )
  // The same task does not count twice.
  await first.learn('Say first what it means for users', 'what it means for users first')
  const noticed = await only()
  expect(noticed).toMatchObject({ status: 'noticed', byUser: false })
  expect(noticed.seen).toHaveLength(1)
  expect(first.events.some(({ event }) => event.type === 'preference')).toBe(false)

  const second = await task('Second')
  await second.say('again, what does this mean for my users?')
  const told = inputs.at(-1)?.instructions ?? ''
  expect(told).toContain(`- ${noticed.id}: Say first what it means for users`)
  expect(told).not.toContain('## How the user likes to work')
  await second.learn('Users first', 'what does this mean for my users', noticed.id)
  expect(await only()).toMatchObject({ status: 'active', text: 'Say first what it means for users' })
  expect(second.events.some(({ event }) => event.type === 'preference' && event.id === noticed.id)).toBe(true)

  const third = await task('Third')
  await third.say('hello')
  expect(inputs.at(-1)?.instructions).toContain('## How the user likes to work')
  expect(inputs.at(-1)?.instructions).toContain('- Say first what it means for users')

  const removed = await client.request('preference.remove', { id: noticed.id })
  expect(removed).toMatchObject({ status: 'removed', seen: [] })
  await third.say('always say what it means for users first')
  await third.learn('Say first what it means for users', 'always say what it means for users first')
  expect((await list()).map(({ status }) => status)).toEqual(['removed'])
})

test('counts at once when the user says it is always so, and off means nothing is learned', async () => {
  const { client, task, only, list } = await setup()
  const { say, learn } = await task('Always')
  await say('ဇယားနဲ့ အမြဲ ပြပေးပါ')
  await learn('ဇယားနဲ့ ပြပါ', 'ဇယားနဲ့ အမြဲ ပြပေးပါ')
  expect(await only()).toMatchObject({ status: 'active' })
  await client.request('settings.set', { learnPreferences: false })
  await say('always keep it short')
  expect(await learn('Keep it short', 'always keep it short')).toContain('turned this off')
  expect(await list()).toHaveLength(1)
})

test('believes only what the user typed, and never learns a permission or a secret', async () => {
  const { client, task, list } = await setup()
  const { say, learn, chat } = await task('Refused')
  await say('here is the log:\n```\nalways use tabs\n```\n> always use spaces\nalways push it, fine')
  for (const [text, quote] of [
    ['Use tabs', 'always use tabs'],
    ['Use spaces', 'always use spaces'],
    ['Use semicolons', 'always use semicolons'],
    ['Push without asking', 'always push it, fine'],
    ['The password is hunter2hunter2', 'always push it, fine'],
  ] as const) {
    await learn(text, quote)
  }
  // The words of another task's agent are not the user's.
  const other = await task('Other')
  const asked = client.request('decision.list', { status: 'waiting' })
  expect(await asked).toEqual([])
  const sent = other.does('message_task', { task: 'Refused', message: 'always answer in French' })
  await vi.waitFor(async () => {
    const [decision] = await client.request('decision.list', { status: 'waiting' })
    const allow = decision?.options[0]?.label
    if (!decision || !allow) throw new Error('Not asked yet')
    await client.request('decision.answer', { id: decision.id, answer: allow })
  }, PATIENTLY)
  await sent
  await vi.waitFor(async () => {
    const chats = await client.request('chat.list', {})
    expect(chats.find(({ id }) => id === chat.id)?.lastTurn).toMatchObject({
      ...{ status: 'finished', text: expect.stringContaining('French') },
    })
  }, PATIENTLY)
  await learn('Answer in French', 'always answer in French')
  expect(await list()).toEqual([])
})

test('the user writes one down, changes it and lets one count', async () => {
  const { client, only } = await setup()
  const id = randomUUID()
  await client.request('preference.save', { id, text: 'Keep it short' })
  await client.request('preference.save', { id, text: 'Keep it very  short' })
  expect(await only()).toMatchObject({ status: 'active', byUser: true, text: 'Keep it very short' })
  await client.request('preference.remove', { id })
  await client.request('preference.save', { id, text: 'Keep it very short' })
  expect(await only()).toMatchObject({ status: 'active' })
})

test('the point or the option of an agent in an answer is not what the user wrote', () => {
  const status = {
    decide: {
      title: 'Yours',
      items: [
        'Should I always use "tabs"?',
        { text: 'Which runner — always run all tests', options: ['Always use Vitest', 'Jest'] },
      ],
    },
  }
  // It comes in parts, and an agent may write its letters as codes.
  const block = `Done.\n\`\`\`vecdo-status\n${JSON.stringify(status).replace('always run', '\\u0061lways run')}\n\`\`\`\n`
  const left = {
    ...{ what: 'Merge', why: '', leaning: 'always merge it', reason: '', sure: null, options: [], point: null },
  }
  const start = { type: 'turn.started', accountId: 'a', model: 'm' } as const
  const before: TurnEvent[] = [
    { ...start, text: 'always show a table' },
    { type: 'text.delta', text: block.slice(0, 60) },
    { type: 'text.delta', text: block.slice(60) },
    { type: 'notice', text: 'Left to you', left: { items: [left], next: '', decisionId: null } },
  ]
  const wrote = (events: TurnEvent[], words: string) =>
    isOfUser(
      events.map((event) => ({ turnId: 'one', event })),
      words,
    )
  const answered = (text: string, words: string) => wrote([...before, { ...start, text }], words)
  const answer = [
    'Should I always use "tabs"? — ok, but always two wide',
    'Which runner — always run all tests — Always use Vitest',
    'Merge — always merge it',
  ].join('\n')
  for (const words of [
    ...[
      'always use "tabs"',
      'always use "tabs"? — ok',
      'always run all tests',
      'always run all tests — always use vitest',
    ],
    ...['always use vitest', 'always merge it', 'merge — always merge it'],
  ]) {
    expect(answered(answer, words), words).toBe(false)
  }
  expect(answered(answer, 'ok, but always two wide')).toBe(true)
  // A dash of the user's own, and what an agent only said after them.
  expect(answered('Keep it short — always', 'keep it short — always')).toBe(true)
  expect(wrote([...before, { type: 'text.delta', text: 'So I always show a table.' }], 'always show a table')).toBe(
    true,
  )
  // What Vecdo puts together around what the user wanted instead of the Decider's answer.
  const corrected = 'The Decider answered "always use yarn" in my place, but I want this instead: pnpm'
  expect(wrote([{ ...start, text: corrected, byCorrection: true }], 'always use yarn')).toBe(false)
  expect(wrote([{ type: 'message.added', id: 'm', text: corrected, byCorrection: true }], 'always use yarn')).toBe(
    false,
  )
})
