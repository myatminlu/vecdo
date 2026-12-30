import type { Agent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { updateNews, updateNote } from '../src/renderer/accounts/cli-programs.ts'

// What the row of a CLI says about an update, in Accounts and in Settings alike: never "failed" for one that only waits.

const claude: Agent = {
  ...{ family: 'claude', path: '/Users/me/.local/bin/claude', version: '2.1.346', defaultLogin: null },
  updateable: true,
}
const waiting = (turns: number, other = false): Agent => ({
  ...claude,
  update: { state: 'waiting', turns, other, said: null, at: 0 },
})

test('an update that waits says what it waits for, and that no restart is needed', () => {
  expect(updateNote(waiting(3), undefined, undefined)).toEqual({
    is: 'waits',
    text: 'Version 2.1.346. Updates when its 3 agents have finished their turn. New turns then start on the new version. No restart is needed.',
  })
  expect(updateNote(waiting(1), undefined, undefined)?.text).toContain('when its agent has finished its turn')
  expect(updateNote(waiting(0, true), undefined, undefined)?.text).toContain(
    'in a moment, when a check, a review or a sign-in has ended',
  )
  expect(updateNote(waiting(0), undefined, undefined)?.text).toBe(
    'Version 2.1.346. Updates in a moment. New turns then start on the new version. No restart is needed.',
  )
  expect(updateNote(waiting(3), undefined, undefined)?.text).not.toMatch(/fail/i)
})

test('while it runs, new turns wait for it, and afterwards they use the new version', () => {
  const running = updateNote({ ...claude, maintenance: 'update' }, undefined, undefined)
  expect(running).toEqual({
    is: 'works',
    text: 'Version 2.1.346. Updating… New turns wait for it and start on the new version. No restart is needed.',
  })
  // Also from the moment the button was pressed, before the engine says so.
  expect(updateNote(claude, 'update', undefined)).toEqual(running)
  const done: Agent = {
    ...claude,
    version: '2.1.350',
    update: { ...waiting(0).update, state: 'done', at: 1_000 } as never,
  }
  expect(updateNote(done, undefined, undefined, 2_000)).toEqual({
    is: 'done',
    text: 'Version 2.1.350. Up to date. New turns use this version, and what still runs keeps its own until it ends. No restart is needed.',
  })
  // Not for ever: later the row says where the program is again.
  expect(updateNote(done, undefined, undefined, 1_000 + 11 * 60_000)).toBeNull()
  expect(updateNote(claude, undefined, undefined)).toBeNull()
})

test('an install that runs is one word, with how long it can take behind its mark, and what a button was told is over', () => {
  const missing: Agent = { family: 'claude', path: null, version: null, defaultLogin: null, installable: true }
  const more = 'It can take a few minutes, and nothing waits for it.'
  const running = { is: 'works', text: 'Installing…', more }
  expect(updateNote(missing, 'install', 'Install failed. No space left on device')).toEqual(running)
  expect(updateNote({ ...missing, maintenance: 'install' }, undefined, undefined)).toEqual(running)
})

test('only a real failure says failed, with what the installer said last', () => {
  const failed: Agent = {
    ...claude,
    update: { state: 'failed', turns: 0, other: false, said: 'No space left on device', at: 0 },
  }
  expect(updateNote(failed, undefined, undefined)).toEqual({
    is: 'failed',
    text: 'Update failed. No space left on device',
  })
  expect(updateNote(claude, undefined, 'Update failed. The server answered 503')).toEqual({
    is: 'failed',
    text: 'Update failed. The server answered 503',
  })
})

test('what the engine says anew about an update takes the place of what a button was told before', () => {
  const failed: Agent = { ...claude, update: { state: 'failed', turns: 0, other: false, said: 'No space', at: 1 } }
  const done: Agent = { ...claude, update: { state: 'done', turns: 0, other: false, said: null, at: 2 } }
  const codex: Agent = { ...claude, family: 'codex' }
  // The update of Vecdo itself waits now, or has worked: the old "Update failed" of the button goes.
  expect(updateNews([failed, codex], [waiting(2), codex])).toEqual(['claude'])
  expect(updateNews([failed], [done])).toEqual(['claude'])
  expect(updateNews([claude], [waiting(1)])).toEqual(['claude'])
  // Nothing new: what the button was told stays, like an install that failed, of which the engine keeps nothing.
  expect(updateNews([failed], [failed])).toEqual([])
  expect(updateNews([claude], [claude])).toEqual([])
  expect(updateNews([waiting(3)], [waiting(1)])).toEqual([])
  expect(updateNews([waiting(1)], [claude])).toEqual([])
  // A failure is what the button was told itself, with what to do about it.
  expect(updateNews([claude], [failed])).toEqual([])
  // The first look knows of nothing older.
  expect(updateNews(null, [failed])).toEqual([])
})
