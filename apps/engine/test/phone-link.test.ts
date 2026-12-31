import { PhoneLink, type PhoneNow, type PhoneWaits } from '@vecdo/client'
import { PHONE_LETTERS } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { addPhone, botWithPhone, makePhone } from './phone-setup.ts'
import { PATIENTLY, settled, works } from './vecdo-bot-setup.ts'

// How a phone keeps its line to the computer (`phone-link.ts`): against the real door, with an engine that goes away and
// comes back, and against a computer that says nothing. How long the phone waits for something is tried only against the
// second, where the test moves the clock: at the real door a slow machine is no computer that is gone.

const QUICK: Partial<PhoneWaits> = { againMs: () => 20 }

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

test('the stop button waits for the line, and presses once', async () => {
  const { link, at, becomes, plan, led, has, get, client, engine } = await linked()
  plan.tasks.set('Build', works)
  await led('Build', 'Build')
  await has('Build', 'running')
  const line = at.url
  at.url = null
  await cut(link)
  const stopping = link.stop()
  await settled()
  expect((await get()).stopped).toBeNull()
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

/**
 * A computer that takes the call and then does what `answers` says to each message, or nothing. No network is in between,
 * and time goes on only when the test says so.
 */
function computer(answers: (method: string, id: number) => object | null) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  onTestFinished(() => void vi.useRealTimers())
  const calls = { count: 0 }
  class Line extends EventTarget {
    static readonly OPEN = 1
    readyState = 0
    constructor() {
      super()
      calls.count++
      queueMicrotask(() => {
        this.readyState = Line.OPEN
        this.dispatchEvent(new Event('open'))
      })
    }
    send(data: string) {
      const { id, method } = JSON.parse(data)
      const answer = answers(method, id)
      if (!answer) return
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(answer) })))
    }
    close() {
      this.readyState = 3
      queueMicrotask(() => this.dispatchEvent(new Event('close')))
    }
  }
  const before = globalThis.WebSocket
  vi.stubGlobal('WebSocket', Line)
  onTestFinished(() => void vi.stubGlobal('WebSocket', before))
  const phone = makePhone()
  const link = (waits: Partial<PhoneWaits> = {}) => {
    const made = new PhoneLink({
      url: () => 'ws://computer',
      signer: { id: phone.id, sign: async (text) => phone.sign(text) },
      waits: { ...QUICK, ...waits },
    })
    onTestFinished(() => made.close())
    return made
  }
  return { link, calls, after: (ms: number) => vi.advanceTimersByTimeAsync(ms) }
}

const good = (method: string, id: number): object => {
  const results: Record<string, object> = {
    'phone.hello': { version: 1, challenge: 'x' },
    'phone.prove': { name: 'Pixel' },
  }
  return { type: 'result', id, result: results[method] ?? {} }
}

test('a computer that says nothing is called again and again, and the phone says since when it is quiet', async () => {
  const { link, calls, after } = computer(() => null)
  const began = Date.now()
  const phone = link({ answerMs: 40 })
  await after(39)
  expect([phone.now.state, phone.now.lostAt, calls.count]).toEqual(['calling', null, 1])
  // Each call ends after 40 ms, and the next one comes 20 ms later.
  await after(1 + 20 + 40 + 20)
  expect([phone.now.state, phone.now.lostAt, calls.count]).toEqual(['calling', began + 40, 3])
})

test('a line on which the computer answers is kept, and one that dies later without a word is found out by asking', async () => {
  let dead = false
  const { link, calls, after } = computer((method, id) => (dead ? null : good(method, id)))
  const phone = link({ answerMs: 40, pingMs: 30 })
  await after(400)
  expect([phone.now.state, phone.now.lostAt, calls.count]).toEqual(['open', null, 1])
  dead = true
  // It asks at 420, and 40 ms later nothing came.
  await after(59)
  expect(phone.now.state).toBe('open')
  await after(1)
  expect(phone.now.state).toBe('calling')
  await after(20)
  expect(calls.count).toBe(2)
})

test('a press of the stop button that no line takes says so in time, and is not kept for later', async () => {
  let there = false
  const asked: string[] = []
  const { link, after } = computer((method, id) => {
    asked.push(method)
    return there ? good(method, id) : null
  })
  const phone = link()
  let said: string | null = null
  phone.stop().then(
    () => (said = 'stopped'),
    (error: Error) => (said = error.message),
  )
  // As long as somebody looks at the button, and no longer.
  await after(14_900)
  expect(said).toBeNull()
  await after(200)
  expect(said).toBe('Your computer cannot be reached, so Vecdo Bot was not stopped.')
  there = true
  await after(60_000)
  expect(phone.now.state).toBe('open')
  expect(asked).toContain('phone.ping')
  expect(asked).not.toContain('phone.stop')
})

test('a phone that hears that it was removed hangs up itself, so that the next try of the user calls at once', async () => {
  // The computer says so, and then the line takes long to end.
  const { link, calls, after } = computer((method, id) =>
    method === 'phone.watch' ? { type: 'removed' } : good(method, id),
  )
  const phone = link()
  await after(1)
  expect([phone.now.state, calls.count]).toEqual(['unknown', 1])
  phone.wake()
  await after(60_000)
  expect([phone.now.state, calls.count]).toEqual(['unknown', 2])
})

test('a stop that the computer took without a word is not said to have failed', async () => {
  const { link, after } = computer((method, id) => (method === 'phone.stop' ? null : good(method, id)))
  const phone = link({ answerMs: 40, stopMs: 60 })
  await after(1)
  expect(phone.now.state).toBe('open')
  const said = expect(phone.stop()).rejects.toThrow('nobody knows whether Vecdo Bot stopped')
  await after(1_000)
  await said
})

test('a phone and a computer of other versions say so and do not call for ever', async () => {
  const message = 'Update the app on this phone: the two do not understand each other.'
  const { link, calls, after } = computer((_, id) => ({ type: 'error', id, code: 'protocol_mismatch', message }))
  const phone = link()
  await after(60_000)
  expect(phone.now).toMatchObject({ state: 'outdated', problem: message })
  expect(calls.count).toBe(1)
})

test('words that the phone does not know yet break nothing', async () => {
  const { link, calls, after } = computer((method, id) =>
    method === 'phone.watch' ? { type: 'dance', steps: 3 } : good(method, id),
  )
  const phone = link()
  await after(5_000)
  expect([phone.now.state, calls.count]).toEqual(['open', 1])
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
