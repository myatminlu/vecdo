import type { ChatEvent, TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { Transcript as Printer } from '../src/print.ts'
import { Transcript } from '../src/ui/transcript.ts'

// What the user wrote on their phone to Vecdo Bot stands in a terminal like their other words, with where it came from.

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const EVENTS: TurnEvent[] = [
  { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'How is it going?', fromPhone: 'Pixel' },
  { type: 'message.added', id: 'm1', text: 'And the tests?', fromPhone: 'Pixel' },
  { type: 'turn.finished' },
  { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'I am back' },
  { type: 'message.added', id: 'm2', text: 'Go on' },
]
/** The line above each of the user's messages. */
const above = (lines: string[]) =>
  ['How is it going?', 'And the tests?', 'I am back', 'Go on'].map((words) => {
    const at = lines.findIndex((line) => line.includes(words))
    return lines.slice(0, at).findLast((line) => line !== '') === 'From your phone:'
  })

test('the screen of vecdo says above a message that it came from the phone', () => {
  const screen = new Transcript(() => 'Parrot')
  for (const event of EVENTS) screen.show({ event, at: 0 })
  const lines = screen.render(80).map((line) => line.replace(ANSI, '').trim())
  expect(above(lines)).toEqual([true, true, false, false])
})

test('and so does what vecdo prints', () => {
  const written: string[] = []
  const log = vi.spyOn(console, 'log').mockImplementation((...words) => void written.push(`${words.join(' ')}\n`))
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => written.push(String(chunk)) > 0)
  try {
    const printer = new Printer([])
    for (const [seq, event] of EVENTS.entries()) {
      printer.show({ chatId: 'chat', seq, turnId: 'turn', at: 0, event } as ChatEvent)
    }
  } finally {
    write.mockRestore()
    log.mockRestore()
  }
  const lines = written.join('').replace(ANSI, '').split('\n')
  expect(above(lines.map((line) => line.trim()))).toEqual([true, true, false, false])
})
