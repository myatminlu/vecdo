import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type AgentEvent, type Change, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { readTitle, TITLE_INSTRUCTIONS } from '../src/instructions.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  newChat,
  temporaryFolder,
  temporaryRepository,
} from './helpers.ts'

/** Waits long enough for a slow computer, like the Macs of GitHub. */
const until = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 20_000, interval: 20 })

/** An engine whose agents write titles, as the real one does. A message "fail" fails, one with "slow" waits for `go`. */
async function setup() {
  const asked: TurnInput[] = []
  const answer = { title: '"Fix the login page."' }
  const echo = echoAdapter({ delayMs: 0 })
  let release = () => {}
  const going = new Promise<void>((resolve) => {
    release = resolve
  })
  const agent: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    keyPattern: /^sk-/,
    run: (input) => ({
      stop() {},
      events: (async function* (): AsyncGenerator<AgentEvent> {
        if (input.readOnly) asked.push(input)
        if (input.text === 'fail') {
          yield { type: 'turn.failed', reason: 'other', message: 'It failed' }
          return
        }
        if (!input.readOnly && input.text.startsWith('tool ')) {
          yield* echo.run(input).events
          return
        }
        if (!input.readOnly && input.text.includes('slow')) await going
        yield { type: 'text.delta', text: input.readOnly ? answer.title : 'Done.' }
        yield { type: 'turn.finished' }
      })(),
    }),
  }

  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: agent, codex: echo, antigravity: echo },
    { titles: true, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  // A task with a key asks how much it may spend.
  client.onDecision(({ id, status, category }) => {
    if (status === 'waiting' && category === 'spend')
      void client.request('decision.answer', { id, answer: 'Spend up to $5' })
  })
  const changes: Change[] = []
  await client.watchEngine((change) => changes.push(change))
  const login = await addAccount(client, 'claude', 'Login', temporaryFolder())
  await client.request('account.check', { id: login })
  /** A chat whose turns wait for their end. */
  const chat = async (accountId = login) => {
    const { chat } = await newChat(client)
    const events = await collect(client, chat.id)
    let turns = 0
    const send = (text: string, model = 'echo') =>
      client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model, text })
    const say = async (text: string, model = 'echo') => {
      await send(text, model)
      await ended(events, ++turns)
    }
    const end = () => ended(events, ++turns)
    const title = async () => (await client.request('chat.list', {})).find(({ id }) => id === chat.id)?.title
    return { chat, events, send, say, end, title }
  }
  return { client, changes, asked, answer, login, chat, release }
}

test('the agent of a chat writes its title as soon as the first message is sent, and only once', async () => {
  const { changes, asked, login, chat, release } = await setup()
  const { chat: first, events, send, say, end, title } = await chat()
  await send('the login does not work any more since the new server, can you fix it? It is slow')
  // While the agent still works on it.
  await until(async () => expect(await title()).toBe('Fix the login page'))
  expect(events.some(({ event }) => event.type === 'turn.finished')).toBe(false)
  release()
  await end()
  expect(asked).toHaveLength(1)
  // The same account and model, in a clean session that may only answer.
  expect(asked[0]).toMatchObject({
    ...{ account: { id: login }, model: 'echo', effort: 'low', session: null, readOnly: true, hub: null, key: null },
    instructions: TITLE_INSTRUCTIONS,
  })
  expect(asked[0]?.text).toContain('2 to 6 words')
  expect(asked[0]?.text).toContain('the login does not work any more since the new server')
  expect(asked[0]?.text).not.toContain('The answer began with')
  expect(await asked[0]?.permit('ls')).toMatchObject({ allowed: false })
  // None of the task's servers or tools either: it reads what the agent answered, which may have words of others in it.
  expect(asked[0]).toMatchObject({ direct: [] })
  expect(await asked[0]?.useTool('figma', 'create_file', {})).toMatchObject({ allowed: false })
  // Watching clients hear it, and its words are not part of the chat.
  expect(
    changes.some((c) => c.kind === 'chat' && c.chat.id === first.id && c.chat.title === 'Fix the login page'),
  ).toBe(true)
  await say('and the logout too')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(asked).toHaveLength(1)
})

test('a title of the user stays, keys write none, and when the first try did not work the answer helps', async () => {
  const { client, asked, answer, chat, release } = await setup()
  const named = await chat()
  await client.request('chat.rename', { id: named.chat.id, title: 'My own title' })
  await named.say('make the page faster')
  const key = await client.request('account.add', {
    ...{ id: randomUUID(), family: 'claude', label: 'Key' },
    key: { secret: 'sk-ant-key', budget: 5 },
  })
  const paid = await chat(key.id)
  await paid.say('translate the pages')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(asked).toHaveLength(0)
  expect(await named.title()).toBe('My own title')

  // An answer without a title keeps the one the chat was made with, and the end of the turn tries again.
  answer.title = '  "" \n'
  const empty = await chat()
  const before = await empty.title()
  await empty.send('write the docs, it is slow')
  await until(() => expect(asked).toHaveLength(1))
  await new Promise((resolve) => setTimeout(resolve, 100))
  release()
  await empty.end()
  await until(() => expect(asked).toHaveLength(2))
  expect(asked[1]?.text).toContain('The answer began with:\nDone.')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await empty.title()).toBe(before)

  // A turn that fails has its title from the first message.
  answer.title = 'အကောင့်ဝင်တာ ပြင်ခြင်း'
  const failing = await chat()
  await failing.say('fail')
  await until(async () => expect(await failing.title()).toBe('အကောင့်ဝင်တာ ပြင်ခြင်း'))
})

test('a title is written in the language and the way that the user wants to be talked to', async () => {
  const { client, asked, chat } = await setup()
  await client.request('context.write', { name: 'style.md', text: 'Always reply me in Burmese.' })
  const { say, title } = await chat()
  await say('the login does not work any more')
  await until(async () => expect(await title()).toBe('Fix the login page'))
  expect(asked[0]?.text).toContain(
    'in the language and the way that the user wants to be talked to:\nAlways reply me in Burmese.',
  )
  expect(asked[0]?.text).not.toContain('in the language the user wrote in')
})

test('a task is called like its chat everywhere, and is found by what it was called before', async () => {
  const { client, changes, chat } = await setup()
  const { chat: first, say, title } = await chat()
  const task = async () => (await client.request('workspace.list', {})).find(({ id }) => id === first.workspaceId)
  const made = (await task())?.name
  expect(await task()).not.toHaveProperty('formerName')
  await say('the login does not work any more')
  await until(async () => expect(await title()).toBe('Fix the login page'))
  // Agents and Vecdo Bot hear the name of the workspace, and the user reads that of the chat.
  expect(await task()).toMatchObject({ name: 'Fix the login page', formerName: made })
  const heard = changes.flatMap((one) => (one.kind === 'workspace' ? [one.workspace] : []))
  expect(heard.findLast(({ id }) => id === first.workspaceId)?.name).toBe('Fix the login page')
  // What the user calls it is its one name.
  await client.request('chat.rename', { id: first.id, title: 'Login' })
  expect(await task()).toMatchObject({ name: 'Login' })
  expect(await task()).not.toHaveProperty('formerName')
})

test('a task has its name in plain words from the first word of it on, also where it is made a second time', async () => {
  const { client, changes } = await setup()
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const asks = { id: randomUUID(), projectId: project.id, name: 'Which [colour](https://a.test)? | "Red" | `Blue`' }
  const made = await client.request('workspace.create', asks)
  expect(made.name).toBe("Which (colour)(https://a.test)? / 'Red' / Blue")
  expect(await client.request('workspace.create', asks)).toEqual(made)
  const heard = changes.flatMap((one) =>
    one.kind === 'workspace' && one.workspace.id === made.id ? [one.workspace] : [],
  )
  expect(new Set(heard.map(({ name }) => name))).toEqual(new Set([made.name]))
})

test('a task that gets its name from who splits it off keeps that, by which the user hears of it', async () => {
  const { client, asked, chat } = await setup()
  const { chat: lead, send, end } = await chat()
  await client.request('chat.rename', { id: lead.id, title: 'Lead' })
  const starts = async (more: object) => {
    await send(`tool new_task ${JSON.stringify(more)}`)
    await until(async () => {
      const [question] = await client.request('decision.list', { status: 'waiting' })
      if (!question) throw new Error('Nothing is asked yet')
      await client.request('decision.answer', { id: question.id, answer: PERMISSION.once })
    })
    await end()
  }
  const names = async () => (await client.request('chat.list', {})).map(({ title }) => title)
  await starts({ name: 'Three *designs* for the board', task: 'Draw the board in three ways' })
  await starts({ task: 'The login does not work any more\nsince the new server' })
  // Only the one without a name gets a title from its agent.
  await until(async () => expect(await names()).toEqual(['Lead', 'Three designs for the board', 'Fix the login page']))
  expect(asked).toHaveLength(1)
  expect(asked[0]?.text).toContain('The login does not work any more')
})

test('no agent gives its task the name that another one has or had, and none writes more than words into it', async () => {
  const { client, answer, chat } = await setup()
  const [one, two, three, four] = [await chat(), await chat(), await chat(), await chat()]
  await one.say('the login does not work any more')
  await until(async () => expect(await one.title()).toBe('Fix the login page'))
  await two.say('the login again')
  await until(async () => expect(await two.title()).toBe('Fix the login page (2)'))
  // As the eye reads it: a joiner that nobody sees makes no other name of it.
  answer.title = 'fix\u200d the  LOGIN page'
  await three.say('and once more')
  await until(async () => expect(await three.title()).toBe('fix the LOGIN page (3)'))
  // It stands in quotes, in lists and as the words of a link where agents read and write it.
  answer.title = '[Footer](vecdo:task/240e1a2b) is "ready" | <b>*and* `green`</b>'
  await four.say('the footer')
  const plain = "Footer is 'ready' / ‹b›and green‹/b›"
  await until(async () => expect(await four.title()).toBe(plain))
  const names = (await client.request('workspace.list', {})).map(({ name }) => name)
  expect(names).toEqual(['Fix the login page', 'Fix the login page (2)', 'fix the LOGIN page (3)', plain])
})

test('a title is the first line of the answer, without marks around it, and short', () => {
  expect(readTitle('Title: **Upgrade Next.js**\nMore words')).toBe('Upgrade Next.js')
  expect(readTitle('\n\n  `Fix the build`.  ')).toBe('Fix the build')
  expect(readTitle('“Login ပြင်ခြင်း”')).toBe('Login ပြင်ခြင်း')
  expect(readTitle('A title that goes on and on with many more words than any list of chats can show')).toBe(
    'A title that goes on and on with many more words than any…',
  )
  expect(readTitle('  \n "" ')).toBeNull()
})
