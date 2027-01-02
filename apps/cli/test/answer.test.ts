import { PassThrough } from 'node:stream'
import { expect, test, vi } from 'vitest'
import { readNumber } from '../src/answer.ts'

// How a number is read in a terminal: one of the choices that stand above it, or none of them.

/** A terminal in which two choices stand above the question, with what was printed there and a way to type. */
function asks({ terminal = false } = {}) {
  const input = Object.assign(new PassThrough(), { isTTY: terminal })
  const output = Object.assign(new PassThrough(), { isTTY: terminal, columns: 80 })
  let printed = ''
  output.on('data', (data) => {
    printed += data
  })
  const answer = readNumber('Number: ', 2, { input, output })
  const times = () => printed.split('Number: ').length - 1
  /** Types something once the question stands there for so many times. */
  const type = async (text: string, asked = 1) => {
    await vi.waitFor(() => expect(times()).toBe(asked), { timeout: 20_000, interval: 5 })
    input.write(text)
  }
  return { answer, input, type, printed: () => printed }
}

test('only the number of a choice takes it, and anything else is asked again', async () => {
  const { answer, type } = asks()
  // A number that none of them has, words, two numbers, and what only reads like a number.
  const others = ['0', '3', '-1', '1.5', '1,2', '1 2', '0x1', '1e0', 'yes', 'Mark as done']
  for (const [n, typed] of others.entries()) await type(`${typed}\n`, n + 1)
  await type(' 2 \n', others.length + 1)
  expect(await answer).toBe(2)
})

test.each(['\n', '   \n'])('enter alone takes none (%j)', async (typed) => {
  const first = asks()
  await first.type(typed)
  expect(await first.answer).toBeNull()
  // Nor after something that is no choice.
  const later = asks()
  await later.type('7\n')
  await later.type(typed, 2)
  expect(await later.answer).toBeNull()
})

test('what is typed before the question stands there once more is no answer to it', async () => {
  const { answer, type } = asks()
  await type('x\n1\n')
  await type('2\n', 2)
  expect(await answer).toBe(2)
})

test.each([
  ['ctrl+c', '\x03'],
  ['ctrl+c after a number', '1\x03'],
  ['ctrl+d', '\x04'],
])('%s takes none, and what comes next stands in a line of its own', async (_, keys) => {
  const { answer, type, printed } = asks({ terminal: true })
  await type(keys)
  expect(await answer).toBeNull()
  expect(printed()).toMatch(/Number: [^\n]*\n$/)
})

test('an input that ends takes none, also where a number was typed that was not sent', async () => {
  for (const typed of ['', 'x\n']) {
    const { answer, input } = asks()
    input.end(typed)
    expect(await answer).toBeNull()
  }
  const { answer, input, type } = asks({ terminal: true })
  await type('1')
  input.end()
  expect(await answer).toBeNull()
})
