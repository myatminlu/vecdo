import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Change, type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'

const NOTES = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']

/** An engine with the echo agent, which runs "run <command>" and calls "tool <name> <arguments>" of the hub. */
async function setup({ minuteMs }: { minuteMs?: number } = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    // The MCP server runs without the data guard here, because it only exists on macOS.
    { secrets: memorySecrets(), guard: (command) => command, minuteMs },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const changes: Change[] = []
  await client.watchEngine((change) => changes.push(change))
  const accountId = await addAccount(client, 'echo')
  /** A task in a new project. `say` answers what is asked with `answer`, and tells what was asked. */
  const task = async () => {
    const { chat, project, workspace } = await newChat(client)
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
    return { project, workspace, say, events }
  }
  return { client, changes, task }
}

const labels = (decision: Decision | null) => decision?.options.map(({ label }) => label)

test('what is always allowed runs without asking in its project, also with other words for the same', async () => {
  const { client, changes, task } = await setup()
  const shop = await task()
  const first = await shop.say('run git push origin main', PERMISSION.always)
  expect(labels(first.asked)).toEqual([
    'Allow',
    'Allow for this task',
    'Always allow in this project',
    'Bypass all permissions in this task',
    "Don't allow",
  ])
  expect(first.asked?.options[2]?.description).toBe('Also later in this project: git push to main')
  expect(first.text).toBe('I would run it now: git push origin main')
  const [allowed] = await client.request('allowed.list', { projectId: shop.project.id })
  expect(allowed).toMatchObject({
    ...{ projectId: shop.project.id, category: 'push', title: 'Push to the server?' },
    ...{ detail: 'git push to main', decisionId: first.asked?.id },
  })
  expect(changes).toContainEqual({ kind: 'allowed', allowed })

  // The same push, written another way, with what agents put around a command.
  const again = await shop.say(`run cd ${shop.workspace.path}; git push -u origin main 2>&1 | tail -3`)
  expect(again.asked).toBeNull()
  expect(again.notices).toEqual(['It is always allowed in this project, so nobody was asked: git push to main'])
  // Every pull request is merged the same way.
  await shop.say('run gh pr merge 1 --squash', PERMISSION.always)
  expect((await shop.say('run gh pr checks 2 | tail -1; gh pr merge 2 --squash --subject "Two"')).asked).toBeNull()
  expect((await shop.say('run gh pr merge 3 --admin', PERMISSION.no)).asked?.title).toBe('Merge the pull request?')
  // Another branch is another command.
  expect((await shop.say('run git push origin dev', PERMISSION.once)).asked?.title).toBe('Push to the server?')
  // Another project has its own.
  const other = await task()
  expect((await other.say('run git push origin main', PERMISSION.once)).asked).not.toBeNull()
  expect((await client.request('allowed.list', {})).map(({ detail }) => detail)).toEqual([
    'git push to main',
    'gh pr merge',
  ])

  await client.request('allowed.remove', { id: allowed?.id ?? '' })
  expect(changes.at(-1)).toEqual({ kind: 'removed', what: 'allowed', id: allowed?.id })
  await client.request('allowed.remove', { id: allowed?.id ?? '' }) // twice is the same as once
  expect((await shop.say('run git push origin main', PERMISSION.no)).asked).not.toBeNull()
})

test('its own branch and pull request need no question, unless the user wants one', async () => {
  const { client, task } = await setup()
  const shop = await task()
  const { branch } = shop.workspace
  for (const command of [
    `git push -u origin ${branch}`,
    'git push',
    'git push origin HEAD',
    'gh pr create --fill',
    'gh pr edit 1 --body-file /tmp/pr.md',
  ]) {
    expect((await shop.say(`run ${command}`)).asked).toBeNull()
  }
  // Another branch, or one that others use too, is not its own.
  expect((await shop.say('run git push origin main', PERMISSION.no)).asked?.title).toBe('Push to the server?')
  expect((await shop.say(`run git push origin ${branch}:main`, PERMISSION.no)).asked?.title).toBe('Push to the server?')
  expect((await shop.say('run git push --tags', PERMISSION.no)).asked?.title).toBe('Push to the server?')
  const settings = await client.request('settings.get', {})
  await client.request('settings.set', { askBefore: { ...settings.askBefore, branch: true } })
  expect((await shop.say('run git push', PERMISSION.once)).asked?.title).toBe('Push its own branch?')
  expect((await shop.say('run gh pr create --fill', PERMISSION.once)).asked?.title).toBe('Open a pull request?')
})

test('after a few answers that allowed the same, "Always" is suggested', async () => {
  const { task } = await setup()
  const shop = await task()
  const comment = (n: number, answer: string) => shop.say(`run gh pr comment ${n} --body "Done"`, answer)
  expect((await comment(1, PERMISSION.once)).asked?.options[2]).toEqual({
    label: PERMISSION.always,
    description: 'Also later in this project: gh pr comment',
  })
  await comment(2, PERMISSION.once)
  expect((await comment(3, PERMISSION.always)).asked?.options[2]).toEqual({
    label: PERMISSION.always,
    description: 'You allowed this 2 times. Also later in this project: gh pr comment',
    recommended: true,
  })
  expect((await shop.say('run gh pr comment 4 --body "Done"')).asked).toBeNull()
})

test('a question that waits too long is answered with what the agent recommends, when the user wants that', async () => {
  const { client, task } = await setup({ minuteMs: 100 })
  const shop = await task()
  await client.request('settings.set', { answerAfter: 1 })
  const answered = await shop.say('ask Which colour for the button? | Teal (Recommended) | Red')
  expect(answered.text).toBe('You said: Teal (Recommended)')
  expect(answered.notices).toEqual([
    'Nobody answered in 1 minute, so the agent goes on with what it recommended: Teal (Recommended)',
  ])
  const [decision] = await client.request('decision.list', { status: 'answered' })
  expect(decision?.byVecdo).toBe(true)
  expect(decision?.options).toEqual([
    { label: 'Teal (Recommended)', description: null, recommended: true },
    { label: 'Red', description: null },
  ])
  // Without a recommendation it waits for the user, and so does every permission.
  const font = await shop.say('ask Which font? | Inter | Geist', 'Geist')
  expect(font.text).toBe('You said: Geist')
  expect(
    font.asked && (await client.request('decision.list', {})).find(({ id }) => id === font.asked?.id)?.byVecdo,
  ).toBe(false)
  expect((await shop.say('run git push origin main', PERMISSION.once)).asked?.title).toBe('Push to the server?')
  await client.request('settings.set', { answerAfter: null })
  expect((await shop.say('ask Which size? | Small (Recommended) | Large', 'Large')).text).toBe('You said: Large')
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
  expect(settings.askBefore).toEqual({ push: true, publish: true, branch: false })
  await client.request('settings.set', { askBefore: { push: false, publish: true, branch: false } })
  expect((await shop.say('run git push origin main')).text).toBe('I would run it now: git push origin main')
  expect((await shop.say('run gh pr merge 3')).text).toBe('I would run it now: gh pr merge 3')
  // What is still asked does not hide behind what is not.
  const both = await shop.say('run git push origin main && npm publish', PERMISSION.once)
  expect(both.asked?.title).toBe('Publish a package?')
  await client.request('settings.set', { askBefore: { push: false, publish: false, branch: false } })
  expect((await shop.say('run npm publish')).text).toBe('I would run it now: npm publish')
  expect((await shop.say('run git push --force origin main', PERMISSION.no)).asked?.category).toBe('data')
})

test('everything in a task is allowed in one click, but what can lose data is still asked', async () => {
  const { client, task } = await setup()
  const shop = await task()
  const first = await shop.say('run git push origin main', PERMISSION.everything)
  expect(first.text).toBe('I would run it now: git push origin main')
  // Later commands and tools of the same task run without a question, and the chat says why.
  const later = await shop.say('run npm publish')
  expect(later.text).toBe('I would run it now: npm publish')
  expect(later.notices).toEqual(['You bypassed all permissions in this task, so nobody was asked: npm publish'])
  await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: NOTES })
  const tool = await shop.say('tool notes__add_note {"text": "Ship on Friday"}')
  expect(tool.text).toBe('Done')
  // A tool is named, not shown as its arguments.
  expect(tool.notices).toEqual([
    'You bypassed all permissions in this task, so nobody was asked: Use add_note of notes',
  ])
  // Deleting is still asked, and only "once" or "for this task" is offered.
  const forced = await shop.say('run git push --force origin main', PERMISSION.no)
  expect(forced.asked?.category).toBe('data')
  expect(labels(forced.asked)).toEqual(['Allow', 'Allow for this task', "Don't allow"])
  // Another task asks again.
  const other = await task()
  expect((await other.say('run git push origin main', PERMISSION.once)).asked?.title).toBe('Push to the server?')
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

test('data of a database on this computer goes without a question, and the chat says what went and how to make it again', async () => {
  const { client, task } = await setup()
  const shop = await task()
  writeFileSync(join(shop.workspace.path, 'pnpm-lock.yaml'), '')
  writeFileSync(
    join(shop.workspace.path, 'package.json'),
    JSON.stringify({ scripts: { 'db:migrate': 'drizzle-kit migrate', 'db:seed': 'tsx seed.ts' } }),
  )
  const reset = await shop.say('run docker exec shop-db psql -U shop -c "DROP SCHEMA public CASCADE"')
  expect(reset.asked).toBeNull()
  expect(reset.text).toBe('I would run it now: docker exec shop-db psql -U shop -c "DROP SCHEMA public CASCADE"')
  expect(reset.notices).toEqual([
    'Deletes data of a database on this computer, without asking: docker exec shop-db psql -U shop -c "DROP SCHEMA public CASCADE". To make it again: pnpm db:migrate, then pnpm db:seed.',
  ])
  // Elsewhere it is asked, and nothing is told when the user says no.
  const remote = await shop.say('run psql -h db.example.com -c "DROP TABLE users"', PERMISSION.no)
  expect(remote.asked).toMatchObject({ category: 'data', title: 'Delete database data?' })
  expect(remote.notices).toEqual([])
  // With something else that is asked in the same line, it is told once that is allowed. A volume only of a database of
  // the project of compose in the folder.
  writeFileSync(
    join(shop.workspace.path, 'compose.yaml'),
    'name: shop\nservices:\n  db:\n    image: postgres:17\n    volumes:\n      - db:/var/lib/postgresql/data\nvolumes:\n  db:\n',
  )
  const both = await shop.say('run docker volume rm shop_db && git push origin main', PERMISSION.once)
  expect(both.asked?.title).toBe('Push to the server?')
  expect(both.notices).toEqual([
    'Deletes the Docker volumes of the databases of shop on this computer with their data, without asking: docker volume rm shop_db. To make it again: pnpm db:migrate, then pnpm db:seed.',
  ])
  // The same with Full access, where the agent works without the data guard.
  await client.request('project.access', { id: shop.project.id, access: 'full' })
  const full = await shop.say('run docker exec shop-db psql -U shop -c "DROP SCHEMA public CASCADE"')
  expect(full.asked).toBeNull()
  expect(full.notices).toHaveLength(1)
})
