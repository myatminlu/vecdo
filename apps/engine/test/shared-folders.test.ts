import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

/** A folder of documents, like the one of a client, with git and installed packages that are not counted. */
function documents(): string {
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'Requirements.md'), '# Requirements\n')
  writeFileSync(join(folder, 'Stock list.xlsx'), 'x'.repeat(2_000))
  mkdirSync(join(folder, 'order management/src'), { recursive: true })
  writeFileSync(join(folder, 'order management/src/app.ts'), 'export {}\n')
  mkdirSync(join(folder, '.git/objects'), { recursive: true })
  writeFileSync(join(folder, '.git/HEAD'), 'ref: refs/heads/main\n')
  mkdirSync(join(folder, 'node_modules/left'), { recursive: true })
  writeFileSync(join(folder, 'node_modules/left/index.js'), 'module.exports = 1\n')
  writeFileSync(join(folder, '.DS_Store'), '')
  return folder
}

test('a folder added to a message is read where it is: the agent is told, and the chat shows what is in it', async () => {
  const inputs: TurnInput[] = []
  const agent: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run: (input) => ({
      stop() {},
      events: (async function* (): AsyncGenerator<AgentEvent> {
        inputs.push(input)
        yield { type: 'text.delta', text: 'Read it.' }
        yield { type: 'turn.finished' }
      })(),
    }),
  }
  const echo = echoAdapter({ delayMs: 0 })
  const dataDir = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    dataDir,
    { echo, claude: agent, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude')
  const folder = documents()

  // Before it is sent: what is in it, without git, installed packages and the files of Finder.
  const described = await client.request('folder.describe', { path: folder })
  expect(described).toMatchObject({ path: folder, files: 3, bytes: 2_000 + 15 + 10, more: false })
  expect(described.entries).toEqual([
    { name: 'node_modules', folder: true, size: null },
    { name: 'order management', folder: true, size: null },
    { name: 'Requirements.md', folder: false, size: 15 },
    { name: 'Stock list.xlsx', folder: false, size: 2_000 },
  ])

  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const text = 'What is missing for the orders?'
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: chat.id,
    accountId,
    model: 'm',
    text,
    folders: [folder],
  })
  await ended(events)
  expect(inputs[0]?.text).toContain(
    `The user added this folder to read where it is, outside the project:\n- ${folder} (3 files)`,
  )
  expect(inputs[0]?.text).toContain('change nothing there')
  const started = events.find(({ event }) => event.type === 'turn.started')?.event
  expect(started).toMatchObject({ type: 'turn.started', folders: [{ path: folder, name: described.name, files: 3 }] })

  // Not the home folder as a whole, not one that is not there, and not the data of Vecdo.
  await expect(client.request('folder.describe', { path: homedir() })).rejects.toMatchObject({ code: 'invalid' })
  await expect(client.request('folder.describe', { path: join(folder, 'gone') })).rejects.toMatchObject({
    code: 'not_found',
  })
  await expect(client.request('folder.describe', { path: join(dataDir, 'logs') })).rejects.toMatchObject({
    code: 'invalid',
  })
  await expect(
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'm', text, folders: ['docs'] }),
  ).rejects.toMatchObject({ code: 'invalid' })
})
