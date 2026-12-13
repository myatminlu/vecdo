import type { TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { Transcript } from '../src/ui/transcript.ts'

// A skill that the agent used, on the screen of vecdo: one line of its own, once in an answer, added at the end only.

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

test('a skill that the agent used is one quiet line, once in each answer, and a failure says its name', () => {
  const screen = new Transcript(() => 'Parrot')
  const show = (event: TurnEvent) => screen.show({ event, at: 0 })
  show({ type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Review the branch' })
  show({ type: 'skill.used', id: 's1', name: 'code-review' })
  show({ type: 'tool.finished', id: 's1', ok: true })
  show({ type: 'tool.started', id: 't1', kind: 'command', title: 'git diff main' })
  show({ type: 'skill.used', id: 's2', name: 'code-review' })
  show({ type: 'tool.finished', id: 's2', ok: true })
  show({ type: 'turn.finished' })
  show({ type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Fix it' })
  show({ type: 'skill.used', id: 's3', name: 'code-review' })
  show({ type: 'tool.started', id: 't2', kind: 'read', title: 'src/app.ts' })
  show({ type: 'tool.finished', id: 's3', ok: false })
  const lines = screen.render(80).map((line) => line.replace(ANSI, '').trimEnd())
  expect(lines.filter((line) => line.includes('Skill activated:'))).toEqual([
    '  ✦ Skill activated: code-review',
    '  ✦ Skill activated: code-review',
    '  └ failed Skill activated: code-review',
  ])
})
