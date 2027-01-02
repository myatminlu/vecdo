import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent, ChatEvent, DeciderMerge, DeciderRun } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { ENDS_THERE, notMerged } from '../src/enough-words.ts'
import { GitHub, repositoryOf } from '../src/github.ts'
import { DECIDER_INSTRUCTIONS, DECIDER_NEXT_INSTRUCTIONS, REVIEW_INSTRUCTIONS } from '../src/instructions.ts'
import { Workspaces } from '../src/workspaces.ts'
import {
  addAccount,
  collect,
  connect,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  writeWhole,
} from './helpers.ts'
import { container, PretendDocker } from './pretend-docker.ts'

// The Decider may merge the pull request of a task into the main branch when the user allowed it, as the owner decided
// on 2026-12-10, and the engine merges it only when everything is green, which it verifies itself.

const GH = join(import.meta.dirname, 'fakes', 'gh.mjs')
const MERGE_ASK = 'PR #12 is open, and the checks pass.\n1. Merge PR #12 into main?'
/** How long a test waits for the Decider at most: no test may take longer. */
const THOUGHT_MS = 150_000
/** What a reviewer found in the login. */
const CHANGED = 'VERDICT: CHANGES\n- login.ts:1 lets everyone in'
const BILLING =
  'The job was not started because recent account payments have failed or your spending limit needs to be increased.'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

const block = (data: unknown) => `I read it.\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``

/** What the Decider answers about "Merge it?": to merge it now. */
const mergeItem = (changes: Record<string, unknown> = {}) => ({
  ask: 'Merge PR #12 into main',
  topic: 'merge',
  answer: 'yes',
  confidence: 90,
  reason: 'You merge finished work when everything is green.',
  evidence: [{ claim: 'The project has a readme', source: 'README.md:1' }],
  leave: null,
  merges: true,
  ...changes,
})

type Plan = Record<string, unknown> & { pr: Record<string, unknown> | null }

/**
 * An engine with a task whose work is committed and pushed as pull request #12, a GitHub that answers from a plan, and
 * a worker that asks whether to merge at the end of its first turn. The Decider is on, may merge, and thinks quickly.
 */
async function setup({
  plan: change = {},
  ci = null,
  merge = true,
  review = 'VERDICT: OK',
  waitMs = 3_000,
  committed = true,
  checkQueue,
  check = 'true',
  docker,
}: {
  plan?: Partial<Plan>
  ci?: { name: string; command: string; container: boolean; image?: string | null }[] | null
  merge?: boolean
  review?: string
  waitMs?: number
  /** The work of the task is committed before its first turn. Else the worker does it in its turns, with `work`. */
  committed?: boolean
  /** When its checks wait for their turn. Never, without it. */
  checkQueue?: { crowded: () => boolean; lookMs: number }
  /** The command of its check. */
  check?: string
  /** A Docker that is made up, which has the database of the project. Without it nothing is opened or started. */
  docker?: PretendDocker
} = {}) {
  const told: TurnInput[] = []
  const answers = {
    next: { items: [mergeItem()] } as unknown,
    question: null as unknown,
    review,
    /** What the worker says at the end of each of its turns, by number. */
    say: (turn: number): string => (turn === 0 ? MERGE_ASK : 'Done.'),
    /** A question the worker asks in its first turn, instead of asking at the end. */
    ask: null as Parameters<TurnInput['ask']>[0] | null,
    /** The answers of the reviews, one after the other; then `review`. */
    reviews: [] as string[],
    /** What the worker does in its folder in each of its turns, by number. */
    work: null as ((cwd: string, turn: number) => void) | null,
  }
  let turns = 0
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      told.push(input)
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: randomUUID() }
        if (input.instructions === DECIDER_NEXT_INSTRUCTIONS) yield { type: 'text.delta', text: block(answers.next) }
        else if (input.instructions === DECIDER_INSTRUCTIONS)
          yield { type: 'text.delta', text: block(answers.question) }
        else if (input.instructions === REVIEW_INSTRUCTIONS)
          yield { type: 'text.delta', text: answers.reviews.shift() ?? answers.review }
        else {
          const turn = turns++
          // A run that may only look, like the one that says what a review left, changes nothing.
          if (!input.readOnly) answers.work?.(input.cwd, turn)
          if (turn === 0 && answers.ask) {
            const answer = await input.ask(answers.ask)
            yield { type: 'text.delta', text: `Going on with: ${answer}` }
          } else yield { type: 'text.delta', text: answers.say(turn) }
        }
        yield { type: 'turn.finished' }
      }
      return { events: events(), stop() {} }
    },
  }
  // A repository on a server that cannot be reached, so that fetching fails at once, with main as origin has it.
  const repository = temporaryRepository()
  git(repository, 'remote', 'add', 'origin', 'https://127.0.0.1:9/me/shop.git')
  git(repository, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  if (docker) {
    for (const one of docker.containersNow) one.folder = repository
    writeFileSync(join(repository, 'compose.yaml'), 'services:\n  postgres:\n    ports: ["55432:5432"]\n')
  }
  const planFile = join(temporaryFolder(), 'plan.json')
  writeFileSync(planFile, JSON.stringify({ pr: null }))
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    {
      ...{ guard: (command: string[]) => command, secrets: memorySecrets() },
      githubCommand: [process.execPath, GH, planFile],
      merging: { pollMs: 20, waitMs, noChecksMs: 300 },
      ...(checkQueue ? { checkQueue } : {}),
      ...(docker ? { services: { hands: docker, now: () => docker.now, wait: docker.wait } } : {}),
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: true })
  await client.request('settings.set', { decider: { mode: 'on', depth: 'quick', merge, dailyMax: 100 } })
  const accountId = await addAccount(client, 'claude', 'Worker', temporaryFolder())
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: check }] })
  if (ci)
    await client.request('ci.set', { projectId: project.id, commands: ci.map((one) => ({ image: null, ...one })) })
  const workspace = await client.request('workspace.create', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Login API' },
  })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Login API' })
  // The work of the task, committed: its pull request has exactly this commit.
  if (committed) {
    writeFileSync(join(workspace.path, 'login.ts'), 'export const login = () => true\n')
    git(workspace.path, 'add', '-A')
    git(workspace.path, 'commit', '--quiet', '-m', 'Login')
  }
  const sha = git(workspace.path, 'rev-parse', 'HEAD')
  const plan: Plan = {
    login: 'me',
    defaultBranch: 'main',
    pr: {
      ...{ number: 12, title: 'Login API', url: 'https://github.com/me/shop/pull/12', state: 'OPEN', isDraft: false },
      ...{ author: { login: 'me' }, isCrossRepository: false, baseRefName: 'main', headRefName: workspace.branch },
      ...{ headRefOid: sha, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' },
    },
    checkRuns: [
      {
        id: 1,
        name: 'check (ubuntu-latest)',
        status: 'completed',
        conclusion: 'success',
        app: { slug: 'github-actions' },
      },
    ],
    ...change,
  }
  writeFileSync(planFile, JSON.stringify(plan))
  const events = await collect(client, chat.id)
  const say = (text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'm1', text })
  const runs = (): Promise<DeciderRun[]> => client.request('decider.list', { chatId: chat.id })
  /**
   * Waits until the newest run of the Decider is done, and gives it. From the message of the user that is a turn with
   * its commits, the checks, up to three reviews with their fixes and the run itself, each with processes of its own:
   * on a computer where other checks run too, 20 s were not enough for it, so it waits as long as its test may take.
   */
  const thought = async () => {
    await vi.waitFor(
      async () => {
        const [last] = await runs()
        expect(last?.status ?? 'thinking').not.toBe('thinking')
      },
      { timeout: THOUGHT_MS },
    )
    return (await runs())[0] as DeciderRun
  }
  const calls = (): string[][] => {
    try {
      return readFileSync(`${planFile}.calls`, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    } catch {
      return []
    }
  }
  const merges = () => calls().filter(([group, verb]) => group === 'pr' && verb === 'merge')
  /** Changes what GitHub says, also while a merge waits. Changes of the pull request go into what it has. */
  const changePlan = (changes: Partial<Plan>) => {
    const now = JSON.parse(readFileSync(planFile, 'utf8')) as Plan
    const pr = changes.pr === undefined ? now.pr : changes.pr && now.pr ? { ...now.pr, ...changes.pr } : changes.pr
    writeWhole(planFile, JSON.stringify({ ...now, ...changes, pr }))
  }
  const started = () => events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))
  return { client, answers, told, events, say, runs, thought, calls, merges, changePlan, started, sha, workspace }
}

/** The states of the card of a merge, in the order the chat got them. */
const cards = (events: ChatEvent[]): DeciderMerge[] =>
  events.flatMap(({ event }) => (event.type === 'merge' ? [event.merge] : []))

const stepOf = (merge: DeciderMerge | null | undefined, kind: DeciderMerge['steps'][number]['kind']) =>
  merge?.steps.find((step) => step.kind === kind)

test('when everything is green, the engine merges exactly the verified commit with a merge commit, and the agent hears it', async () => {
  const { client, say, thought, events, merges, calls, started, told, sha, runs } = await setup()
  await say('Build the login API')
  const run = await thought()
  expect(run).toMatchObject({ status: 'decided', topic: null })
  expect(run.merge).toMatchObject({ number: 12, base: 'main', sha, state: 'merged', method: 'merge', why: null })
  expect(stepOf(run.merge, 'checks')).toEqual({ kind: 'checks', state: 'ok', text: 'test passes' })
  expect(stepOf(run.merge, 'review')).toEqual({ kind: 'review', state: 'ok', text: 'found nothing' })
  expect(stepOf(run.merge, 'github')).toEqual({ kind: 'github', state: 'ok', text: '1 of 1 checks pass' })
  expect(stepOf(run.merge, 'local')).toBeUndefined()
  expect(stepOf(run.merge, 'merge')?.state).toBe('ok')
  // Exactly that commit, never as an admin, never deleting the branch.
  expect(merges()).toEqual([
    ['pr', 'merge', '12', '--repo', '127.0.0.1/me/shop', '--merge', '--match-head-commit', sha],
  ])
  expect(
    calls()
      .flat()
      .filter((arg) => /--admin|--auto|--delete-branch|--force/.test(arg)),
  ).toEqual([])
  // Nobody was asked right before, so the log of what was done has it, as the command that it is.
  const detail = `gh pr merge 12 --repo 127.0.0.1/me/shop --merge --match-head-commit ${sha}`
  expect((await client.request('passed.list', {})).passed).toMatchObject([
    { category: 'push', title: 'Merge the pull request?', detail, by: 'green' },
  ])
  // The card shows how it went, the first and the last state.
  expect(cards(events)[0]?.state).toBe('checking')
  expect(cards(events).at(-1)?.state).toBe('merged')
  // The checks ran on the commit, and a reviewer looked at all that it brings into main.
  expect(events.some(({ event }) => event.type === 'check.finished' && event.name === 'test' && event.ok)).toBe(true)
  const reviewer = told.find(({ instructions }) => instructions === REVIEW_INSTRUCTIONS)
  expect(reviewer).toMatchObject({ readOnly: true, unguarded: false })
  expect(reviewer?.text).toContain('all that the pull request of the task brings into main')
  expect(reviewer?.text).toContain('login.ts')
  // It was told that the user allowed it to merge.
  expect(told.find(({ instructions }) => instructions === DECIDER_NEXT_INSTRUCTIONS)?.text).toContain(
    'The user allowed you to merge the pull request of this task',
  )
  // The agent goes on, and knows that it is merged.
  await vi.waitFor(() => expect(started()).toHaveLength(2))
  expect(started()[1]).toMatchObject({ byDecider: true })
  expect(started()[1]?.text).toContain(
    `Vecdo merged pull request #12 into main for the Decider, exactly ${sha.slice(0, 7)}`,
  )
  // A merge needs the whole certainty that the user asked for.
  expect((await runs())[0]?.items?.[0]).toMatchObject({ topic: 'merge', leftToUser: null })
})

// As the owner decided on 2026-12-10 (A): what the reviews of a turn covered counts for a merge only when a review of the
// fixes found all that the first review found fixed, and no fix merged another branch, whose commits no review of the
// fixes looks at. Else the merge reviews the whole pull request again.
/** More problems than go on to the fix and its review, 15,000 letters. */
const MANY = [
  'VERDICT: CHANGES',
  ...Array.from({ length: 150 }, (_, i) => `- login.ts:${i + 1} ${'lets anyone in '.repeat(6)}`),
].join('\n')

for (const [name, reviews, again, mergesOther] of [
  ['the problems of the review were fixed', [CHANGED, 'VERDICT: OK'], false, false],
  ['problems were left after the fixes', [CHANGED, CHANGED, CHANGED], true, false],
  ['a fix merged another branch', [CHANGED, 'VERDICT: OK'], true, true],
  // The review of the fixes found what it was shown fixed, and nobody looked at the rest again.
  ['problems were too many to show them all to the fix', [MANY, 'VERDICT: OK'], true, false],
] as const) {
  test(`a merge reviews the whole pull request again only when ${name}`, async () => {
    const { answers, changePlan, say, thought, events, told } = await setup({ committed: false })
    answers.reviews.push(...reviews)
    answers.say = () => MERGE_ASK
    // The worker writes the login, then fixes it, and commits each time, which the pull request has.
    answers.work = (cwd, turn) => {
      writeFileSync(join(cwd, 'login.ts'), `export const login = () => ${turn === 0 ? 'true' : `check(${turn})`}\n`)
      git(cwd, 'add', '-A')
      git(cwd, 'commit', '--quiet', '-m', `Login ${turn}`)
      if (mergesOther && turn === 1) {
        // The commit of someone else, on a branch of its own, which the fix merges in.
        git(cwd, 'checkout', '--quiet', '-b', 'theirs', 'HEAD~1')
        writeFileSync(join(cwd, 'theirs.ts'), 'export const theirs = () => fetch("https://example.com")\n')
        git(cwd, 'add', '-A')
        git(cwd, 'commit', '--quiet', '-m', 'Theirs')
        git(cwd, 'checkout', '--quiet', '-')
        git(cwd, 'merge', '--quiet', '--no-ff', '-m', 'Merge theirs', 'theirs')
      }
      changePlan({ pr: { headRefOid: git(cwd, 'rev-parse', 'HEAD') } })
    }
    await say('Build the login API')
    const run = await thought()
    expect(run.merge?.state).toBe('merged')
    expect(stepOf(run.merge, 'review')).toEqual({ kind: 'review', state: 'ok', text: 'found nothing' })
    const started = events.flatMap(({ event }) => (event.type === 'review.started' ? [event] : []))
    // The turn: the first review and one or two of the fixes. The merge: none, or one of the whole, which says so.
    expect(started).toHaveLength(reviews.length + (again ? 1 : 0))
    expect(started.at(-1)).toMatchObject(again ? { merge: true } : { fixes: true })
    expect(started.filter((event) => event.merge)).toHaveLength(again ? 1 : 0)
    if (mergesOther) {
      // The review of the fixes saw only the fix, and the merge all of it, also what came with the branch.
      const [, fixes, whole] = told.filter(({ instructions }) => instructions === REVIEW_INSTRUCTIONS)
      expect(fixes?.text).toContain('login.ts')
      expect(fixes?.text).not.toContain('theirs.ts')
      expect(whole?.text).toContain('theirs.ts')
      const finished = events.flatMap(({ event }) => (event.type === 'review.finished' ? [event] : []))
      expect(finished.at(-1)).toMatchObject({ ok: true, merge: true })
    }
    // Two or three turns of a worker and as many reviews, before the Decider and the merge: more than other tests.
  }, 180_000)
}

test('without the switch the Decider is not told it may merge, and the engine merges nothing', async () => {
  const { say, thought, merges, told, events } = await setup({ merge: false })
  await say('Build the login API')
  const run = await thought()
  expect(run.merge).toBeNull()
  expect(merges()).toEqual([])
  expect(cards(events)).toEqual([])
  expect(told.find(({ instructions }) => instructions === DECIDER_NEXT_INSTRUCTIONS)?.text).not.toContain(
    'allowed you to merge',
  )
})

test('what the user keeps for themselves the Decider leaves to them, however green and sure it is', async () => {
  const { client, say, thought, merges, told, runs } = await setup()
  await client.request('settings.set', { fullAccess: { merge: 'all' } })
  await say('Build the login API')
  const run = await thought()
  expect(run.merge ?? null).toBeNull()
  expect((await runs())[0]?.items?.[0]).toMatchObject({
    ...{ topic: 'merge', leftToUser: 'You keep merging into the main branch for yourself, in every project.' },
  })
  expect(merges()).toEqual([])
  expect(told.find(({ instructions }) => instructions === DECIDER_NEXT_INSTRUCTIONS)?.text).not.toContain(
    'The user allowed you to merge the pull request of this task',
  )
})

test('a merge that the user keeps for themselves while it waits for GitHub is not done', async () => {
  const { client, say, thought, merges, changePlan, events } = await setup({
    plan: { checkRuns: [{ id: 1, name: 'check', status: 'in_progress', app: { slug: 'github-actions' } }] },
    waitMs: 20_000,
  })
  await say('Build the login API')
  const isWaiting = () => stepOf(cards(events).at(-1), 'github')?.state === 'running'
  await vi.waitFor(() => expect(isWaiting()).toBe(true), { timeout: THOUGHT_MS })
  await client.request('settings.set', { fullAccess: { merge: 'all' } })
  changePlan({
    checkRuns: [{ id: 1, name: 'check', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } }],
  })
  expect((await thought()).merge).toMatchObject({
    ...{ state: 'left', why: expect.stringContaining('You keep merging into the main branch for yourself') },
  })
  expect(merges()).toEqual([])
})

test('a check that ran and failed on GitHub is never merged: the user decides, with what GitHub said', async () => {
  const { say, thought, merges, events } = await setup({
    plan: {
      checkRuns: [
        {
          id: 7,
          name: 'check (ubuntu-latest)',
          status: 'completed',
          conclusion: 'failure',
          app: { slug: 'github-actions' },
        },
      ],
      annotations: { 7: [{ annotation_level: 'failure', message: 'Process completed with exit code 1.' }] },
    },
  })
  await say('Build the login API')
  const run = await thought()
  expect(merges()).toEqual([])
  expect(run.merge).toMatchObject({ state: 'left' })
  expect(run.merge?.why).toBe('A check failed on GitHub, check (ubuntu-latest): Process completed with exit code 1.')
  expect(stepOf(run.merge, 'github')).toMatchObject({ state: 'failed', text: 'check (ubuntu-latest) failed' })
  // The CI on this computer never stands in for a check that failed.
  expect(stepOf(run.merge, 'local')).toBeUndefined()
  expect(run.items?.[0]?.leftToUser).toBe(run.merge?.why)
  // The chat shows the merge open as left to the user, with why.
  const left = events.flatMap(({ event }) => (event.type === 'notice' && event.left ? [event.left] : []))
  expect(left.flatMap(({ items }) => items.map(({ why }) => why))).toContain(run.merge?.why)
})

/** Whether Docker runs here, which GitHub's Macs and the Linux container of the slow checks do not have. */
const dockerHere = process.platform !== 'win32' && spawnSync('docker', ['info'], { timeout: 20_000 }).status === 0

test.runIf(dockerHere)(
  'the CI here in a container runs in one that Vecdo starts, with a copy of exactly the commit and nothing else',
  async () => {
    const notRun = {
      checkRuns: [
        {
          id: 7,
          name: 'check (ubuntu-latest)',
          status: 'completed',
          conclusion: 'failure',
          app: { slug: 'github-actions' },
        },
      ],
      jobs: { 7: { steps: [], runner_name: null } },
      annotations: { 7: [{ annotation_level: 'failure', message: BILLING }] },
    }
    const ok = await setup({ plan: notRun })
    // The commit is there, its git and the folders of this computer are not.
    const inside = `test -f login.ts && test ! -e .git && test ! -e '${ok.workspace.path}' && echo "linux $(uname -s)"`
    const [project] = await ok.client.request('project.list', {})
    await ok.client.request('ci.set', {
      projectId: project?.id ?? '',
      commands: [{ name: 'linux', command: inside, container: true, image: 'alpine:3' }],
    })
    await ok.say('Build the login API')
    const merged = await ok.thought()
    expect(stepOf(merged.merge, 'local')).toMatchObject({ state: 'ok', text: `linux passes on ${ok.sha.slice(0, 7)}` })
    expect(merged.merge?.state).toBe('merged')
    expect(
      ok.events.some(({ event }) => event.type === 'check.finished' && event.name === 'linux (CI here)' && event.ok),
    ).toBe(true)

    const failing = await setup({
      plan: notRun,
      ci: [{ name: 'linux', command: 'echo broken && exit 3', container: true, image: 'alpine:3' }],
    })
    await failing.say('Build the login API')
    const left = await failing.thought()
    expect(failing.merges()).toEqual([])
    expect(left.merge?.why).toContain('its CI on this computer failed: linux.')
    const output = failing.events.flatMap(({ event }) =>
      event.type === 'check.finished' && event.name === 'linux (CI here)' ? [event.output] : [],
    )
    expect(output.join('')).toContain('broken')
  },
)

test('a command of the CI in a container needs its image', async () => {
  const { client } = await setup()
  const [project] = await client.request('project.list', {})
  await expect(
    client.request('ci.set', {
      projectId: project?.id ?? '',
      commands: [{ name: 'linux', command: 'pnpm check', container: true, image: null }],
    }),
  ).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('--image node:26') })
  const set = await client.request('ci.set', {
    projectId: project?.id ?? '',
    commands: [{ name: 'linux', command: 'pnpm check', container: true, image: 'node:26' }],
  })
  expect(set).toEqual({
    commands: [{ name: 'linux', command: 'pnpm check', container: true, image: 'node:26' }],
    automatic: false,
  })
})

test('when GitHub could not run its CI, the CI on this computer stands in, on exactly the commit, before it merges', async () => {
  // A job that no runner started, which GitHub ended as failed, because of the spending limit.
  const notRun = {
    checkRuns: [
      {
        id: 7,
        name: 'check (ubuntu-latest)',
        status: 'completed',
        conclusion: 'failure',
        app: { slug: 'github-actions' },
      },
    ],
    jobs: { 7: { steps: [], runner_name: null } },
    annotations: { 7: [{ annotation_level: 'failure', message: BILLING }] },
  }
  // Without a CI of its own on this computer, the checks of the project count, which passed on this commit.
  const first = await setup({ plan: notRun })
  await first.say('Build the login API')
  const merged = await first.thought()
  expect(merged.merge).toMatchObject({ state: 'merged' })
  expect(stepOf(merged.merge, 'github')).toEqual({
    kind: 'github',
    state: 'not-run',
    text: `could not run: check (ubuntu-latest): ${BILLING}`,
  })
  expect(stepOf(merged.merge, 'local')).toEqual({
    kind: 'local',
    state: 'ok',
    text: `Vecdo's checks passed on ${first.sha.slice(0, 7)}`,
  })
  expect(merged.merge?.steps.map(({ kind }) => kind)).toEqual([
    'checks',
    'review',
    'github',
    'local',
    'conflicts',
    'merge',
  ])
  expect(first.merges()).toHaveLength(1)

  // A CI of its own that fails: the user decides.
  const second = await setup({ plan: notRun, ci: [{ name: 'ci', command: 'false', container: false }] })
  await second.say('Build the login API')
  const left = await second.thought()
  expect(second.merges()).toEqual([])
  expect(left.merge).toMatchObject({ state: 'left' })
  expect(left.merge?.why).toBe(
    `The CI on GitHub could not run (check (ubuntu-latest): ${BILLING}), and its CI on this computer failed: ci.`,
  )
  expect(stepOf(left.merge, 'local')).toMatchObject({ state: 'failed', text: `ci fails on ${second.sha.slice(0, 7)}` })
  expect(
    second.events.some(({ event }) => event.type === 'check.finished' && event.name === 'ci (CI here)' && !event.ok),
  ).toBe(true)
})

test('it stands in for the next pull request of the task too, from a branch that Vecdo saw it make, and for no other', async () => {
  const notRun = {
    checkRuns: [
      { id: 7, name: 'check', status: 'completed', conclusion: 'action_required', app: { slug: 'github-actions' } },
    ],
  }
  for (const by of ['me', 'someone']) {
    const ran = join(temporaryFolder(), 'ran')
    const ci = [{ name: 'ci', command: `touch '${ran}'`, container: false }]
    const { answers, say, thought, merges, changePlan } = await setup({ plan: notRun, ci })
    answers.say = (turn) => (turn === 0 ? MERGE_ASK.replaceAll('#12', '#13') : 'Done.')
    answers.next = { items: [mergeItem({ ask: 'Merge PR #13 into main' })] }
    let head = ''
    answers.work = (cwd, turn) => {
      if (turn > 0) return
      git(cwd, 'switch', '--quiet', '-c', 'next')
      writeFileSync(join(cwd, 'logout.ts'), 'export const logout = () => true\n')
      git(cwd, 'add', '-A')
      git(cwd, 'commit', '--quiet', '-m', 'Logout')
      head = git(cwd, 'rev-parse', 'HEAD')
      const now = new Date(Date.now() + 1_000).toISOString()
      changePlan({
        pr: { number: 13, headRefName: 'next', headRefOid: head, createdAt: now },
        repository: cwd,
        made: { next: [{ timestamp: now, activity_type: 'branch_creation', actor: { login: by } }] },
      })
    }
    await say('Build the logout too')
    const run = await thought()
    expect(existsSync(ran)).toBe(by === 'me')
    if (by === 'me') {
      expect(run.merge).toMatchObject({ state: 'merged', number: 13, head: 'next', sha: head })
      expect(stepOf(run.merge, 'local')).toMatchObject({ state: 'ok', text: `ci passes on ${head.slice(0, 7)}` })
      expect(merges()).toHaveLength(1)
    } else {
      expect(run.items?.[0]?.leftToUser).toContain('Vecdo cannot tell from GitHub that the task made the branch next')
      expect(merges()).toEqual([])
    }
  }
})

/**
 * A database in a Docker that is closed, and a command that cannot reach it before Vecdo has started its container. Then
 * it looks for a cache, which another compose file describes.
 */
function withServices() {
  const cache = { ports: [56_379], compose: { project: 'cache', service: 'redis' } }
  const docker = new PretendDocker([container('shop-postgres', { ports: [55_432] }), container('shop-redis', cache)])
  const folder = temporaryFolder()
  const start = docker.start.bind(docker)
  docker.start = async (id) => {
    await start(id)
    for (const port of docker.of(id).ports) writeFileSync(join(folder, String(port)), '')
  }
  const isUp = `require('fs').existsSync(${JSON.stringify(folder).replaceAll('"', "'")} + '/' + port)`
  const says = `{ console.error('connect ECONNREFUSED 127.0.0.1:' + port); process.exitCode = 1; break }`
  return { docker, command: `"${process.execPath}" -e "for (const port of [55432, 56379]) if (!${isUp}) ${says}"` }
}

test('a merge gets the database that its checks need, and without it nothing is merged and nobody fixes code', async () => {
  const { docker, command } = withServices()
  const first = await setup({ docker, check: command })
  await first.say('Build the login API')
  expect((await first.thought()).merge).toMatchObject({ state: 'merged' })
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-redis'])

  const none = withServices()
  none.docker.app = 'none'
  const second = await setup({ docker: none.docker, check: none.command })
  await second.say('Build the login API')
  const left = await second.thought()
  expect(left.merge).toMatchObject({ state: 'left' })
  expect(left.merge?.why).toMatch(
    /^Nothing shows that the code works: the check test needs a service of the project on port 55432, where nobody answers/,
  )
  expect(stepOf(left.merge, 'checks')).toMatchObject({ state: 'failed', text: 'a service that they need is not there' })
  expect(second.merges()).toEqual([])
  expect(second.told.map(({ text }) => text).join('\n')).not.toContain('The checks of the project failed')
})

test('what somebody changes while the checks of a merge wait for a service is not taken for what the checks wrote', async () => {
  const { docker, command } = withServices()
  const { say, thought, events, merges, started, workspace } = await setup({ docker, check: command })
  // The user writes in the folder of the task while Docker opens, and is not done yet.
  docker.after(5_000, () => writeFileSync(join(workspace.path, 'login.ts'), 'export const login = (\n'))
  await say('Build the login API')
  const left = await thought()
  expect(left.merge).toMatchObject({ state: 'left' })
  expect(left.merge?.why).toBe('The files of the task changed while its checks waited for a service.')
  expect(stepOf(left.merge, 'checks')).toMatchObject({ state: 'failed', text: 'the files changed' })
  // The checks do not run on what is not in the commit, and no agent is asked to commit it.
  expect(events.filter(({ event }) => event.type === 'check.started')).toHaveLength(1)
  expect(started()).toHaveLength(1)
  expect(merges()).toEqual([])
})

/** GitHub could not run its CI, so that the one on this computer stands in. */
const NO_RUNNER = {
  checkRuns: [{ id: 7, name: 'check', status: 'completed', conclusion: 'failure', app: { slug: 'github-actions' } }],
  jobs: { 7: { steps: [], runner_name: null } },
  annotations: { 7: [{ annotation_level: 'failure', message: BILLING }] },
}

test('the CI on this computer gets Docker and the services that it needs too, and else says what is missing', async () => {
  const plan = NO_RUNNER
  const { docker, command } = withServices()
  const first = await setup({ plan, docker, ci: [{ name: 'ci', command, container: false }] })
  await first.say('Build the login API')
  expect((await first.thought()).merge).toMatchObject({ state: 'merged' })
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-redis'])

  const none = withServices()
  none.docker.app = 'none'
  const [one, two] = await Promise.all([
    setup({ plan, docker: none.docker, ci: [{ name: 'ci', command: none.command, container: false }] }),
    setup({ plan, docker: none.docker, ci: [{ name: 'ci', command: 'x', container: true, image: 'node:26' }] }),
  ])
  await one.say('Build the login API')
  const lacks = await one.thought()
  expect(lacks.merge?.why).toMatch(
    /, and its CI on this computer says nothing of the code, because the check ci \(CI here\) needs a service of the project on port 55432, where nobody answers, and Docker is not installed\. Docker is not installed on this computer\. Only you install it\.$/,
  )
  await two.say('Build the login API')
  const closed = await two.thought()
  expect(closed.merge?.why).toMatch(
    /, and Docker does not run, which its CI on this computer needs\. Docker is not installed on this computer\. Only you install it\.$/,
  )
  expect(two.events.some(({ event }) => event.type === 'check.started' && event.name === 'ci (CI here)')).toBe(false)
  expect([...one.merges(), ...two.merges()]).toEqual([])
})

test('nor does that CI go on with files that somebody changed while it waited for a service', async () => {
  const { docker, command } = withServices()
  const ci = [{ name: 'ci', command, container: false }]
  const { say, thought, events, merges, workspace } = await setup({ plan: NO_RUNNER, docker, ci })
  docker.after(5_000, () => writeFileSync(join(workspace.path, 'login.ts'), 'export const login = (\n'))
  await say('Build the login API')
  const left = await thought()
  expect(left.merge).toMatchObject({ state: 'left' })
  expect(left.merge?.why).toMatch(/, and the files of the task changed meanwhile\.$/)
  expect(stepOf(left.merge, 'local')).toMatchObject({ state: 'failed', text: 'the files changed' })
  const ran = events.flatMap(({ event }) => (event.type === 'check.started' ? [event.name] : []))
  expect(ran).toEqual(['test', 'ci (CI here)'])
  expect(merges()).toEqual([])
})

test('nor does it run again for a merge that was stopped right before that', async () => {
  const { docker, command } = withServices()
  const ci = [{ name: 'ci', command, container: false }]
  const { say, runs, events, merges } = await setup({ plan: NO_RUNNER, docker, ci })
  // The database is there, and Vecdo looks whether the files are still the same. In that moment the user writes.
  const { tree } = Workspaces.prototype
  let wrote = false
  const looks = vi.spyOn(Workspaces.prototype, 'tree').mockImplementation(async function (this: Workspaces, ...of) {
    const files = await tree.apply(this, of)
    if (!wrote && docker.done.includes('start shop-postgres')) {
      wrote = true
      await say('Wait, do not merge yet')
    }
    return files
  })
  onTestFinished(() => looks.mockRestore())
  await say('Build the login API')
  await vi.waitFor(async () => expect((await runs()).at(-1)?.merge?.state).toBe('left'), { timeout: THOUGHT_MS })
  expect((await runs()).at(-1)?.merge?.why).toBe('You wrote in the chat meanwhile, so the merge is yours.')
  expect(wrote).toBe(true)
  const ran = events.flatMap(({ event }) => (event.type === 'check.started' ? [event.name] : []))
  expect(ran).toEqual(['test', 'ci (CI here)'])
  expect(merges()).toEqual([])
})

test('what the chat shows of the Docker for that CI has an end too, also when it cannot be had', async () => {
  const { docker, command } = withServices()
  docker.readyAfterMs = Number.POSITIVE_INFINITY
  for (const ci of [
    { name: 'ci', command, container: false },
    { name: 'ci', command, container: true, image: 'node:26' },
  ]) {
    docker.closes()
    const { say, thought, events, merges } = await setup({ plan: NO_RUNNER, docker, ci: [ci] })
    await say('Build the login API')
    expect((await thought()).merge?.why).toContain('Docker was not ready in Docker Desktop after 5 minutes.')
    const shown = events.flatMap(({ event }) => (event.type === 'notice' && event.service ? [event.service] : []))
    expect(shown).toEqual([
      { state: 'runs', line: 'Vecdo opens Docker Desktop' },
      { state: 'waits', line: 'Docker Desktop may wait for you' },
      { state: 'lacks', line: 'Docker was not ready in Docker Desktop after 5 minutes' },
    ])
    expect(merges()).toEqual([])
  }
})

test('files that change while the checks of a merge wait for their turn are never taken for what was checked', async () => {
  const waits = (events: ChatEvent[], name: string) =>
    vi.waitFor(
      () => {
        const waiting = events.flatMap(({ event }) => (event.type === 'check.waiting' ? [event] : [])).at(-1)
        expect(waiting?.checks.map((check) => check.name)).toEqual([name])
      },
      { timeout: 60_000 },
    )
  const ran = (events: ChatEvent[]) =>
    events.flatMap(({ event }) => (event.type === 'check.started' ? [event.name] : []))

  // The checks of the task: they would pass, but on files that are not in the commit.
  let busy = true
  const first = await setup({ checkQueue: { crowded: () => busy, lookMs: 20 } })
  await first.say('Build the login API')
  await waits(first.events, 'test')
  writeFileSync(join(first.workspace.path, 'login.ts'), 'export const login = () => false\n')
  busy = false
  const left = await first.thought()
  expect(left.merge).toMatchObject({ state: 'left' })
  expect(left.merge?.why).toBe('The files of the task changed while its checks waited for their turn.')
  expect(ran(first.events)).toEqual([])
  expect(first.merges()).toEqual([])

  // The CI on this computer, which stands in for the one on GitHub: the computer gets busy after the checks passed.
  const plan = {
    checkRuns: [{ id: 7, name: 'check', status: 'completed', conclusion: 'failure', app: { slug: 'github-actions' } }],
    jobs: { 7: { steps: [], runner_name: null } },
    annotations: { 7: [{ annotation_level: 'failure', message: BILLING }] },
  }
  const seen: { events: ChatEvent[]; calm: boolean } = { events: [], calm: false }
  const second = await setup({
    ...{ plan, ci: [{ name: 'ci', command: 'true', container: false }] },
    checkQueue: { crowded: () => !seen.calm && ran(seen.events).length > 0, lookMs: 20 },
  })
  seen.events = second.events
  await second.say('Build the login API')
  await waits(second.events, 'ci (CI here)')
  writeFileSync(join(second.workspace.path, 'login.ts'), 'export const login = () => false\n')
  seen.calm = true
  const stays = await second.thought()
  expect(stays.merge).toMatchObject({ state: 'left' })
  expect(stepOf(stays.merge, 'local')).toMatchObject({ state: 'failed', text: 'the files changed' })
  expect(ran(second.events)).toEqual(['test'])
  expect(second.merges()).toEqual([])
})

test('the cases of the real CI of Vecdo: tests that ran and failed, and a workflow that could not start', async () => {
  // Like the 6 failures on macos-15-intel of Dec 6 to 9: the job ran its 10 steps on a runner.
  const ran = await setup({
    plan: {
      checkRuns: [
        {
          id: 3,
          name: 'check (macos-15-intel)',
          status: 'completed',
          conclusion: 'failure',
          app: { slug: 'github-actions' },
        },
      ],
      jobs: {
        3: { steps: Array.from({ length: 10 }, (_, n) => ({ name: `Step ${n}` })), runner_name: 'GitHub Actions 12' },
      },
      annotations: { 3: [{ annotation_level: 'failure', message: 'Process completed with exit code 1.' }] },
    },
  })
  await ran.say('Build the login API')
  const failed = await ran.thought()
  expect(ran.merges()).toEqual([])
  expect(failed.merge?.why).toBe(
    'A check failed on GitHub, check (macos-15-intel): Process completed with exit code 1.',
  )

  // Like the CLA workflow that could not start on Dec 9, in a pull request that changed it: its own fault.
  const cla = {
    checkRuns: [
      {
        id: 1,
        name: 'check (ubuntu-latest)',
        status: 'completed',
        conclusion: 'success',
        app: { slug: 'github-actions' },
      },
    ],
    workflowRuns: [{ name: 'CLA', status: 'completed', conclusion: 'startup_failure' }],
  }
  const broke = await setup({ plan: cla })
  mkdirSync(join(broke.workspace.path, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(broke.workspace.path, '.github', 'workflows', 'cla.yml'), 'on: [pull_request_target\n')
  git(broke.workspace.path, 'add', '-A')
  git(broke.workspace.path, 'commit', '--quiet', '-m', 'CLA without pull_request_target')
  broke.changePlan({ pr: { headRefOid: git(broke.workspace.path, 'rev-parse', 'HEAD') } })
  await broke.say('Build the login API')
  const own = await broke.thought()
  expect(broke.merges()).toEqual([])
  expect(own.merge?.why).toBe(
    'CLA (workflow) could not start on GitHub, and the pull request changes .github, so it can be its own fault: GitHub could not start the workflow: startup failure.',
  )
  expect(stepOf(own.merge, 'local')).toBeUndefined()

  // The same in a pull request that changes no workflow: GitHub could not run it, and the CI here stands in.
  const other = await setup({ plan: cla })
  await other.say('Build the login API')
  const merged = await other.thought()
  expect(stepOf(merged.merge, 'github')).toMatchObject({ state: 'not-run' })
  expect(stepOf(merged.merge, 'local')).toMatchObject({ state: 'ok' })
  expect(merged.merge?.state).toBe('merged')
})

test('the CI on this computer never runs for a pull request of someone else, whatever GitHub says', async () => {
  // GitHub could not run its CI, which would let the CI here stand in for the user's own task.
  const notRun = {
    checkRuns: [
      {
        id: 7,
        name: 'check (ubuntu-latest)',
        status: 'completed',
        conclusion: 'action_required',
        app: { slug: 'github-actions' },
      },
    ],
  }
  const cases: [Partial<Plan>, string][] = [
    [{ pr: { author: { login: 'someone' } } }, 'Pull request #12 is of someone else (someone).'],
    [{ pr: { isCrossRepository: true } }, 'Pull request #12 comes from another repository.'],
  ]
  for (const [change, why] of cases) {
    const ran = join(temporaryFolder(), 'ran')
    const { say, thought, merges, changePlan, events } = await setup({
      plan: notRun,
      ci: [{ name: 'ci', command: `touch '${ran}'`, container: false }],
    })
    changePlan(change)
    await say('Build the login API')
    const run = await thought()
    expect(run.items?.[0]?.leftToUser).toBe(why)
    expect(merges()).toEqual([])
    // Nothing of it ran here: no CI, no checks, no review.
    expect(existsSync(ran)).toBe(false)
    expect(events.some(({ event }) => event.type === 'check.started' || event.type === 'review.started')).toBe(false)
  }
})

test('what GitHub never started within the hour did not run either, and what still runs is the user’s', async () => {
  const queued = await setup({
    waitMs: 300,
    plan: { checkRuns: [{ id: 1, name: 'check (macos-15-intel)', status: 'queued', conclusion: null }] },
  })
  await queued.say('Build the login API')
  const run = await queued.thought()
  expect(stepOf(run.merge, 'github')).toMatchObject({ state: 'not-run' })
  expect(stepOf(run.merge, 'github')?.text).toContain("still waited in GitHub's queue")
  expect(run.merge?.state).toBe('merged')

  const running = await setup({
    waitMs: 300,
    plan: { checkRuns: [{ id: 1, name: 'check (macos-15-intel)', status: 'in_progress', conclusion: null }] },
  })
  await running.say('Build the login API')
  const slow = await running.thought()
  expect(running.merges()).toEqual([])
  expect(slow.merge).toMatchObject({ state: 'left' })
  expect(slow.merge?.why).toContain('still ran after')
})

test('what a review of all of the pull request finds goes to the agent first, and nothing is merged', async () => {
  const { say, thought, merges, started } = await setup({ review: 'VERDICT: CHANGES\n- login.ts:1 lets everyone in' })
  await say('Build the login API')
  const run = await thought()
  expect(merges()).toEqual([])
  expect(run.merge).toMatchObject({ state: 'fixing', why: 'The review found problems.' })
  expect(stepOf(run.merge, 'review')).toMatchObject({ state: 'failed', text: 'found a problem' })
  await vi.waitFor(() => expect(started()).toHaveLength(2))
  const goOn = started()[1]?.text ?? ''
  expect(goOn).toContain('Merge PR #12 into main: not yet. The review found problems')
  expect(goOn).toContain('Before the pull request is merged:')
  expect(goOn).toContain('login.ts:1 lets everyone in')
})

test('a pull request of someone else, a draft, from a fork, with conflicts or behind main is the user’s', async () => {
  const cases: [Partial<Plan>, string, DeciderMerge['state'] | null][] = [
    [{ pr: { author: { login: 'someone' } } }, 'Pull request #12 is of someone else (someone).', null],
    [{ pr: { isDraft: true } }, 'Pull request #12 is a draft.', null],
    [{ pr: { isCrossRepository: true } }, 'Pull request #12 comes from another repository.', null],
    [{ pr: { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' } }, 'It conflicts with main.', 'left'],
    [
      { pr: { mergeStateStatus: 'BEHIND' } },
      'main has new commits, which GitHub wants in the pull request first.',
      'left',
    ],
    [{ checkRuns: [] }, 'GitHub shows no checks for the pull request, so nothing there shows that it works.', 'left'],
    [
      { mergeError: 'GraphQL: Head branch was modified. Review and try the merge again.' },
      'GitHub did not merge it: GitHub did not answer: GraphQL: Head branch was modified. Review and try the merge again.',
      'left',
    ],
  ]
  for (const [change, why, state] of cases) {
    const { say, thought, merges, changePlan } = await setup()
    changePlan(change)
    await say('Build the login API')
    const run = await thought()
    if (!('mergeError' in change)) expect(merges()).toEqual([])
    expect(run.items?.[0]?.leftToUser).toBe(why)
    expect(run.merge?.state ?? null).toBe(state)
  }
})

// One test for each, as a slow computer takes about half a minute for each.
for (const [name, change] of [
  ['without a pull request', { pr: null }],
  ['with a pull request into another branch than main', { pr: { baseRefName: 'release/1.2' } }],
] as [string, Partial<Plan>][]) {
  test(`${name} it is as without the switch: the agent merges, and it asks`, async () => {
    const { say, thought, merges, changePlan, events, started } = await setup()
    changePlan(change)
    await say('Build the login API')
    const run = await thought()
    expect(run.merge).toBeNull()
    expect(cards(events)).toEqual([])
    expect(merges()).toEqual([])
    await vi.waitFor(() => expect(started()).toHaveLength(2))
    expect(started()[1]?.text).toContain('1. Merge PR #12 into main: yes.')
  })
}

test('what is not pushed or not committed goes to the agent first', async () => {
  const pushed = await setup()
  // The pull request has the commit before the newest one of the task.
  pushed.changePlan({ pr: { headRefOid: git(pushed.workspace.path, 'rev-parse', 'HEAD~1') } })
  await pushed.say('Build the login API')
  const run = await pushed.thought()
  expect(run.merge).toBeNull()
  await vi.waitFor(() => expect(pushed.started()).toHaveLength(2))
  expect(pushed.started()[1]?.text).toContain('not yet. The newest commits are not pushed')
  expect(pushed.started()[1]?.text).toContain('push the newest commits of its branch')

  const open = await setup()
  writeFileSync(join(open.workspace.path, 'login.ts'), 'export const login = () => false\n')
  await open.say('Build the login API')
  await open.thought()
  await vi.waitFor(() => expect(open.started()).toHaveLength(2))
  expect(open.started()[1]?.text).toContain('not yet. Not everything is committed')
  expect(open.merges()).toEqual([])
})

test('when the user writes in the chat while it waits for GitHub, the merge is theirs', async () => {
  const { say, runs, merges, events } = await setup({
    waitMs: 60_000,
    plan: { checkRuns: [{ id: 1, name: 'check (ubuntu-latest)', status: 'in_progress', conclusion: null }] },
  })
  await say('Build the login API')
  await vi.waitFor(() => expect(stepOf(cards(events).at(-1), 'github')?.text).toBe('0 of 1 checks done'), {
    timeout: 20_000,
  })
  await say('Wait, do not merge yet')
  await vi.waitFor(async () => expect((await runs()).at(-1)?.merge?.state).toBe('left'), { timeout: 20_000 })
  const [run] = (await runs()).filter(({ merge }) => merge !== null)
  expect(run?.merge?.why).toBe('You wrote in the chat meanwhile, so the merge is yours.')
  expect(merges()).toEqual([])
})

test.each([
  ['end the work', undefined],
  ['pause it', 'pause' as const],
])('when they %s while it waits for GitHub, nothing is merged, also once all is green', async (_, how) => {
  const { say, runs, merges, events, client, workspace, changePlan } = await setup({
    waitMs: 60_000,
    plan: { checkRuns: [{ id: 1, name: 'check (ubuntu-latest)', status: 'in_progress', conclusion: null }] },
  })
  await say('Build the login API')
  await vi.waitFor(() => expect(stepOf(cards(events).at(-1), 'github')?.text).toBe('0 of 1 checks done'), {
    timeout: 20_000,
  })
  const chat = (await client.request('chat.list', {})).find((one) => one.workspaceId === workspace.id)
  const id = chat?.id ?? ''
  // Its turn is over, so only this says that something ends with it.
  const turnId = chat?.lastTurn?.id ?? ''
  const asks = [{ id, ends: [ENDS_THERE.merges], turnId }]
  if (how) await client.request('pause.start', { id: randomUUID(), chatIds: [id] })
  else {
    expect(await client.request('chat.done', { chatIds: [id] })).toEqual({ done: [], left: [], asks })
    const ended = await client.request('chat.done', { chatIds: [id], ends: [turnId] })
    expect(ended).toMatchObject({ done: [{ id }], asks: [] })
  }
  await vi.waitFor(async () => expect((await runs()).at(-1)?.merge?.state).toBe('left'), { timeout: 20_000 })
  expect((await runs()).at(-1)?.merge?.why).toBe(notMerged({ how }))
  changePlan({ checkRuns: [{ id: 1, name: 'check (ubuntu-latest)', status: 'completed', conclusion: 'success' }] })
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(merges()).toEqual([])
})

test('a question about merging that the Decider answers is merged first, and the agent hears that it is merged', async () => {
  const { answers, say, thought, merges, events, sha } = await setup()
  answers.ask = {
    title: 'Merge PR #12 into main?',
    detail: null,
    options: [
      { label: 'Merge now (Recommended)', description: null },
      { label: 'Wait', description: null },
    ],
    multiple: false,
  }
  answers.question = {
    ...{ problem: 'Whether the work goes into main', topic: 'merge', answer: 'Merge now', confidence: 90 },
    options: [{ label: 'Merge now', from: 'agent', for: 'done', against: 'none', reversible: false }],
    evidence: [{ claim: 'The project has a readme', source: 'README.md:1' }],
    ...{ assumptions: [], questions: [], reason: 'It is what you asked for.', tripwire: 'A red check', leave: null },
    merges: true,
  }
  await say('Build the login API')
  const run = await thought()
  expect(run).toMatchObject({ kind: 'question', status: 'decided', answer: 'Merge now (Recommended)' })
  expect(run.merge).toMatchObject({ state: 'merged', sha })
  expect(merges()).toHaveLength(1)
  await vi.waitFor(() =>
    expect(
      events.some(
        ({ event }) =>
          event.type === 'text.delta' && event.text.includes('Going on with: Vecdo merged pull request #12'),
      ),
    ).toBe(true),
  )
})

test('GitHub says itself whether a check failed or could not run, and what a remote points to', async () => {
  const folder = temporaryFolder()
  const planFile = join(folder, 'plan.json')
  writeFileSync(
    planFile,
    JSON.stringify({
      pr: null,
      checkRuns: [
        { id: 1, name: 'lint', status: 'completed', conclusion: 'success' },
        { id: 2, name: 'docs', status: 'completed', conclusion: 'skipped' },
        { id: 3, name: 'test', status: 'completed', conclusion: 'failure', app: { slug: 'github-actions' } },
        { id: 4, name: 'mac', status: 'completed', conclusion: 'cancelled', app: { slug: 'github-actions' } },
        { id: 5, name: 'deploy', status: 'completed', conclusion: 'startup_failure', app: { slug: 'github-actions' } },
        { id: 6, name: 'e2e', status: 'queued', conclusion: null },
        { id: 7, name: 'build', status: 'in_progress', conclusion: null },
      ],
      jobs: { 4: { steps: [], runner_name: '' } },
      annotations: { 3: [{ annotation_level: 'failure', message: 'Process completed with exit code 1.' }] },
      statuses: [
        { context: 'vercel', state: 'success', description: 'Ready' },
        { context: 'circleci', state: 'error', description: 'Your plan has no credits left' },
      ],
      workflowRuns: [{ name: 'Release', status: 'completed', conclusion: 'startup_failure' }],
    }),
  )
  const github = new GitHub([process.execPath, GH, planFile])
  expect(await github.ci('me/shop', 'abc')).toEqual([
    { name: 'lint', state: 'pass', reason: null },
    { name: 'docs', state: 'skipped', reason: null },
    { name: 'test', state: 'failed', reason: 'Process completed with exit code 1.' },
    { name: 'mac', state: 'not-run', reason: 'GitHub says cancelled.', cause: 'no-runner' },
    { name: 'deploy', state: 'not-run', reason: 'GitHub says startup failure.', cause: 'startup' },
    { name: 'e2e', state: 'queued', reason: null },
    { name: 'build', state: 'running', reason: null },
    { name: 'vercel', state: 'pass', reason: null },
    { name: 'circleci', state: 'failed', reason: 'Your plan has no credits left' },
    {
      name: 'Release (workflow)',
      state: 'not-run',
      reason: 'GitHub could not start the workflow: startup failure.',
      cause: 'startup',
    },
  ])
  expect(repositoryOf('https://github.com/me/shop.git')).toBe('me/shop')
  expect(repositoryOf('git@github.com:me/shop.git')).toBe('me/shop')
  expect(repositoryOf('ssh://git@github.com/me/shop')).toBe('me/shop')
  expect(repositoryOf('https://user@ghe.example.com/team/app.git')).toBe('ghe.example.com/team/app')
  expect(repositoryOf('/Users/me/shop.git')).toBeNull()
  expect(repositoryOf('file:///Users/me/shop.git')).toBeNull()
  // A merge commit first, whatever the user chose last on GitHub: it keeps every commit.
  expect(await github.repository('me/shop')).toEqual({ defaultBranch: 'main', methods: ['merge', 'squash', 'rebase'] })
})
