import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type AgentEvent, type Change, type Decision, PERMISSION } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { probe } from '../src/databases.ts'
import { startEngine } from '../src/engine.ts'
import { NotKept } from '../src/kept-files.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  newChat,
  temporaryFolder,
  textOf,
  withServer,
} from './helpers.ts'

const original = { ...probe }
// The containers of the tests are of a database, as docker would say of them, without a docker here.
beforeEach(() => {
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
})
afterEach(() => {
  Object.assign(probe, original)
})

const NOTES = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']

/** No test here reaches a real server of a database, or the Docker of whoever runs them. */
const noServer = async () => {
  throw new NotKept('its server does not answer')
}

/** An engine with the echo agent, which runs "run <command>" and calls "tool <name> <arguments>" of the hub. */
async function setup({ minuteMs }: { minuteMs?: number } = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    // The MCP server runs without the data guard here, because it only exists on macOS.
    { secrets: memorySecrets(), guard: (command) => command, minuteMs, keeping: { servers: noServer } },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const changes: Change[] = []
  await client.watchEngine((change) => changes.push(change))
  const accountId = await addAccount(client, 'echo')
  /** A task in a new project. `say` answers what is asked with `answer`, and tells what was asked. */
  const task = async () => {
    const { chat, project, workspace } = await newChat(client, withServer())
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
  // With the folder as sh reads it on Windows too, where a \ of its path would be gone.
  const folder = shop.workspace.path.replaceAll('\\', '/')
  const again = await shop.say(`run cd ${folder}; git push -u origin main 2>&1 | tail -3`)
  expect(again.asked).toBeNull()
  expect(again.notices).toEqual(['It is always allowed in this project, so nobody was asked: git push to main'])
  // Every pull request is merged the same way.
  await shop.say('run gh pr merge 1 --squash', PERMISSION.always)
  expect((await shop.say('run gh pr checks 2 | tail -1; gh pr merge 2 --squash --subject "Two"')).asked).toBeNull()
  expect((await shop.say('run gh pr merge 3 --admin', PERMISSION.no)).asked?.title).toBe('Merge the pull request?')
  // With --delete-branch it also deletes a branch on the server: asked every time, and never offered for good.
  const deleting = await shop.say('run gh pr merge 5 --squash --delete-branch', PERMISSION.no)
  expect(deleting.asked).toMatchObject({ category: 'data', title: 'Merge the pull request and delete its branch?' })
  expect(labels(deleting.asked)).not.toContain(PERMISSION.always)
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

test('a project that was removed and is added again asks as a new one, with nothing that was set for it', async () => {
  const { client, changes, task } = await setup()
  const shop = await task()
  await shop.say('run git push origin main', PERMISSION.always)
  await client.request('project.access', { id: shop.project.id, access: 'full' })
  const { id } = shop.project
  await client.request('project.rename', { id, name: 'Foo' })
  await client.request('project.repositories', { projectId: id, paths: [temporaryFolder()] })
  await client.request('checks.set', { projectId: id, checks: [{ name: 'Old', command: 'old' }] })
  await client.request('ci.set', {
    projectId: id,
    commands: [{ name: 'Old', command: 'old', container: false, image: null }],
  })
  // Added while Vecdo has it, it stays as the user set it.
  const path = shop.project.path
  expect(await client.request('project.add', { id: randomUUID(), path })).toMatchObject({ access: 'full', name: 'Foo' })
  expect(await client.request('allowed.list', {})).toHaveLength(1)

  await client.request('project.remove', { id })
  // It has no git any more, and comes back as what it is now.
  rmSync(join(path, '.git'), { recursive: true, force: true })
  const again = await client.request('project.add', { id: randomUUID(), path })
  expect(again).toMatchObject({
    id,
    access: 'guarded',
    name: basename(path),
    git: false,
    branch: null,
    repositories: [],
  })
  expect(JSON.stringify(await client.request('checks.get', { projectId: id }))).not.toContain('old')
  expect(JSON.stringify(await client.request('ci.get', { projectId: id }))).not.toContain('old')
  expect(await client.request('project.list', {})).toMatchObject([{ access: 'guarded' }])
  expect(await client.request('allowed.list', {})).toEqual([])
  expect(changes).toContainEqual({ kind: 'removed', what: 'allowed', id: expect.any(String) })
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

test('ask_user tells the agent when Vecdo answered for the user, so that it does not say the user chose it', async () => {
  const { client, task } = await setup({ minuteMs: 100 })
  const shop = await task()
  await client.request('settings.set', { answerAfter: 1 })
  const options = [{ label: 'Sheet (Recommended)' }, { label: 'Page' }]
  const answered = await shop.say(`tool ask_user ${JSON.stringify({ question: 'Which form?', options })}`)
  expect(answered.text).toBe(
    'Nobody answered in time, so Vecdo went on with the option you recommended: Sheet (Recommended)',
  )
  await client.request('settings.set', { answerAfter: null })
  const mine = await shop.say(`tool ask_user ${JSON.stringify({ question: 'Which form?', options })}`, 'Page')
  expect(mine.text).toBe('The user answered: Page')
})

test('a question that waits too long is answered with what the agent recommends, when the user wants that', async () => {
  const { client, task } = await setup({ minuteMs: 100 })
  const shop = await task()
  await client.request('settings.set', { answerAfter: 1 })
  const answered = await shop.say('ask Which colour for the button? | Teal (Recommended) | Red')
  expect(answered.text).toBe(
    'You said: Nobody answered in time, so Vecdo went on with the option you recommended: Teal (Recommended)',
  )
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
  expect(labels(forced.asked)).toEqual(['Allow', "Don't allow"])
  // Without the option, the words are only words, and they do not allow it.
  expect(forced.text).toContain(`The user did not allow this. They said: ${PERMISSION.always}`)
  expect(await client.request('allowed.list', {})).toEqual([])
})

test('pushing and publishing run without asking once the user turns that off, deleting never does', async () => {
  const { client, task } = await setup()
  const shop = await task()
  const settings = await client.request('settings.get', {})
  expect(settings.askBefore).toEqual({
    push: true,
    publish: true,
    branch: false,
    backedUp: false,
    unread: false,
  })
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
  // Deleting is still asked, and only "once" is offered: it is asked every time.
  const forced = await shop.say('run git push --force origin main', PERMISSION.no)
  expect(forced.asked?.category).toBe('data')
  expect(labels(forced.asked)).toEqual(['Allow', "Don't allow"])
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
    expect.stringMatching(
      /^Deletes data of a database on this computer, without asking: docker exec shop-db psql -U shop -c "DROP SCHEMA public CASCADE"\. To make it again: pnpm db:migrate, then pnpm db:seed\. Vecdo kept nothing of it first, because [^.]+\.$/,
    ),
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
    'Deletes the Docker volumes of the databases of shop on this computer with their data, without asking: docker volume rm shop_db. To make it again: pnpm db:migrate, then pnpm db:seed. Vecdo kept nothing of them first.',
  ])
  // The same with Full access, where the agent works without the data guard.
  await client.request('project.access', { id: shop.project.id, access: 'full' })
  const full = await shop.say('run docker exec shop-db psql -U shop -c "DROP SCHEMA public CASCADE"')
  expect(full.asked).toBeNull()
  expect(full.notices).toHaveLength(1)
})

// Found in a review on 2026-12-10: only the first concern of a line was asked, so what was allowed before it let the rest
// of the line pass. Every part counts now, and one question is about the most severe, naming the others.

test('a push that is always allowed does not let a drop of a database after it pass', async () => {
  const { task } = await setup()
  const shop = await task()
  await shop.say('run git push origin main', PERMISSION.always)
  const line = 'git push origin main && psql -h db.prod.example.com -c "DROP TABLE users"'
  const refused = await shop.say(`run ${line}`, PERMISSION.no)
  expect(refused.asked).toMatchObject({ category: 'data', title: 'Delete database data?', detail: line, also: [] })
  expect(labels(refused.asked)).toEqual(['Allow', "Don't allow"])
  expect(refused.text).toContain('The user did not allow this.')
  expect(refused.text).toContain('Nothing of this command has run.')
  expect(refused.notices).toEqual([]) // nothing ran, so nothing went without a question
  // Allowed once, the chat says which part went without a question.
  const allowed = await shop.say(`run ${line}`, PERMISSION.once)
  expect(allowed.asked).toMatchObject({ category: 'data', title: 'Delete database data?' })
  expect(allowed.notices).toEqual(['It is always allowed in this project, so nobody was asked: git push to main'])
  // A bypass of all permissions does not let it pass either.
  await shop.say('run gh pr comment 1 --body "Done"', PERMISSION.everything)
  const bypassed = await shop.say(`run gh pr comment 2 --body "Done" && ${line}`, PERMISSION.no)
  expect(bypassed.asked).toMatchObject({ category: 'data', title: 'Delete database data?', also: [] })
})

test('with Full access, a push does not let dropdb after it pass, and dropdb alone is asked too', async () => {
  const { client, task } = await setup()
  const shop = await task()
  await client.request('project.access', { id: shop.project.id, access: 'full' })
  const line = 'git push origin feature && dropdb -h db.prod.example.com shop'
  const refused = await shop.say(`run ${line}`, PERMISSION.no)
  expect(refused.asked).toMatchObject({ category: 'data', title: 'Delete database data?', also: [] })
  expect(refused.text).toContain('The user did not allow this.')
  const alone = await shop.say('run dropdb -h db.prod.example.com shop', PERMISSION.no)
  expect(alone.asked).toMatchObject({ category: 'data', title: 'Delete database data?' })
  const allowed = await shop.say(`run ${line}`, PERMISSION.once)
  expect(allowed.notices).toEqual(['Full access, so nobody was asked: git push to feature'])
  // A push alone is not asked, as in the user's own terminal.
  const push = await shop.say('run git push origin feature')
  expect(push.asked).toBeNull()
  expect(push.notices).toEqual(['Full access, so nobody was asked: git push origin feature'])
})

test('a line that does three things is asked once, about the most severe, and the answer counts for all three', async () => {
  const { client, task } = await setup()
  const shop = await task()
  const line = 'git push origin main && npm publish && vercel deploy --prod'
  const first = await shop.say(`run ${line}`, PERMISSION.always)
  expect(first.asked).toMatchObject({
    ...{ category: 'deploy', title: 'Deploy?', detail: line },
    also: [
      { category: 'publish', title: 'Publish a package?' },
      { category: 'push', title: 'Push to the server?' },
    ],
  })
  expect(first.asked?.options[2]?.description).toBe(
    'Also later in this project: vercel deploy --prod, npm publish and git push to main',
  )
  expect(first.text).toBe(`I would run it now: ${line}`)
  // Each is allowed for good on its own.
  const rules = await client.request('allowed.list', { projectId: shop.project.id })
  expect(rules.map(({ category, detail }) => [category, detail])).toEqual([
    ['deploy', 'vercel deploy --prod'],
    ['publish', 'npm publish'],
    ['push', 'git push to main'],
  ])
  const again = await shop.say(`run ${line}`)
  expect(again.asked).toBeNull()
  expect(again.notices).toEqual([
    'It is always allowed in this project, so nobody was asked: vercel deploy --prod',
    'It is always allowed in this project, so nobody was asked: npm publish',
    'It is always allowed in this project, so nobody was asked: git push to main',
  ])
  expect((await shop.say('run npm publish')).asked).toBeNull()

  // With a deletion in it, the deletion is the question, and it can only be allowed once.
  const other = await task()
  const severe = 'git push origin main && npm publish && psql -h db.example.com -c "DROP TABLE users"'
  const asked = await other.say(`run ${severe}`, PERMISSION.once)
  expect(asked.asked).toMatchObject({
    ...{ category: 'data', title: 'Delete database data?' },
    also: [
      { category: 'publish', title: 'Publish a package?' },
      { category: 'push', title: 'Push to the server?' },
    ],
  })
  expect(labels(asked.asked)).toEqual(['Allow', "Don't allow"])
  expect(asked.text).toBe(`I would run it now: ${severe}`)
  // One question for the line.
  const decisions = await client.request('decision.list', {})
  expect(decisions.filter(({ chatId }) => chatId === asked.asked?.chatId)).toHaveLength(1)
  // "Allow for this task" in the user's own words does not let a deletion pass later either.
  await other.say('run psql -h db.example.com -c "DROP TABLE orders"', PERMISSION.forTask)
  expect((await other.say('run psql -h db.example.com -c "DROP TABLE orders"', PERMISSION.no)).asked).not.toBeNull()
})

test('a question that covers more than what was allowed before does not suggest "Always"', async () => {
  const { task } = await setup()
  const shop = await task()
  await shop.say('run vercel deploy --prod', PERMISSION.once)
  await shop.say('run vercel deploy --prod', PERMISSION.once)
  const alone = await shop.say('run vercel deploy --prod', PERMISSION.no)
  expect(alone.asked?.options[2]).toMatchObject({ recommended: true })
  const more = await shop.say('run vercel deploy --prod && npm publish', PERMISSION.no)
  expect(more.asked).toMatchObject({ category: 'deploy', also: [{ category: 'publish', title: 'Publish a package?' }] })
  expect(more.asked?.options[2]).toEqual({
    label: PERMISSION.always,
    description: 'Also later in this project: vercel deploy --prod and npm publish',
  })
})

test('"Always" is suggested for a deploy, a publish, a key or a push of others only when exactly that was allowed', async () => {
  const { task } = await setup()
  const shop = await task()
  const always = async (line: string) => {
    const { asked } = await shop.say(`run ${line}`, PERMISSION.once)
    const { description, recommended } = asked?.options.find(({ label }) => label === PERMISSION.always) ?? {}
    return [recommended === true, description]
  }
  const pairs = [
    ['vercel deploy --target=staging', 'vercel deploy --prod'],
    ['npm publish --tag next', 'npm publish'],
    ['git push origin HEAD:dev', 'git push origin main', 'git push to dev', 'git push to main'],
    ['security find-generic-password -s shop -w', 'security find-generic-password -s bank -w'],
  ]
  for (const [often = '', other = '', rule = often, others = other] of pairs) {
    const later = `Also later in this project: ${rule}`
    expect(await always(often)).toEqual([false, later])
    expect(await always(often)).toEqual([false, later])
    expect(await always(other)).toEqual([false, `Also later in this project: ${others}`])
    expect(await always(often)).toEqual([true, `You allowed this 2 times. ${later}`])
  }
  // A line is suggested only when each of its parts was allowed so often.
  expect((await always('vercel deploy --target=staging && npm publish'))[0]).toBe(false)
  // Another project has another target behind the same words.
  const other = await task()
  const { asked } = await other.say('run vercel deploy --target=staging', PERMISSION.no)
  expect(asked?.options.some(({ recommended }) => recommended)).toBe(false)
})

test('for the own branch and pull request of a task "Always" is suggested by what they are, not for those of others', async () => {
  const { client, task } = await setup()
  const settings = await client.request('settings.get', {})
  await client.request('settings.set', { askBefore: { ...settings.askBefore, branch: true } })
  const shop = await task()
  const suggested = async (line: string) => {
    const { asked } = await shop.say(`run ${line}`, PERMISSION.once)
    return asked?.options.find(({ label }) => label === PERMISSION.always)?.recommended === true
  }
  expect(await suggested('git push')).toBe(false)
  expect(await suggested('git push -u origin HEAD')).toBe(false)
  expect(await suggested('git push')).toBe(true)
  expect(await suggested('gh pr create --fill')).toBe(false)
  expect(await suggested('gh pr create --draft --fill')).toBe(false)
  expect(await suggested('gh pr create --fill')).toBe(true)
  // The same titles, but a pull request where others read it, and a line that also pushes to a branch of others.
  expect(await suggested('gh pr create --fill -R someone/else')).toBe(false)
  expect(await suggested('git push && git push origin main')).toBe(false)
})

test('only the user bypasses all permissions, where it was offered', async () => {
  const { task } = await setup()
  const shop = await task()
  // An agent cannot offer the bypass in a question of its own.
  await shop.say(`ask How should I go on? | ${PERMISSION.everything} | Ask me each time`, PERMISSION.everything)
  expect((await shop.say('run git push origin main', PERMISSION.no)).asked?.title).toBe('Push to the server?')
  // Nor do the words bypass anything where it was not offered, like for a deletion.
  const forced = await shop.say('run git push --force origin main', PERMISSION.everything)
  expect(forced.text).toContain('The user did not allow this.')
  expect((await shop.say('run git push origin main', PERMISSION.no)).asked?.title).toBe('Push to the server?')
})

test('what is allowed for this task is not asked again, beside what is still asked in the same line', async () => {
  const { task } = await setup()
  const shop = await task()
  await shop.say('run git push origin main', PERMISSION.forTask)
  const line = 'git push origin main && npm publish'
  const both = await shop.say(`run ${line}`, PERMISSION.once)
  expect(both.asked).toMatchObject({ category: 'publish', title: 'Publish a package?', also: [] })
  expect(both.notices).toEqual([])
  // The same command twice in one line is named once.
  const twice = await shop.say('run npm publish && npm publish --tag next && git push origin main', PERMISSION.no)
  expect(twice.asked).toMatchObject({ category: 'publish', title: 'Publish a package?', also: [] })
  // A push to another branch was not allowed with it.
  const dev = await shop.say('run npm publish && git push origin dev', PERMISSION.no)
  expect(dev.asked?.also).toEqual([{ category: 'push', title: 'Push to the server?' }])
})

test('a deploy, a publish, a key or a push of others that is allowed for this task allows only exactly that', async () => {
  const { task } = await setup()
  const shop = await task()
  const pairs = [
    ['vercel deploy --target=staging', 'vercel deploy --prod'],
    ['npm publish --tag next', 'npm publish'],
    ['git push origin HEAD:dev', 'git push origin main'],
    ['security find-generic-password -s shop -w', 'security find-generic-password -s bank -w'],
  ]
  for (const [allowed, other] of pairs) {
    const first = await shop.say(`run ${allowed}`, PERMISSION.forTask)
    expect(first.asked).not.toBeNull()
    expect(await shop.say(`run ${allowed}`)).toMatchObject({ asked: null, text: `I would run it now: ${allowed}` })
    const asked = await shop.say(`run ${other}`, PERMISSION.no)
    expect(asked.asked).toMatchObject({ title: first.asked?.title, detail: other })
    expect(asked.text).not.toContain('I would run it now')
  }
  // Of a line that does two things, each has to be allowed, and the answer to such a line allows each of them.
  const both = 'vercel deploy --target=staging && npm publish --tag next'
  expect((await shop.say(`run ${both}`)).asked).toBeNull()
  const line = 'vercel deploy --target=staging && vercel deploy --prod && npm publish'
  const rest = await shop.say(`run ${line}`, PERMISSION.forTask)
  expect(rest.asked).toMatchObject({ category: 'deploy', also: [{ category: 'publish' }] })
  expect((await shop.say('run vercel deploy --prod')).asked).toBeNull()
  expect((await shop.say('run npm publish')).asked).toBeNull()
  // In another task nothing of it counts.
  const other = await task()
  expect((await other.say('run vercel deploy --target=staging', PERMISSION.no)).asked?.category).toBe('deploy')
})

test('the own branch and pull request of a task are allowed for the task by what they are', async () => {
  const { client, task } = await setup()
  const settings = await client.request('settings.get', {})
  await client.request('settings.set', { askBefore: { ...settings.askBefore, branch: true } })
  const shop = await task()
  expect((await shop.say('run git push', PERMISSION.forTask)).asked?.title).toBe('Push its own branch?')
  expect((await shop.say('run git push')).asked).toBeNull()
  expect((await shop.say('run git push -u origin HEAD')).asked).toBeNull()
  expect((await shop.say('run gh pr create --fill', PERMISSION.forTask)).asked?.title).toBe('Open a pull request?')
  expect((await shop.say('run gh pr create --draft --fill')).asked).toBeNull()
  // The same title, but where others read it.
  const others = await shop.say('run gh pr create --fill -R someone/else', PERMISSION.no)
  expect(others.asked?.title).toBe('Open a pull request?')
  expect((await shop.say('run git push && git push origin main', PERMISSION.no)).asked?.title).toBe(
    'Push to the server?',
  )
})

test('a merge that is always allowed does not let a forced push after it pass', async () => {
  const { client, task } = await setup()
  const shop = await task()
  await shop.say('run gh pr merge 1 --squash', PERMISSION.always)
  const line = 'gh pr merge 3 --squash && git push --force origin main'
  const forced = await shop.say(`run ${line}`, PERMISSION.always)
  expect(forced.asked).toMatchObject({ category: 'data', title: 'Push and overwrite what is on the server?', also: [] })
  // "Always" is not offered for what can lose data, so the words only refuse.
  expect(labels(forced.asked)).toEqual(['Allow', "Don't allow"])
  expect(forced.text).toContain(`The user did not allow this. They said: ${PERMISSION.always}`)
  expect((await client.request('allowed.list', {})).map(({ detail }) => detail)).toEqual(['gh pr merge'])
})

// Found in the review of #167 (SF4): Full access and a bypass of all permissions let a password or a key be shown with
// only a notice. Only an answer about it lets it pass.

test('showing a password or a key is asked also with Full access and after a bypass of all permissions', async () => {
  // A home folder of the test, with the keys of a user.
  const home = temporaryFolder()
  mkdirSync(join(home, '.aws'))
  writeFileSync(join(home, '.aws', 'credentials'), 'secret')
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  const { client, task } = await setup()
  const shop = await task()
  // A bypass of all permissions in this task lets a push go, not a token.
  await shop.say('run git push origin main', PERMISSION.everything)
  const bypassed = await shop.say('run gh auth token', PERMISSION.no)
  expect(bypassed.asked).toMatchObject({ category: 'secret' })
  expect(bypassed.text).not.toContain('I would run it now')
  // Nor does Full access.
  await client.request('project.access', { id: shop.project.id, access: 'full' })
  const full = await shop.say('run cat ~/.aws/credentials', PERMISSION.forTask)
  expect(full.asked).toMatchObject({ category: 'secret' })
  expect(full.text).toBe('I would run it now: cat ~/.aws/credentials')
  // The answer about it counts for this task, as with every other question.
  const again = await shop.say('run cat ~/.aws/credentials')
  expect(again.asked).toBeNull()
  expect(again.text).toBe('I would run it now: cat ~/.aws/credentials')
})

// Found in the review of #167 (SF6): the notice was posted before the command ran, so a reset that failed, or that the
// guard blocked, was told as if it had happened. It is told once the command has run well, and only then.

test('what went without a question is told once the command has run well, never when it failed', async () => {
  /** An agent that runs "ok <command>" or "fail <command>" as a command of its own, like a CLI does. */
  const agent: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run: (input) => ({
      stop() {},
      events: (async function* (): AsyncGenerator<AgentEvent> {
        const [, how = '', command = ''] = /^(ok|fail|late) (.*)$/s.exec(input.text) ?? []
        // Most CLIs say that a command starts before they ask for it; some only after.
        if (how !== 'late') yield { type: 'tool.started', id: 'one', kind: 'command', title: command }
        const permission = await input.permit(command)
        if (how === 'late') yield { type: 'tool.started', id: 'one', kind: 'command', title: command }
        yield { type: 'tool.finished', id: 'one', ok: permission.allowed && how !== 'fail' }
        yield { type: 'text.delta', text: 'Done.' }
        yield { type: 'turn.finished' }
      })(),
    }),
  }
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: agent, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'One', temporaryFolder())
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (text: string) => {
    const from = events.length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    await ended(events, ++turns)
    return events.slice(from).map(({ event }) => event)
  }
  const reset = 'docker exec shop-db psql -U shop -c "DROP SCHEMA public CASCADE"'
  const ran = await say(`ok ${reset}`)
  const notices = ran.flatMap((event) => (event.type === 'notice' ? [event.text] : []))
  expect(notices).toEqual([expect.stringContaining('Deletes data of a database on this computer, without asking')])
  // After the command, not before it.
  const finished = ran.findIndex((event) => event.type === 'tool.finished')
  expect(ran.findIndex((event) => event.type === 'notice')).toBeGreaterThan(finished)
  // A reset that failed, like one that the data guard blocked, is not told.
  expect((await say(`fail ${reset}`)).filter((event) => event.type === 'notice')).toEqual([])
  // Allowed before the CLI said that it starts it: told when that command has run well.
  expect((await say(`late ${reset}`)).filter((event) => event.type === 'notice')).toHaveLength(1)
})
