import { join } from 'node:path'
import { createTask, type EngineClient } from '@vecdo/client'
import type { ChatEvent } from '@vecdo/protocol'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../../engine/src/adapters/echo.ts'
import { startEngine } from '../../engine/src/engine.ts'
import { addAccount, connect, memorySecrets, temporaryFolder, temporaryRepository } from '../../engine/test/helpers.ts'
import { EngineState, REST_AFTER_MS } from '../src/renderer/state/engine-state.ts'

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
  await say('1')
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
  expect(watched).toHaveBeenLastCalledWith(chat.id, first.length, expect.any(Function))
  await vi.waitFor(() => expect(state.events(chat.id).filter(isEnd)).toHaveLength(3), SLOW)
  expect(seqs(state.events(chat.id))).toEqual(upTo(state.events(chat.id).length))
  expect(state.events(chat.id).slice(0, first.length)).toEqual(first)
  expect(received).toEqual(upTo(received.length))
  await say('4')
  await vi.waitFor(() => expect(state.events(chat.id).filter(isEnd)).toHaveLength(4), SLOW)
  expect(seqs(state.events(chat.id))).toEqual(upTo(state.events(chat.id).length))
})

/** A client of which only the events of chats are used, which the test sends itself. */
function fakeClient() {
  const listeners = new Map<string, (event: ChatEvent) => void>()
  const event = (chatId: string, seq: number): ChatEvent => ({
    ...{ chatId, seq, turnId: 't', at: seq },
    event: { type: 'text.delta', text: `${seq} ` },
  })
  const client = {
    onTerminal: () => {},
    watch: vi.fn(async (chatId: string, _after: number, listener: (event: ChatEvent) => void) => {
      listeners.set(chatId, listener)
    }),
    unwatch: vi.fn(async (chatId: string) => {
      listeners.delete(chatId)
    }),
  }
  const send = (chatId: string, ...numbers: number[]) => {
    for (const seq of numbers) listeners.get(chatId)?.(event(chatId, seq))
  }
  return { client: client as unknown as EngineClient, watch: client.watch, unwatch: client.unwatch, send }
}

test('an event that was on its way when a chat is followed again is shown once', async () => {
  vi.useFakeTimers()
  const { client, watch, unwatch, send } = fakeClient()
  const state = new EngineState(client)
  const hide = state.subscribeEvents('a', () => {})
  await vi.advanceTimersByTimeAsync(0)
  send('a', 1, 2, 3)
  await vi.advanceTimersByTimeAsync(20)
  expect(seqs(state.events('a'))).toEqual([1, 2, 3])
  hide()
  await vi.advanceTimersByTimeAsync(REST_AFTER_MS - 1)
  expect(unwatch).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(unwatch).toHaveBeenCalledWith('a')
  // 4 was sent before the engine heard that the chat rests, and comes again with what was missed.
  state.subscribeEvents('a', () => {})
  expect(watch).toHaveBeenLastCalledWith('a', 3, expect.any(Function))
  send('a', 4, 4, 5, 6)
  await vi.advanceTimersByTimeAsync(20)
  expect(seqs(state.events('a'))).toEqual([1, 2, 3, 4, 5, 6])
})

test('a chat that is only read early, and then never shown, rests too, and what cannot be stopped is no error', async () => {
  vi.useFakeTimers()
  const { client, watch, unwatch, send } = fakeClient()
  unwatch.mockRejectedValue(new Error('The connection to the engine is not open'))
  const state = new EngineState(client)
  await state.preload('a')
  send('a', 1, 2)
  await vi.advanceTimersByTimeAsync(REST_AFTER_MS)
  expect(unwatch).toHaveBeenCalledTimes(1)
  expect(seqs(state.events('a'))).toEqual([1, 2])
  // Not asked again while it rests, and read early again it is followed from where it stopped.
  await vi.advanceTimersByTimeAsync(REST_AFTER_MS * 3)
  expect(unwatch).toHaveBeenCalledTimes(1)
  await state.preload('a')
  expect(watch).toHaveBeenLastCalledWith('a', 2, expect.any(Function))
  // Shown within the moment: it stays followed.
  state.subscribeEvents('a', () => {})
  await vi.advanceTimersByTimeAsync(REST_AFTER_MS * 3)
  expect(unwatch).toHaveBeenCalledTimes(1)
  state.stop()
})

test('a chat that goes on for months is read from its newest part, and more of it only when the user asks', async () => {
  vi.useFakeTimers()
  const { client, watch, send } = fakeClient()
  const state = new EngineState(client)
  const draw = () => vi.advanceTimersByTimeAsync(20)
  // The page of Vecdo Bot says where before it shows the chat.
  state.readFrom('bot', 10)
  const hide = state.subscribeEvents('bot', () => {})
  expect(watch).toHaveBeenLastCalledWith('bot', 10, expect.any(Function))
  send('bot', 11, 12)
  await draw()
  expect(seqs(state.events('bot'))).toEqual([11, 12])
  // As much is read already: nothing is asked again.
  state.readFrom('bot', 11)
  expect(watch).toHaveBeenCalledTimes(1)

  // "Show earlier": what was seen stays until all of it has come, and what was on its way does not make a gap.
  state.readFrom('bot', 8)
  expect(watch).toHaveBeenLastCalledWith('bot', 8, expect.any(Function))
  send('bot', 13)
  expect(seqs(state.events('bot'))).toEqual([11, 12])
  send('bot', 9, 10, 11, 12, 13)
  await draw()
  expect(seqs(state.events('bot'))).toEqual([9, 10, 11, 12, 13])
  send('bot', 14)
  await draw()
  expect(seqs(state.events('bot'))).toEqual([9, 10, 11, 12, 13, 14])

  // Days later, after it went on while nothing showed it: the newest part, not all that came meanwhile.
  hide()
  await vi.advanceTimersByTimeAsync(REST_AFTER_MS)
  state.readFrom('bot', 900)
  state.subscribeEvents('bot', () => {})
  expect(watch).toHaveBeenLastCalledWith('bot', 900, expect.any(Function))
  send('bot', 901, 902)
  await draw()
  expect(seqs(state.events('bot'))).toEqual([901, 902])
  state.stop()
})
