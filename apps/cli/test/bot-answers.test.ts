import { type ChatEvent, PERMISSION, type TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { botLooks, botWords, learnedWords, Transcript as Printer } from '../src/print.ts'
import { Transcript as Screen } from '../src/ui/transcript.ts'

// What Vecdo Bot does with the questions of its tasks, in the terminal: it is named, and never taken for the user.

test('a question that Vecdo Bot looks at or prepared says so, and only what it knows', () => {
  const bot = { answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: 0 }
  expect(botWords({ bot: null })).toEqual([])
  expect([botLooks({ bot: null }), botLooks({ bot: { ...bot, did: 'looks' } })]).toEqual([false, true])
  expect(botWords({ bot: { ...bot, did: 'looks' } })).toEqual(['Vecdo Bot looks at this first. You can answer it too.'])
  const prepared = {
    ...bot,
    did: 'prepared' as const,
    changes: 'Version 1.4 goes live.',
    left: 'It puts something live.',
  }
  expect(botWords({ bot: prepared })).toEqual([
    'Prepared by Vecdo Bot, for you to decide.',
    'What changes: Version 1.4 goes live.',
    'Why you: It puts something live.',
  ])
})

test('an answer of Vecdo Bot is named as its own, on the screen and in what is printed', () => {
  const event: TurnEvent = { type: 'decision.answered', decisionId: 'd1', answer: PERMISSION.once, byBot: true }
  const screen = new Screen(() => 'Saya')
  screen.show({ event, at: 0 })
  expect(screen.render(80).join('\n')).toContain('by Vecdo Bot')
  const print = vi.spyOn(console, 'log').mockImplementation(() => {})
  new Printer([], 'Checkout').show({ event, at: 0, seq: 1, turnId: 't1', chatId: 'c1' } as ChatEvent)
  const printed = print.mock.calls.flat().join('\n')
  print.mockRestore()
  expect(printed).toContain('Vecdo Bot answered for you: Allow')
})

test('what Vecdo Bot learned stands in its chat, and a rule is handed over only in the app', () => {
  const event = { type: 'learned' as const, did: 'widened' as const, text: 'It may now push by itself.', rules: [] }
  expect(learnedWords(event)).toBe('It may now push by itself.')
  expect(learnedWords({ ...event, did: 'offered', text: 'Let it deploy?' })).toBe(
    'Let it deploy? Hand it over in the app, in Settings › Vecdo Bot.',
  )
  const screen = new Screen(() => 'Saya')
  screen.show({ event, at: 0 })
  expect(screen.render(80).join('\n')).toContain('It may now push by itself.')
})
