import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AgentEvent, Change } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { readTitle, TITLE_INSTRUCTIONS } from '../src/instructions.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

/** Waits long enough for a slow computer, like the Macs of GitHub. */
const until = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 20_000, interval: 20 })

/** An engine whose agents write titles, as the real one does. A message "fail" fails. */
async function setup() {
  const asked: TurnInput[] = []
  const answer = { title: '"Fix the login page."' }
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
        yield { type: 'text.delta', text: input.readOnly ? answer.title : 'Done.' }
        yield { type: 'turn.finished' }
      })(),
    }),
  }
  const echo = echoAdapter({ delayMs: 0 })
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
    const say = async (text: string, model = 'echo') => {
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model, text })
      await ended(events, ++turns)
    }
    const title = async () => (await client.request('chat.list', {})).find(({ id }) => id === chat.id)?.title
    return { chat, say, title }
  }
  return { client, changes, asked, answer, login, chat }
}

test('the agent of a chat writes its first title after the first answer, and only once', async () => {
  const { changes, asked, login, chat } = await setup()
  const { chat: first, say, title } = await chat()
  await say('the login does not work any more since the new server, can you fix it?')
  await until(() => expect(asked).toHaveLength(1))
  await until(async () => expect(await title()).toBe('Fix the login page'))
  // The same account and model, in a clean session that may only answer.
  expect(asked[0]).toMatchObject({
    ...{ account: { id: login }, model: 'echo', effort: 'low', session: null, readOnly: true, hub: null, key: null },
    instructions: TITLE_INSTRUCTIONS,
  })
  expect(asked[0]?.text).toContain('2 to 6 words')
  expect(asked[0]?.text).toContain('the login does not work any more since the new server')
  expect(asked[0]?.text).toContain('The answer began with:\nDone.')
  expect(await asked[0]?.permit('ls')).toMatchObject({ allowed: false })
  // Watching clients hear it, and its words are not part of the chat.
  expect(
    changes.some((c) => c.kind === 'chat' && c.chat.id === first.id && c.chat.title === 'Fix the login page'),
  ).toBe(true)
  await say('and the logout too')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(asked).toHaveLength(1)
})

test('a title of the user stays, a failed turn waits for one that finishes, and keys write none', async () => {
  const { client, asked, answer, chat } = await setup()
  const named = await chat()
  await client.request('chat.rename', { id: named.chat.id, title: 'My own title' })
  await named.say('make the page faster')

  const failing = await chat()
  await failing.say('fail')
  const key = await client.request('account.add', {
    ...{ id: randomUUID(), family: 'claude', label: 'Key' },
    key: { secret: 'sk-ant-key', budget: 5 },
  })
  const paid = await chat(key.id)
  await paid.say('translate the pages')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(asked).toHaveLength(0)
  expect(await named.title()).toBe('My own title')

  answer.title = 'အကောင့်ဝင်တာ ပြင်ခြင်း'
  await failing.say('now try again')
  await until(async () => expect(await failing.title()).toBe('အကောင့်ဝင်တာ ပြင်ခြင်း'))
  // An answer without a title keeps the one the chat was made with.
  answer.title = '  "" \n'
  const empty = await chat()
  const before = await empty.title()
  await empty.say('write the docs')
  await until(() => expect(asked).toHaveLength(2))
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await empty.title()).toBe(before)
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
