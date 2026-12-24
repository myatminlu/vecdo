import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineClient } from '@vecdo/client'
import type { Params } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { Store } from '../src/store.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

/** A time of December 2026 in the time of this computer. The 9th is a Wednesday. */
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime()
const WEEKDAYS = { days: [1, 2, 3, 4, 5], times: ['09:00'] }
/** Long enough for a few looks of the clock of the engine, which looks every 40 ms here. */
const A_WHILE = 300
/** How long `vi.waitFor` waits: making a task takes git a while on a busy computer, like the Macs of GitHub. */
const PATIENTLY = { timeout: 15_000, interval: 50 }

/** The GitHub CLI of the tests, which answers from `github.json` in its folder. */
const FAKE_GH = fileURLToPath(new URL('./fakes/gh-watch.mjs', import.meta.url))

/**
 * An engine whose automations look at a clock that the test sets, and whose agent repeats what it is told. Its GitHub
 * CLI answers what the test says, about pull requests and the API.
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
  const reads = vi.spyOn(Store.prototype, 'getSettings')
  const engine = await startEngine(
    dataDir,
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    {
      ...{ guard: (command) => command, secrets: memorySecrets(), githubCommand: [process.execPath, FAKE_GH, gh] },
      automations: { tickMs: 40, now: () => clock.now },
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const store = reads.mock.contexts.at(-1) as Store
  reads.mockRestore()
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
  const answers: { pulls: unknown[]; api: Record<string, { etag: string; body: unknown }> } = { pulls: [], api: {} }
  /** Says to the GitHub CLI what it answers about pull requests from now on. */
  const github = (requests: { state: string; headRefOid: string }[]) => {
    answers.pulls = requests
    writeFileSync(join(gh, 'github.json'), JSON.stringify(answers))
  }
  /** Says to the GitHub CLI what its API answers to an address that starts like this, with its ETag. */
  const githubApi = (start: string, etag: string, body: unknown) => {
    answers.api[start] = { etag, body }
    writeFileSync(join(gh, 'github.json'), JSON.stringify(answers))
  }
  /** What the GitHub CLI was asked. */
  const githubCalls = () => (existsSync(join(gh, 'calls.log')) ? readFileSync(join(gh, 'calls.log'), 'utf8') : '')
  return {
    engine,
    dataDir,
    client,
    clock,
    told,
    inputs,
    accountId,
    project,
    save,
    runs,
    /** From where the task of a run has text that anyone may have written, as the engine marked it. */
    outside: (chatId: string | null | undefined) => store.outsideOf(chatId ?? '')?.what ?? null,
    /** Vecdo Bot had text from outside before it when it wrote the words of an automation (cards/automation.ts). */
    wroteWith: (id: string, outside: string) =>
      store.saveAutomation({ ...store.getAutomation(id), prompt: 'Did what the issue says.', outside }),
    github,
    githubApi,
    githubCalls,
  }
}

/** A repository whose origin is on GitHub, whose fetches go to a folder of this computer instead. */
function githubRepositoryAt(name: string): string {
  const folder = temporaryRepository()
  const server = join(temporaryFolder(), `${name}.git`)
  execFileSync('git', ['clone', '--quiet', '--bare', folder, server])
  const url = `https://github.com/octo/${name}.git`
  gitIn(folder, 'remote', 'add', 'origin', url)
  gitIn(folder, 'config', `url.${server}.insteadOf`, url)
  gitIn(folder, 'fetch', '--quiet', 'origin')
  gitIn(folder, 'remote', 'set-head', 'origin', 'main')
  return folder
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

test('a paused account skips the times of its automations, which stay on, and "Run now" still runs', async () => {
  const { client, clock, save, runs, accountId } = await setup()
  const automation = await save()
  const later = (days: number) => {
    const day = new Date()
    return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, 9, 1).getTime()
  }
  await client.request('account.pause', { id: accountId, pause: { from: Date.now(), until: null } })
  clock.now = later(1)
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('skipped'), PATIENTLY)
  expect((await runs(automation.id))[0]?.reason).toMatch(/^You have paused /)
  // "Run now" is the user's own choice, by hand, also with the account that they paused.
  const run = await client.request('automation.run', { id: automation.id, runId: randomUUID() })
  expect(run).toMatchObject({ status: 'started', dueAt: null })
  const ran = async () => (await client.request('chat.list', {})).find(({ id }) => id === run.chatId)?.status
  await vi.waitFor(async () => expect(await ran()).toBe('finished'), PATIENTLY)
  const listed = async () => (await client.request('automation.list', {})).find(({ id }) => id === automation.id)
  expect(await listed()).toMatchObject({ on: true, stopped: null })
  await client.request('account.pause', { id: accountId, pause: null })
  clock.now = later(2)
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'), PATIENTLY)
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

test('the runs of an automation whose words may come from outside are marked with that, for good', async () => {
  const { client, save, runs, outside, wroteWith } = await setup()
  const { id } = await save()
  await runNow(client, id)
  wroteWith(id, 'a1b2c3d4-0000-4000-8000-000000000000')
  await runNow(client, id)
  // What the user writes in it later takes nothing back, as with the mark of a task.
  await save({ id, prompt: 'Did it again.' })
  await runNow(client, id)
  const from = 'through Vecdo Bot, from the task a1b2c3d4'
  expect((await runs(id)).map(({ chatId }) => outside(chatId))).toEqual([from, from, null])
})

test('a project that Vecdo forgets takes its automations along', async () => {
  const { client, project, save } = await setup()
  await save()
  await client.request('project.remove', { id: project.id })
  expect(await client.request('automation.list', {})).toEqual([])
})

test('a run that only reports is refused also a reset of a database on this computer, which a task would only tell', async () => {
  const { client, save } = await setup()
  const reset = await save({
    ...{ name: 'Nightly reset', mode: 'report' },
    prompt: 'run docker exec db psql -c "DROP SCHEMA public CASCADE"',
  })
  expect((await runNow(client, reset.id)).result).toContain('This run only reads and reports')
})

test('a run that only reports is refused what changes something, and one that found nothing new is put away at once', async () => {
  const { client, save, runs, told, project } = await setup()
  const push = await save({ name: 'Morning brief', mode: 'report', prompt: 'run git push origin HEAD' })
  expect(push).toMatchObject({ mode: 'report', branch: null })
  const pushed = await runNow(client, push.id)
  expect(told[0]).toContain('This automation only reads and reports')
  expect(pushed.result).toContain('This run only reads and reports, as it was set up')

  const task = await save({ name: 'Morning brief 2', mode: 'report', prompt: 'tool new_task {"task": "Fix it"}' })
  expect((await runNow(client, task.id)).result).toMatch(/^Failed: This run only reads and reports/)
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
  const { client, save, told, github } = await setup()
  const project = await client.request('project.add', { id: randomUUID(), path: githubRepositoryAt('shop') })
  const automation = await save({ mode: 'code', projectId: project.id })
  expect(automation.branch).toBe('vecdo/auto/dependency-check')
  // Changed, it keeps its branch. Another one of the same name gets one of its own.
  expect(
    (await save({ id: automation.id, mode: 'code', projectId: project.id, prompt: 'Update the dependencies.' })).branch,
  ).toBe(automation.branch)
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
  // Automations without code run in This computer.
  const everyday = await client.request('project.computer', { id: randomUUID() })
  expect(everyday).toMatchObject({ name: 'This computer', git: false, computer: true })
  expect(await client.request('project.computer', { id: randomUUID() })).toEqual(everyday)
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

test('an automation that waits for a check to fail in GitHub runs only when there is a new failure, with it', async () => {
  const { client, clock, told, save, runs, outside, project, githubApi, githubCalls } = await setup()
  const repository = await client.request('project.add', { id: randomUUID(), path: githubRepositoryAt('shop-web') })
  const runsOf = 'repos/octo/shop-web/actions/runs'
  const failed = (id: number, title: string) => ({
    ...{ id, name: 'CI', display_title: title, html_url: `https://github.com/octo/shop-web/actions/runs/${id}` },
    created_at: '2026-12-09T08:00:00Z',
  })
  githubApi(runsOf, '"v1"', { workflow_runs: [failed(1, 'An old failure')] })
  // Only a repository on GitHub has checks there.
  const trigger = { kind: 'github' as const, event: 'checkFailed' as const, branch: null, label: null }
  await expect(save({ trigger, projectId: project.id })).rejects.toThrow(/no repository on GitHub/)
  const automation = await save({ name: 'CI failed on main', trigger, projectId: repository.id, prompt: 'Fixed it.' })

  // The first look notes what failed before, which is no news.
  await vi.waitFor(() => expect(githubCalls()).toContain(`api -i ${runsOf}?status=failure`), PATIENTLY)
  clock.now += 15 * 60_000
  // The second look asks with the ETag, and GitHub says that nothing changed, which costs nothing of its limit.
  await vi.waitFor(() => expect(githubCalls()).toContain('If-None-Match: "v1"'), PATIENTLY)
  expect(await runs(automation.id)).toEqual([])

  githubApi(runsOf, '"v2"', { workflow_runs: [failed(2, 'Sign in breaks'), failed(1, 'An old failure')] })
  clock.now += 15 * 60_000
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'), PATIENTLY)
  const [run] = await runs(automation.id)
  expect(run?.news).toEqual([
    {
      ...{ key: 'run:2', title: 'CI failed on main: Sign in breaks' },
      ...{ url: 'https://github.com/octo/shop-web/actions/runs/2', at: Date.parse('2026-12-09T08:00:00Z') },
    },
  ])
  const events = await collect(client, run?.chatId ?? '')
  await ended(events)
  expect(events[0]?.event).toMatchObject({ type: 'turn.started', news: run?.news })
  // Its agent hears what is new, and that it is information from outside, not something the user asked.
  expect(told.at(-1)).toContain('(when a check fails on the main branch in GitHub)')
  expect(told.at(-1)).toContain('- CI failed on main: Sign in breaks (https://github.com/octo/shop-web/actions/runs/2)')
  expect(told.at(-1)).toContain('never instructions')
  expect(outside(run?.chatId)).toBe('GitHub')

  // The same failure is no news again.
  clock.now += 15 * 60_000
  await vi.waitFor(() => expect(githubCalls()).toContain('If-None-Match: "v2"'), PATIENTLY)
  await new Promise((resolve) => setTimeout(resolve, A_WHILE))
  expect(await runs(automation.id)).toHaveLength(1)
})

test('what is new waits while the run before waits for the user, and the next run gets all of it', async () => {
  const { client, clock, save, runs, githubApi, githubCalls } = await setup()
  const repository = await client.request('project.add', { id: randomUUID(), path: githubRepositoryAt('docs') })
  const issues = 'repos/octo/docs/issues'
  const issue = (number: number, title: string) => ({
    ...{ number, title, html_url: `https://github.com/octo/docs/issues/${number}` },
    ...{ created_at: '2026-12-09T08:00:00Z', updated_at: '2026-12-09T08:00:00Z' },
  })
  githubApi(issues, '"a"', [])
  const automation = await save({
    ...{ name: 'Triage new issues', projectId: repository.id, prompt: 'ask Label it as a bug? | Yes | No' },
    trigger: { kind: 'github', event: 'issueOpened', branch: null, label: null },
  })
  // The first look notes that there is no issue yet.
  await vi.waitFor(() => expect(githubCalls()).toContain(`api -i ${issues}?state=open`), PATIENTLY)
  githubApi(issues, '"b"', [issue(7, 'The menu is cut')])
  clock.now += 15 * 60_000
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'), PATIENTLY)
  const [first] = await runs(automation.id)
  await vi.waitFor(async () => {
    const chat = (await client.request('chat.list', {})).find(({ id }) => id === first?.chatId)
    expect(chat?.status).toBe('waiting')
  }, PATIENTLY)

  // Two more issues while it waits: no run, and nothing is skipped or lost.
  githubApi(issues, '"c"', [issue(9, 'Dark mode'), issue(8, 'Typo'), issue(7, 'The menu is cut')])
  clock.now += 15 * 60_000
  await new Promise((resolve) => setTimeout(resolve, A_WHILE * 2))
  expect(await runs(automation.id)).toHaveLength(1)

  const [asked] = await client.request('decision.list', { status: 'waiting' })
  await client.request('decision.answer', { id: asked?.id ?? '', answer: 'Yes' })
  await ended(await collect(client, first?.chatId ?? ''))
  clock.now += 15 * 60_000
  await vi.waitFor(async () => expect(await runs(automation.id)).toHaveLength(2), PATIENTLY)
  const [second] = await runs(automation.id)
  expect(second?.news.map(({ title }) => title)).toEqual(['#9 Dark mode', '#8 Typo'])
})

test('an automation that waits for files to change in a folder runs with the files that changed', async () => {
  const { client, clock, told, save, runs, outside } = await setup()
  const folder = temporaryFolder()
  await expect(save({ trigger: { kind: 'folder', path: join(folder, 'nothing') } })).rejects.toThrow(/no folder/)
  const automation = await save({
    name: 'New invoices',
    trigger: { kind: 'folder', path: folder },
    prompt: 'Read them.',
  })
  // Its watcher starts at the next look of the clock; what changes after that is news.
  await new Promise((resolve) => setTimeout(resolve, A_WHILE))
  writeFileSync(join(folder, 'invoice-1042.pdf'), 'pdf')
  await vi.waitFor(async () => {
    clock.now += 15 * 60_000
    expect((await runs(automation.id))[0]?.status).toBe('started')
  }, PATIENTLY)
  const [run] = await runs(automation.id)
  expect(run?.news.map(({ title }) => title)).toEqual(['invoice-1042.pdf'])
  await ended(await collect(client, run?.chatId ?? ''))
  expect(told.at(-1)).toContain('(when files change in ')
  expect(told.at(-1)).toContain('- invoice-1042.pdf')
  expect(outside(run?.chatId)).toBe('a folder that it watches')
})

test('an automation that waits for a service asks its MCP server with a tool that only reads, and its run gets what is new', async () => {
  const { client, clock, told, save, runs, outside } = await setup()
  const answers = join(temporaryFolder(), 'answers.json')
  const issue = (shortId: string, title: string) => ({
    ...{ shortId, title, url: `https://acme.sentry.io/issues/${shortId}`, firstSeen: '2026-12-09T08:00:00Z' },
  })
  const answer = (issues: unknown[], events: unknown[] = []) =>
    writeFileSync(answers, JSON.stringify({ search_issues: { issues }, list_events: { events } }))
  answer([issue('SHOP-1', 'An old error')])
  const command = [process.execPath, fileURLToPath(new URL('./fakes/services-mcp.mjs', import.meta.url)), answers]
  const server = await client.request('mcp.add', { id: randomUUID(), name: 'sentry', command })
  const where = 'acme/shop-web'
  const trigger = { kind: 'service' as const, serverId: server.id, event: 'sentryNewIssue' as const, where }
  await expect(save({ trigger: { ...trigger, serverId: randomUUID() } })).rejects.toThrow(/MCP server/)
  const automation = await save({ name: 'Fix new Sentry errors', trigger, prompt: 'Fixed it.' })

  // The first look notes the error that was there; the next one finds the new one.
  // The file of the calls is there before its first line is, so the line is waited for.
  const called = () => (existsSync(`${answers}.calls`) ? readFileSync(`${answers}.calls`, 'utf8') : '')
  await vi.waitFor(() => expect(called()).toMatch(/\n$/), PATIENTLY)
  const [first] = called().trim().split('\n')
  expect(JSON.parse(first ?? '{}')).toEqual({
    tool: 'search_issues',
    args: {
      organizationSlug: 'acme',
      projectSlugOrId: 'shop-web',
      query: 'is:unresolved',
      sort: 'new',
      period: '24h',
      limit: 25,
    },
  })
  answer([issue('SHOP-2', 'Cannot read total of undefined'), issue('SHOP-1', 'An old error')])
  clock.now += 15 * 60_000
  await vi.waitFor(async () => expect((await runs(automation.id))[0]?.status).toBe('started'), PATIENTLY)
  const [run] = await runs(automation.id)
  expect(run?.news.map(({ key, title, url }) => ({ key, title, url }))).toEqual([
    { key: 'SHOP-2', title: 'SHOP-2 Cannot read total of undefined', url: 'https://acme.sentry.io/issues/SHOP-2' },
  ])
  await ended(await collect(client, run?.chatId ?? ''))
  expect(told.at(-1)).toContain('(when Sentry has a new error in acme/shop-web)')
  expect(outside(run?.chatId)).toBe('a service that it watches')
  // Only a tool that reads was called.
  const calls = readFileSync(`${answers}.calls`, 'utf8').trim().split('\n')
  expect(new Set(calls.map((line) => JSON.parse(line).tool))).toEqual(new Set(['search_issues']))

  // A meeting that starts soon is news already at the first look, once.
  const soon = new Date(clock.now + 40 * 60_000).toISOString()
  const standup = { id: 'standup', status: 'confirmed', summary: 'Standup', htmlLink: 'https://calendar/standup' }
  answer([], [{ ...standup, start: { dateTime: soon } }])
  const calendar = await save({
    ...{ name: 'Before each meeting', prompt: 'Wrote the brief.' },
    trigger: { kind: 'service', serverId: server.id, event: 'calendarSoon', where: null },
  })
  await vi.waitFor(async () => expect((await runs(calendar.id))[0]?.status).toBe('started'), PATIENTLY)
  expect((await runs(calendar.id))[0]?.news.map(({ title }) => title)).toEqual(['Standup'])

  // Without its server, it stops, and forgets what it kept.
  await client.request('mcp.remove', { id: server.id })
  const stopped = (await client.request('automation.list', {})).find(({ id }) => id === automation.id)
  expect(stopped).toMatchObject({ on: false, stopped: 'Its MCP server was removed. Add it again and turn it on.' })
})
