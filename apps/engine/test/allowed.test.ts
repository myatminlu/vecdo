import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Change, type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'

const NOTES = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']

/** An engine with the echo agent, which runs "run <command>" and calls "tool <name> <arguments>" of the hub. */
async function setup() {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    // The MCP server runs without the data guard here, because it only exists on macOS.
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const changes: Change[] = []
  await client.watchEngine((change) => changes.push(change))
  const accountId = await addAccount(client, 'echo')
  /** A task in a new project. `say` answers what is asked with `answer`, and tells what was asked. */
  const task = async () => {
    const { chat, project } = await newChat(client)
    const events = await collect(client, chat.id)
    let turns = 0
    const say = async (text: string, answer?: string) => {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
      let asked: Decision | null = null
      if (answer) {
        asked = await vi.waitFor(
          async () => {
            const [waiting] = await client.request('decision.list', { status: 'waiting' })
            if (!waiting) throw new Error('Nothing asked yet')
            return waiting
          },
          { timeout: 20_000, interval: 20 },
        )
        await client.request('decision.answer', { id: asked.id, answer })
      }
      await ended(events, ++turns)
      const after = events.slice(from)
      const notices = after.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
      return { text: textOf(after), asked, notices }
    }
    return { project, say }
  }
  return { client, changes, task }
}

const labels = (decision: Decision | null) => decision?.options.map(({ label }) => label)

test('a command that is always allowed runs without asking in its project, but only exactly as it was', async () => {
  const { client, changes, task } = await setup()
  const shop = await task()
  const first = await shop.say('run git push origin main', PERMISSION.always)
  expect(labels(first.asked)).toEqual(['Allow', 'Allow for this task', 'Always allow in this project', "Don't allow"])
  expect(first.text).toBe('I would run it now: git push origin main')
  const [allowed] = await client.request('allowed.list', { projectId: shop.project.id })
  expect(allowed).toMatchObject({
    ...{ projectId: shop.project.id, category: 'push', title: 'Push to the server?' },
    ...{ detail: 'git push origin main', decisionId: first.asked?.id },
  })
  expect(changes).toContainEqual({ kind: 'allowed', allowed })

  const again = await shop.say('run git push origin main')
  expect(again.text).toBe('I would run it now: git push origin main')
  expect(again.notices).toEqual(['It is always allowed in this project, so nobody was asked: git push origin main'])
  // Another branch is another command.
  expect((await shop.say('run git push origin dev', PERMISSION.once)).asked?.title).toBe('Push to the server?')
  // Another project has its own.
  const other = await task()
  expect((await other.say('run git push origin main', PERMISSION.once)).asked).not.toBeNull()
  expect(await client.request('allowed.list', {})).toEqual([allowed])

  await client.request('allowed.remove', { id: allowed?.id ?? '' })
  expect(changes.at(-1)).toEqual({ kind: 'removed', what: 'allowed', id: allowed?.id })
  await client.request('allowed.remove', { id: allowed?.id ?? '' }) // twice is the same as once
  expect((await shop.say('run git push origin main', PERMISSION.no)).asked).not.toBeNull()
})

test('what may lose data is never allowed for good', async () => {
  const { client, task } = await setup()
  const shop = await task()
  const forced = await shop.say('run git push --force origin main', PERMISSION.always)
  expect(labels(forced.asked)).toEqual(['Allow', 'Allow for this task', "Don't allow"])
  // Without the option, the words are only words, and they do not allow it.
  expect(forced.text).toContain(`The user did not allow this. They said: ${PERMISSION.always}`)
  expect(await client.request('allowed.list', {})).toEqual([])
})

test('pushing and publishing run without asking once the user turns that off, deleting never does', async () => {
  const { client, task } = await setup()
  const shop = await task()
  const settings = await client.request('settings.get', {})
  expect(settings.askBefore).toEqual({ push: true, publish: true })
  await client.request('settings.set', { askBefore: { push: false, publish: true } })
  expect((await shop.say('run git push origin main')).text).toBe('I would run it now: git push origin main')
  expect((await shop.say('run gh pr merge 3')).text).toBe('I would run it now: gh pr merge 3')
  // What is still asked does not hide behind what is not.
  const both = await shop.say('run git push origin main && npm publish', PERMISSION.once)
  expect(both.asked?.title).toBe('Publish a package?')
  await client.request('settings.set', { askBefore: { push: false, publish: false } })
  expect((await shop.say('run npm publish')).text).toBe('I would run it now: npm publish')
  expect((await shop.say('run git push --force origin main', PERMISSION.no)).asked?.category).toBe('data')
})

test('a tool that is always allowed is that tool, whatever it is given', async () => {
  const { client, task } = await setup()
  await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: NOTES })
  const shop = await task()
  const first = await shop.say('tool notes__add_note {"text": "Ship on Friday"}', PERMISSION.always)
  expect(first.asked).toMatchObject({ category: 'tool', title: 'Use add_note of notes' })
  const [allowed] = await client.request('allowed.list', {})
  expect(allowed).toMatchObject({ category: 'tool', title: 'Use add_note of notes', detail: null })
  const again = await shop.say('tool notes__add_note {"text": "And test on Thursday"}')
  expect(again.asked).toBeNull()
  expect(again.notices).toEqual(['It is always allowed in this project, so nobody was asked: Use add_note of notes'])
  // Another tool of the same server is asked.
  expect((await shop.say('tool notes__delete_notes {}', PERMISSION.no)).asked?.title).toBe('Use delete_notes of notes')
})
