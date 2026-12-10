import { afterEach, expect, test, vi } from 'vitest'

// The answers of a card are kept on this computer like a draft, until they go to the agent once.

/** A storage of the window, as the app has, which outlives a reload of the page. */
function fakeStorage() {
  const all = new Map<string, string>()
  return {
    getItem: (key: string) => all.get(key) ?? null,
    setItem: (key: string, value: string) => void all.set(key, value),
    removeItem: (key: string) => void all.delete(key),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

test('the answers outlive a reload in the middle of answering, with the id of their message', async () => {
  vi.stubGlobal('localStorage', fakeStorage())
  const before = await import('../src/renderer/task/left-answers.ts')
  before.keep('chat:7:agent', { answers: ['A4', null, null] })
  before.keep('chat:7:agent', { message: 'message-id' })
  expect(before.keptOf('chat:7:agent')).toMatchObject({
    answers: ['A4', null, null],
    message: 'message-id',
    sent: false,
  })
  // The app starts again: the module is read again, from the storage.
  vi.resetModules()
  const after = await import('../src/renderer/task/left-answers.ts')
  expect(after.keptOf('chat:7:agent')).toMatchObject({
    answers: ['A4', null, null],
    message: 'message-id',
    sent: false,
  })
  expect(after.keptOf('another')).toBeNull()
})

test('a card sends one message at a time, so that two clicks in the same moment send once', async () => {
  vi.stubGlobal('localStorage', fakeStorage())
  const { sent, startSending } = await import('../src/renderer/task/left-answers.ts')
  expect(startSending('card')).toBe(true)
  expect(startSending('card')).toBe(false)
  expect(startSending('another card')).toBe(true)
  sent('card')
  expect(startSending('card')).toBe(true)
})

test('without a storage, like when it is full, the answers are kept while the app runs', async () => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new Error('full')
    },
  })
  const { keep, keptOf } = await import('../src/renderer/task/left-answers.ts')
  keep('card', { answers: ['yes'] })
  expect(keptOf('card')?.answers).toEqual(['yes'])
})
