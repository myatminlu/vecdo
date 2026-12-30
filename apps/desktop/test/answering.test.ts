// @vitest-environment jsdom
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, expect, onTestFinished, test } from 'vitest'
import { longChat } from '../../engine/test/long-chat.ts'
import { answerOnce } from '../src/renderer/task/answering.ts'
import { account, engineOf, fillPage, openWindow, type PlayedEngine, settle, taskOf } from './chat-window.ts'

// A press on Allow answers at once and is honest: the card says that it is on its way, goes only when the engine has
// decided it, and says why when it did not. It never counts twice, wherever the user is by then.

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

afterEach(() => localStorage.clear())

const permission = (chatId: string, fields: Partial<Decision> = {}): Decision => ({
  ...{ id: `allow-${chatId}`, chatId, turnId: `turn-${chatId}`, accountId: account.id, category: 'push' },
  ...{ title: 'Push to the server?', about: null, detail: 'git push origin prices', options: [], multiple: false },
  ...{ status: 'waiting', answer: null, createdAt: Date.now(), answeredAt: null, byVecdo: false, byDecider: false },
  ...{ deciding: false, trash: null, also: [], consequence: null },
  ...fields,
})

/** A window over an engine that takes an answer when the test lets it, with a long chat that asks for something. */
async function asking(chatId: string) {
  const asked = permission(chatId)
  const waiting: {
    params: Record<string, unknown>
    take: () => Promise<void>
    refuse: (why: string) => Promise<void>
  }[] = []
  const engine: PlayedEngine = engineOf({
    tasks: [taskOf(chatId, 'Prices', { status: 'waiting' }), taskOf(`${chatId}-other`, 'Checkout')],
    events: { [chatId]: longChat(chatId, 60), [`${chatId}-other`]: longChat(`${chatId}-other`, 5) },
    answers: {
      'decision.list': ({ status }) => (status === 'answered' ? [] : [asked]),
      'decision.answer': (params) =>
        new Promise((resolve, reject) => {
          const settled = async (does: () => void) => {
            does()
            await settle()
          }
          waiting.push({
            params,
            take: () =>
              settled(() => {
                const answered: Decision = { ...asked, status: 'answered', answer: String(params.answer) }
                engine.decides(answered)
                resolve(answered)
              }),
            refuse: (why) => settled(() => reject(new Error(why))),
          })
        }),
    },
  })
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open('Prices')
  const card = () => window.holder.querySelector<HTMLElement>('section[aria-label="Push to the server?"]')
  const problem = () => window.holder.querySelector('[role="alert"]')?.textContent ?? null
  const isWaiting = () => window.button('Allow once').getAttribute('aria-disabled') === 'true'
  return { ...window, engine, waiting, card, problem, isWaiting }
}

test('Allow is on its way at the press, and its card goes when the engine has decided it', async () => {
  const { press, waiting, card, isWaiting, problem } = await asking('allow-1')
  await press('Allow once')
  await press('Allow once')
  await press('Don’t allow')
  expect(waiting.map(({ params }) => params)).toEqual([{ id: 'allow-allow-1', answer: PERMISSION.once }])
  // It does not look done before it is.
  expect(card()).not.toBeNull()
  expect(isWaiting()).toBe(true)
  await waiting[0]?.take()
  expect(card()).toBeNull()
  expect(problem()).toBeNull()
})

test('an Allow that the engine did not take says why, and the next press goes', async () => {
  const { press, waiting, card, isWaiting, problem } = await asking('allow-2')
  await press('Allow once')
  await waiting[0]?.refuse('The disk is full')
  expect(problem()).toBe('The disk is full')
  expect(isWaiting()).toBe(false)
  await press('Allow once')
  // Why the last one did not go says nothing of this one.
  expect(problem()).toBeNull()
  expect(waiting).toHaveLength(2)
  await waiting[1]?.take()
  expect(card()).toBeNull()
})

test('the user is in another chat when an answer is refused: it is said there with its title, and not as its own', async () => {
  const { press, open, waiting, holder, problem, isWaiting } = await asking('allow-3')
  await press('Allow once')
  await open('Checkout')
  await waiting[0]?.refuse('The connection to the engine closed')
  const note = 'Your answer in “Prices” did not go. The connection to the engine closed'
  expect([...holder.querySelectorAll('[role="status"]')].map((one) => one.textContent)).toContainEqual(
    expect.stringContaining(note),
  )
  expect(problem()).toBeNull()
  await open('Prices')
  expect(isWaiting()).toBe(false)
})

test('back in the chat while its answer is still on its way, no press sends a second one', async () => {
  const { press, open, waiting, card, isWaiting } = await asking('allow-4')
  await press('Allow once')
  await open('Checkout')
  await open('Prices')
  expect(isWaiting()).toBe(true)
  await press('Allow once')
  expect(waiting).toHaveLength(1)
  await waiting[0]?.take()
  expect(card()).toBeNull()
})

test('an answer from a notification is on its way in the card too', async () => {
  const { press, waiting, isWaiting } = await asking('allow-5')
  let taken: (went: boolean) => void = () => {}
  await act(async () => {
    void answerOnce('allow-allow-5', PERMISSION.once, () => new Promise((resolve) => (taken = resolve)))
  })
  expect(isWaiting()).toBe(true)
  await press('Allow once')
  expect(waiting).toHaveLength(0)
  await act(async () => taken(false))
  expect(isWaiting()).toBe(false)
})
