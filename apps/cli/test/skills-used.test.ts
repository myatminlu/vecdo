import type { TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { Transcript } from '../src/ui/transcript.ts'

// A skill that the agent used, on the screen of vecdo: one line of its own, once in an answer, added at the end only.

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

test('a skill that the agent used is one quiet line, once in each answer', () => {
  const screen = new Transcript(() => 'Parrot')
  const show = (event: TurnEvent) => screen.show({ event, at: 0 })
  show({ type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Review the branch' })
  show({ type: 'skill.used', name: 'code-review' })
  show({ type: 'tool.started', id: 't1', kind: 'command', title: 'git diff main' })
  show({ type: 'skill.used', name: 'code-review' })
  show({ type: 'turn.finished' })
  show({ type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Fix it' })
  show({ type: 'skill.used', name: 'code-review' })
  const lines = screen.render(80).map((line) => line.replace(ANSI, '').trimEnd())
  expect(lines.filter((line) => line.includes('Skill:'))).toEqual(['  ✦ Skill: code-review', '  ✦ Skill: code-review'])
})
