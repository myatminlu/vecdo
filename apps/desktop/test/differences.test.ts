import { expect, test } from 'vitest'
import { differences, type Part } from '../src/renderer/bot/differences.ts'

// What a card of Vecdo Bot marks in a long text that changes, like the instruction of an automation.

/** With what only one text has in brackets. */
const read = (parts: Part[]) => parts.map(({ text, only }) => (only ? `[${text}]` : text)).join('')
const marked = (now: string, will: string) => {
  const parts = differences(now, will)
  // Nothing is lost, whatever is marked.
  expect([parts.now, parts.will].map((all) => all.map(({ text }) => text).join(''))).toEqual([now, will])
  return [read(parts.now), read(parts.will)]
}

test('a line that is new among many is marked, and nothing else', () => {
  const lines = Array.from({ length: 80 }, (_, line) => `${line + 1}. Look at the folder number ${line * 7}.`)
  const more = [...lines.slice(0, 41), 'Then push all of it.', ...lines.slice(41)]
  const [now, will] = marked(lines.join('\n'), more.join('\n'))
  expect(now).toBe(lines.join('\n'))
  expect(will).toContain('[Then push all of it.\n]')
  expect(will?.match(/\[/g)).toHaveLength(1)
})

test('words that change are marked on both sides, with the spaces between them', () => {
  expect(marked('Run the tests every night.', 'Run the tests twice every night.')).toEqual([
    'Run the tests every night.',
    'Run the tests [twice ]every night.',
  ])
  expect(marked('Look at the open issues, and tell me.', 'Look at the failed checks, and tell me.')).toEqual([
    'Look at the [open issues], and tell me.',
    'Look at the [failed checks], and tell me.',
  ])
  expect(marked('One.\nTwo.', 'One.\nTwo.')).toEqual(['One.\nTwo.', 'One.\nTwo.'])
  // Burmese has no spaces between its words.
  const [, will] = marked('မှီခိုမှုတွေကို စစ်ပြီး ပြောပြပါ။', 'မှီခိုမှုတွေကို စစ်ပြီး အကုန် ပြောပြပါ။')
  expect(will).toContain('[အကုန် ]')
})

test('two texts that have hardly a word in common are marked whole', () => {
  expect(marked('Run the tests and tell me.', 'မှီခိုမှုတွေကို စစ်ပါ။')).toEqual([
    '[Run the tests and tell me.]',
    '[မှီခိုမှုတွေကို စစ်ပါ။]',
  ])
  expect(marked('', 'All of it.')).toEqual(['', '[All of it.]'])
})

test('the longest texts that a card has are looked at in a moment', () => {
  const text = (seed: number, words: number) => Array.from({ length: words }, (_, at) => (at * seed) % 97).join(' ')
  const before = performance.now()
  // An instruction that Vecdo Bot writes, and one as long as any line of a card may be.
  marked(text(31, 900), text(37, 900))
  marked(`One. ${text(31, 6_000)} Two.`, `One. ${text(37, 6_000)} Two.`)
  expect(performance.now() - before).toBeLessThan(2_000)
})
