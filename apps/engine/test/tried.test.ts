import { expect, test } from 'vitest'
import { antigravityResult } from '../src/adapters/antigravity.ts'
import { claudeResults } from '../src/adapters/claude.ts'
import { codexResult } from '../src/adapters/codex.ts'
import { MOST_TOLD, skipsTrial, Tried } from '../src/tried.ts'

// What the engine knows of a command in the guard before somebody is asked to let it run outside of it, as the owner
// asked on 2026-12-26: only from what it let run itself and what the CLI gave back for that, never from an agent.

const COMMIT = 'git commit -m "Say hello"'
/** One command that ran in the guard of a chat, and how it ended. */
const ran = (command: string, ok: boolean, printed: string, tried = new Tried()) => {
  tried.begins('chat', command, command)
  tried.ended('chat', command, ok, printed)
  return tried
}

test('says how a command ended in the guard, by what it printed', () => {
  expect(new Tried().of('chat', COMMIT)).toEqual({ state: 'untried', said: null })
  const stopped = "fatal: Unable to create '/shop/.git/index.lock': Operation not permitted"
  expect(ran(COMMIT, false, `warning: slow\n${stopped}\nbye`).of('chat', COMMIT)).toEqual({
    ...{ state: 'blocked', said: stopped },
  })
  expect(ran(COMMIT, false, 'nothing to commit\n\n').of('chat', COMMIT)).toEqual({
    ...{ state: 'failed', said: 'nothing to commit' },
  })
  expect(ran(COMMIT, true, '1 file changed').of('chat', COMMIT)).toEqual({ state: 'ran', said: '1 file changed' })
  expect(ran(COMMIT, true, '').of('chat', COMMIT)).toEqual({ state: 'ran', said: null })
  // What a pipe hides: it ended well, and its words are those of the guard alone. Others may be of the work itself.
  expect(ran('pnpm check 2>&1 | tail -5', true, 'Error: listen EPERM').of('chat', 'pnpm check').state).toBe('blocked')
  expect(ran('pnpm check', true, '✓ the sandbox says permission denied').of('chat', 'pnpm check').state).toBe('ran')
  expect(ran('pnpm check', false, 'the sandbox did not start').of('chat', 'pnpm check').state).toBe('blocked')
})

test('knows a command again however its line stands around it, and no other one', () => {
  const tried = ran(`cd /shop && ${COMMIT} 2>&1 | tail -20`, false, 'EPERM')
  for (const same of [COMMIT, `cd /elsewhere; ${COMMIT}`, `${COMMIT} | head -3`, `/bin/zsh -lc '${COMMIT}'`])
    expect(tried.of('chat', same).state, same).toBe('blocked')
  for (const other of ['git commit -m "Something else"', 'git commit', `${COMMIT} && git push`, 'cd /shop', 'git push'])
    expect(tried.of('chat', other).state, other).toBe('untried')
  // Nor of another chat, nor by words that only name it.
  expect(tried.of('other', COMMIT).state).toBe('untried')
  expect(ran(`echo '${COMMIT}: Operation not permitted'`, false, 'EPERM').of('chat', COMMIT).state).toBe('untried')
  // The last time counts, also of a line that nobody can read, which is the same only word for word.
  expect(ran(COMMIT, true, 'Done', tried).of('chat', COMMIT).state).toBe('ran')
  expect(ran('echo "open', false, 'EPERM').of('chat', 'echo "open').state).toBe('blocked')
})

test('takes no word for it: what did not begin here, was refused or has not ended', () => {
  const tried = new Tried()
  tried.ended('chat', 'one', false, 'Operation not permitted')
  expect(tried.of('chat', COMMIT).state).toBe('untried')
  tried.begins('chat', 'one', COMMIT)
  expect(tried.of('chat', COMMIT)).toEqual({ state: 'runs', said: null })
  tried.ended('chat', 'other', false, 'Operation not permitted')
  tried.ended('elsewhere', 'one', false, 'Operation not permitted')
  expect(tried.of('chat', COMMIT).state).toBe('runs')
  // Its end counts once: what comes later under the same id changes nothing.
  tried.ended('chat', 'one', true, 'Done')
  tried.ended('chat', 'one', false, 'Operation not permitted')
  expect(tried.of('chat', COMMIT).state).toBe('ran')
  tried.begins('chat', 'two', COMMIT, 'sh', true)
  tried.ended('chat', 'two', false, 'Operation not permitted')
  expect(tried.of('chat', COMMIT)).toEqual({ state: 'refused' })
})

test('keeps one short line of what a command printed, without colours, signs that nobody sees and secrets', () => {
  const tried = new Tried()
  const end = (printed: string, hide?: (line: string) => string) => {
    tried.begins('chat', 'one', COMMIT)
    tried.ended('chat', 'one', false, printed, hide)
    const found = tried.of('chat', COMMIT)
    return 'said' in found ? found.said : undefined
  }
  expect(end('\u001b[31mEPERM\u001b[0m: \u202enot here\u0007')).toBe('EPERM: not here')
  expect(end('one\r\ntwo EPERM\r\nthree')).toBe('two EPERM')
  expect(end(`EPERM ${'x'.repeat(500)}`)).toMatch(/^EPERM x{293}…$/)
  // Hidden before it is cut, so that no half of a key is left, and never from the line that the cut went through.
  expect(end(`EPERM ${'k'.repeat(400)}`, (line) => line.replace(/k+/, '(hidden)'))).toBe('EPERM (hidden)')
  expect(end(`${'k'.repeat(100_000)}\nbye`)).toBe('bye')
  expect(end('k'.repeat(100_000))).toBeNull()
})

test('an agent is told to try it once for each command of a turn, and a few times in all', () => {
  const tried = new Tried()
  expect(tried.isNew('turn', COMMIT)).toBe(true)
  expect(tried.isNew('turn', COMMIT)).toBe(false)
  expect(tried.isNew('next', COMMIT)).toBe(true)
  const more = Array.from({ length: MOST_TOLD }, (_, n) => tried.isNew('turn', `make step-${n}`))
  expect(more.filter(Boolean)).toHaveLength(MOST_TOLD - 1)
})

test('forgets the oldest, so that a long day fills nothing', () => {
  const tried = new Tried()
  for (let n = 0; n < 300; n++) ran(`make step-${n}`, false, 'EPERM', tried)
  expect(tried.of('chat', 'make step-0').state).toBe('untried')
  expect(tried.of('chat', 'make step-299').state).toBe('blocked')
  for (let n = 0; n < 300; n++) tried.begins(`chat-${n}`, 'one', COMMIT)
  expect(tried.of('chat', 'make step-299').state).toBe('untried')
  expect(tried.of('chat-299', COMMIT).state).toBe('runs')
})

test('nobody has to try what no guard lets run, or what stops halfway in one', () => {
  const none = { docker: false }
  for (const command of [
    'xcrun simctl list devices',
    'env FOO=1 xcrun simctl boot 1',
    'brew install jq',
    'cd /shop && /opt/homebrew/bin/brew upgrade',
    'open -a Preview a.pdf',
    'osascript -e 1',
    'docker compose up -d',
    'git status; docker ps',
  ])
    expect(skipsTrial(command, none), command).toBe(true)
  for (const command of [COMMIT, 'xcrun swift build', 'pnpm check', 'echo docker', 'grep brew README.md', ''])
    expect(skipsTrial(command, none), command).toBe(false)
  // Docker works in the data guard, through Vecdo's filter.
  expect(skipsTrial('docker compose up -d', { docker: true })).toBe(false)
  expect(skipsTrial('podman ps', { docker: true })).toBe(false)
})

test('each CLI says how a command ended, with what it printed', () => {
  const claude = (content: object[]) => JSON.stringify({ type: 'user', message: { content }, parent_tool_use_id: 'x' })
  expect(
    claudeResults(
      claude([
        { type: 'tool_result', tool_use_id: 'a', is_error: true, content: 'Exit code 1\nEPERM' },
        { type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: 'Done' }, { type: 'image' }] },
        // It goes on, so that is no end.
        { type: 'tool_result', tool_use_id: 'c', content: 'Command running in background with ID: b1' },
        { type: 'text', text: 'tool_result' },
      ]),
    ),
  ).toEqual([
    { tool: 'a', ok: false, printed: 'Exit code 1\nEPERM' },
    { tool: 'b', ok: true, printed: 'Done\n' },
  ])
  // Nor what an agent writes of one itself.
  const said = {
    type: 'assistant',
    message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'EPERM' }] },
  }
  expect(claudeResults(JSON.stringify(said))).toEqual([])
  expect(claudeResults('{"tool_result"')).toEqual([])

  const codex = (item: object, method = 'item/completed') =>
    codexResult({ method, params: { item: { type: 'commandExecution', id: 'a', ...item } } })
  expect(codex({ status: 'failed', exitCode: 128, aggregatedOutput: 'EPERM' })).toEqual({
    ...{ tool: 'a', ok: false, printed: 'EPERM' },
  })
  expect(codex({ status: 'completed', exitCode: 0, aggregatedOutput: null })).toEqual({
    ...{ tool: 'a', ok: true, printed: '' },
  })
  expect(codex({ status: 'completed', exitCode: 1 })?.ok).toBe(false)
  expect(codex({ status: 'declined' })).toBeNull()
  expect(codex({ status: 'completed' }, 'item/started')).toBeNull()
  expect(codex({ type: 'agentMessage', text: 'EPERM' })).toBeNull()

  const antigravity = (update: object) =>
    antigravityResult({ sessionUpdate: 'tool_call_update', toolCallId: 'a', ...update })
  const content = [{ type: 'content', content: { type: 'text', text: 'EPERM' } }]
  expect(antigravity({ status: 'failed', content })).toEqual({ tool: 'a', ok: false, printed: 'EPERM' })
  expect(antigravity({ status: 'completed', rawOutput: { out: 'x' } })?.printed).toBe('{"out":"x"}')
  expect(antigravity({ status: 'in_progress', content })).toBeNull()
  expect(antigravity({ sessionUpdate: 'agent_message_chunk', status: 'completed' })).toBeNull()
})
