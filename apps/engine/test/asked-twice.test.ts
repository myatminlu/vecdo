import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Method } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { AskedTwice } from '../src/asked-twice.ts'
import { startEngine } from '../src/engine.ts'
import { connect, newChat, temporaryFolder } from './helpers.ts'

// A client that lost its connection before the answer came asks once more over the next one, and says that it is the same
// request (`once` of `ClientMessage`). It is done once, and the user reads the same of it, with the same Undo.

/** One that counts what is done. */
function setup() {
  const twice = new AskedTwice()
  let done = 0
  const ask = (method: Method, once?: string, deviceId: string | null = 'mac') =>
    twice.answer({ deviceId, method, once }, async () => ++done)
  return { twice, ask }
}

test('the same request is done once and gets the same answer, also while it is still being done', async () => {
  const { twice, ask } = setup()
  const [first, second] = [randomUUID(), randomUUID()]
  expect(await Promise.all([ask('workspace.hide', first), ask('workspace.hide', first)])).toEqual([1, 1])
  expect(await ask('workspace.hide', second)).toBe(2)
  expect(await ask('workspace.hide', first)).toBe(1)
  // Of another device, another kind, or without a word that it is the same, it is another one.
  expect(await ask('workspace.hide', first, 'phone')).toBe(3)
  expect(await ask('chat.switchMany', first)).toBe(4)
  expect([await ask('workspace.hide'), await ask('workspace.hide')]).toEqual([5, 6])
  // What only looks is looked at anew.
  expect([await ask('workspace.list', first), await ask('workspace.list', first)]).toEqual([7, 8])

  // What failed was not done, so it is tried again.
  let works = false
  const which = { deviceId: 'mac', method: 'workspace.archiveMany', once: first } as const
  const work = async () => {
    if (!works) throw new Error('The disk is full')
    return 'done'
  }
  await expect(twice.answer(which, work)).rejects.toThrow('The disk is full')
  works = true
  expect(await twice.answer(which, work)).toBe('done')
})

test('only the last answers are kept', async () => {
  const { ask } = setup()
  const all = Array.from({ length: 21 }, () => randomUUID())
  for (const once of all) await ask('workspace.archiveMany', once)
  expect(await ask('workspace.archiveMany', all.at(-1))).toBe(21)
  expect(await ask('workspace.archiveMany', all[1])).toBe(2)
  expect(await ask('workspace.archiveMany', all[0])).toBe(22)
})

test('over another connection of the same app it is the same request', async () => {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  const [client, next] = [await connect(engine), await connect(engine)]
  const { workspace } = await newChat(client)
  const workspaceIds = [workspace.id]
  await client.request('workspace.hide', { workspaceIds, hidden: true })
  const once = randomUUID()
  const shown = await client.request('workspace.hide', { workspaceIds, hidden: false }, { once })
  expect(shown).toMatchObject([{ id: workspace.id, hiddenAt: null }])
  expect(await next.request('workspace.hide', { workspaceIds, hidden: false }, { once })).toEqual(shown)
  // A new one finds nothing that is hidden.
  expect(await next.request('workspace.hide', { workspaceIds, hidden: false }, { once: randomUUID() })).toEqual([])
  expect(await next.request('workspace.hide', { workspaceIds, hidden: false })).toEqual([])
})
