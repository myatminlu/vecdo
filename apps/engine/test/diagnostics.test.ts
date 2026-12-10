import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { redacted } from '../src/diagnostics.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

test('the diagnostics say the versions, the guard, the agents and the last task, without a secret', async () => {
  const folder = temporaryFolder()
  const dataDir = join(folder, 'data')
  const echo = echoAdapter()
  const engine = await startEngine(
    dataDir,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo', 'friend@example.com')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'echo' },
    text: 'Make hello.txt with Hello from Vecdo',
  })
  await ended(events)
  // What a log could hold by mistake: the key of the engine, a key of a provider and a token in JSON.
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(
    join(dataDir, 'engine.log'),
    [
      'started',
      `connected with ${engine.token}`,
      'Error: 401 for sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
      '{"access_token":"ya29.not-for-anyone","user":"x"}',
      `at ${join(homedir(), 'vecdo', 'logs')}`,
    ].join('\n'),
  )

  const { name, text } = await client.request('diagnostics.collect', { client: 'Vecdo 0.1.0, Electron 45.6.1' })
  expect(name).toMatch(/^vecdo-diagnostics-\d{4}-\d{2}-\d{2}\.txt$/)
  for (const part of ['== Vecdo', '== System', '== Data guard', '== Agents', '== Accounts', '== Last task']) {
    expect(text).toContain(part)
  }
  expect(text).toContain('app: Vecdo 0.1.0, Electron 45.6.1')
  expect(text).toContain(`Node.js: ${process.version}`)
  // The test task with what happened in it, and the end of the log.
  expect(text).toContain('message: Make hello.txt with Hello from Vecdo')
  expect(text).toContain('turn.finished')
  expect(text).toContain('Error: 401 for [secret]')
  // Never a secret, the name of an account or the home folder.
  expect(text).not.toContain(engine.token)
  expect(text).not.toContain('sk-ant-api03')
  expect(text).not.toContain('ya29.not-for-anyone')
  expect(text).not.toContain('friend@example.com')
  expect(text).not.toContain(homedir())
  expect(text).toContain(join('~', 'vecdo', 'logs'))
})

test('keys and tokens of the usual kinds are taken out, and what only looks alike stays', () => {
  const text = [
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345',
    '"apiKey": "AIzaSyA-1234567890abcdefghijklmnopqrstu"',
    'token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'a commit 4f9b2c1d and the turn 6c1d9e42-8b3a-4f5e-a7d1-2e9c4b6f8a13',
  ].join('\n')
  const out = redacted(text, ['the-engine-key-1234'])
  expect(out).toContain('Bearer [secret]')
  expect(out).toContain('"apiKey": "[secret]"')
  expect(out).toContain('token [secret]')
  expect(out).toContain('a commit 4f9b2c1d and the turn 6c1d9e42-8b3a-4f5e-a7d1-2e9c4b6f8a13')
  expect(redacted('key: the-engine-key-1234', ['the-engine-key-1234'])).toBe('key: [secret]')
})
