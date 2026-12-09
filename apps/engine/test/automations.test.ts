import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import type { Params } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

/** A time of December 2026 in the time of this computer. The 9th is a Wednesday. */
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime()
const WEEKDAYS = { days: [1, 2, 3, 4, 5], times: ['09:00'] }
/** Long enough for a few looks of the clock of the engine, which looks every 40 ms here. */
const A_WHILE = 300
/** How long `vi.waitFor` waits: making a task takes git a while on a busy computer, like the Macs of GitHub. */
const PATIENTLY = { timeout: 15_000, interval: 50 }

/**
 * An engine whose automations look at a clock that the test sets, and whose agent repeats what it is told. Its GitHub
 * CLI says what `github.json` in `gh` says about a pull request, or that there is none.
 */
async function setup(dataDir = join(temporaryFolder(), 'data'), clock = { now: at(9, 8) }) {
  const told: string[] = []
  const inputs: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 5 })
  const adapter: AgentAdapter = {
    ...echo,
    keyPattern: /^sk-[\w-]+$/,
    run(input) {
      told.push(input.text)
      inputs.push(input)
      return echo.run(input)
    },
  }
  const gh = temporaryFolder()
  writeFileSync(join(gh, 'gh.sh'), `cat "${join(gh, 'github.json')}" 2>/dev/null || echo '[]'\n`)
  const engine = await startEngine(
    dataDir,
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    {
      ...{ guard: (command) => command, secrets: memorySecrets(), githubCommand: ['sh', join(gh, 'gh.sh')] },
      automations: { tickMs: 40, now: () => clock.now },
    },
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
  /** Says to the GitHub CLI what it answers about pull requests from now on. */
  const github = (requests: { state: string; headRefOid: string }[]) =>
    writeFileSync(join(gh, 'github.json'), JSON.stringify(requests))
  return { engine, dataDir, client, clock, told, inputs, accountId, project, save, runs, github }
}

/** Starts a run now and waits until its turn has ended. */
async function runNow(client: EngineClient, id: string) {
  const run = await client.request('automation.run', { id, runId: randomUUID() })
  await ended(await collect(client, run.chatId ?? ''))
  const [chat] = await client.request('chat.list', { workspaceId: run.workspaceId ?? '' })
  const workspace = (await client.request('workspace.list', {})).find(({ id }) => id === run.workspaceId)
  if (!workspace || !chat) throw new Error(`The run ${run.id} has no task: ${run.reason}`)
  return { run, workspace, result: chat.lastTurn?.result ?? '' }
}

const gitIn = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

test('an automation runs at its times as a task of its own, and once for all the times that passed while the computer slept', async () => {
  const { client, clock, told, save, runs } = await setup()
  const automation = await save()
  expect(automation).toMatchObject({ on: true, stopped: null, since: at(9, 8), lastRun: null })

  // Before its time nothing runs.
  clock.now = at(9, 8, 59)
  await new Promise((resolve) => setTimeout(resolve, A_WHILE))
  expect(await runs(automation.id)).toEqual([])

  clock.now = at(9, 9, 0) + 20_000
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'), PATIENTLY)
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
  expect(told[0]).toContain('a run of the user\'s automation "Dependency check" (every weekday at 9:00 am)')
  expect(told[0]).toContain('Checked the dependencies.')

  // The computer slept from Wednesday until Monday 9:30: Thursday, Friday and Monday 9:00 are one run, Monday's.
  clock.now = at(14, 9, 30)
  await vi.waitFor(
    async () => expect((await runs(automation.id))[0]).toMatchObject({ dueAt: at(14, 9), status: 'started' }),
    PATIENTLY,
  )
  await new Promise((resolve) => setTimeout(resolve, A_WHILE))
  const [second] = await runs(automation.id)
  expect(await runs(automation.id)).toHaveLength(2)
  // The list says what ran last.
  const [listed] = await client.request('automation.list', {})
  expect(listed?.lastRun?.id).toBe(second?.id)
})

test('a time is skipped while the run before waits for the user, and "Run now" starts one anyway, once', async () => {
  const { client, clock, save, runs } = await setup()
  const automation = await save({ prompt: 'ask Which updates should go in? | Only minor ones | All of them' })
  clock.now = at(9, 9, 1)
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'), PATIENTLY)
  const [first] = await runs(automation.id)
  await vi.waitFor(async () => {
    const chat = (await client.request('chat.list', {})).find(({ id }) => id === first?.chatId)
    expect(chat?.status).toBe('waiting')
  }, PATIENTLY)

  clock.now = at(10, 9, 1)
  await vi.waitFor(async () => expect(await runs(automation.id)).toHaveLength(2), PATIENTLY)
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

  // A branch that is not there cannot be started from.
  const broken = await save({ name: 'Nightly test sweep', from: 'nightly' })
  clock.now = at(9, 9, 1)
  await vi.waitFor(async () => expect((await runs(broken.id))[0]?.status).toBe('failed'), PATIENTLY)
  const [failed] = await runs(broken.id)
  await vi.waitFor(async () => {
    const [found] = (await client.request('automation.list', {})).filter(({ id }) => id === broken.id)
    expect(found).toMatchObject({ on: false, stopped: `The run could not start: ${failed?.reason}` })
  }, PATIENTLY)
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
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'), PATIENTLY)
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

test('a run that only reports is refused what changes something, and one that found nothing new is put away at once', async () => {
  const { client, save, runs, told, project } = await setup()
  const push = await save({ name: 'Morning brief', mode: 'report', prompt: 'run git push origin HEAD' })
  expect(push).toMatchObject({ mode: 'report', branch: null })
  const pushed = await runNow(client, push.id)
  expect(told[0]).toContain('This automation only reads and reports')
  expect(pushed.result).toContain('This run of an automation only reads and reports, as the user set it up')

  const task = await save({ name: 'Morning brief 2', mode: 'report', prompt: 'tool new_task {"task": "Fix it"}' })
  expect((await runNow(client, task.id)).result).toMatch(/^Failed: This run of an automation only reads and reports/)
  expect((await client.request('workspace.list', {})).filter(({ name }) => name.startsWith('Fix it'))).toEqual([])

  // In a run that may ask, the agent says that there was nothing new: the run is put away with its empty branch.
  const quiet = await save({ name: 'Inbox check', prompt: 'tool nothing_new {}' })
  const { run, workspace, result } = await runNow(client, quiet.id)
  expect(result).toContain('Vecdo puts this run away')
  expect(workspace.branch).toBe('vecdo/inbox-check-dec-9')
  await vi.waitFor(async () => {
    const archived = (await client.request('workspace.list', {})).find(({ id }) => id === workspace.id)
    expect(archived?.archivedAt).not.toBeNull()
  }, PATIENTLY)
  expect((await runs(quiet.id))[0]).toMatchObject({ id: run.id, nothing: true })
  await vi.waitFor(() => expect(gitIn(project.path, 'branch', '--list', 'vecdo/inbox-check*')).toBe(''), PATIENTLY)
  // The tool is only there in runs of automations.
  const tools = await save({ name: 'Tool list', prompt: 'tools' })
  expect((await runNow(client, tools.id)).result).toContain('nothing_new')
})

test('an automation that changes code goes on with its one branch until its work is merged', async () => {
  const { client, save, told, project, github } = await setup()
  const automation = await save({ mode: 'code' })
  expect(automation.branch).toBe('vecdo/auto/dependency-check')
  // Changed, it keeps its branch. Another one of the same name gets one of its own.
  expect((await save({ id: automation.id, mode: 'code', prompt: 'Update the dependencies.' })).branch).toBe(
    automation.branch,
  )
  expect((await save({ mode: 'code' })).branch).toBe('vecdo/auto/dependency-check-2')

  const first = await runNow(client, automation.id)
  expect(first.workspace.branch).toBe(automation.branch)
  expect(told.at(-1)).toContain('has no work of its own yet: it is at the newest main')
  expect(told.at(-1)).toContain('keep exactly one draft pull request')
  // What the run did, like an agent that committed.
  gitIn(first.workspace.path, 'commit', '--allow-empty', '--quiet', '-m', 'Update a dependency')
  const work = gitIn(first.workspace.path, 'rev-parse', 'HEAD')

  // The next run takes over the branch, with the work of the run before; that task is archived and kept.
  const second = await runNow(client, automation.id)
  expect(second.workspace.branch).toBe(automation.branch)
  expect(gitIn(second.workspace.path, 'rev-parse', 'HEAD')).toBe(work)
  expect(told.at(-1)).toContain('has the work of the runs before, which is not merged yet')
  const tasks = await client.request('workspace.list', {})
  expect(tasks.find(({ id }) => id === first.workspace.id)?.archivedAt).not.toBeNull()

  // GitHub says that its pull request was merged with a squash, which git alone cannot see: it starts again from main.
  github([{ state: 'MERGED', headRefOid: work }])
  const third = await runNow(client, automation.id)
  expect(gitIn(third.workspace.path, 'rev-parse', 'HEAD')).toBe(gitIn(project.path, 'rev-parse', 'main'))
  expect(told.at(-1)).toContain('has no work of its own yet')
})

// Seven runs, each with a worktree of its own, take a while where git starts slowly, like on Windows.
test('of the runs of an automation the newest five tasks stay, and those the user wrote in', async () => {
  const { client, save, project } = await setup()
  const automation = await save()
  const made: Awaited<ReturnType<typeof runNow>>[] = []
  for (let n = 0; n < 7; n++) {
    made.push(await runNow(client, automation.id))
    // The user went on in the first one.
    if (n === 0) {
      const [chat] = await client.request('chat.list', { workspaceId: made[0]?.workspace.id ?? '' })
      const text = 'Thanks, also the minor ones.'
      const turn = await client.request('turn.start', {
        ...{ id: randomUUID(), chatId: chat?.id ?? '', accountId: automation.accountId, model: 'echo', text },
      })
      await ended(await collect(client, turn.chatId), 2)
    }
  }
  await vi.waitFor(async () => {
    const open = (await client.request('workspace.list', {})).filter(({ archivedAt }) => archivedAt === null)
    expect(open.map(({ id }) => id).toSorted()).toEqual(
      [made[0], ...made.slice(2)].map((one) => one?.workspace.id).toSorted(),
    )
  }, PATIENTLY)
  // The branch of the one that was put away had nothing of its own, so it went too.
  await vi.waitFor(
    () => expect(gitIn(project.path, 'branch', '--list', made[1]?.workspace.branch ?? '')).toBe(''),
    PATIENTLY,
  )
}, 60_000)

test('the runs of an automation keep notes for each other, and the user reads and changes them', async () => {
  const { client, save, inputs } = await setup()
  const everyday = await client.request('project.everyday', { id: randomUUID() })
  expect(everyday).toMatchObject({ name: 'Everyday', git: false })
  expect(await client.request('project.everyday', { id: randomUUID() })).toEqual(everyday)
  await expect(save({ projectId: everyday.id, mode: 'code' })).rejects.toThrow(/has no git/)

  const automation = await save({
    ...{ projectId: everyday.id, name: 'Inbox to zero' },
    prompt: 'ask Which mail is a bug? | Only reports | Also questions',
  })
  expect(await client.request('automation.notes', { id: automation.id })).toEqual({
    notes: '# Notes of the automation "Inbox to zero"\n',
    decided: expect.stringContaining('Nothing yet.'),
  })
  const run = await client.request('automation.run', { id: automation.id, runId: randomUUID() })
  const events = await collect(client, run.chatId ?? '')
  const [asked] = await vi.waitFor(async () => {
    const waiting = await client.request('decision.list', { status: 'waiting' })
    expect(waiting).toHaveLength(1)
    return waiting
  }, PATIENTLY)
  await client.request('decision.answer', { id: asked?.id ?? '', answer: 'Only reports' })
  await ended(events)

  // Its agent was told where the notes are, and may write them.
  const input = inputs.at(-1)
  expect(input?.instructions).toContain('.context/automation/notes.md: what the runs before found')
  const folder = input?.writable.find((path) => path.includes(automation.id)) ?? ''
  expect(existsSync(join(folder, 'notes.md'))).toBe(true)
  writeFileSync(join(folder, 'notes.md'), '- Bugs go to Linear.\n')

  const notes = await client.request('automation.notes', { id: automation.id })
  expect(notes.notes).toBe('- Bugs go to Linear.\n')
  expect(notes.decided).toContain('**Which mail is a bug?** Only reports')
  const written = await client.request('automation.writeNotes', { id: automation.id, text: '- Bugs go to GitHub.\n' })
  expect(written.notes).toBe('- Bugs go to GitHub.\n')
  expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('- Bugs go to GitHub.\n')
})
