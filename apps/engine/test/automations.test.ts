import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Params } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

/** A time of December 2026 in the time of this computer. The 9th is a Wednesday. */
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime()
const WEEKDAYS = { days: [1, 2, 3, 4, 5], times: ['09:00'] }
/** Long enough for a few looks of the clock of the engine, which looks every 40 ms here. */
const A_WHILE = 300

/** An engine whose automations look at a clock that the test sets, and whose agent repeats what it is told. */
async function setup(dataDir = join(temporaryFolder(), 'data'), clock = { now: at(9, 8) }) {
  const told: string[] = []
  const echo = echoAdapter({ delayMs: 5 })
  const adapter: AgentAdapter = {
    ...echo,
    keyPattern: /^sk-[\w-]+$/,
    run(input) {
      told.push(input.text)
      // The note in front of the words, so that the echo agent reads "ask" at the start of them.
      return echo.run({ ...input, text: input.text.replace(/^\([\s\S]*?\)\n\n/, '') })
    },
  }
  const engine = await startEngine(
    dataDir,
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    { guard: (command) => command, secrets: memorySecrets(), automations: { tickMs: 40, now: () => clock.now } },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId =
    (await client.request('account.list', {})).find(({ label }) => label === 'Main')?.id ??
    (await addAccount(client, 'echo', 'Main'))
  const project =
    (await client.request('project.list', {}))[0] ??
    (await client.request('project.add', { id: randomUUID(), path: temporaryRepository() }))
  const save = (changes: Partial<Params<'automation.save'>> = {}) =>
    client.request('automation.save', {
      ...{ id: randomUUID(), projectId: project.id, name: 'Dependency check', schedule: WEEKDAYS },
      ...{ prompt: 'Checked the dependencies.', accountId, model: 'echo' },
      ...changes,
    })
  const runs = (id: string) => client.request('automation.runs', { id })
  return { engine, dataDir, client, clock, told, accountId, project, save, runs }
}

test('an automation runs at its times as a task of its own, and once for all the times that passed while the computer slept', async () => {
  const { client, clock, told, save, runs } = await setup()
  const automation = await save()
  expect(automation).toMatchObject({ on: true, stopped: null, since: at(9, 8), lastRun: null })

  // Before its time nothing runs.
  clock.now = at(9, 8, 59)
  await new Promise((resolve) => setTimeout(resolve, A_WHILE))
  expect(await runs(automation.id)).toEqual([])

  clock.now = at(9, 9, 0) + 20_000
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'))
  const [first] = await runs(automation.id)
  expect(first).toMatchObject({ dueAt: at(9, 9), reason: null })
  // A task like any other, marked as a run of the automation and called like it.
  const workspace = (await client.request('workspace.list', {})).find(({ id }) => id === first?.workspaceId)
  expect(workspace).toMatchObject({ automationId: automation.id, branch: 'vecdo/dependency-check-dec-9' })
  const chats = await client.request('chat.list', { workspaceId: first?.workspaceId ?? '' })
  expect(chats.map(({ title }) => title)).toEqual(['Dependency check'])
  const events = await collect(client, first?.chatId ?? '')
  await ended(events)
  expect(events[0]?.event).toMatchObject({ type: 'turn.started', automationId: automation.id })
  // Its agent knows that the user set it up to run by itself, and gets the words of the automation.
  expect(told[0]).toContain('a run of the user\'s automation "Dependency check" (Every weekday at 9:00 am)')
  expect(told[0]).toContain('Checked the dependencies.')

  // The computer slept from Wednesday until Monday 9:30: Thursday, Friday and Monday 9:00 are one run, Monday's.
  clock.now = at(14, 9, 30)
  await vi.waitFor(async () => expect(await runs(automation.id)).toHaveLength(2))
  await new Promise((resolve) => setTimeout(resolve, A_WHILE))
  const [second] = await runs(automation.id)
  expect(await runs(automation.id)).toHaveLength(2)
  expect(second).toMatchObject({ dueAt: at(14, 9), status: 'started' })
  // The list says what ran last.
  const [listed] = await client.request('automation.list', {})
  expect(listed?.lastRun?.id).toBe(second?.id)
})

test('a time is skipped while the run before waits for the user, and "Run now" starts one anyway, once', async () => {
  const { client, clock, save, runs } = await setup()
  const automation = await save({ prompt: 'ask Which updates should go in? | Only minor ones | All of them' })
  clock.now = at(9, 9, 1)
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'))
  const [first] = await runs(automation.id)
  await vi.waitFor(async () => {
    const chat = (await client.request('chat.list', {})).find(({ id }) => id === first?.chatId)
    expect(chat?.status).toBe('waiting')
  })

  clock.now = at(10, 9, 1)
  await vi.waitFor(async () => expect(await runs(automation.id)).toHaveLength(2))
  const [skipped] = await runs(automation.id)
  expect(skipped).toMatchObject({
    ...{ dueAt: at(10, 9), status: 'skipped', reason: 'The run before still waited for you.' },
    ...{ workspaceId: null, chatId: null },
  })

  const runId = randomUUID()
  const now = await client.request('automation.run', { id: automation.id, runId })
  expect(now).toMatchObject({ id: runId, dueAt: null, status: 'started' })
  expect(await client.request('automation.run', { id: automation.id, runId })).toEqual(now)
  expect(await runs(automation.id)).toHaveLength(3)
})

test('only logins run automations, and Vecdo turns one off when its run cannot start or its account is removed', async () => {
  const { client, clock, save, runs } = await setup()
  const key = (await client.request('account.add', {
    ...{ id: randomUUID(), family: 'echo', label: 'Key' },
    key: { secret: 'sk-test-1234', budget: 10 },
  })) as { id: string }
  await expect(save({ accountId: key.id })).rejects.toThrow(/API key/)

  // A branch that is not there cannot be gone on with.
  const broken = await save({ name: 'Nightly test sweep', branch: 'nightly' })
  clock.now = at(9, 9, 1)
  await vi.waitFor(async () => expect((await runs(broken.id))[0]?.status).toBe('failed'))
  const [failed] = await runs(broken.id)
  await vi.waitFor(async () => {
    const [found] = (await client.request('automation.list', {})).filter(({ id }) => id === broken.id)
    expect(found).toMatchObject({ on: false, stopped: `The run could not start: ${failed?.reason}` })
  })
  // No task is left behind of it.
  expect((await client.request('workspace.list', {})).filter(({ automationId }) => automationId === broken.id)).toEqual(
    [],
  )

  // Turned on again, its times count from then.
  clock.now = at(9, 10)
  expect(await client.request('automation.switch', { id: broken.id, on: true })).toMatchObject({
    ...{ on: true, stopped: null, since: at(9, 10) },
  })

  const other = await addAccount(client, 'echo', 'Second', temporaryFolder())
  const ofOther = await save({ name: 'Weekly release notes', accountId: other })
  await client.request('account.remove', { id: other })
  const [found] = (await client.request('automation.list', {})).filter(({ id }) => id === ofOther.id)
  expect(found).toMatchObject({
    on: false,
    stopped: 'Second was removed. Choose another account and turn it on again.',
  })

  await client.request('automation.remove', { id: ofOther.id })
  expect((await client.request('automation.list', {})).map(({ name }) => name)).toEqual(['Nightly test sweep'])
})

test('a run whose task was being made when the engine ended is made with the same ids when it runs again', async () => {
  const first = await setup()
  const automation = await first.save()
  await first.engine.close()
  // What the engine had stored when it ended: the run of 9:00, with the ids its task is made with.
  const ids = { run: randomUUID(), workspace: randomUUID(), chat: randomUUID(), turn: randomUUID() }
  const db = new Database(join(first.dataDir, 'data.db'))
  db.prepare(
    `insert into automation_run (id, automation_id, due_at, status, workspace_id, chat_id, turn_id, created_at)
     values (?, ?, ?, 'starting', ?, ?, ?, ?)`,
  ).run(ids.run, automation.id, at(9, 9), ids.workspace, ids.chat, ids.turn, at(9, 9))
  db.close()

  const { client, runs } = await setup(first.dataDir, { now: at(9, 9, 1) })
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'))
  await new Promise((resolve) => setTimeout(resolve, A_WHILE))
  expect(await runs(automation.id)).toEqual([expect.objectContaining({ id: ids.run, workspaceId: ids.workspace })])
  const [chat] = await client.request('chat.list', { workspaceId: ids.workspace })
  expect(chat).toMatchObject({ id: ids.chat, title: 'Dependency check', lastTurn: { id: ids.turn } })
})

test('a project that Vecdo forgets takes its automations along', async () => {
  const { client, project, save } = await setup()
  await save()
  await client.request('project.remove', { id: project.id })
  expect(await client.request('automation.list', {})).toEqual([])
})
