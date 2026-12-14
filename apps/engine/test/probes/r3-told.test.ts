// Probe of the independent re-review of cc88d938: do notices of what went without a question still reach the chat with Kept as a test: what it says must stay as reviewed, in expected/.

// the CLIs whose tool titles are not the allowed command? Not part of the branch.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, onTestFinished, test, vi } from 'vitest'
import { AntigravityAdapter, AntigravityParser } from '../../src/adapters/antigravity.ts'
import { codexParser } from '../../src/adapters/codex.ts'
import { echoAdapter } from '../../src/adapters/echo.ts'
import { probe } from '../../src/databases.ts'
import { startEngine } from '../../src/engine.ts'
import { Told } from '../../src/runner.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from '../helpers.ts'
import { probeOutput } from './log.ts'

const original = { ...probe }
beforeEach(() => {
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
  probe.listener = () => ['postgres']
})
afterEach(() => Object.assign(probe, original))

const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`../fakes/${name}.mjs`, import.meta.url))]

test('Told with the titles of Codex and Antigravity (unit)', () => {
  const cwd = '/work/shop'
  // Codex: the approval has the command as Codex joins it, the item the same; the title is the command without its shell.
  const inner = `psql -h localhost -c "DELETE FROM sessions WHERE user_id = 'u1'"`
  const quoted = `/bin/zsh -lc 'psql -h localhost -c "DELETE FROM sessions WHERE user_id = '"'"'u1'"'"'"'`
  const parse = codexParser(cwd)
  for (const [label, command] of [
    ['codex, no single quote inside', `/bin/zsh -lc 'psql -h localhost -c "DROP TABLE x"'`],
    ['codex, both quotes inside', quoted],
  ] as const) {
    const said: string[] = []
    const told = new Told((text) => said.push(text))
    const started = parse({ method: 'item/started', params: { item: { type: 'commandExecution', id: 'c1', command } } })
    for (const event of started)
      if (event.type === 'tool.started') {
        probeSays(`${label}: title = ${event.title}`)
        told.after(command, ['NOTICE'])
        told.started(event.id, event.title)
      }
    const finished = parse({
      method: 'item/completed',
      params: { item: { type: 'commandExecution', id: 'c1', command, status: 'completed' } },
    })
    for (const event of finished) if (event.type === 'tool.finished') told.finished(event.id, event.ok)
    told.rest()
    probeSays(`${label} (approval before start): said = ${JSON.stringify(said)}`)
  }
  void inner
  // Antigravity: the tool call comes first, its title says what the command does; then it asks with the command.
  for (const [label, title] of [
    ['antigravity, title is the command', 'sqlite3 app.db "DELETE FROM t"'],
    ['antigravity, title says what it does', 'Reset the test data'],
  ] as const) {
    const said: string[] = []
    const told = new Told((text) => said.push(text))
    const parser = new AntigravityParser(cwd)
    const events = parser.parse({
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      kind: 'execute',
      title,
      status: 'in_progress',
    })
    for (const event of events)
      if (event.type === 'tool.started' && event.kind === 'command') told.started(event.id, event.title)
    told.after('sqlite3 app.db "DELETE FROM t"', ['NOTICE'])
    for (const event of parser.parse({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' })) {
      if (event.type === 'tool.finished') told.finished(event.id, event.ok)
    }
    told.rest()
    probeSays(`${label}: said = ${JSON.stringify(said)}`)
  }
})

test('Antigravity end to end: a delete of a database here that went without a question', {
  timeout: 60_000,
}, async () => {
  const folder = temporaryFolder()
  const guard = vi.fn((command: string[]) => command)
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(folder, 'data'),
    {
      echo,
      claude: echo,
      codex: echo,
      antigravity: new AntigravityAdapter({
        ...{ guard, rootDir: join(folder, 'data/antigravity'), command: fake('antigravity') },
        home: join(folder, 'gemini'),
      }),
    },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const home = join(folder, 'antigravity-one')
  mkdirSync(home)
  const accountId = await addAccount(client, 'antigravity', 'one', home)
  const { chat, workspace } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (text: string) => {
    const from = events.length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text })
    await ended(events, ++turns)
    const after = events.slice(from)
    return {
      text: textOf(after),
      notices: after.flatMap(({ event }) => (event.type === 'notice' ? [event.text.slice(0, 70)] : [])),
    }
  }
  const db = join(workspace.path, 'app.db')
  const command = `sqlite3 ${db} "DELETE FROM t"`
  const plain = await say(`run ${command}`)
  probeSays('antigravity, title is the command: text =', plain.text, '| notices =', JSON.stringify(plain.notices))
  const described = await say(`run ${command} — Reset the test data`)
  probeSays(
    'antigravity, title says what it does: text =',
    described.text,
    '| notices =',
    JSON.stringify(described.notices),
  )
})

const probeSays = probeOutput(import.meta.url)
