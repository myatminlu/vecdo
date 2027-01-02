import { join } from 'node:path'
import { createTask, type EngineClient } from '@vecdo/client'
import { type ChatEvent, onlyLines, type TurnEvent, type Wanted, withTextsJoined } from '@vecdo/protocol'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../../engine/src/adapters/echo.ts'
import { startEngine } from '../../engine/src/engine.ts'
import { addAccount, connect, memorySecrets, temporaryFolder, temporaryRepository } from '../../engine/test/helpers.ts'
import { longChat } from '../../engine/test/long-chat.ts'
import { EngineState } from '../src/renderer/state/engine-state.ts'
import { Feed, MESSAGES, MOST_EVENTS, REST_AFTER_MS } from '../src/renderer/state/feed.ts'
import { partOf } from './chat-window.ts'

// A chat that the window does not show is not followed: before, every chat that was opened once went on streaming every
// letter of its agent into the window, where each one was parsed and the whole chat copied, while the user typed.

afterEach(() => {
  vi.useRealTimers()
})

const seqs = (events: ChatEvent[]) => events.map(({ seq }) => seq)
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
const isEnd = ({ event }: ChatEvent) => event.type === 'turn.finished'
/** A turn takes its time where a computer is slow, like the one of the CI on Windows, on which a second was too short. */
const SLOW = { timeout: 20_000 }

test('a chat that nothing shows any more is not followed, and showing it again brings what was missed, once', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)
  const accountId = await addAccount(client, 'echo', 'Parrot')
  const rest = 40
  const state = new EngineState(client, rest)
  onTestFinished(() => state.stop())
  await state.start()
  const project = await client.request('project.add', { id: crypto.randomUUID(), path: temporaryRepository() })
  const { chat } = await createTask(client, project, 'A task')
  const say = (text: string) =>
    client.request('turn.start', { id: crypto.randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  const turnsEnded = (turns: number) =>
    vi.waitFor(
      () => expect(state.get().chats[0]).toMatchObject({ status: 'finished', lastTurn: { text: `${turns}` } }),
      SLOW,
    )
  /** Every event that the engine sent to this window, also what nothing listened to. */
  const received: number[] = []
  const watch = client.watch.bind(client)
  const watched = vi.spyOn(client, 'watch').mockImplementation((id, after, listener) =>
    watch(id, after, (event) => {
      received.push(event.seq)
      listener(event)
    }),
  )
  const unwatched = vi.spyOn(client, 'unwatch')

  // Shown: the task is open, and its events come as they happen.
  const drawn = vi.fn()
  let hide = state.subscribeEvents(chat.id, drawn)
  // What the window says of the chat has all of what came in it: one that has ended has its end, in the same drawing.
  const ended: number[] = []
  const unsubscribe = state.subscribe(() => {
    if (state.get().chats[0]?.status === 'finished') ended.push(state.events(chat.id).filter(isEnd).length)
  })
  await say('1')
  await turnsEnded(1)
  expect(ended[0]).toBe(1)
  unsubscribe()
  await vi.waitFor(() => expect(state.events(chat.id).filter(isEnd)).toHaveLength(1), SLOW)
  const first = state.events(chat.id)

  // To another tab and back at once: the chat is still followed, nothing is asked of the engine.
  hide()
  hide = state.subscribeEvents(chat.id, drawn)
  await new Promise((resolve) => setTimeout(resolve, rest * 3))
  expect(unwatched).not.toHaveBeenCalled()
  expect(watched).toHaveBeenCalledTimes(1)

  // Not shown any more, like on "New conversation": after a moment the engine sends nothing of it.
  hide()
  await vi.waitFor(() => expect(unwatched).toHaveBeenCalledWith(chat.id), SLOW)
  await Promise.all(unwatched.mock.results.map(({ value }) => value))
  const before = received.length
  drawn.mockClear()
  await say('2')
  await turnsEnded(2)
  await say('3')
  await turnsEnded(3)
  expect(received).toHaveLength(before)
  expect(drawn).not.toHaveBeenCalled()
  // The events so far are kept as they were, not copied.
  expect(state.events(chat.id)).toBe(first)

  // Shown again: only what was missed is asked for, and every event is there once and in order.
  state.subscribeEvents(chat.id, drawn)
  await vi.waitFor(() => expect(watched).toHaveBeenLastCalledWith(chat.id, first.length, expect.any(Function)), SLOW)
  await vi.waitFor(() => expect(state.events(chat.id).filter(isEnd)).toHaveLength(3), SLOW)
  expect(seqs(state.events(chat.id))).toEqual(upTo(state.events(chat.id).length))
  expect(state.events(chat.id).slice(0, first.length)).toEqual(first)
  expect(received).toEqual(upTo(received.length))
  await say('4')
  await vi.waitFor(() => expect(state.events(chat.id).filter(isEnd)).toHaveLength(4), SLOW)
  expect(seqs(state.events(chat.id))).toEqual(upTo(state.events(chat.id).length))
})

/** An engine of which only the events of one chat are used, to which the test adds. `parts`: it knows `chat.part`. */
function fakeEngine(stored: ChatEvent[] = [], parts = true) {
  let listener: ((event: ChatEvent) => void) | null = null
  /** When it has stopped, after it was told to. */
  const stopping = { until: Promise.resolve() }
  /** When it answers what it is asked for a chat that opens. */
  const opening = { part: Promise.resolve(), watch: Promise.resolve() }
  const client = {
    part: vi.fn(async (_: string, until: number, wanted: Wanted) => {
      await opening.part
      return parts ? partOf(stored, until, wanted) : null
    }),
    // Like the client of Vecdo, which listens from the moment that it asks until it is told to stop.
    watch: vi.fn(async (_: string, after: number, to: (event: ChatEvent) => void) => {
      listener = to
      await opening.watch
      if (listener === to) for (const event of stored) if (event.seq > after) to(event)
    }),
    unwatch: vi.fn(async (_: string) => {
      listener = null
      await stopping.until
    }),
  }
  const add = (...events: TurnEvent[]) => {
    for (const event of events) {
      const added = { chatId: 'a', seq: stored.length + 1, turnId: 'now', at: 2_000_000_000_000, event }
      stored.push(added)
      listener?.(added)
    }
  }
  const says = (words: number) => add(...Array.from({ length: words }, (_, n) => word(n)))
  const feed = new Feed(client as unknown as EngineClient, 'a', () => stored.length, REST_AFTER_MS)
  return { ...client, feed, stored, stopping, opening, add, says }
}
const word = (n: number): TurnEvent => ({ type: 'text.delta', text: `${n} ` })
const passes = (ms: number) => vi.advanceTimersByTimeAsync(ms)

test('an event that was on its way when a chat is followed again is shown once, and none is left out', async () => {
  vi.useFakeTimers()
  const { feed, watch, unwatch, stopping, says } = fakeEngine()
  const hide = feed.subscribe('all', () => {})
  await passes(0)
  says(3)
  await passes(20)
  expect(seqs(feed.read('all').events)).toEqual([1, 2, 3])
  hide()
  await passes(REST_AFTER_MS - 1)
  expect(unwatch).not.toHaveBeenCalled()
  // The engine takes its time to stop, and sends more until then.
  let stopped = () => {}
  stopping.until = new Promise((resolve) => (stopped = resolve))
  await passes(1)
  expect(unwatch).toHaveBeenCalledWith('a')
  says(2)
  feed.subscribe('all', () => {})
  await passes(20)
  // Not before it has stopped: of what it sent meanwhile nobody knows what is missing before it.
  expect(watch).toHaveBeenCalledTimes(1)
  stopped()
  await passes(20)
  expect(watch).toHaveBeenLastCalledWith('a', 3, expect.any(Function))
  says(1)
  await passes(20)
  expect(seqs(feed.read('all').events)).toEqual(upTo(6))
})

test('a chat that is only read early, and then never shown, rests too, and what cannot be stopped is no error', async () => {
  vi.useFakeTimers()
  const { feed, watch, unwatch, says } = fakeEngine()
  unwatch.mockRejectedValue(new Error('The connection to the engine is not open'))
  await feed.open('all')
  says(2)
  await passes(REST_AFTER_MS)
  expect(unwatch).toHaveBeenCalledTimes(1)
  expect(seqs(feed.read('all').events)).toEqual([1, 2])
  // Not asked again while it rests, and read early again it is followed from where it stopped.
  await passes(REST_AFTER_MS * 3)
  expect(unwatch).toHaveBeenCalledTimes(1)
  await feed.open('all')
  expect(watch).toHaveBeenLastCalledWith('a', 2, expect.any(Function))
  // Shown within the moment: it stays followed.
  feed.subscribe('all', () => {})
  await passes(REST_AFTER_MS * 3)
  expect(unwatch).toHaveBeenCalledTimes(1)
  feed.stop()
})

for (const what of ['part', 'watch'] as const) {
  test(`a chat that is left while it opens and shown again goes on, also when the engine is slow to answer chat.${what}`, async () => {
    vi.useFakeTimers()
    const { feed, opening, unwatch, stored, says } = fakeEngine(longChat('a', 5))
    let answers = () => {}
    opening[what] = new Promise((resolve) => (answers = resolve))
    const hide = feed.subscribe('all', () => {})
    await passes(20)
    // To another chat, for longer than a chat is followed that nothing shows, and back before the engine has answered.
    hide()
    await passes(REST_AFTER_MS * 2)
    const leave = feed.subscribe('all', () => {})
    await passes(20)
    answers()
    await passes(20)
    says(3)
    await passes(20)
    expect(withTextsJoined(feed.read('all').events)).toEqual(withTextsJoined(stored))
    // Left again, it rests like any other.
    expect(unwatch).not.toHaveBeenCalled()
    leave()
    await passes(REST_AFTER_MS)
    expect(unwatch).toHaveBeenCalledTimes(1)
  })
}

test('a long chat opens with its newest part, and what is before it comes once and in order while more is said', async () => {
  vi.useFakeTimers()
  const { feed, part, watch, stored, says } = fakeEngine(longChat('a', 400))
  const all = stored.length
  feed.subscribe('all', () => {})
  await passes(0)
  const { start, events } = feed.read('all')
  expect(start).toBeGreaterThan(all / 2)
  expect(events[0]?.seq).toBe(start + 1)
  expect(events.at(-1)?.seq).toBe(all)
  // The engine is asked for nothing else.
  expect(part).toHaveBeenCalledTimes(1)
  expect(watch.mock.calls.map(([, after]) => after)).toEqual([all])

  // More is said while what is before it is read, and asked for twice, like by a long turn of the wheel.
  let bring = () => {}
  part.mockImplementationOnce(async (_, until, wanted) => {
    await new Promise<void>((resolve) => (bring = resolve))
    return partOf(stored, until, wanted)
  })
  const read = [feed.earlier('all'), feed.earlier('all')]
  expect(feed.read('all').earlier.reading).toBe(true)
  says(4)
  await passes(20)
  expect(feed.read('all').start).toBe(start)
  bring()
  await Promise.all(read)
  expect(part).toHaveBeenCalledTimes(2)
  says(4)
  await passes(20)
  // All of it, until nothing is before it.
  while (feed.read('all').start > 0) await feed.earlier('all')
  const whole = feed.read('all').events
  expect(withTextsJoined(whole)).toEqual(withTextsJoined(stored))
  await feed.earlier('all')
  expect(feed.read('all').events).toBe(whole)
})

test('what is before a part is read back to a message, and what goes wrong is said until another try', async () => {
  const { feed, part, stored } = fakeEngine(longChat('a', 400))
  await feed.open('all')
  const { start, events } = feed.read('all')
  part.mockRejectedValueOnce(new Error('The connection to the engine was closed'))
  await feed.earlier('all')
  expect(feed.read('all')).toMatchObject({
    ...{ start, events, problem: null },
    earlier: { reading: false, problem: 'The connection to the engine was closed' },
  })
  const seq = Math.floor(stored.length / 5)
  // Also while others are on their way, which do not have it.
  await Promise.all([feed.earlier('all'), feed.earlier('all', { seq })])
  expect(feed.read('all').earlier).toEqual({ reading: false, problem: null })
  expect(feed.read('all').start).toBeLessThan(seq)
  // One that is here already asks for nothing.
  const asked = part.mock.calls.length
  await feed.earlier('all', { seq })
  expect(part).toHaveBeenCalledTimes(asked)
  feed.stop()
})

test('a chat that went on for long while nothing showed it opens anew with its newest part', async () => {
  vi.useFakeTimers()
  const { feed, part, watch, stored, says } = fakeEngine(longChat('a', 60))
  const hide = feed.subscribe('all', () => {})
  await passes(0)
  const before = feed.read('all').events
  hide()
  await passes(REST_AFTER_MS)
  // A little is what was missed, and nothing else.
  says(50)
  const again = feed.subscribe('all', () => {})
  await passes(0)
  expect(feed.read('all').events).toEqual([...before, ...stored.slice(-50)])
  expect(part).toHaveBeenCalledTimes(1)
  again()
  await passes(REST_AFTER_MS)

  const last = feed.read('all').events
  stored.push(...longChat('a', 400).map((event) => ({ ...event, seq: event.seq + stored.length })))
  feed.subscribe('all', () => {})
  // What was seen stays until the other is there, so that the chat is never empty in between.
  expect(feed.read('all').events).toBe(last)
  await passes(0)
  const { start, events } = feed.read('all')
  expect(start).toBeGreaterThan(last.at(-1)?.seq ?? 0)
  expect(events.at(-1)?.seq).toBe(stored.length)
  expect(watch).toHaveBeenLastCalledWith('a', stored.length, expect.any(Function))
})

test('a task that its main chat and its own tab show is followed once, each with its own part', async () => {
  vi.useFakeTimers()
  const { feed, watch, stored, says, add } = fakeEngine(longChat('a', 400))
  feed.subscribe('lines', () => {})
  await passes(0)
  const lines = feed.read('lines')
  // Only what the main chat shows, which reaches further back.
  expect(lines.events.every(({ event }) => !['tool.started', 'thinking'].includes(event.type))).toBe(true)
  says(5)
  feed.subscribe('all', () => {})
  says(5)
  await passes(20)
  const { start, events } = feed.read('all')
  expect(lines.start).toBeLessThan(start)
  expect(withTextsJoined(events)).toEqual(withTextsJoined(stored.slice(start)))
  add({ type: 'turn.finished' })
  await passes(20)
  expect(watch).toHaveBeenCalledTimes(1)
  for (const shows of ['all', 'lines'] as const) {
    const after = feed.read(shows).events.filter(({ turnId }) => turnId === 'now')
    expect(withTextsJoined(after)).toEqual(withTextsJoined(stored.slice(-11)))
  }
})

test('a main chat is not drawn for what its tasks write and do, only for what it shows of them', async () => {
  vi.useFakeTimers()
  const { feed, stored, says, add } = fakeEngine(longChat('a', 30))
  const [ofMain, ofItself] = [vi.fn(), vi.fn()]
  feed.subscribe('lines', ofMain)
  feed.subscribe('all', ofItself)
  await passes(0)
  for (const draw of [ofMain, ofItself]) draw.mockClear()
  for (let step = 0; step < 50; step++) {
    says(20)
    add({ type: 'tool.started', id: `${step}`, kind: 'read', title: 'one' })
    add({ type: 'tool.finished', id: `${step}`, ok: true })
    await passes(20)
  }
  expect(ofItself).toHaveBeenCalledTimes(50)
  expect(ofMain).not.toHaveBeenCalled()
  // Its question shows at once, and so does its answer, which is all that is kept of what came before.
  add({ type: 'decision.asked', decisionId: 'which', title: 'Which one?' })
  await passes(20)
  expect(ofMain).toHaveBeenCalledTimes(1)
  says(20)
  add({ type: 'turn.finished' })
  await passes(20)
  expect(ofMain).toHaveBeenCalledTimes(2)
  const { start, events } = feed.read('lines')
  expect(withTextsJoined(events)).toEqual(withTextsJoined(onlyLines(stored.slice(start))))
  expect(events.length).toBeLessThan(stored.length / 5)
})

test('a chat that stays open for days keeps its newest part, and the rest comes again when it is asked for', async () => {
  vi.useFakeTimers()
  const { feed, stored, says, add } = fakeEngine(longChat('a', 3))
  feed.subscribe('all', () => {})
  await passes(0)
  feed.cut('all')
  expect(feed.read('all').start).toBe(0)
  for (let hour = 0; hour < 12; hour++) {
    add({ type: 'message.added', id: `${hour}`, text: 'More' })
    for (let step = 0; step < 40; step++) {
      says(20)
      add({ type: 'tool.started', id: `${hour}-${step}`, kind: 'read', title: 'one' })
    }
  }
  await passes(20)
  expect(feed.read('all').events.length).toBeGreaterThan(MOST_EVENTS)
  feed.cut('all')
  const { start, events } = feed.read('all')
  expect(events.length).toBeLessThan(MESSAGES * 5)
  expect(withTextsJoined(events)).toEqual(withTextsJoined(stored.slice(start)))
  while (feed.read('all').start > 0) await feed.earlier('all')
  expect(withTextsJoined(feed.read('all').events)).toEqual(withTextsJoined(stored))
})

test('an agent that does much and says little: what fills the window with its end is read once, not with each step', async () => {
  vi.useFakeTimers()
  const { feed, part, says, add } = fakeEngine()
  const step = (n: number) => {
    add(
      { type: 'tool.started', id: `${n}`, kind: 'read', title: 'one' },
      { type: 'tool.finished', id: `${n}`, ok: true },
    )
  }
  /** One of its messages, and 300 events until the next. */
  const works = (messages: number) => {
    for (let n = 0; n < 150 * messages; n++) {
      if (n % 150 === 0) says(1)
      step(n)
    }
  }
  works(100)
  const events = () => feed.read('all').events
  /** What the window does at each drawing of its end, which 25 messages fill here. */
  const draws = async () => {
    const messages = events().filter(({ event }) => event.type === 'text.delta').length
    if (feed.read('all').start > 0 && messages < 25) void feed.earlier('all')
    feed.cut('all')
    await passes(20)
  }
  feed.subscribe('all', () => {})
  await passes(20)
  for (let n = 0; n < 5; n++) await draws()
  const opened = part.mock.calls.length
  expect(opened).toBe(3)
  for (let n = 0; n < 100; n++) {
    step(n)
    await draws()
  }
  expect(part).toHaveBeenCalledTimes(opened)

  // It works on for days: the window keeps about as much as it needs, and for that little is read once more.
  let most = 0
  for (let n = 0; n < 200; n++) {
    works(1)
    await draws()
    most = Math.max(most, events().length)
  }
  expect(most).toBeLessThan(4 * MOST_EVENTS)
  expect(part.mock.calls.length - opened).toBeLessThan(20)

  // Who has read far back and comes to the end again does not go on with all of that.
  while (feed.read('all').start > 0) await feed.earlier('all')
  expect(events().length).toBeGreaterThan(10 * MOST_EVENTS)
  feed.cut('all')
  expect(events().length).toBeLessThan(MOST_EVENTS)
})

test('an engine from before the parts gives a chat with all of its events, also as a task of a main chat', async () => {
  vi.useFakeTimers()
  const { feed, watch, stored, says } = fakeEngine(longChat('a', 60), false)
  const drawn = [vi.fn(), vi.fn()]
  feed.subscribe('lines', drawn[0] as () => void)
  await passes(20)
  expect(watch.mock.calls.map(([, after]) => after)).toEqual([0])
  feed.subscribe('all', drawn[1] as () => void)
  await passes(20)
  says(3)
  await passes(20)
  expect(watch).toHaveBeenCalledTimes(1)
  for (const shows of ['all', 'lines'] as const)
    expect(feed.read(shows)).toMatchObject({ start: 0, events: stored, opened: true })
  for (const draw of drawn) expect(draw).toHaveBeenCalled()
})

test('nothing is cut off a chat of such an engine, which could not give it once more', async () => {
  vi.useFakeTimers()
  const { feed, stored } = fakeEngine(longChat('a', 400), false)
  feed.subscribe('all', () => {})
  await passes(20)
  expect(stored.length).toBeGreaterThan(MOST_EVENTS)
  feed.cut('all')
  expect(feed.read('all').start).toBe(0)
  expect(feed.read('all').events).toHaveLength(stored.length)
})

test('such an engine gives all of a chat that had nothing yet when its main chat showed it, once it is shown itself', async () => {
  vi.useFakeTimers()
  const { feed, stored, says, add } = fakeEngine([], false)
  feed.subscribe('lines', () => {})
  await passes(20)
  for (let step = 0; step < 5; step++) {
    says(4)
    add({ type: 'tool.started', id: `${step}`, kind: 'read', title: 'one' })
  }
  add({ type: 'turn.finished' })
  await passes(20)
  feed.subscribe('all', () => {})
  says(2)
  await passes(20)
  says(2)
  await passes(20)
  for (const shows of ['all', 'lines'] as const) expect(feed.read(shows)).toMatchObject({ start: 0, events: stored })
})
