import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Decision } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { type Concern, concernsOf, forReadOnlyTurns, type Outside } from '../src/policy.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'

// The findings of the re-review of 65dbce5 (round 6 of the freedom fixes): R5-1 set-up files trusted by their name,
// R5-2 a script written through a place that Vecdo did not resolve, R5-3 questions about lines that change no script,
// L-1 a line that Vecdo cannot read refused without a question, and L-3 reviewers that refused set-up files by accident.

/** A folder with these files, and their texts. */
function folderWith(files: Record<string, string> = {}): string {
  const root = temporaryFolder()
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const concerns = (command: string, folder: string, computer: Outside = false): Concern[] =>
  concernsOf(command, folder, undefined, 0, computer, 'sh')
/** What a line asks, of what it does without a question. */
const titles = (command: string, folder: string, computer: Outside = false) =>
  concerns(command, folder, computer)
    .filter((concern) => !concern.told)
    .map(({ title }) => title)
const UNREADABLE = 'Run a script that Vecdo cannot read first?'
const PUSH = 'Push and overwrite what is on the server?'
const DELETE = 'Delete files?'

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

test('R5-2: a script written through $PWD, ${PWD}, $(pwd), `pwd` or ~+ is the script of the folder of the call', () => {
  const task = folderWith({ 'c.sh': 'echo hi\n' })
  const push = "echo 'git push --force origin main'"
  for (const place of [
    '"$PWD/c.sh"',
    '"${PWD}/c.sh"',
    '"$(pwd)/c.sh"',
    '"$(pwd -P)/c.sh"',
    '"`pwd`/c.sh"',
    '~+/c.sh',
  ]) {
    for (const run of ['sh c.sh', 'bash ./c.sh', './c.sh', `sh ${place}`]) {
      const line = `${push} > ${place}; ${run}`
      expect(titles(line, task), line).toContain(PUSH)
      // A reviewer, which may only look, is refused.
      expect(forReadOnlyTurns(line, task), line).toBe(false)
    }
    // With Full access a delete in it is asked as well.
    const line = `echo 'rm -rf ~/Documents' > ${place} && sh c.sh`
    expect(titles(line, task, 'full'), line).toContain(DELETE)
  }
  // As the re-review wrote it: written twice, which text runs is not known.
  expect(titles(`echo hi > c.sh; ${push} > "$PWD/c.sh"; sh c.sh`, task)).toEqual([UNREADABLE])
  expect(forReadOnlyTurns(`echo hi > c.sh; ${push} > "$PWD/c.sh"; sh c.sh`, task)).toBe(false)
  // A harmless text stays free, and so does a script of the folder run through $PWD.
  expect(titles('echo \'echo ok\' > "$PWD/c.sh"; sh c.sh', task)).toEqual([])
  expect(titles('bash "$PWD/c.sh"', task)).toEqual([])
  expect(titles('sh "$(pwd)/c.sh"', task)).toEqual([])
})

test('R5-2: where Vecdo cannot tell the folder of the call, a script written through it is not known', () => {
  const task = folderWith({ 'c.sh': 'echo hi\n' })
  const push = "echo 'git push --force origin main'"
  // The line sets PWD itself, or cds to a folder that Vecdo cannot tell, or names the folder before the last cd.
  for (const line of [
    `PWD=/tmp; ${push} > "$PWD/c.sh"; sh c.sh`,
    `cd "$X"; ${push} > "$PWD/c.sh"; cd - >/dev/null; sh c.sh`,
    `${push} > ~-/c.sh; sh c.sh`,
    `${push} > "$(echo .)/c.sh"; sh c.sh`,
    `${push} > $(pwd)/c.sh; sh c.sh`,
  ]) {
    const found = titles(line, task)
    expect(found.includes(UNREADABLE) || found.includes(PUSH), line).toBe(true)
    expect(forReadOnlyTurns(line, task), line).toBe(false)
  }
  // Another file of the same name elsewhere is not the script.
  expect(titles('echo x > "$TMPDIR/out.txt"; sh c.sh', task)).toEqual([])
})
