import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Decision } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'

// The findings of the re-review of 65dbce5 (round 6 of the freedom fixes): R5-1 set-up files trusted by their name,
// R5-2 a script written through a place that Vecdo did not resolve, R5-3 questions about lines that change no script,
// L-1 a line that Vecdo cannot read refused without a question, and L-3 reviewers that refused set-up files by accident.

/** An engine with the echo agent, which runs "run <command>": `say` answers what is asked, and tells what was asked. */
async function engineWithEcho() {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (text: string, answer: string) => {
    const from = events.length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    const asked: Decision = await vi.waitFor(
      async () => {
        const [waiting] = await client.request('decision.list', { status: 'waiting' })
        if (!waiting) throw new Error('Nothing asked yet')
        return waiting
      },
      { timeout: 20_000, interval: 20 },
    )
    await client.request('decision.answer', { id: asked.id, answer })
    await ended(events, ++turns)
    return { asked, text: textOf(events.slice(from)) }
  }
  return { say }
}

test('L-1: a line that nests too deep to read is asked with the line as it is, never refused without a question', async () => {
  const { say } = await engineWithEcho()
  const deep = `echo ${'$('.repeat(70)}x${')'.repeat(70)}`
  const { asked, text } = await say(`run ${deep}`, "Don't allow")
  expect(asked.title).toBe('Run this? Vecdo could not read it first.')
  expect(asked.detail).toBe(deep)
  expect(text).not.toContain('could not check')
})
