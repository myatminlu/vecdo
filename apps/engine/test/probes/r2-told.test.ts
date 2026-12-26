// Probe file of the independent re-review of bdd047f (4f08040). Kept as a test: what it says must stay as reviewed, in expected/.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../../src/adapters/echo.ts'
import { probe } from '../../src/databases.ts'
import { startEngine } from '../../src/engine.ts'
import { Told } from '../../src/runner.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from '../helpers.ts'
import { probeHome, probeOutput } from './log.ts'

const original = { ...probe }
beforeEach(() => {
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
})
afterEach(() => Object.assign(probe, original))

test('Told: a notice waits for its own command', () => {
  const said: string[] = []
  // 1. Allowed before the CLI said it starts it, while another command of the turn is open.
  let told = new Told((text) => said.push(text))
  told.started('a', 'sleep 30')
  told.after('psql -h localhost -c "DROP TABLE x"', ['DROPPED'])
  told.started('b', 'psql -h localhost -c "DROP TABLE x"')
  told.finished('b', false) // the delete failed
  told.finished('a', true) // the other command ended well
  probeSays('1. failed delete, other command ok ->', JSON.stringify(said))
  // 2. Two allowed before either started, started in the other order.
  said.length = 0
  told = new Told((text) => said.push(text))
  told.after('psql -c "DROP TABLE one"', ['ONE'])
  told.after('psql -c "DROP TABLE two"', ['TWO'])
  told.started('x', 'psql -c "DROP TABLE two"')
  told.started('y', 'psql -c "DROP TABLE one"')
  told.finished('x', true) // two ran well
  told.finished('y', false) // one failed
  probeSays('2. two ok, one failed ->', JSON.stringify(said))
  // 3. Never started, never finished (a stop, or a CLI that does not report): told at the end anyway.
  said.length = 0
  told = new Told((text) => said.push(text))
  told.after('psql -c "DROP TABLE x"', ['NEVER RAN'])
  told.rest()
  probeSays('3. never started, end of run ->', JSON.stringify(said))
})

/** An engine with the echo agent, like allowed.test.ts. */
async function setup() {
  // Outside the temporary folders, where deleting is free, as the re-review of ead0d89 found.
  const home = probeHome('told-home')
  mkdirSync(join(home, '.aws'))
  writeFileSync(join(home, '.aws', 'credentials'), 'secret')
  writeFileSync(join(home, '.npmrc'), '//registry.npmjs.org/:_authToken=x\n')
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const task = async () => {
    const { chat, project, workspace } = await newChat(client)
    const events = await collect(client, chat.id)
    let turns = 0
    const say = async (text: string, ...answers: string[]) => {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
      const asked: Decision[] = []
      for (const answer of answers) {
        const waiting = await vi.waitFor(
          async () => {
            const [one] = await client.request('decision.list', { status: 'waiting' })
            if (!one) throw new Error('Nothing asked yet')
            return one
          },
          { timeout: 20_000, interval: 20 },
        )
        asked.push(waiting)
        await client.request('decision.answer', { id: waiting.id, answer })
      }
      await ended(events, ++turns)
      const after = events.slice(from)
      const notices = after.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
      return { text: textOf(after), asked, notices }
    }
    return { project, workspace, say }
  }
  return { client, task }
}

const tool = (name: string, args: object) => `tool ${name} ${JSON.stringify(args)}`

test('run_outside_guard: told notices with and without Full access', async () => {
  const { client, task } = await setup()
  const shop = await task()
  const db = join(shop.workspace.path, 'app.db')
  const command = `sqlite3 ${db} "CREATE TABLE IF NOT EXISTS t(x); INSERT INTO t VALUES (1); DELETE FROM t"`
  // Guarded project: the user is asked to run it outside the guard; afterwards, is the deletion told?
  await shop.say(`run ${command} — fails: Operation not permitted`)
  const guarded = await shop.say(tool('run_outside_guard', { command, why: 'Reset the test data' }), PERMISSION.once)
  probeSays('guarded: asked =', JSON.stringify(guarded.asked.map((d) => [d.category, d.title, d.also])))
  probeSays('guarded: text =', guarded.text.slice(0, 120).replace(/\n/g, ' | '))
  probeSays('guarded: notices =', JSON.stringify(guarded.notices))
  probeSays('db exists:', existsSync(db))
  // Full access: no question, the deletion told after it ran.
  await client.request('project.access', { id: shop.project.id, access: 'full' })
  const full = await shop.say(tool('run_outside_guard', { command, why: 'Reset the test data' }))
  probeSays('full: asked =', JSON.stringify(full.asked.map((d) => [d.category, d.title])))
  probeSays('full: notices =', JSON.stringify(full.notices))
})

test('secrets with Full access and a bypass: asked once, answers respected', { timeout: 120_000 }, async () => {
  const { client, task } = await setup()
  const shop = await task()
  // The question about a secret offers the bypass too; what does its description promise?
  const first = await shop.say('run cat ~/.aws/credentials', PERMISSION.everything)
  const options = first.asked[0]?.options.map(({ label, description }) => `${label}: ${description ?? ''}`)
  probeSays('secret question options:\n  ' + (options ?? []).join('\n  '))
  probeSays('after bypass answer on the secret question: text =', first.text)
  // The same secret again in the same task, after "Bypass all permissions in this task" was the answer to it.
  const again = await shop.say('run cat ~/.aws/credentials', PERMISSION.no)
  probeSays('same secret again after bypass: asked =', JSON.stringify(again.asked.map((d) => d.title)))
  // Full access: a line with two secrets is asked once.
  await client.request('project.access', { id: shop.project.id, access: 'full' })
  const two = await shop.say('run cat ~/.aws/credentials && cat ~/.npmrc', PERMISSION.forTask)
  probeSays('full, two secrets: asked =', JSON.stringify(two.asked.map((d) => [d.category, d.title, d.also])))
  const same = await shop.say('run cat ~/.npmrc')
  probeSays(
    'full, after "for this task", the same kind (cat ~/.npmrc): asked =',
    JSON.stringify(same.asked.map((d) => d.title)),
    'notices =',
    JSON.stringify(same.notices),
  )
  const later = await shop.say('run gh auth token', PERMISSION.once)
  probeSays(
    'full, after "for this task", another secret title (gh auth token): asked =',
    JSON.stringify(later.asked.map((d) => d.title)),
  )
  // Always: in another task of the same project.
  const other = await task()
  await client.request('project.access', { id: other.project.id, access: 'full' })
  const always = await other.say('run cat ~/.npmrc', PERMISSION.always)
  const after = await other.say('run cat ~/.npmrc')
  probeSays(
    'always: first asked =',
    always.asked.length,
    'then asked =',
    after.asked.length,
    'notices =',
    JSON.stringify(after.notices),
  )
  // Full access + a deletion and a secret in one line: one question?
  const both = await other.say('run rm -rf ~/x && cat ~/.aws/credentials', PERMISSION.no)
  probeSays(
    'full, delete + secret in one line: asked =',
    JSON.stringify(both.asked.map((d) => [d.category, d.title, d.also])),
  )
  expect(true).toBe(true)
})

const probeSays = probeOutput(import.meta.url)
