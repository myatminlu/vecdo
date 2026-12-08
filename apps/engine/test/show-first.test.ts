import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AgentEvent, Decision } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { BUILDS_NOW, SHOWS_FIRST, SHOWS_FIRST_NOTICE } from '../src/instructions.ts'
import { asksToSeeFirst } from '../src/show-first.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

const until = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 20_000, interval: 20 })

test('clear words of the user ask to see it first, in English and Burmese, and words about the product do not', () => {
  const asks = [
    'show me first',
    'Show me the design first, then build it',
    'tell me your plan first.',
    'First, show me what you would change',
    'show me before you change anything',
    'Before you build it, show me the screens',
    'show it first please',
    'give me options',
    'Show me three mock-ups',
    "don't change anything yet",
    'do not build until I say so',
    'UI အရင်ပြပါ',
    'ပြင်မယ်ဆို ui တွေအရင်ပြပါ',
    'design တွေကို အရင်ပြပြီးမှ လုပ်ပါ',
    'မလုပ်ခင် UI အရင်ပြပါလို့ ပြောထားတယ်',
    'ဘာလုပ်မလဲ အရင်ပြောပြပါ',
    'အရင်ပြပါ',
    'ui အရင်ပြ',
  ]
  const others = [
    'Fix the login bug',
    'show a spinner first, then load the data',
    'Show the first name',
    'tell me the first error in the log',
    'sort the options first by name',
    'show a toast before you start the upload',
    "Don't change the color until the user logs in",
    'Let us do the UI first, then the API',
    'data မရောက်ခင် skeleton ကို အရင်ပြပါ',
    'အရင်ပြထားတဲ့ design အတိုင်းလုပ်ပါ',
    'အရင်ပြီးအောင်လုပ်ပါ',
    'ui ကို အရင်ပြင်ပါ',
    'အရင်ပြောင်းပါ',
    'အရင်က ပြခဲ့တဲ့ page',
    'dropdown မှာ option တွေပြပါ',
  ]
  expect(asks.filter((text) => !asksToSeeFirst(text))).toEqual([])
  expect(others.filter(asksToSeeFirst)).toEqual([])
})

/** An agent that shows and asks which one to build when it is read-only, and builds otherwise. */
async function setup() {
  const inputs: TurnInput[] = []
  const agent: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run: (input) => ({
      stop() {},
      events: (async function* (): AsyncGenerator<AgentEvent> {
        inputs.push(input)
        if (!input.readOnly) {
          yield { type: 'text.delta', text: 'Built.' }
          yield { type: 'turn.finished' }
          return
        }
        yield { type: 'text.delta', text: 'Two options are on the page. ' }
        const options = [
          { label: '1 (Recommended)', description: null },
          { label: '2', description: null },
        ]
        const answer = await input.ask({ title: 'Which one should I build?', detail: null, options, multiple: false })
        yield { type: 'text.delta', text: `I will build ${answer}.` }
        yield { type: 'turn.finished' }
      })(),
    }),
  }
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: agent, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, minuteMs: 20 },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const decisions: Decision[] = []
  client.onDecision((decision) => decisions.push(decision))
  const accountId = await addAccount(client, 'claude')
  await client.request('account.check', { id: accountId })
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const say = (text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  return { client, inputs, decisions, events, say }
}

test('asked to see it first, a turn only reads, and goes on to build when the user has chosen', async () => {
  const { client, inputs, decisions, events, say } = await setup()
  // Even when Vecdo answers for the user after a minute, the user chooses themselves here.
  await client.request('settings.set', { answerAfter: 1 })
  await say('Redo the settings page, but show me the options first')
  await until(() => expect(decisions.some(({ status }) => status === 'waiting')).toBe(true))
  const [shows] = inputs
  // Only its own notes stay open, outside of the repository.
  const repository = (input?: TurnInput) => input?.writable.filter((folder) => folder.endsWith('.git')) ?? []
  expect(shows?.readOnly).toBe(true)
  expect(repository(shows)).toEqual([])
  expect(shows?.text).toContain(SHOWS_FIRST)
  expect(events.some(({ event }) => event.type === 'notice' && event.text === SHOWS_FIRST_NOTICE)).toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 300))
  const question = decisions.find(({ status }) => status === 'waiting')
  expect(question).toBeDefined()
  expect(decisions.filter(({ status }) => status === 'answered')).toEqual([])

  await client.request('decision.answer', { id: question?.id ?? '', answer: '2' })
  // Vecdo goes on by itself, with the workspace open.
  await ended(events, 2)
  const builds = inputs[1]
  expect(builds?.readOnly).toBe(false)
  expect(repository(builds)).toHaveLength(1)
  expect(builds?.text).toContain(BUILDS_NOW)
  expect(builds?.text).not.toContain(SHOWS_FIRST)

  // Words that do not ask to see it first build right away.
  await say('make the save button blue')
  await ended(events, 3)
  expect(inputs[2]).toMatchObject({ readOnly: false })
  expect(inputs).toHaveLength(3)
  const notices = events.filter(({ event }) => event.type === 'notice' && event.text === SHOWS_FIRST_NOTICE)
  expect(notices).toHaveLength(1)
})

test('stopped before the user has chosen, a turn that only showed does not go on to build', async () => {
  const { inputs, decisions, events, say, client } = await setup()
  const turn = await say('UI အရင်ပြပါ')
  await until(() => expect(decisions.some(({ status }) => status === 'waiting')).toBe(true))
  expect(inputs[0]?.readOnly).toBe(true)
  await client.request('turn.stop', { id: turn.id })
  await ended(events, 1)
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(inputs).toHaveLength(1)
})
