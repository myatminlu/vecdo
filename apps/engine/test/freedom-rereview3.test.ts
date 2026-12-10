import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Family } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter, codexParser } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { probe } from '../src/databases.ts'
import { startEngine } from '../src/engine.ts'
import { Told } from '../src/runner.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'

// Every scenario of the re-review of the freedom fixes at cc88d93.

const original = { ...probe }

beforeEach(() => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
})

afterEach(() => {
  Object.assign(probe, original)
})

const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`fakes/${name}.mjs`, import.meta.url))]

test('1: a notice goes with the tool of its id, whatever its title, and one that Vecdo cannot pair is told at the end', () => {
  // Codex: the title is the command without its shell, which writes each ' as '"'"'.
  const quoted = `/bin/zsh -lc 'psql -h localhost -c "DELETE FROM sessions WHERE user_id = '"'"'u1'"'"'"'`
  for (const tool of ['c1', undefined]) {
    const said: string[] = []
    const told = new Told((text) => said.push(text))
    const item = { type: 'commandExecution', id: 'c1', command: quoted }
    const [started] = codexParser('/work/shop')({ method: 'item/started', params: { item } })
    told.after(quoted, ['NOTICE'], tool)
    if (started?.type === 'tool.started') told.started(started.id, started.title)
    told.finished('c1', true)
    expect(said, String(tool)).toEqual(['NOTICE'])
  }
  // Antigravity: its title says what the command does.
  const said: string[] = []
  const told = new Told((text) => said.push(text))
  told.started('t1', 'Reset the test data')
  told.after('sqlite3 app.db "DELETE FROM t"', ['NOTICE'], 't1')
  told.finished('t1', true)
  expect(said).toEqual(['NOTICE'])
  // Without an id and a title of its words, it is told at the end rather than lost.
  const later: string[] = []
  const other = new Told((text) => later.push(text))
  other.started('t2', 'Reset the test data')
  other.after('sqlite3 app.db "DELETE FROM t"', ['NOTICE'])
  other.finished('t2', true)
  expect(later).toEqual([])
  other.rest()
  expect(later).toEqual(['NOTICE'])
  // A command that failed claims nothing.
  const failed: string[] = []
  const third = new Told((text) => failed.push(text))
  third.after('sqlite3 app.db "DELETE FROM t"', ['NOTICE'], 't3')
  third.started('t3', 'Reset the test data')
  third.finished('t3', false)
  third.rest()
  expect(failed).toEqual([])
})

test('1: with every CLI, a delete of data of a database here is told, also when its title says what it does', async () => {
  const folder = temporaryFolder()
  const guard = vi.fn((command: string[]) => command)
  const engine = await startEngine(
    join(folder, 'data'),
    {
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(folder, 'data/history'), linkDir: join(folder, 'data/links') },
        command: fake('claude'),
      }),
      codex: new CodexAdapter({ guard, command: fake('codex') }),
      antigravity: new AntigravityAdapter({
        ...{ guard, rootDir: join(folder, 'data/antigravity'), command: fake('antigravity') },
        home: join(folder, 'gemini'),
      }),
      echo: echoAdapter(),
    },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  // A chat for each CLI, so that none gets the words of another first.
  for (const family of ['claude', 'codex', 'antigravity'] as const satisfies readonly Family[]) {
    const { chat, workspace } = await newChat(client)
    const events = await collect(client, chat.id)
    const home = join(folder, `${family}-one`)
    mkdirSync(home)
    const accountId = await addAccount(client, family, 'one', home)
    const db = join(workspace.path, 'app.db')
    let turns = 0
    for (const line of [
      `run sqlite3 ${db} "DELETE FROM t WHERE name = 'u1'"`,
      `run sqlite3 ${db} "DELETE FROM t" — Reset the test data`,
    ]) {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text: line })
      await ended(events, ++turns)
      const after = events.slice(from)
      expect(textOf(after), `${family}: ${line}`).toContain('it ran')
      expect(
        after.filter(({ event }) => event.type === 'notice'),
        `${family}: ${line}`,
      ).toHaveLength(1)
    }
  }
}, 120_000)
