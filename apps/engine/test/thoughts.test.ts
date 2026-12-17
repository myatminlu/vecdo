import { expect, test } from 'vitest'
import { claudeParser } from '../src/adapters/claude.ts'
import { codexParser } from '../src/adapters/codex.ts'
import { Thoughts } from '../src/thoughts.ts'

test('a thought comes a paragraph at a time, and a secret in two pieces is hidden as a whole', () => {
  const said: string[] = []
  const thoughts = new Thoughts((text) => said.push(text))
  thoughts.add('\n\n')
  thoughts.add('Looking at ')
  thoughts.add('the login.')
  expect(said).toEqual([])
  thoughts.add('\n\nThe password is hun')
  expect(said).toEqual(['Looking at the login.'])
  thoughts.add('ter2secret, so')
  thoughts.end()
  expect(said).toHaveLength(2)
  expect(said[1]).not.toContain('hunter2secret')
  expect(said[1]).toContain('[hidden')
  thoughts.end()
  expect(said).toHaveLength(2)
})

test('Claude and Codex say what they think as a summary, and an empty thought says nothing', () => {
  const claude = claudeParser('/work')
  const event = (event: object, parent: string | null = null) =>
    claude(JSON.stringify({ type: 'stream_event', event, parent_tool_use_id: parent }))
  const delta = { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'First the tests.' } }
  expect(event({ type: 'content_block_start', content_block: { type: 'thinking' } })).toEqual([
    { type: 'thinking', text: '\n\n' },
  ])
  expect(event(delta)).toEqual([{ type: 'thinking', text: 'First the tests.' }])
  expect(event({ ...delta, delta: { type: 'thinking_delta', thinking: '' } })).toEqual([])
  // Not what the agents think that Claude starts itself.
  expect(event(delta, 'tool')).toEqual([])
  const codex = codexParser('/work')
  const params = { delta: '**Reading the tests**' }
  expect(codex({ method: 'item/reasoning/summaryTextDelta', params })).toEqual([
    { type: 'thinking', text: '**Reading the tests**' },
  ])
  expect(codex({ method: 'item/reasoning/textDelta', params })).toEqual([])
})
