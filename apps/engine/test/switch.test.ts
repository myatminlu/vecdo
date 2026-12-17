import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

/** Agents that run one command until the test lets it end, and then go on until they are stopped or told to finish. */
async function setup() {
  const inputs: TurnInput[] = []
  const command = { end: () => {}, hold: true }
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      inputs.push(input)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: randomUUID() }
        if (command.hold) {
          yield { type: 'text.delta', text: 'I build it now.' }
          const ends = new Promise<void>((resolve) => (command.end = resolve))
          yield { type: 'tool.started', id: 'build', kind: 'command', title: 'pnpm build' }
          await ends
          yield { type: 'tool.finished', id: 'build', ok: true }
          await stopped
          yield { type: 'turn.failed', reason: 'other', message: 'Interrupted' }
          return
        }
        yield { type: 'text.delta', text: 'Done.' }
        yield { type: 'turn.finished' }
      }
      return { events: events(), stop }
    },
  }
  const adapters = { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter }
  const engine = await startEngine(join(temporaryFolder(), 'data'), adapters, { secrets: memorySecrets() })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const work = await addAccount(client, 'claude', 'Work', temporaryFolder())
  const codex = await addAccount(client, 'codex', 'Codex', temporaryFolder())
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const id = randomUUID()
  const start = { id, chatId: chat.id, accountId: work, model: 'echo', effort: 'low' as const }
  await client.request('turn.start', { ...start, text: 'Build the login' })
  await vi.waitFor(() => expect(events.map(({ event }) => event.type)).toContain('tool.started'))
  const turn = async () => (await client.request('chat.list', {})).find((one) => one.id === chat.id)?.lastTurn
  return { client, inputs, command, work, codex, events, id, turn }
}

test('the user switches the model while the agent works, once the command that runs has ended', async () => {
  const { client, inputs, command, work, events, id, turn } = await setup()
  await client.request('turn.switch', { id, accountId: work, model: 'echo', effort: 'high' })
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(inputs).toHaveLength(1) // the command still runs
  command.hold = false
  command.end()
  await ended(events)
  const switched = events.find(({ event }) => event.type === 'account.switched')?.event
  expect(switched).toEqual({
    ...{ type: 'account.switched', from: work, to: work, by: 'user', model: 'echo', effort: 'high' },
  })
  // The same agent goes on in its own conversation.
  expect(inputs[1]).toMatchObject({ effort: 'high', session: { id: expect.any(String) } })
  expect(inputs[1]?.text).toContain('Go on exactly where you stopped')
  expect(await turn()).toMatchObject({ status: 'finished', accountId: work, effort: 'high' })
  expect(events.filter(({ event }) => event.type === 'turn.started')).toHaveLength(1)
})

test('another agent takes the turn over with what was asked, said and done', async () => {
  const { client, inputs, command, codex, events, id, turn } = await setup()
  await client.request('turn.switch', { id, accountId: codex, model: 'echo', effort: null })
  command.hold = false
  command.end()
  await ended(events)
  const text = inputs[1]?.text ?? ''
  for (const part of ['Build the login', 'I build it now.', '- command: pnpm build']) expect(text).toContain(part)
  expect(text).not.toContain('nobody knows whether it finished')
  expect(inputs[1]?.session).toBeNull()
  expect(await turn()).toMatchObject({ status: 'finished', accountId: codex })
})

test('a switch back changes nothing, and a paused account or an answer that has ended is refused', async () => {
  const { client, inputs, command, work, codex, events, id } = await setup()
  await client.request('account.pause', { id: codex, pause: { from: 0, until: null } })
  const paused = client.request('turn.switch', { id, accountId: codex, model: 'echo', effort: null })
  await expect(paused).rejects.toMatchObject({ code: 'busy' })
  await client.request('turn.switch', { id, accountId: work, model: 'echo', effort: 'high' })
  await client.request('turn.switch', { id, accountId: work, model: 'echo', effort: 'low' })
  command.end()
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(inputs).toHaveLength(1)
  await client.request('turn.stop', { id })
  await ended(events)
  await expect(
    client.request('turn.switch', { id, accountId: work, model: 'echo', effort: 'high' }),
  ).rejects.toMatchObject({ code: 'invalid' })
})
