import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type Clipboard, SECRET_ON_CLIPBOARD_MS, secretsOnClipboard } from '../src/shared/secrets.ts'

// A secret of a task on the clipboard (3a): it leaves after a minute, only if the clipboard still holds exactly it, and
// when the app ends before. No real clipboard here.

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** Like the clipboard of Electron, which answers a moment later. */
function fakeClipboard(): Clipboard & { text: string; fails: boolean } {
  const board = {
    text: '',
    fails: false,
    readText: async () => {
      if (board.fails) throw new Error('The clipboard is held by another app')
      return board.text
    },
    writeText: async (text: string) => {
      board.text = text
    },
    clear: () => {
      board.text = ''
    },
  }
  return board
}

const VALUE = 'not-a-real-value-0123456789'

test('a copied secret leaves the clipboard after a minute, and what the user copied since stays', async () => {
  const board = fakeClipboard()
  const secrets = secretsOnClipboard(board)
  await secrets.copy(VALUE)
  expect(board.text).toBe(VALUE)
  await vi.advanceTimersByTimeAsync(SECRET_ON_CLIPBOARD_MS - 1)
  expect(board.text).toBe(VALUE)
  await vi.advanceTimersByTimeAsync(1)
  expect(board.text).toBe('')
  // Something else was copied meanwhile: it is the user's.
  await secrets.copy(VALUE)
  board.text = 'a recipe'
  await vi.advanceTimersByTimeAsync(SECRET_ON_CLIPBOARD_MS)
  expect(board.text).toBe('a recipe')
  // Also words that only hold the secret, or the secret with something after it.
  await secrets.copy(VALUE)
  board.text = `${VALUE} `
  await vi.advanceTimersByTimeAsync(SECRET_ON_CLIPBOARD_MS)
  expect(board.text).toBe(`${VALUE} `)
  // Nothing is copied for no value.
  board.text = 'kept'
  await secrets.copy('')
  await vi.advanceTimersByTimeAsync(SECRET_ON_CLIPBOARD_MS)
  expect(board.text).toBe('kept')
})

test('another secret, and the same one copied again, each stay a minute from their own copy', async () => {
  const board = fakeClipboard()
  const secrets = secretsOnClipboard(board)
  await secrets.copy(VALUE)
  await vi.advanceTimersByTimeAsync(50_000)
  await secrets.copy('another-value-9876543210')
  await vi.advanceTimersByTimeAsync(10_000)
  // The time of the first: the clipboard holds the second.
  expect(board.text).toBe('another-value-9876543210')
  await vi.advanceTimersByTimeAsync(50_000)
  expect(board.text).toBe('')
  // The same again after 50 seconds stays 60 more, not 10.
  await secrets.copy(VALUE)
  await vi.advanceTimersByTimeAsync(50_000)
  await secrets.copy(VALUE)
  await vi.advanceTimersByTimeAsync(59_999)
  expect(board.text).toBe(VALUE)
  await vi.advanceTimersByTimeAsync(1)
  expect(board.text).toBe('')
})

test('when the app ends within the minute, the secret leaves then, and nothing else does', async () => {
  const board = fakeClipboard()
  const secrets = secretsOnClipboard(board)
  await secrets.copy(VALUE)
  await vi.advanceTimersByTimeAsync(5_000)
  await secrets.end()
  expect(board.text).toBe('')
  expect(vi.getTimerCount()).toBe(0)
  // What the user copied since stays, and so does a clipboard whose secret left long ago.
  await secrets.copy(VALUE)
  board.text = 'a recipe'
  await secrets.end()
  expect(board.text).toBe('a recipe')
  await secrets.copy(VALUE)
  await vi.advanceTimersByTimeAsync(SECRET_ON_CLIPBOARD_MS)
  board.text = VALUE // the user copied the same words themselves, later
  await secrets.end()
  expect(board.text).toBe(VALUE)
})

test('a secret of several lines is the same with the line ends of Windows', async () => {
  const board = fakeClipboard()
  const secrets = secretsOnClipboard(board)
  await secrets.copy('line one\nline two')
  board.text = 'line one\r\nline two'
  await vi.advanceTimersByTimeAsync(SECRET_ON_CLIPBOARD_MS)
  expect(board.text).toBe('')
})

test('a clipboard that cannot be read is left as it is, and the app still ends', async () => {
  const board = fakeClipboard()
  const secrets = secretsOnClipboard(board)
  await secrets.copy(VALUE)
  board.fails = true
  await vi.advanceTimersByTimeAsync(SECRET_ON_CLIPBOARD_MS)
  expect(board.text).toBe(VALUE)
  await secrets.copy(VALUE)
  await expect(secrets.end()).resolves.toBeUndefined()
  expect(vi.getTimerCount()).toBe(0)
})
