import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent, Params } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { ASKED_INSTRUCTIONS } from '../src/vecdo-bot-words.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

/** The computers of GitHub take longer than the second of `waitFor` to start the first turn, above all on Windows. */
const PATIENTLY = { timeout: 20_000 }

/**
 * Agents that run one command until the test lets it end, or until they are stopped, and then go on until they are
 * stopped or told to finish.
 */
async function setup(message: Partial<Params<'turn.start'>> = {}) {
  const inputs: TurnInput[] = []
  const command = { end: () => {}, hold: true }
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      // Whether they want work after their stop the independent check reads, which is none of the agents here.
      if (input.instructions === ASKED_INSTRUCTIONS) {
        const text = JSON.stringify({ says: 'yes', words: 'Now the logout', why: 'They want the next thing.' })
        return echoAdapter().run({ ...input, text })
      }
      inputs.push(input)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: randomUUID() }
        if (command.hold) {
          yield { type: 'text.delta', text: 'I build it now.' }
          const ends = new Promise<void>((resolve) => (command.end = resolve))
          yield { type: 'tool.started', id: 'build', kind: 'command', title: 'pnpm build' }
          await Promise.race([ends, stopped]) // a stop ends the command too, so that a failed test can close the engine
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
  await client.request('turn.start', { ...start, text: 'Build the login', ...message })
  await vi.waitFor(() => expect(events.map(({ event }) => event.type)).toContain('tool.started'), PATIENTLY)
  const turn = async () => (await client.request('chat.list', {})).find((one) => one.id === chat.id)?.lastTurn
  return { client, inputs, command, work, codex, events, id, chat, turn }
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

test('a switch back changes nothing, also from an account that the user paused, and one after the end is refused', async () => {
  const { client, inputs, command, work, codex, events, id } = await setup()
  // Pausing keeps an account from what Vecdo chooses by itself. The user still can, by hand.
  await client.request('account.pause', { id: codex, pause: { from: Date.now(), until: null } })
  await client.request('turn.switch', { id, accountId: codex, model: 'echo', effort: null })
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

test('the agent that takes over gets the files and folders of the message too', async () => {
  const folder = temporaryFolder()
  const file = { id: randomUUID(), name: 'design.pdf', mediaType: 'application/pdf', data: 'JVBERi0=' }
  const { client, inputs, command, codex, events, id } = await setup({ attachments: [file], folders: [folder] })
  await client.request('turn.switch', { id, accountId: codex, model: 'echo', effort: null })
  command.hold = false
  command.end()
  await ended(events)
  const [first, second] = inputs
  expect(second?.attachments).toEqual(first?.attachments)
  expect(second?.attachments).toMatchObject([{ name: 'design.pdf' }])
  expect(second?.text).toContain(`- design.pdf: ${first?.attachments[0]?.path}`)
  expect(second?.text).toContain(`- ${realpathSync(folder)} (0 files)`)
})

test('an agent that was here before hears that others went on without it', async () => {
  const { client, inputs, command, work, codex, events, id, chat } = await setup()
  command.hold = false
  command.end()
  await client.request('turn.stop', { id })
  await ended(events)
  const say = async (accountId: string, text: string) => {
    const next = { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', effort: null, text }
    await client.request('turn.start', next)
    return next.id
  }
  await say(codex, 'Now the logout')
  await ended(events, 2)
  command.hold = true
  const third = await say(codex, 'And the tests')
  await vi.waitFor(() => expect(events.filter(({ event }) => event.type === 'tool.started')).toHaveLength(2), PATIENTLY)
  await client.request('turn.switch', { id: third, accountId: work, model: 'echo', effort: null })
  command.hold = false
  command.end()
  await ended(events, 3)
  const last = inputs.at(-1)
  expect(last?.session).not.toBeNull()
  expect(last?.text).toContain('Another agent has worked on this task after your last turn.')
  expect(last?.text).toContain('from "## 1." on')
  expect(last?.text).toContain('And the tests')
})

test('what the user wrote before the switch is answered by who they chose', async () => {
  const { client, inputs, command, work, events, id, chat } = await setup()
  const added = { id: randomUUID(), chatId: chat.id, accountId: work, model: 'echo', effort: 'low' as const }
  await client.request('turn.start', { ...added, text: 'With a captcha' })
  await client.request('turn.switch', { id, accountId: work, model: 'echo', effort: 'high' })
  command.hold = false
  command.end()
  await ended(events)
  expect(inputs.at(-1)?.text).toContain('With a captcha')
  expect(inputs.map(({ effort }) => effort)).toEqual(['low', 'high', 'high'])
})
