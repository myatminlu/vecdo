import { randomUUID } from 'node:crypto'
import type * as fs from 'node:fs'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// The log of a turn reaches the disk a while after its lines were written, like on a busy Windows whose virus scanner
// looks at each write: here each line takes a few milliseconds.
vi.mock('node:fs', async (original) => {
  const real = await original<typeof fs>()
  const createWriteStream = (path: fs.PathLike, options?: Parameters<typeof real.createWriteStream>[1]) => {
    const file = real.createWriteStream(path, options)
    return new Writable({
      write(chunk, _encoding, done) {
        setTimeout(() => file.write(chunk, done), 5)
      },
      final(done) {
        file.end(done)
      },
    })
  }
  return { ...real, default: { ...real, createWriteStream }, createWriteStream }
})

test('the diagnostics saved right after a turn failed have what its CLI said last, also while its log is written', async () => {
  const echo = echoAdapter()
  // A CLI that says a few hundred lines, and then why it ends, right before its turn fails. For a reason that is not
  // tried again (`retriesOf`): so its log is these lines once, written in about two seconds, with those words as its
  // last line, and only waiting for the log brings them. A turn that is tried again ten times would write for longer
  // than anything waits, and the words of an earlier try could stand in for those of the last.
  const verbose: AgentAdapter = {
    ...echo,
    run(input) {
      for (let n = 0; n < 300; n++) input.log(JSON.stringify({ type: 'stream_event', n }))
      input.log(JSON.stringify({ type: 'result', is_error: true, result: 'The last words of the CLI' }))
      return {
        stop: () => {},
        events: (async function* () {
          yield { type: 'turn.failed' as const, reason: 'invalid' as const, message: 'The CLI ended' }
        })(),
      }
    },
  }
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: verbose, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'Worker')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'Go' })
  await ended(events)
  // The user saves them as soon as they see that it failed.
  const { text } = await client.request('diagnostics.collect', {})
  expect(text).toContain('The last words of the CLI')
  // Once: the turn ran once, so these are the words of the end of its log and of no earlier try.
  expect(text.split('The last words of the CLI')).toHaveLength(2)
})
