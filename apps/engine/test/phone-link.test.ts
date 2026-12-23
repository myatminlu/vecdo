import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { PhoneLink, type PhoneNow, type PhoneWaits } from '@vecdo/client'
import { PHONE_LETTERS } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { WebSocketServer } from 'ws'
import { addPhone, botWithPhone, makePhone } from './phone-setup.ts'
import { PATIENTLY, settled, works } from './vecdo-bot-setup.ts'

// How a phone keeps its line to the computer (`phone-link.ts`): against the real door, with an engine that goes away and
// comes back, and against a computer that says nothing.

const QUICK: Partial<PhoneWaits> = { againMs: () => 20, answerMs: 2_000 }

async function linked(waits: Partial<PhoneWaits> = {}) {
  const world = await botWithPhone()
  const { phone, engine } = world
  /** Where the phone finds the computer. `null`: nowhere. */
  const at = { url: engine().phoneUrl }
  const link = new PhoneLink({
    url: () => {
      if (!at.url) throw new Error('No address')
      return at.url
    },
    signer: { id: phone.id, sign: async (text) => phone.sign(text) },
    waits: { ...QUICK, ...waits },
  })
  onTestFinished(() => link.close())
  const becomes = (is: (now: PhoneNow) => boolean) => vi.waitFor(() => expect(is(link.now)).toBe(true), PATIENTLY)
  const texts = () =>
    link.now.screen.items.flatMap((item) => (item.kind === 'said' || item.kind === 'answer' ? [item.text] : []))
  await becomes(({ state, screen }) => state === 'open' && screen.bot !== null)
  return { ...world, link, at, becomes, texts }
}

test('the link shows the chat and sends what the user writes', async () => {
  const { link, becomes, texts, plan, chat } = await linked()
  expect(link.now).toMatchObject({ state: 'open', name: 'Pixel', problem: null, lostAt: null, outbox: [] })
  plan.owner = ['Hello.']
  const outboxes: number[] = []
  const stop = link.subscribe(() => outboxes.push(link.now.outbox.length))
  link.say('  Hi  ')
  expect(link.now.outbox).toMatchObject([{ text: 'Hi', problem: null }])
  await becomes(() => texts().join() === 'Hi,Hello.')
  await becomes(({ outbox }) => outbox.length === 0)
  // At no moment is it gone from both, and never back.
  expect(outboxes.lastIndexOf(1)).toBeLessThan(outboxes.indexOf(0))
  stop()
  await vi.waitFor(async () => {
    link.read()
    expect(link.now.screen.bot?.readSeq).toBeGreaterThanOrEqual(chat.events.at(-1)?.seq ?? Number.NaN)
  }, PATIENTLY)
  link.say('   ')
  expect(link.now.outbox).toEqual([])
})

test('what was written while the computer was away is sent once when it is back, and the chat goes on', async () => {
  const { link, at, becomes, texts, plan, restart, engine } = await linked()
  plan.owner = ['First.', 'Second.', 'Third.']
  link.say('One')
  await becomes(() => texts().join() === 'One,First.')
  await restart(() => {
    at.url = null
  })
  await becomes(({ state, lostAt }) => state === 'calling' && lostAt !== null)
  // What stood there still does, with since when it is old.
  expect(texts()).toEqual(['One', 'First.'])
  link.say('Two')
  link.say('Three')
  await settled()
  expect(link.now.outbox.map(({ text, problem }) => [text, problem])).toEqual([
    ['Two', null],
    ['Three', null],
  ])
  at.url = engine().phoneUrl
  await becomes(({ state, outbox }) => state === 'open' && outbox.length === 0)
  await becomes(({ screen }) => screen.bot?.working === false && screen.items.at(-1)?.kind === 'answer')
  expect(link.now.lostAt).toBeNull()
  expect(texts().filter((text) => ['One', 'Two', 'Three'].includes(text))).toEqual(['One', 'Two', 'Three'])
  expect(texts().filter((text) => text === 'First.')).toHaveLength(1)
})

test('what waited for too long is not sent by itself: the user sends it or takes it back', async () => {
  const { link, at, becomes, texts, engine } = await linked({ lateMs: 50 })
  const line = engine().phoneUrl
  at.url = null
  await cut(link)
  link.say('Stop the old one')
  link.say('And this')
  await settled()
  at.url = line
  await becomes(({ state, outbox }) => state === 'open' && outbox.every(({ problem }) => problem !== null))
  expect(link.now.outbox[0]?.problem).toContain('This was not sent')
  expect(texts()).toEqual([])
  const [first, second] = link.now.outbox
  link.drop(first?.id ?? '')
  link.again(second?.id ?? '')
  await becomes(() => texts().includes('And this'))
  await becomes(({ outbox }) => outbox.length === 0)
  expect(texts()).not.toContain('Stop the old one')
})

test('what the computer refuses says why, and holds nothing else up', async () => {
  const { link, becomes, texts, turnOn, client } = await linked()
  const places = { projectId: crypto.randomUUID(), workspaceId: crypto.randomUUID(), chatId: crypto.randomUUID() }
  await client().request('bot.switch', { on: false, ...places })
  link.say('Are you there?')
  await becomes(({ outbox }) => outbox[0]?.problem?.startsWith('Vecdo Bot is off.') ?? false)
  await expect(link.stop()).rejects.toThrow('Vecdo Bot is off.')
  await turnOn()
  link.say('x'.repeat(PHONE_LETTERS + 1))
  link.say('Good')
  await becomes(() => texts().includes('Good'))
  expect(link.now.outbox.map(({ problem }) => problem?.slice(0, 16))).toEqual(['Vecdo Bot is off', 'This is too long'])
})

test('the stop button waits a moment for the line, presses once, and says when the line did not come', async () => {
  const { link, at, becomes, plan, led, has, get, client, engine } = await linked({ stopMs: 700 })
  plan.tasks.set('Build', works)
  await led('Build', 'Build')
  await has('Build', 'running')
  const line = at.url
  at.url = null
  await cut(link)
  await expect(link.stop()).rejects.toThrow('so Vecdo Bot was not stopped')
  expect((await get()).stopped).toBeNull()
  const stopping = link.stop()
  at.url = line
  await stopping
  expect((await get()).stopped).toMatchObject({ by: 'user' })
  await becomes(({ screen }) => screen.bot?.stopped?.tasks === 1)
  await client().request('bot.resume', { id: crypto.randomUUID() })
  await has('Build', 'running')
  expect(engine().phoneUrl).toBe(line)
})

test('a phone that was removed keeps nothing of the computer, stops calling, and comes back once it is added again', async () => {
  const { link, becomes, client, phone, tell, texts } = await linked()
  await tell('Hello', 'A secret plan.')
  await becomes(() => texts().includes('A secret plan.'))
  await client().request('device.remove', { id: phone.id })
  await becomes(({ state }) => state === 'unknown')
  expect(link.now).toMatchObject({ problem: 'Your computer does not know this phone any more.', lostAt: null })
  expect(JSON.stringify(link.now.screen)).not.toContain('A secret plan.')
  await settled()
  expect(link.now.state).toBe('unknown')
  link.wake()
  await becomes(({ problem }) => problem?.startsWith('Your computer does not know this phone.') ?? false)
  await addPhone(client(), phone)
  link.wake()
  await becomes(({ state }) => state === 'open')
  await becomes(() => texts().includes('A secret plan.'))
})

/** A computer that takes the call and then does what `answers` says to each message, or nothing. */
async function computer(answers: (method: string, id: number) => object | null) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(wss, 'listening')
  const calls = { count: 0 }
  wss.on('connection', (socket) => {
    calls.count++
    socket.on('message', (data) => {
      const { id, method } = JSON.parse(String(data))
      const answer = answers(method, id)
      if (answer) socket.send(JSON.stringify(answer))
    })
  })
  onTestFinished(() => {
    for (const socket of wss.clients) socket.terminate()
    wss.close()
  })
  const phone = makePhone()
  const link = (waits: Partial<PhoneWaits>) => {
    const made = new PhoneLink({
      url: () => `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`,
      signer: { id: phone.id, sign: async (text) => phone.sign(text) },
      waits: { ...QUICK, ...waits },
    })
    onTestFinished(() => made.close())
    return made
  }
  return { link, calls }
}

const good = (method: string, id: number): object => {
  const results: Record<string, object> = {
    'phone.hello': { version: 1, challenge: 'x' },
    'phone.prove': { name: 'Pixel' },
  }
  return { type: 'result', id, result: results[method] ?? {} }
}

test('a computer that says nothing any more is called again, and the phone says since when it is quiet', async () => {
  const silent = await computer(() => null)
  const never = silent.link({ answerMs: 40 })
  await vi.waitFor(() => expect(silent.calls.count).toBeGreaterThan(2), PATIENTLY)
  expect(never.now).toMatchObject({ state: 'calling', lostAt: expect.any(Number) })

  // One that dies later without a word is found out by asking.
  let dead = false
  const dies = await computer((method, id) => (dead ? null : good(method, id)))
  const link = dies.link({ answerMs: 40, pingMs: 30 })
  await vi.waitFor(() => expect(link.now.state).toBe('open'), PATIENTLY)
  await settled()
  expect([link.now.state, dies.calls.count]).toEqual(['open', 1])
  dead = true
  await vi.waitFor(() => expect(link.now.state).toBe('calling'), PATIENTLY)
})

test('a stop that the computer took without a word is not said to have failed', async () => {
  const { link } = await computer((method, id) => (method === 'phone.stop' ? null : good(method, id)))
  const phone = link({ answerMs: 40, stopMs: 60 })
  await vi.waitFor(() => expect(phone.now.state).toBe('open'), PATIENTLY)
  await expect(phone.stop()).rejects.toThrow('nobody knows whether Vecdo Bot stopped')
})

test('a phone and a computer of other versions say so and do not call for ever, and unknown words break nothing', async () => {
  const message = 'Update the app on this phone: the two do not understand each other.'
  const newer = await computer((_, id) => ({ type: 'error', id, code: 'protocol_mismatch', message }))
  const old = newer.link({})
  await vi.waitFor(() => expect(old.now).toMatchObject({ state: 'outdated', problem: message }), PATIENTLY)
  await settled()
  expect(newer.calls.count).toBe(1)

  const chatty = await computer((method, id) =>
    method === 'phone.watch' ? { type: 'dance', steps: 3 } : good(method, id),
  )
  const link = chatty.link({ answerMs: 300 })
  await vi.waitFor(() => expect(link.now.state).toBe('open'), PATIENTLY)
})

/** The line breaks, as it does when a phone goes into a tunnel. */
async function cut(link: PhoneLink): Promise<void> {
  for (const socket of sockets) socket.close()
  await vi.waitFor(() => expect(link.now.state).toBe('calling'), PATIENTLY)
}

/** Every socket that a phone of these tests opened. */
const sockets = new Set<WebSocket>()
const Real = globalThis.WebSocket
vi.stubGlobal(
  'WebSocket',
  class extends Real {
    constructor(url: string) {
      super(url)
      if (url.endsWith('/phone')) sockets.add(this)
    }
  },
)
