import type { TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { Transcript } from '../src/ui/transcript.ts'

// How long a turn worked, on the screen of vecdo: without the time it waited for the user.

const MINUTE = 60_000
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

test('the clock and the end of a turn count only the time it worked, not the night that a question waited', () => {
  const screen = new Transcript(() => 'Parrot')
  const show = (minutes: number, event: TurnEvent) => screen.show({ event, at: minutes * MINUTE })
  show(0, { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Clean up the database' })
  show(11, { type: 'decision.asked', decisionId: 'd1', title: 'Delete database data?' })
  expect(screen.workedUntil(8 * 60 * MINUTE)).toBe(11 * MINUTE)
  show(8 * 60, { type: 'decision.answered', decisionId: 'd1', answer: 'Allow' })
  expect(screen.workedUntil((8 * 60 + 1) * MINUTE)).toBe(12 * MINUTE)
  show(8 * 60 + 4, { type: 'turn.finished' })
  const lines = screen.render(80).map((line) => line.replace(ANSI, '').trimEnd())
  expect(lines).toContain('  Done in 15m 0s')
  expect(screen.workedUntil(9 * 60 * MINUTE)).toBe(15 * MINUTE)
})

test('a turn that the user stopped while a question waited worked until the question', () => {
  const screen = new Transcript(() => 'Parrot')
  const show = (minutes: number, event: TurnEvent) => screen.show({ event, at: minutes * MINUTE })
  show(0, { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Go' })
  show(3, { type: 'decision.asked', decisionId: 'd1', title: 'Push?' })
  show(60, { type: 'turn.stopped', by: 'user' })
  const lines = screen.render(80).map((line) => line.replace(ANSI, '').trimEnd())
  expect(lines).toContain('  Stopped after 3m 0s')
})
