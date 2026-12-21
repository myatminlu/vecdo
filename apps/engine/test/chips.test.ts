import { randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { textChips } from '../src/attachments.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// The files and folders that the words of a message name in their places, which the chat draws as chips, as the owner
// chose on 2026-12-10. The agent reads the words as they are.

test('a message keeps where its words name its files and folders, and the agent reads the words', async () => {
  const inputs: TurnInput[] = []
  const agent: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run: (input) => ({
      stop() {},
      events: (async function* (): AsyncGenerator<AgentEvent> {
        inputs.push(input)
        yield { type: 'text.delta', text: 'Read them.' }
        yield { type: 'turn.finished' }
      })(),
    }),
  }
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: agent, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude')
  const documents = temporaryFolder()
  mkdirSync(join(documents, 'VECDO Software'))
  writeFileSync(join(documents, 'VECDO Software/README.md'), '# VECDO\n')
  // Given by a link: the chip keeps the path the engine found.
  symlinkSync(join(documents, 'VECDO Software'), join(documents, 'link'))
  const given = join(documents, 'link')
  const found = realpathSync(join(documents, 'VECDO Software'))
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const file = randomUUID()
  const text = `Compare ${given} with kit.zip`
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'm', text },
    attachments: [{ id: file, name: 'kit.zip', mediaType: 'application/zip', data: 'UEsDBA==' }],
    folders: [given],
    chips: [
      { at: text.indexOf('kit.zip'), length: 7, attachment: file },
      { at: 8, length: given.length, folder: given },
    ],
  })
  await ended(events)
  const started = events.find(({ event }) => event.type === 'turn.started')?.event
  expect(started).toMatchObject({
    type: 'turn.started',
    text,
    chips: [
      { at: 8, length: given.length, folder: found },
      { at: text.indexOf('kit.zip'), length: 7, attachment: file },
    ],
  })
  expect(inputs[0]?.text).toContain(text)
})

test('only chips of the message itself hold: inside its words, of its files and folders, and none over another', () => {
  const text = 'Compare /x/VECDO with kit.zip'
  const file = randomUUID()
  const folders = [{ given: '/x/VECDO', path: '/real/VECDO' }]
  const held = textChips(
    text,
    [
      { at: 22, length: 7, attachment: file },
      { at: 8, length: 8, folder: '/x/VECDO' },
      { at: 10, length: 3, folder: '/x/VECDO' }, // over another
      { at: 25, length: 10, attachment: file }, // past the words
      { at: 0, length: 7, attachment: randomUUID() }, // not of this message
      { at: 0, length: 7, folder: '/elsewhere' }, // not of this message
      { at: 0, length: 7 }, // neither
      { at: 0, length: 7, attachment: file, folder: '/x/VECDO' }, // both
      { at: 0, length: 7, secret: 'stripe-test-key' }, // of a task without secrets, like the words of an idea
    ],
    [file],
    folders,
  )
  expect(held).toEqual([
    { at: 8, length: 8, folder: '/real/VECDO' },
    { at: 22, length: 7, attachment: file },
  ])
})
