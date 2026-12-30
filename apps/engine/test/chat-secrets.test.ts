import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type AgentEvent, type Decision, PERMISSION, secretMark, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { MOST_NAMED_SECRETS, manySecrets } from '../src/instructions.ts'
import { MOST_KEPT_AT_ONCE } from '../src/runner.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// The chat and the database have the name of a secret and a note, never its value: wherever an agent writes one that
// its task keeps, in its answer, a command, a question, a note or why it failed. Only made-up values here.

/** What the agent of a turn does: the events of a CLI, with the ways to ask of its turn. */
type Script = (input: TurnInput) => AsyncGenerator<AgentEvent>

/** An engine whose agent does what the test says, and a task for it. */
async function setup() {
  const agent: { script: Script } = {
    script: async function* () {
      yield { type: 'turn.finished' }
    },
  }
  const adapter: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run(input) {
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: randomUUID() }
        yield* agent.script(input)
      }
      return { events: events(), stop: () => {} }
    },
  }
  const data = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    data,
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    { secrets: memorySecrets(), guard: (command) => command, online: async () => true, retryWait: () => 1 },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false, goOnAfterRestart: false })
  const accountId = await addAccount(client, 'echo')
  const { chat, project } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  /** A turn of the agent. `answer`: what the user answers when it asks. Gives what it stored, and what was asked. */
  const say = async (text: string, script: Script, answer?: string) => {
    agent.script = script
    const from = events.length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text })
    let asked: Decision | null = null
    if (answer) {
      asked = await vi.waitFor(
        async () => {
          const [waiting] = await client.request('decision.list', { status: 'waiting' })
          if (!waiting) throw new Error('Nothing asked yet')
          return waiting
        },
        { timeout: 20_000, interval: 20 },
      )
      await client.request('decision.answer', { id: asked.id, answer })
    }
    await ended(events, ++turns, 60_000)
    return { stored: events.slice(from).map(({ event }) => event), asked }
  }
  /** Everything of the database as it is on the disk, to look for a value in it. */
  const database = () =>
    ['data.db', 'data.db-wal']
      .map((name) => join(data, name))
      .map((file) => (existsSync(file) ? readFileSync(file).toString('latin1') : ''))
      .join('')
  return { client, chat, project, say, database }
}

/** The words in pieces of `size`, as a CLI streams them. */
const inPieces = (text: string, size: number): AgentEvent[] =>
  Array.from({ length: Math.ceil(text.length / size) }, (_, n) => ({
    type: 'text.delta' as const,
    text: text.slice(n * size, (n + 1) * size),
  }))

const textOf = (stored: TurnEvent[]) =>
  stored.flatMap((event) => (event.type === 'text.delta' ? [event.text] : [])).join('')
const noticesOf = (stored: TurnEvent[]) => stored.flatMap((event) => (event.type === 'notice' ? [event.text] : []))
const count = (text: string, part: string) => text.split(part).length - 1

/** A password that no shape of a key and no word like "password" in front gives away. */
const PASSWORD = 'Tr0ub4dor-fake-93x'

test('a value that the task has as a secret is its name wherever the agent writes it again', async () => {
  const { client, chat, say, database } = await setup()
  await client.request('secret.add', {
    ...{ chatId: chat.id, name: 'db-password', value: PASSWORD, note: 'the staging database' },
  })
  const mark = secretMark('db-password')
  const answer = [
    `I signed in with ${PASSWORD} and it works.`,
    '',
    '```sh',
    `mysql -uroot -p${PASSWORD} shop`,
    '```',
    `In the settings it is ${JSON.stringify({ password: PASSWORD })}, and in a link ${encodeURIComponent(PASSWORD)}.`,
    `As base64 it is ${Buffer.from(PASSWORD).toString('base64')}.`,
    '',
  ].join('\n')
  for (const size of [1, 5, 1000]) {
    let tries = 0
    const { stored } = await say('Sign in to the database', async function* () {
      // An error that nobody knows is tried again, and the chat says after what each time.
      if (tries++ > 0) {
        yield { type: 'turn.failed', reason: 'other', message: `The server did not take ${PASSWORD}` }
        return
      }
      yield { type: 'thinking', text: 'The password is ' }
      yield { type: 'thinking', text: `${PASSWORD.slice(0, 9)}` }
      yield { type: 'thinking', text: `${PASSWORD.slice(9)}, so I sign in.` }
      yield* inPieces(answer, size)
      yield { type: 'tool.started', id: 't1', kind: 'command', title: `mysql -uroot -p${PASSWORD} shop -e "select 1"` }
      yield { type: 'tool.finished', id: 't1', ok: true }
      yield { type: 'notice', text: `Remembered: the database takes ${PASSWORD}` }
      yield { type: 'jobs', jobs: [{ id: 'j1', title: `watch -p${PASSWORD}`, since: 1 }], waiting: false }
      yield { type: 'jobs', jobs: [], waiting: false }
      yield { type: 'turn.failed', reason: 'other', message: `The server did not take ${PASSWORD}` }
    })
    expect(JSON.stringify(stored), `in pieces of ${size}`).not.toContain(PASSWORD)
    expect(JSON.stringify(stored)).not.toContain(Buffer.from(PASSWORD).toString('base64'))
    expect(textOf(stored)).toBe(
      [
        `I signed in with ${mark} and it works.`,
        '',
        '```sh',
        `mysql -uroot -p${mark} shop`,
        '```',
        `In the settings it is {"password":"${mark}"}, and in a link ${mark}.`,
        `As base64 it is ${mark}.`,
        '',
      ].join('\n'),
    )
    expect(stored.find((event) => event.type === 'tool.started')).toMatchObject({
      title: `mysql -uroot -p${mark} shop -e "select 1"`,
    })
    expect(noticesOf(stored)).toEqual([`Remembered: the database takes ${mark}`])
    expect(stored.find((event) => event.type === 'jobs')).toMatchObject({ jobs: [{ title: `watch -p${mark}` }] })
    const retries = stored.filter((event) => event.type === 'retry')
    expect(retries.length).toBeGreaterThan(0)
    for (const { message } of retries) expect(message).toBe(`The server did not take ${mark}`)
    expect(stored.at(-1)).toMatchObject({
      type: 'turn.failed',
      message: expect.stringContaining(`The server did not take ${mark}`),
    })
    expect(stored.find((event) => event.type === 'thinking')).toMatchObject({
      text: `The password is ${mark}, so I sign in.`,
    })
    // It is the user's secret still, and no other one was made of it.
    expect(stored.filter((event) => event.type === 'secret.saved')).toEqual([])
  }
  expect(await client.request('secret.list', { chatId: chat.id })).toMatchObject([{ name: 'db-password', by: 'user' }])
  expect(database()).not.toContain(PASSWORD)
  // What the user removed is no secret any more, and words like it are words again.
  await client.request('secret.remove', { chatId: chat.id, name: 'db-password' })
  const { stored } = await say('And now?', async function* () {
    yield* inPieces(`It was ${PASSWORD} before.`, 4)
    yield { type: 'turn.finished' }
  })
  expect(textOf(stored)).toBe(`It was ${PASSWORD} before.`)
}, 120_000)

test('a question about a command with a secret of the task has its name, and so has what is always allowed', async () => {
  const { client, chat, project, say, database } = await setup()
  await client.request('secret.add', { chatId: chat.id, name: 'deploy-key', value: PASSWORD, note: '' })
  const mark = secretMark('deploy-key')
  const command = `netlify deploy --prod --auth ${PASSWORD}`
  const deploys: Script = async function* ({ permit }) {
    const permission = await permit(command, undefined, `Puts the shop live with ${PASSWORD}`)
    yield { type: 'text.delta', text: permission.allowed ? 'It is live.' : permission.message }
    yield { type: 'turn.finished' }
  }
  const first = await say('Put it live', deploys, PERMISSION.always)
  expect(first.asked).toMatchObject({ category: 'deploy', about: `Puts the shop live with ${mark}` })
  expect(JSON.stringify(first.asked)).toContain(mark)
  expect(JSON.stringify(first.asked)).not.toContain(PASSWORD)
  expect(JSON.stringify(first.stored)).not.toContain(PASSWORD)
  expect(textOf(first.stored)).toBe('It is live.')
  // The rule of the project has the name too, and is the same command the next time: nobody is asked again.
  const allowed = await client.request('allowed.list', { projectId: project.id })
  expect(allowed).toMatchObject([{ category: 'deploy', detail: `netlify deploy --prod --auth ${mark}` }])
  expect(JSON.stringify(allowed)).not.toContain(PASSWORD)
  const again = await say('Put it live again', deploys)
  expect(textOf(again.stored)).toBe('It is live.')
  expect(again.stored.filter((event) => event.type === 'decision.asked')).toEqual([])

  // A question of the agent itself, with its options.
  const asks: Script = async function* ({ ask }) {
    const answer = await ask({
      title: `Use ${PASSWORD} for production too?`,
      detail: `Staging has ${PASSWORD} now.`,
      options: [
        { label: `Yes, ${PASSWORD}`, description: `The same ${PASSWORD} everywhere` },
        { label: 'No', description: null },
      ],
      multiple: false,
    })
    yield { type: 'text.delta', text: `You said: ${answer}` }
    yield { type: 'turn.finished' }
  }
  const question = await say('What about production?', asks, 'No')
  expect(question.asked).toMatchObject({
    title: `Use ${mark} for production too?`,
    detail: `Staging has ${mark} now.`,
    options: [{ label: `Yes, ${mark}`, description: `The same ${mark} everywhere` }, { label: 'No' }],
  })
  expect(JSON.stringify(question.stored)).not.toContain(PASSWORD)

  // With Full access nobody is asked, and the chat says what ran: with the name.
  await client.request('allowed.remove', { id: allowed[0]?.id ?? '' })
  await client.request('project.access', { id: project.id, access: 'full' })
  const free = await say('Put it live once more', deploys)
  expect(noticesOf(free.stored)).toEqual([`Full access, so nobody was asked: netlify deploy --prod --auth ${mark}`])
  expect(JSON.stringify(free.stored)).not.toContain(PASSWORD)
  expect(JSON.stringify(await client.request('decision.list', {}))).not.toContain(PASSWORD)
  expect(database()).not.toContain(PASSWORD)
}, 120_000)

test('a question with a password or a key that the task did not have yet keeps it first, and never has the value', async () => {
  const { client, chat, project, say, database } = await setup()
  // Made up, in parts, so that no scanner takes them for real ones.
  const token = (n: number) => ['ghp', `Fake${n}`.padEnd(36, 'xY7')].join('_')
  const signIn = ['sk', 'ant', 'oat01', 'Fake'.repeat(12)].join('-')
  const names = async () => (await client.request('secret.list', { chatId: chat.id })).map(({ name }) => name)

  // Before the chat has the command at all, as a CLI may ask first.
  let allowed: string[] = []
  const deploys = (value: string): Script =>
    async function* ({ permit }) {
      const command = `netlify deploy --prod --auth ${value}`
      const permission = await permit(command, undefined, `Puts the shop live with ${value}`)
      allowed = permission.allowed ? [...allowed, command] : allowed
      yield { type: 'turn.finished' }
    }
  const deploy = await say('Put it live', deploys(token(1)), PERMISSION.always)
  const [first = ''] = await names()
  expect(first).not.toBe('')
  expect(deploy.asked).toMatchObject({ category: 'deploy', about: `Puts the shop live with ${secretMark(first)}` })
  expect(deploy.asked?.detail).toBe(`netlify deploy --prod --auth ${secretMark(first)}`)
  expect(deploy.stored.map(({ type }) => type).filter((type) => type !== 'cost')).toEqual(
    expect.arrayContaining(['secret.saved', 'decision.asked']),
  )
  // The command itself runs as the agent gave it, and is always allowed from then on.
  expect(allowed).toEqual([`netlify deploy --prod --auth ${token(1)}`])
  expect(await client.request('allowed.list', { projectId: project.id })).toMatchObject([
    { detail: `netlify deploy --prod --auth ${secretMark(first)}` },
  ])
  expect((await say('And again', deploys(token(1)))).stored.some(({ type }) => type === 'decision.asked')).toBe(false)

  // A sign-in is never kept, so the question says only that there was one, and it is asked again the next time.
  for (let n = 0; n < 2; n++) {
    const { asked } = await say('With my login', deploys(signIn), PERMISSION.always)
    expect(asked?.detail).toBe('netlify deploy --prod --auth [hidden sign-in]')
  }
  expect(await names()).toHaveLength(1)

  // A question of the agent itself.
  const asks: Script = async function* ({ ask }) {
    const options = [
      { label: `Use ${token(2)}`, description: null },
      { label: 'No', description: null },
    ]
    await ask({ title: 'Which key?', detail: `password: ${PASSWORD}`, options, multiple: false })
    yield { type: 'turn.finished' }
  }
  const { asked } = await say('Go on', asks, 'No')
  const kept = await names()
  expect(kept).toHaveLength(3)
  expect(kept.every((name) => name === first || JSON.stringify(asked).includes(secretMark(name)))).toBe(true)

  // With Full access nobody is asked, and the chat says what ran, before it has the command.
  await client.request('project.access', { id: project.id, access: 'full' })
  const free = await say('Once more', deploys(token(3)))
  expect(noticesOf(free.stored)).toEqual([
    `Full access, so nobody was asked: netlify deploy --prod --auth ${secretMark((await names()).at(-1) ?? '')}`,
  ])
  for (const value of [token(1), token(2), token(3), signIn, PASSWORD]) expect(database()).not.toContain(value)
}, 120_000)

test('of many keys that an agent writes in one go the first are kept, and the chat says so once', async () => {
  const { client, chat, say, database } = await setup()
  const token = (n: number) =>
    `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLSR7bn0iLCJuIjo${String(n).padStart(6, '0')}fQ.c2lnbmF0dXJl${n}`
  const many = MOST_KEPT_AT_ONCE + 10
  const log = Array.from({ length: many }, (_, n) => `GET /api/orders 401 Authorization: Bearer ${token(n)}`)
  const { stored } = await say('Why do the requests fail?', async function* () {
    yield* inPieces(`The failing requests:\n${log.join('\n')}\nAnd the first again: ${token(0)}\n`, 200)
    yield { type: 'turn.finished' }
  })
  const saved = stored.flatMap((event) => (event.type === 'secret.saved' ? [event.name] : []))
  expect(saved).toHaveLength(MOST_KEPT_AT_ONCE)
  expect(noticesOf(stored)).toEqual([manySecrets(MOST_KEPT_AT_ONCE)])
  const text = textOf(stored)
  for (let n = 0; n < many; n++) expect(text, `token ${n}`).not.toContain(token(n))
  expect(count(text, '[hidden]')).toBe(10)
  // One that is kept already is named again, however many came between.
  expect(text).toContain(`And the first again: ${secretMark(saved[0] ?? '')}\n`)
  expect(await client.request('secret.list', { chatId: chat.id })).toHaveLength(MOST_KEPT_AT_ONCE)
  expect((await client.request('secret.reveal', { chatId: chat.id, name: saved[0] ?? '' })).value).toBe(token(0))
  // The next answer keeps new ones again, and names those that the task has.
  const next = await say('And these?', async function* () {
    yield* inPieces(`Bearer ${token(3)}\nBearer ${token(many - 1)}\n`, 50)
    yield { type: 'turn.finished' }
  })
  expect(next.stored.filter((event) => event.type === 'secret.saved')).toHaveLength(1)
  expect(noticesOf(next.stored)).toEqual([])
  expect(textOf(next.stored)).toContain(`Bearer ${secretMark(saved[3] ?? '')}\n`)
  expect(await client.request('secret.list', { chatId: chat.id })).toHaveLength(MOST_KEPT_AT_ONCE + 1)
  for (let n = 0; n < many; n++) expect(database().includes(token(n)), `token ${n} in the database`).toBe(false)
}, 120_000)

test('the agent is told where the secrets of its task are and to use one only inside a command, with the newest by name', async () => {
  const { client, chat, say } = await setup()
  /** What the agent of the next turn is told, and the folders that only it reads. */
  const told = async () => {
    let input: TurnInput | null = null
    await say('Go on', async function* (given) {
      input = given
      yield { type: 'text.delta', text: 'Fine.' }
      yield { type: 'turn.finished' }
    })
    return input as unknown as TurnInput
  }
  await client.request('secret.add', { chatId: chat.id, name: 'db-password', value: PASSWORD, note: 'staging' })
  const { path } = await client.request('secret.add', { chatId: chat.id, name: 'api-key', value: `${PASSWORD}-2` })
  const folder = dirname(path)
  const few = await told()
  expect(few.readable).toEqual([folder])
  expect(few.instructions).toContain(`The secrets of this task are files in ${folder}, one for each`)
  expect(few.instructions).toContain(
    `Use one only inside a command, straight from its file, like "$(cat ${folder.replaceAll('\\', '/')}/<name>)"`,
  )
  expect(few.instructions).toContain('Never open the file with a tool that reads files, never print its value')
  expect(few.instructions).toContain(' There are: db-password (staging), api-key.')
  expect(few.instructions).not.toContain(PASSWORD)
  // Of many, the newest have their names in every turn; the folder has them all.
  const more = MOST_NAMED_SECRETS + 5
  for (let n = 3; n <= more; n++) {
    await client.request('secret.add', { chatId: chat.id, name: `key-${n}`, value: `${PASSWORD}-${n}`, note: 'x' })
  }
  const many = (await told()).instructions
  expect(many).toContain(` The newest of ${more} are: key-6 (x), key-7 (x), `)
  expect(many).toContain(`, key-${more} (x). The folder has a file for each of the others too.`)
  expect(many).not.toContain('db-password')
  expect(many).not.toContain('key-5 ')
  expect(many).not.toContain(PASSWORD)
}, 120_000)
