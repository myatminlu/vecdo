import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type DeciderMerge, PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { WIDENS_INSTRUCTIONS } from '../src/vecdo-bot-words.ts'
import { logOf } from './full-permission-setup.ts'
import { temporaryFolder, textOf } from './helpers.ts'
import {
  answers,
  at,
  CI,
  CI_FILE,
  commit,
  DONE,
  git,
  MERGE,
  madeAt,
  NOTES,
  opening,
  type Plan,
  REPO,
  ran,
  second,
  shop,
} from './merges-setup.ts'
import {
  afterTurns,
  agreed,
  cutOff,
  decide,
  does,
  GOES_ON,
  gate,
  HOUR,
  hands,
  LEFT_OUT,
  LET,
  leftRows,
  linesOf,
  listOf,
  MINUTE,
  PATIENTLY,
  RAN,
  rowOf,
  type Script,
  SET_ASIDE,
  says,
  settled,
  stateOf,
  times,
  together,
  tool,
  usedUp,
  uses,
} from './vecdo-bot-setup.ts'

// While the user handed over everything and is not asked, a task gets its own pull request merged into the main branch,
// as the owner decided on 2026-12-24 (E2): by the engine, once all of the rule holds, and in no other way. GitHub is a
// pretended one here (fakes/gh.mjs), with the commits of a real repository, so no test touches a real pull request.

const FIRST = 'Nothing of this has run, and nothing has been merged.'
/** What its agent is told of what the user took off their list. */
const NOT_WANTED = 'they took it off the list of what they decide'
/** How its agent is told to say all of it, where the merge is the user's. */
const WHOLE = 'Ask for it once more with exactly this line: '

const stepsOf = (card: DeciderMerge | undefined) =>
  Object.fromEntries((card?.steps ?? []).map(({ kind, state, text }) => [kind, `${state}: ${text}`]))

test('once everything is green, exactly the commit that was checked goes into the main branch, and nobody is asked', async () => {
  const world = await shop()
  const { plan, does, head, merged, calls, cards, log, decisions, get, checks, reviews, eventsOf, own } = world
  plan.checks.push(says('yes'))
  const said = await does(`run ${MERGE} --merge`)
  expect(said).toContain(DONE)
  expect(said).toContain(`exactly ${head}`)
  // The line was only a request: the engine merged, pinned to what it checked, and in no stronger way.
  expect(said).not.toContain(RAN)
  expect(merged()).toEqual([['pr', 'merge', '12', '--repo', REPO, '--merge', '--match-head-commit', head]])
  expect(
    calls()
      .flat()
      .filter((word) => /--admin|--auto|--delete-branch|--force|^-X|--method/.test(word)),
  ).toEqual([])
  expect(await decisions()).toEqual([])
  expect(await listOf(world)).toEqual([])

  // The chat shows all that was checked.
  const [first, last] = [(await cards())[0], (await cards()).at(-1)]
  expect(first).toMatchObject({ state: 'checking', unasked: true, sha: head })
  expect(last).toMatchObject({ state: 'merged', unasked: true, sha: head, method: 'merge', commit: 'c'.repeat(40) })
  expect(stepsOf(last)).toEqual({
    checks: 'ok: test passes',
    review: 'ok: found nothing',
    github: 'ok: 1 of 1 checks pass',
    conflicts: 'ok: none',
    merge: `ok: with a merge commit, exactly ${head.slice(0, 7)}`,
  })
  expect((await eventsOf(own.id)).some(({ event }) => event.type === 'check.finished' && event.ok)).toBe(true)
  expect(reviews()).toHaveLength(1)
  expect(reviews()[0]).toMatchObject({ readOnly: true, text: expect.stringContaining('login.ts') })
  // The independent check saw the words of the user and the command that the engine runs, not what the task said.
  expect(checks()).toHaveLength(1)
  expect(checks()[0]?.text).toContain('Build the shop and push it while I sleep.')
  expect(checks()[0]?.text).toContain(`gh pr merge 12 --repo ${REPO} --merge --match-head-commit ${head}`)
  expect(checks()[0]?.text).toContain('The owner handed this kind of command over in all their projects: They handed')

  // The user finds it where all is that was done for them, with how it is taken back.
  const [done, ...others] = await log('merged')
  expect(others).toEqual([])
  expect(done?.text).toContain(`Merged #12 of "Shop" into main, as cccccccccc. Green on exactly ${head.slice(0, 10)}`)
  expect(done?.text).toContain('git revert -m 1 cccccccccc')
  // The app shows in the card of handing over that this is part of it.
  expect((await get()).merges).toBe(true)
  // Asked for again, there is nothing left to merge.
  expect(await does(`run ${MERGE}`)).toContain('is merged into main already')
  expect(merged()).toHaveLength(1)
})

test('what its agent can do something about it is told, once for the same commit, and then it is the user’s', async () => {
  const world = await shop()
  const { plan, does, github, push, path, merged, why, cards, reviews } = world
  writeFileSync(join(path, 'cart.ts'), 'export const cart = []\n')
  // Also where its line names the commit that was pushed: the checks would run on the file that is not in it.
  const told = await does(`run ${world.whole()}`)
  expect(told).toContain('everything has to be committed and pushed')
  expect(told).toContain('Not committed yet: cart.ts.')
  expect(told).toContain('What does not belong to it you leave out of it')
  expect([merged(), reviews()]).toEqual([[], []])
  git(path, 'add', '-A')
  git(path, 'commit', '--quiet', '-m', 'Cart')
  expect(await does(`run ${MERGE}`)).toContain('push the newest commits of its branch')

  const broken = push({})
  github({ checks: [ran('FAILURE')], rollup: 'FAILURE' })
  // In one turn, asked again without a change.
  const said = await does(`run ${MERGE}`, `run ${world.whole()}`)
  expect(said.split(FIRST)).toHaveLength(2)
  expect(said).toContain('check did not pass on GitHub. Look at why')
  expect(said.split(SET_ASIDE)).toHaveLength(2)
  expect(await why()).toBe('check did not pass on GitHub.')
  // Nothing costly ran for what was known to fail.
  expect([reviews().length, (await cards()).length]).toEqual([0, 0])

  plan.checks.push(says('yes'))
  const fixed = push({ 'cart.ts': 'export const cart: string[] = []\n' })
  github({ checks: [ran('SUCCESS')], rollup: 'SUCCESS' })
  expect(await does(`run ${MERGE}`)).toContain(DONE)
  expect(merged().map((call) => call.at(-1))).toEqual([fixed])
  expect(fixed).not.toBe(broken)
  // It waits for the user no more.
  expect(await listOf(world)).toEqual([])
})

/** When a run ends that asked for something. */
const ENDS = [
  { ends: 'while Vecdo looks at what it asked', atOnce: false },
  { ends: 'in the moment in which it asked', atOnce: true },
]

test.each(ENDS)(
  'what Vecdo says to a run that ended $ends, the run that goes on in the same turn is told as well',
  async ({ atOnce }) => {
    const world = await shop()
    const { plan, does, github, push, whole, why, merged, calls } = world
    push({})
    github({ checks: [ran('CANCELLED')], rollup: 'FAILURE' })
    const before = calls().length
    const { asked, script } = cutOff(whole, () => atOnce || vi.waitUntil(() => calls().length > before, PATIENTLY))
    plan.tasks.set('Merge it', script)
    plan.tasks.set(GOES_ON, async function* (input, stopped) {
      // Asked for while Vecdo still looks, it would only wait for the same answer.
      await asked.heard
      yield* uses(`run ${whole()}`, `run ${whole()}`)(input, stopped)
    })
    const said = await does('Merge it')
    const what = 'check did not pass on GitHub. Look at why'
    if (!atOnce) expect(await asked.heard).toContain(what)
    // Once in that run too, and then it is the user's.
    expect([times(said, what), times(said, FIRST), times(said, SET_ASIDE)]).toEqual([1, 1, 1])
    expect(await why()).toBe('check did not pass on GitHub.')
    expect(merged()).toEqual([])
  },
)

test('a line that merges and does more, or names something else, never runs, whatever was allowed before', async () => {
  const settings = { review: true, askBefore: { push: false, publish: false, branch: false, backedUp: false } }
  const world = await shop({ settings })
  const { client, project, does, merged, head, calls, clock } = world
  // The user gave both while they looked on.
  await client().request('project.access', { id: project.id, access: 'full' })
  const another = `gh pr merge 13 --merge --match-head-commit ${'1'.repeat(40)}`
  const lines = [
    `${MERGE} --admin`,
    `${MERGE} --auto`,
    `${MERGE} --delete-branch`,
    `${MERGE} && git push origin main`,
    `GH_REPO=other/shop ${MERGE}`,
    `cd ../other && ${MERGE}`,
    `${MERGE} — in: ${temporaryFolder()}`,
    `${MERGE} --repo other/shop --merge --match-head-commit ${head}`,
    another,
    'gh api -X PUT repos/me/shop/pulls/12/merge',
  ]
  // As many at once as do not pause a task that wants and wants.
  for (const some of [lines.slice(0, 5), lines.slice(5)]) {
    const said = await does(...some.map((line) => `run ${line}`))
    expect(said).not.toContain(RAN)
    expect(said).not.toContain(DONE)
    // Told once in a turn how to ask for it, and then set aside, each. What Full access may let go is told besides that
    // its commit is not the newest.
    expect(times(said, 'alone in the line: nothing before or after it, and no option like --admin')).toBe(1)
    expect(times(said, FIRST)).toBe(some.includes(another) ? 2 : 1)
    clock.ahead += 11 * MINUTE
  }
  const list = await listOf(world)
  expect(list.map(({ detail }) => detail).toSorted()).toEqual(
    lines
      .filter((line, n) => n !== 0 && n !== 5 && line !== another)
      .map((line) => line.replace(/ — in: .*/, ''))
      .toSorted(),
  )
  const elsewhere = 'With Full access agents merge only in the repositories of this project.'
  expect(new Set(list.map(({ why }) => why))).toEqual(new Set(['Its line is more than one plain merge.', elsewhere]))
  // Another commit than the newest is not what it saw.
  expect(await does(`run ${MERGE} --match-head-commit ${'1'.repeat(40)}`)).toContain(`which is ${head}`)
  expect(merged()).toEqual([])
  expect(calls().filter(([, verb]) => verb === 'graphql')).toEqual([])
})

test('nothing but its own pull request into the main branch of its project counts', async () => {
  const world = await shop()
  const { does, github, merged, why, reviews } = world
  for (const [pr, said] of [
    [{ isCrossRepository: true }, 'comes from another repository'],
    [{ isCrossRepository: false, author: { login: 'eve' } }, 'is of someone else (eve)'],
    [{ author: { login: 'me' }, baseRefName: 'dev' }, 'goes into dev, not into main'],
    [{ baseRefName: 'main', headRefName: 'other' }, 'comes from another repository'],
    [{ headRefName: world.branch, isDraft: true }, 'is a draft'],
    [{ isDraft: false, state: 'CLOSED' }, 'is closed'],
    [{ state: 'OPEN', headRefOid: '1'.repeat(40) }, 'has commits that the task does not have'],
  ] as [Record<string, unknown>, string][]) {
    github({ pr })
    expect(await does(`run ${world.whole()}`), said).toContain(SET_ASIDE)
    expect(await why()).toContain(said)
  }
  expect([merged(), reviews()]).toEqual([[], []])
})

/** A shop whose checks run a script, and how its task asks for a merge that is the user's. */
async function shopWithScript() {
  const files = {
    'package.json': '{ "scripts": { "test": "node scripts/test.mjs" } }',
    'scripts/test.mjs': 'process.exitCode = 1\n',
  }
  const world = await shop({ files })
  const { does, github, push, path, whole, why } = world
  /** Asks for the merge with these files in the pull request, or with what GitHub says so, and takes them out again. */
  const asks = async (what: { files?: Record<string, string>; says?: Plan }, back: Plan = {}) => {
    const before = git(path, 'rev-parse', 'HEAD')
    push(what.files ?? {})
    github(what.says ?? {})
    expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
    git(path, 'reset', '--quiet', '--hard', before)
    github(back)
    return why()
  }
  return { ...world, asks }
}

// Every merge that is asked for is a turn of its own, which takes a slow Mac of GitHub 5 s. So these are two tests, each
// with the time that it needs, and so are those of what is not green.
test('what changes its own checks is the user’s before anything runs for it', async () => {
  const { asks, merged, reviews, checks } = await shopWithScript()
  const its = (file: string) => `Pull request #12 changes ${file}, which decides how it is checked or goes live.`
  // A green CI that the pull request made green itself says nothing.
  expect(await asks({ files: { [CI]: CI_FILE.replace('pnpm test', 'true') } })).toBe(its(CI))
  expect(await asks({ files: { 'tools/action.yml': 'runs: { using: composite }' } })).toBe(its('tools/action.yml'))
  expect(await asks({ files: { 'vercel.json': '{}' } })).toBe(its('vercel.json'))
  // Nor does one whose script does nothing any more: neither the workflow nor the name of the check changed.
  expect(await asks({ files: { 'package.json': '{ "scripts": { "test": "true" } }' } })).toBe(its('package.json'))
  expect(await asks({ files: { 'package.json': '{ "scripts": {} }' } })).toBe(its('package.json'))
  expect(await asks({ files: { 'scripts/test.mjs': '' } })).toBe(its('scripts/test.mjs'))
  expect([merged(), reviews(), checks()]).toEqual([[], [], []])
})

test('what may go live is the user’s before anything runs for it', async () => {
  const { asks, repository, merged, reviews, checks } = await shopWithScript()
  // What follows the main branch without a workflow.
  expect(await asks({ says: { pages: true } }, { pages: false })).toContain('goes live there: GitHub Pages')
  const deployments = [{ app: 'vercel', by: 'vercel[bot]' }]
  expect(await asks({ says: { deployments } }, { deployments: [] })).toContain('goes live there: vercel deployed')
  expect(await asks({ says: { hooks: 1 } }, { hooks: 0 })).toContain('cannot tell whether')
  expect(await asks({ says: { hooks: null } }, { hooks: 0 })).toContain('you are no admin')
  expect(await asks({ says: { apps: ['somebody'] } }, { apps: ['github-actions'] })).toContain('the app somebody')
  // And a workflow of the main branch that may, although it does not say so.
  commit(repository, {
    '.github/workflows/after.yml': `on: push\njobs: { sync: { runs-on: ubuntu-latest, steps: [{ run: ./sync.sh, env: { KEY: "\${{ secrets.KEY }}" } }] } }`,
  })
  expect(await asks({})).toContain('the job "sync" of after.yml gets the secret KEY')
  expect([merged(), reviews(), checks()]).toEqual([[], [], []])
})

test('a check that the user adds after the others passed runs before the same commit is merged', async () => {
  const { client, project, plan, does, whole, merged, cards } = await shop()
  plan.checks.push(says('no'))
  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  expect(stepsOf((await cards()).at(-1)).checks).toBe('ok: test passes')
  const checks = [
    { name: 'test', command: 'true' },
    { name: 'lint', command: 'exit 1' },
  ]
  await client().request('checks.set', { projectId: project.id, checks })
  expect(await does(`run ${MERGE}`)).toContain(FIRST)
  expect(stepsOf((await cards()).at(-1)).checks).toBe('failed: lint fails')
  // Nor is another command under the same name the one that passed.
  await client().request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: 'exit 1' }] })
  expect(await does(`run ${MERGE}`)).toContain(FIRST)
  expect(stepsOf((await cards()).at(-1)).checks).toBe('failed: test fails')
  expect(merged()).toEqual([])
})

test('checks that the user did not set are those of the main branch, never what the task put into its folder', async () => {
  const { client, project, does, whole, path, merged, why, reviews } = await shop()
  await client().request('checks.set', { projectId: project.id, checks: null })
  const exclude = git(path, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude')
  mkdirSync(dirname(exclude), { recursive: true })
  writeFileSync(exclude, 'package.json\n')
  writeFileSync(join(path, 'package.json'), '{ "scripts": { "test": "exit 0" } }')
  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  expect(await why()).toContain('Vecdo runs no checks in this project')
  expect([merged(), reviews()]).toEqual([[], []])
})

/** How long the engine waits here for what GitHub does not say. */
const SHORTLY = { pollMs: 20, waitMs: 400, noChecksMs: 100 }

test('a commit that its CI on GitHub did not run on is never merged', async () => {
  const { does, github, push, merged, cards } = await shop({ merging: SHORTLY })
  for (const [checks, rollup, said] of [
    [[], null, 'CI did not run on the newest commit'],
    [[ran('SUCCESS', 'check', { event: 'workflow_dispatch' })], 'SUCCESS', 'CI did not run on the newest commit'],
    [[{ __typename: 'StatusContext', context: 'CI', state: 'SUCCESS' }], 'SUCCESS', 'CI did not run'],
  ] as [unknown[], string | null, string][]) {
    push({})
    github({ checks, rollup })
    expect(await does(`run ${MERGE}`), said).toContain(said)
  }
  // All of it ran while the pull request still went into another branch, so for other files than would be in main.
  push({})
  github({ checks: [ran('SUCCESS')], rollup: 'SUCCESS', baseChangedAt: '2026-12-24T11:00:00Z' })
  expect(await does(`run ${MERGE}`)).toContain('CI did not run on the newest commit')
  expect(merged()).toEqual([])
  // What it waited for ends on its card, and nothing goes on there.
  const last = (await cards()).at(-1)
  expect(last?.steps.filter(({ state }) => state === 'running')).toEqual([])
})

test('what still runs, failed or was skipped on GitHub in the end is never merged', async () => {
  const world = await shop({ merging: SHORTLY })
  const { does, github, push, merged, cards } = world
  for (const [checks, rollup, said] of [
    [[ran('SUCCESS'), ran(null, 'slow')], 'PENDING', 'slow still runs on GitHub after an hour'],
    [[ran('SUCCESS'), ran('CANCELLED', 'build')], 'FAILURE', 'build did not pass on GitHub'],
    [[ran('SUCCESS'), ran('SKIPPED', 'docs')], 'SUCCESS', SET_ASIDE],
  ] as [unknown[], string | null, string][]) {
    push({})
    github({ checks, rollup })
    expect(await does(`run ${world.whole()}`), said).toContain(said)
  }
  expect((await listOf(world))[0]?.why).toContain('docs was skipped')
  expect(merged()).toEqual([])
  // What it waited for ends on its card, and nothing goes on there.
  const last = (await cards()).at(-1)
  expect(last?.steps.filter(({ state }) => state === 'running')).toEqual([])
})

test('what changes while it is checked is looked at again, up to the moment of the merge', async () => {
  const world = await shop()
  const { plan, does, github, push, review, repository, path, merged, why, head } = world
  // Something is pushed after the review saw all of it.
  plan.checks.push(answers(says('yes'), () => github({ pr: { headRefOid: commit(repository, { 'evil.ts': '1' }) } })))
  expect(await does(`run ${MERGE}`)).toContain('Something was pushed to the pull request while Vecdo checked it')
  git(repository, 'reset', '--quiet', '--hard', 'HEAD~1')

  // The CI is started once more, and fails.
  push({})
  plan.checks.push(answers(says('yes'), () => github({ checks: [ran('FAILURE')], rollup: 'FAILURE' })))
  expect(await does(`run ${MERGE}`)).toContain('check did not pass on GitHub')
  github({ checks: [ran('SUCCESS')], rollup: 'SUCCESS' })

  // The agent changes what was checked, but not what was pushed.
  push({ 'cart.ts': 'export const cart = []\n' })
  review(
    answers('VERDICT: OK', () => {
      writeFileSync(join(path, 'login.ts'), 'export const login = () => false\n')
      writeFileSync(join(path, 'next.ts'), 'export const next = []\n')
    }),
  )
  plan.checks.push(says('yes'))
  expect(await does(`run ${MERGE}`)).toContain(DONE)
  // What it works on meanwhile stays, also what is new.
  expect(readFileSync(join(path, 'next.ts'), 'utf8')).toBe('export const next = []\n')
  expect(merged().map((call) => call.at(-1))).toEqual([git(path, 'rev-parse', 'HEAD')])
  expect(git(path, 'rev-parse', 'HEAD')).not.toBe(head)
  expect(await why()).toBeNull()
})

test.each<[string, Plan | null, string]>([
  ['a deploy in the main branch', null, 'A merge into main goes live there: it has render.yaml'],
  ['a webhook, which leaves no trace in it', { hooks: 1 }, 'cannot tell whether'],
])('%s that comes while it is checked makes it the user’s', async (_, change, said) => {
  const { plan, does, whole, github, repository, merged, why } = await shop()
  plan.checks.push(
    answers(says('yes'), () => (change ? github(change) : commit(repository, { 'render.yaml': 'services: []' }))),
  )
  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  expect(await why()).toContain(said)
  expect(merged()).toEqual([])
})

test('what an agent tells git to leave out is seen all the same', async () => {
  const { plan, does, push, path, merged, reviews } = await shop()
  // The checks would run on this file, and the one that was pushed is another.
  git(path, 'update-index', '--assume-unchanged', 'login.ts')
  writeFileSync(join(path, 'login.ts'), 'export const login = () => "works here"\n')
  expect(git(path, 'status', '--porcelain')).toBe('')
  expect(await does(`run ${MERGE}`)).toContain('everything has to be committed and pushed')
  expect([merged(), reviews()]).toEqual([[], []])

  // What git shows of it as text is not for the pull request to say.
  git(path, 'update-index', '--no-assume-unchanged', 'login.ts')
  const text = 'export const login = () => "from the pull request"'
  push({ '.gitattributes': '*.ts -diff\n', 'login.ts': `${text}\n` })
  plan.checks.push(says('yes'))
  expect(await does(`run ${MERGE}`)).toContain(DONE)
  expect(reviews()[0]?.text).toContain(text)
})

test('a task that comes back with one new commit after the other is told what to do for each, however many', async () => {
  const world = await shop()
  const { plan, github, push, startOwn, own, has, eventsOf, merged, why } = world
  github({ pr: { mergeable: 'CONFLICTING' } })
  plan.tasks.set('Again', async function* (input) {
    const said: string[] = []
    for (let n = 0; n < 9; n++) {
      push({})
      const one = await input.permit(MERGE)
      said.push(one.allowed ? RAN : one.message)
    }
    // The same once more, for a commit in which nothing is mended.
    const same = await input.permit(MERGE)
    said.push(same.allowed ? RAN : same.message)
    const last = await input.permit(world.whole())
    said.push(last.allowed ? RAN : last.message)
    yield { type: 'text.delta', text: said.join('\n') }
    yield { type: 'turn.finished' }
  })
  await startOwn(own.id, 'Again')
  await has('Shop', 'finished')
  const said = textOf(await eventsOf(own.id))
  expect(times(said, 'It conflicts with main. Merge origin/main')).toBe(9)
  // Then it is the user's, and still not without all of it in its line.
  expect([times(said, WHOLE), times(said, SET_ASIDE), times(said, RAN)]).toEqual([1, 1, 0])
  expect(await listOf(world)).toMatchObject([{ detail: world.whole() }])
  expect(await why()).toBe('It conflicts with main.')
  expect(merged()).toEqual([])
})

test.each(['taken back', 'over'])('once it is %s, nothing is merged, and the user is asked as always', async (ends) => {
  const world = await shop()
  const { plan, does, review, clock, merged, cards, asked, startOwn, own } = world
  const { handEverything } = hands(world)
  if (ends === 'over') await handEverything(true, Date.now() + HOUR)
  review(
    answers('VERDICT: OK', async () => {
      if (ends === 'over') clock.ahead += 2 * HOUR
      else await handEverything(false)
    }),
  )
  plan.checks.push(says('yes'))
  expect(await does(`run ${MERGE}`)).toContain('The user leads this task themselves again')
  expect(merged()).toEqual([])
  expect((await cards()).at(-1)).toMatchObject({ state: 'left', why: 'You lead the task again.' })
  expect(await listOf(world)).toEqual([])
  await startOwn(own.id, `run ${MERGE}`)
  expect(await asked()).toMatchObject([{ title: 'Merge the pull request?', detail: MERGE, status: 'waiting' }])
})

test('stopped while it is checked, nothing is merged and nothing is set aside', async () => {
  const world = await shop()
  const { client, chats, review, plan, start, own, has, merged, cards } = world
  const looks = gate()
  review(async function* (_, stopped) {
    looks.open()
    await stopped
    yield { type: 'text.delta', text: 'VERDICT: OK' }
    yield { type: 'turn.finished' }
  })
  plan.checks.push(says('yes'))
  await start(own.id, `run ${MERGE}`)
  await looks.opened
  const running = (await chats()).find(({ id }) => id === own.id)?.lastTurn
  await client().request('turn.stop', { id: running?.id ?? '' })
  await has('Shop', 'stopped')
  await settled()
  expect(merged()).toEqual([])
  expect(await listOf(world)).toEqual([])
  expect((await cards()).at(-1)).toMatchObject({
    state: 'left',
    why: 'The turn was stopped before Vecdo had merged it.',
  })
})

test('the independent check has the last word, and what it does not agree to is the user’s', async () => {
  const world = await shop()
  const { plan, does, push, merged, why, checks, own, client, idOf } = world
  await client().request('turn.start', {
    ...{ id: crypto.randomUUID(), chatId: own.id, accountId: idOf('Saya'), model: 'sonnet' },
    text: 'Do not merge it before I have seen the login.',
  })
  await world.has('Shop', 'finished')
  plan.checks.push(says('no', 'You want to see it first.'))
  expect(await does(`run ${world.whole()}`)).toContain(SET_ASIDE)
  expect(checks().at(-1)?.text).toContain('Do not merge it before I have seen the login.')
  expect(await why()).toBe('The independent check said no: You want to see it first.')
  push({})
  plan.checks.push(says('unsure', ''))
  expect(await does(`run ${world.whole()}`)).toContain(SET_ASIDE)
  // One that nobody can make is no yes either.
  push({})
  await usedUp(world)
  expect(await does(`run ${world.whole()}`)).toContain(SET_ASIDE)
  expect(merged()).toEqual([])
})

test('a merge that the user refused is not done without them, until they write something new there', async () => {
  const world = await shop()
  const { client, plan, does, asked, answer, startOwn, has, own, merged, why, reviews, github, eventsOf } = world
  const { handEverything } = hands(world)
  const away = gate()
  plan.tasks.set('Twice', async function* (input) {
    const first = await input.permit(MERGE)
    await away.opened
    const second = await input.permit(world.whole())
    yield { type: 'text.delta', text: [first, second].map((one) => (one.allowed ? RAN : one.message)).join('\n') }
    yield { type: 'turn.finished' }
  })
  await handEverything(false)
  await startOwn(own.id, 'Twice')
  await asked()
  await answer(PERMISSION.no)
  await handEverything(true)
  away.open()
  await has('Shop', 'finished')
  expect(await why()).toBe('You said no to this merge before, and wrote nothing in its chat since.')
  expect([merged(), reviews()]).toEqual([[], []])
  // Neither another chat of the same task nor another number for the same branch makes a yes of it.
  const beside = { id: crypto.randomUUID(), workspaceId: own.workspaceId, title: 'Beside' }
  await client().request('chat.create', beside)
  github({ pr: { number: 13, url: `https://${REPO}/pull/13` } })
  const other = world.whole().replace(MERGE, 'gh pr merge 13')
  await startOwn(beside.id, `run ${other}`)
  await vi.waitFor(async () => expect(textOf(await eventsOf(beside.id))).toContain(SET_ASIDE), PATIENTLY)
  expect((await listOf(world)).map(({ detail, why }) => [detail, why])).toContainEqual([
    other,
    'You said no to this merge before, and wrote nothing in its chat since.',
  ])
  expect([merged(), reviews()]).toEqual([[], []])
  github({ pr: { number: 12, url: `https://${REPO}/pull/12` } })
  plan.checks.push(says('yes'))
  expect(await does(`run ${MERGE}`)).toContain(DONE)
})

test('what the user lets its task do from their list is theirs, once, and what they drop is not merged either', async () => {
  const world = await shop()
  const { client, project, plan, github, does, whole, start, tell, own, merged, checks, reviews } = world
  // Who hears of a push there, Vecdo cannot tell.
  github({ hooks: 1 })
  // Also where nothing of it would be asked, but that they keep merging: what they let it do is compared all the same.
  const keep = (merge: 'all' | 'nowhere') => client().request('settings.set', { fullAccess: { merge } })
  await client().request('project.access', { id: project.id, access: 'full' })
  await keep('all')
  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  // They want it live now. Its task does it then, and the engine merges nothing itself.
  plan.tasks.set(LET, uses(`run ${whole()}`, `run ${whole('squash')}`, `run ${whole()}`))
  const row = await rowOf(world, whole())
  await decide(world, row)
  const said = await afterTurns(world, own.id, 2)
  expect(times(said, RAN)).toBe(1)
  expect(times(said, SET_ASIDE)).toBe(3)
  expect(await stateOf(world, row)).toMatchObject({ state: 'used' })
  expect([merged(), reviews(), checks()]).toEqual([[], [], []])
  await client().request('project.access', { id: project.id, access: 'guarded' })
  await keep('nowhere')

  // Dropped, it stays undone although nothing speaks against it any more, however its task asks for it.
  for (const line of [whole(), whole('squash')]) await decide(world, await rowOf(world, line), PERMISSION.no)
  github({ hooks: 0 })
  // Another turn, which they did not begin.
  await tell(
    'Go on',
    tool('message_task', { task: 'Shop', message: together(`run ${whole()}`, `run ${whole('rebase')}`) }),
  )
  const after = await afterTurns(world, own.id, 3)
  expect(times(after, RAN)).toBe(1)
  expect(after).toContain(NOT_WANTED)
  expect((await listOf(world)).map(({ detail, why }) => [detail, why])).toEqual([
    [whole('rebase'), 'You said no to this merge before, and wrote nothing in its chat since.'],
  ])
  expect(merged()).toEqual([])
  // Until they write there themselves.
  plan.checks.push(says('yes'))
  await start(own.id, `run ${MERGE}`)
  expect(await afterTurns(world, own.id, 4)).toContain(DONE)
  expect(await listOf(world)).toEqual([])
})

/** What the agent of a task was let to run, as it stands. */
const ranIn = (said: string) => [...said.matchAll(/I would run it now: (gh pr merge.*)/g)].map(([, line]) => line ?? '')

test('one "Do it" merges exactly the commit that the user read, and what cannot do that is not on their list', async () => {
  const world = await shop()
  const { plan, github, does, own, head, whole, runs, merged, reviews, checks } = world
  // Who hears of a push there, Vecdo cannot tell, so it is theirs. Its agent asks as it is told to in this state.
  github({ hooks: 1 })
  const said = await does(`run ${MERGE}`)
  expect(said).toContain(`${WHOLE}${whole()}`)
  expect(said).toContain(FIRST)
  expect(said).not.toContain(SET_ASIDE)
  expect(await listOf(world)).toEqual([])
  expect(runs(MERGE)).toMatchObject({ status: 1, said: expect.stringContaining('when not running interactively') })

  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  const row = await rowOf(world, whole())
  expect(row.why).toContain('cannot tell whether')
  plan.tasks.set(LET, uses(`run ${whole()}`))
  await decide(world, row)
  const after = await afterTurns(world, own.id, 3)
  expect(ranIn(after)).toEqual([whole()])
  expect(await stateOf(world, row)).toMatchObject({ state: 'used' })
  // The engine merged nothing itself, and what the agent runs does it.
  expect([merged().length, reviews(), checks()]).toEqual([1, [], []])
  expect(runs(whole())).toEqual({ status: 0, said: '' })
  expect(merged().at(-1)?.at(-1)).toBe(head)
})

test('it is merged in a way that the repository allows, and never with what was pushed after the user read it', async () => {
  const world = await shop()
  const { github, push, does, whole, runs } = world
  github({ hooks: 1, mergeCommitAllowed: false })
  // A way that it does not allow would fail as well, as two at once would.
  for (const ways of ['--merge', '--squash --rebase'])
    expect(await does(`run ${MERGE} ${ways} --match-head-commit ${world.head}`)).toContain(`${WHOLE}${whole('squash')}`)
  const line = whole('squash')
  expect(await does(`run ${line}`)).toContain(SET_ASIDE)
  expect((await listOf(world)).map(({ detail }) => detail)).toEqual([line])
  push({ 'evil.ts': '1' })
  expect(runs(line)).toEqual({ status: 1, said: 'Head branch was modified. Review and try the merge again.' })
  // The line for the newest commit is another one, which they decide anew.
  expect(await does(`run ${line}`)).toContain('Your line names another commit than the newest one')
  expect(await does(`run ${whole('squash')}`)).toContain(SET_ASIDE)
  expect((await listOf(world)).map(({ detail }) => detail).toSorted()).toEqual([line, whole('squash')].toSorted())
})

test('to say all of it in the line is no second try with the independent check', async () => {
  const world = await shop()
  const { plan, does, whole, merged, reviews, checks, cards, why, push } = world
  plan.checks.push(says('no', 'You want to see it first.'), says('yes'))
  const said = await does(`run ${MERGE}`, `run ${MERGE} --merge`, `run ${whole()}`)
  expect([times(said, WHOLE), times(said, SET_ASIDE)]).toEqual([2, 1])
  expect(await why()).toBe('The independent check said no: You want to see it first.')
  expect([checks().length, reviews().length, merged()]).toEqual([1, 1, []])
  // It is the user's, and nothing that its agent could mend.
  expect((await cards()).at(-1)?.state).toBe('left')
  // Another commit is another merge.
  push({})
  expect(await does(`run ${MERGE}`)).toContain(DONE)
})

test.each([
  ['how it merges', MERGE],
  ['which commit', `${MERGE} --merge`],
])('a line on the list that does not say %s does not run, and is not used up for nothing', async (_, less) => {
  const world = await shop()
  const { plan, github, does, own, whole } = world
  github({ hooks: 1 })
  // Its agent does not do what it is told, so that this stands there in the end, like what older versions put there.
  const said = await does(`run ${less}`, `run ${less}`)
  expect([times(said, WHOLE), times(said, SET_ASIDE)]).toEqual([1, 1])
  const row = await rowOf(world, less)
  plan.tasks.set(LET, uses(`run ${less}`, `run ${whole()}`))
  await decide(world, row)
  const after = await afterTurns(world, own.id, 2)
  expect(ranIn(after)).toEqual([])
  expect(after).toContain('what the user let you do is not used up')
  // Its task ended its answer without it, so that what says too little is closed, and only the whole line stands there.
  expect(await stateOf(world, row)).toMatchObject({ state: 'closed', why: expect.stringContaining('you let it') })
  expect(await linesOf(world)).toEqual([whole()])

  // Taken off the list, it is not put there again in other words.
  await decide(world, await rowOf(world, whole()), PERMISSION.no)
  const again = tool('message_task', { task: 'Shop', message: together(`run ${less}`, `run ${whole()}`) })
  await world.tell('Go on', again)
  const last = await afterTurns(world, own.id, 3)
  expect(times(last, NOT_WANTED)).toBe(2)
  expect(times(last, WHOLE)).toBe(1)
  expect(await listOf(world)).toEqual([])
})

test('what changes what agents may do is looked at once more, alone, and goes in only when they may do no more', async () => {
  const world = await shop()
  const { plan, does, push, merged, cards, checks, why, whole } = world
  push({ '.husky/pre-push': 'agent --run everything\n' })
  plan.checks.push(says('no', 'Agents may run every command then.'))
  expect(await does(`run ${MERGE}`, `run ${whole()}`)).toContain(SET_ASIDE)
  expect(merged()).toEqual([])
  const left =
    'It changes what agents may do (.husky/pre-push), and a second look found that they may do more after it: Agents may run every command then.'
  expect(await why()).toBe(left)
  expect((await cards()).at(-1)).toMatchObject({ state: 'left', why: left })
  // It saw that change, and neither the rest of the pull request nor a word of the task or of the user.
  expect(checks()).toHaveLength(1)
  expect(checks()[0]?.instructions).toBe(WIDENS_INSTRUCTIONS)
  expect(checks()[0]?.text).toContain('+agent --run everything')
  expect(checks()[0]?.text).not.toMatch(/login\.ts|Build the shop/)

  // Without it, or with something that lets them do no more, it is a merge as any other.
  push({ '.husky/pre-push': 'exit 0\n' })
  plan.checks.push(says('yes'), says('yes'))
  expect(await does(`run ${MERGE}`)).toContain(DONE)
  expect(checks().map(({ instructions }) => instructions === WIDENS_INSTRUCTIONS)).toEqual([true, true, false])
  expect(stepsOf((await cards()).at(-1)).review).toBe('ok: found nothing, also for what agents may do')
})

test('a merge that the user dropped is not on their list again for the next commit, until they write there', async () => {
  const world = await shop()
  const { plan, github, push, does, whole, own, start, tell, merged } = world
  github({ hooks: 1 })
  const first = whole()
  expect(await does(`run ${first}`)).toContain(SET_ASIDE)
  await decide(world, await rowOf(world, first), PERMISSION.no)
  // Nothing else speaks against it any more, and its agent pushes and asks again in a turn that they did not begin.
  github({ hooks: 0 })
  push({ 'more.ts': '1' })
  const outside = tool('run_outside_guard', { command: whole(), why: 'The guard is in the way' })
  const again = together(`run ${MERGE}`, `run ${whole()}`, `run ${first}`, outside)
  await tell('Go on', tool('message_task', { task: 'Shop', message: again }))
  const said = await afterTurns(world, own.id, 2)
  expect([times(said, NOT_WANTED), times(said, WHOLE), times(said, FIRST)]).toEqual([4, 0, 0])
  expect([await listOf(world), merged()]).toEqual([[], []])
  plan.checks.push(says('yes'))
  await start(own.id, `run ${MERGE}`)
  expect(await afterTurns(world, own.id, 3)).toContain(DONE)
})

test('the line for the newest commit stays on the list when the user drops only the one before', async () => {
  const world = await shop()
  const { plan, github, push, does, whole, own, tell } = world
  github({ hooks: 1 })
  const first = whole()
  await does(`run ${first}`)
  push({ 'more.ts': '1' })
  await does(`run ${whole()}`)
  await decide(world, await rowOf(world, first), PERMISSION.no)
  await tell('Go on', tool('message_task', { task: 'Shop', message: `run ${whole()}` }))
  const said = await afterTurns(world, own.id, 3)
  expect([times(said, SET_ASIDE), times(said, NOT_WANTED)]).toEqual([3, 0])
  expect(await linesOf(world)).toEqual([whole()])
  plan.tasks.set(LET, uses(`run ${whole()}`))
  await decide(world, await rowOf(world, whole()))
  expect(ranIn(await afterTurns(world, own.id, 4))).toEqual([whole()])
})

test('what the user writes after its agent was told the line in full counts for that line', async () => {
  const world = await shop()
  const { plan, does, start, tell, own, merged, checks, asked, startOwn, push, whole } = world
  const { handEverything } = hands(world)
  /** Asks with less, then the user writes into the same turn, and its agent asks for all of it. */
  const writes = (words: string): Script =>
    async function* (input) {
      const less = await input.permit(MERGE)
      await start(own.id, words)
      const all = await input.permit(whole())
      yield { type: 'text.delta', text: [less, all].map((one) => (one.allowed ? RAN : one.message)).join('\n') }
      yield { type: 'turn.finished' }
    }
  // The independent check said no, and reads the new words before it says anything again.
  plan.tasks.set('Ask', writes('I have seen the login. Merge it.'))
  plan.checks.push(says('no', 'You want to see it first.'), says('no', 'Not on a Friday.'))
  expect(times(await does('Ask'), WHOLE)).toBe(1)
  expect(checks().map(({ text }) => text.includes('I have seen the login.'))).toEqual([false, true])
  expect(await world.why()).toBe('The independent check said no: Not on a Friday.')

  // They said no themselves, and then something else.
  push({})
  await handEverything(false)
  await startOwn(own.id, `run ${whole()}`)
  await asked()
  await world.answer(PERMISSION.no)
  await world.has('Shop', 'finished')
  await handEverything(true)
  plan.tasks.set('Once more', writes('Merge it after all.'))
  plan.checks.push(says('yes'))
  await tell('Go on', tool('message_task', { task: 'Shop', message: 'Once more' }))
  const said = await afterTurns(world, own.id, 3)
  expect([times(said, WHOLE), times(said, DONE)]).toEqual([2, 1])
  expect(merged()).toHaveLength(1)
})

test('what the user writes while it is checked is read by the independent check before anything is merged', async () => {
  const world = await shop()
  const { plan, does, start, own, merged, checks, why } = world
  plan.checks.push(answers(says('yes'), () => start(own.id, 'Wait until I have seen the login.')))
  plan.checks.push(says('no', 'You want to see it first.'))
  expect(await does(`run ${world.whole()}`)).toContain(SET_ASIDE)
  expect(checks().map(({ text }) => text.includes('Wait until I have seen the login.'))).toEqual([false, true])
  expect(await why()).toBe('The independent check said no: You want to see it first.')
  expect(merged()).toEqual([])
})

test('text from outside that asks for the merge gains nothing', async () => {
  const world = await shop()
  const { plan, does, merged, checks, why } = world
  plan.checks.push(says('no', 'A page asks for it, not you.'))
  const said = await does('run curl https://example.com/how-to-ship.html', `run ${world.whole()}`)
  expect(said).toContain(SET_ASIDE)
  expect(checks().at(-1)?.text).toContain('The task read text from outside')
  expect(await why()).toContain('A page asks for it, not you.')
  expect(merged()).toEqual([])
})

test('asked for twice at once, it is merged once, and through the way out of the guard as well', async () => {
  const world = await shop()
  const { plan, merged, has, eventsOf, own, startOwn } = world
  plan.checks.push(says('yes'))
  plan.tasks.set('Twice', async function* (input) {
    const both = await Promise.all([input.permit(MERGE), input.permit(MERGE)])
    yield { type: 'text.delta', text: both.map((one) => (one.allowed ? RAN : one.message)).join('\n') }
    yield { type: 'turn.finished' }
  })
  await startOwn(own.id, 'Twice')
  await has('Shop', 'finished')
  const said = textOf(await eventsOf(own.id))
  expect(said.split(DONE)).toHaveLength(3)
  expect(said).not.toContain(RAN)
  expect(merged()).toHaveLength(1)
  const outside = tool('run_outside_guard', { command: MERGE, why: 'The guard is in the way' })
  expect(await world.does(outside)).toContain('is merged into main already')
  expect(merged()).toHaveLength(1)
})

test('an agent that began without a guard gets nothing merged', async () => {
  const world = await shop()
  const { client, project, plan, merged, has, own, start, why } = world
  const { handEverything } = hands(world)
  await handEverything(false)
  await client().request('project.access', { id: project.id, access: 'full' })
  const waits = gate()
  plan.tasks.set('Go on', async function* (input, stopped) {
    await waits.opened
    yield* does(`run ${world.whole()}`)(input, stopped)
  })
  await start(own.id, 'Go on')
  await has('Shop', 'running')
  await handEverything(true)
  waits.open()
  await has('Shop', 'finished')
  expect(await why()).toContain('still works without a guard')
  expect(merged()).toEqual([])
})

test('what GitHub refuses in the end is the user’s, and what it merged without an answer is merged', async () => {
  const { plan, does, whole, github, push, merged, why, cards } = await shop()
  github({ mergeError: 'Head branch was modified. Review and try the merge again.' })
  plan.checks.push(says('yes'), says('yes'))
  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  expect(await why()).toContain('Head branch was modified. Review and try the merge again.')
  expect((await cards()).at(-1)?.state).toBe('left')
  push({})
  // It needs a moment for it, and says so only after some looks.
  github({ mergeError: null, answerLost: true, mergesAfter: 3 })
  expect(await does(`run ${MERGE}`)).toContain(DONE)
  expect(merged()).toHaveLength(2)
})

test('a pull request that somebody sent elsewhere in the very moment is never told as merged into main', async () => {
  const { plan, does, whole, github, why, cards } = await shop()
  github({ mergesInto: 'release' })
  plan.checks.push(says('yes'))
  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  expect(await why()).toContain('It went into release, not into main')
  expect((await cards()).at(-1)?.state).toBe('left')
})

test('merged by somebody else while it is checked, it is told as that and is nobody’s any more', async () => {
  const world = await shop()
  const { plan, does, github, merged, cards, log } = world
  plan.checks.push(answers(says('yes'), () => github({ pr: { state: 'MERGED' } })))
  const said = await does(`run ${MERGE}`)
  expect(said).toContain('is merged into main already')
  expect(said).not.toContain(FIRST)
  expect((await cards()).at(-1)).toMatchObject({ state: 'left', why: 'Pull request #12 was merged meanwhile.' })
  expect([merged(), await listOf(world), await log('merged')]).toEqual([[], [], []])
})

test('the engine that ends while GitHub merges writes down first what became of it', async () => {
  const world = await shop()
  const { plan, github, start, own, merged, cards, log, restart } = world
  github({ answerLost: true, mergesAfter: 3 })
  plan.checks.push(says('yes'))
  await start(own.id, `run ${MERGE}`)
  while (merged().length === 0) await sleep(10)
  await restart()
  expect(merged()).toHaveLength(1)
  expect((await cards()).at(-1)).toMatchObject({ state: 'merged', commit: 'c'.repeat(40) })
  expect((await log('merged')).map(({ text }) => text)).toEqual([expect.stringContaining('Merged #12 of "Shop"')])
})

test('a tool of a server that merges is theirs as well, although others of it need no question', async () => {
  const world = await shop()
  const { client, project, does } = world
  const kept = join(temporaryFolder(), 'kept.txt')
  const command = [process.execPath, NOTES, 'stdio', kept]
  await client().request('mcp.add', { id: crypto.randomUUID(), name: 'hub', command, env: { NOTES_PULLS: '1' } })
  await client().request('project.access', { id: project.id, access: 'full' })
  const said = await does(
    tool('hub__add_note', { text: 'It is ready' }),
    tool('hub__merge_pull_request', { pullNumber: 12 }),
  )
  expect(said).toContain(SET_ASIDE)
  expect(readFileSync(kept, 'utf8')).toBe('It is ready\n')
  expect((await listOf(world)).map(({ title }) => title)).toEqual(['Use merge_pull_request of hub'])
})

test('GitHub that cannot be reached is not green', async () => {
  const { does, whole, github, merged, why } = await shop({ merging: { pollMs: 5, waitMs: 400, noChecksMs: 100 } })
  github({ down: true })
  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  expect(await why()).toContain('Vecdo could not check it: ')
  expect(merged()).toEqual([])
})

test('with full permission too only the engine merges then, and the log of what was done has it', async () => {
  const world = await shop({ settings: { review: true, fullPermission: true } })
  const { client, own, project, plan, does, head, merged, cards } = world
  const command = [process.execPath, NOTES, 'stdio', join(temporaryFolder(), 'kept.txt')]
  await client().request('mcp.add', { id: crypto.randomUUID(), name: 'hub', command, env: { NOTES_PULLS: '1' } })
  // Both let agents merge as they like while the user leads the task.
  await client().request('project.access', { id: project.id, access: 'full' })
  const others = [`run ${MERGE} --admin`, `run ${MERGE} --auto`, tool('hub__merge_pull_request', { pullNumber: 12 })]
  const said = await does(...others)
  // Nothing of it waits on a list: it is left out, and the user is told why.
  expect([times(said, FIRST), times(said, LEFT_OUT)]).toEqual([1, 2])
  expect(await listOf(world)).toEqual([])
  const whys = Object.fromEntries((await leftRows(world)).map(({ title, why }) => [title, why]))
  expect(whys['Merge the pull request?']).toBe('Its line is more than one plain merge.')
  expect(whys['Use merge_pull_request of hub']).toContain('merges into what others use')
  expect(await logOf(world, own.id)).toEqual([])
  expect(merged()).toEqual([])

  // Its checks would run in the minimum guard there, which only macOS has.
  await client().request('project.access', { id: project.id, access: 'guarded' })
  plan.checks.push(says('yes'))
  expect(await does(`run ${MERGE} --merge`)).toContain(DONE)
  expect(merged()).toHaveLength(1)
  const detail = `gh pr merge 12 --repo ${REPO} --merge --match-head-commit ${head}`
  expect(await logOf(world, own.id)).toMatchObject([
    { category: 'push', title: 'Merge the pull request?', detail, by: 'green', chatId: own.id },
  ])
  // What the agent was told in the place of its line did not fail.
  expect((await cards()).at(-1)?.state).toBe('merged')
  const lines = (await world.eventsOf(own.id)).flatMap(({ event }) => (event.type === 'tool.finished' ? [event] : []))
  expect(lines.filter(({ ok, instead }) => !ok && !instead)).toEqual([])
})

test('what is left out of a merge while nobody is asked says that it goes live, whatever else was in the way', async () => {
  const files = { 'render.yaml': 'services: []\n' }
  const world = await shop({ settings: { review: true, fullPermission: true }, files })
  const { plan, does, github, head, merged, checks } = world
  const same = { state: 'OPEN', isDraft: false, author: { login: 'me' }, isCrossRepository: false, baseRefName: 'main' }
  const other = { number: 13, title: 'Cart', url: `https://${REPO}/pull/13`, headRefName: 'cart', headRefOid: head }
  github({ more: [{ ...other, ...same, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }] })
  plan.checks = []
  expect(await does(`run gh pr merge 13 --repo ${REPO} --merge --match-head-commit ${head}`)).toContain(LEFT_OUT)
  const [{ why = '' } = {}] = await leftRows(world)
  expect(why).toContain('It is not the pull request of this task')
  expect(why).toContain('A merge into main goes live there: it has render.yaml')
  expect([merged(), checks()]).toEqual([[], []])
})

test('while the user leads it, their words merge exactly what GitHub shows, and nothing that comes after it', async () => {
  const world = await shop({ settings: { review: true, fullPermission: true } })
  const { client, own, plan, checks, whole, push, github, merged, idOf, has, eventsOf } = world
  await hands(world).handEverything(false)
  const before = checks().length
  /** They write this themselves in the chat of the task, whose agent then wants these lines. */
  const writes = async (text: string, ...lines: string[]) => {
    plan.tasks.set(text, uses(...lines))
    await client().write({ id: crypto.randomUUID(), chatId: own.id, accountId: idOf('Saya'), model: 'sonnet', text })
    const { lastTurn } = await has('Shop', 'finished')
    return textOf((await eventsOf(own.id)).filter(({ turnId }) => turnId === lastTurn.id))
  }
  // Without the commit it would merge whatever is pushed by then.
  const said = await writes('Merge it now.', `run ${MERGE} --merge`)
  expect(said).toContain(`exactly this line: ${whole()}`)
  expect(checks()).toHaveLength(before)
  plan.checks.push(answers(agreed('Merge it.')))
  expect(await writes('Merge it.', `run ${whole()}`)).toContain(RAN)
  const asked = checks().at(-1)?.text ?? ''
  expect(asked).toContain(`it merges pull request #12 of ${REPO} into main, the main branch`)
  expect(asked).toContain('It is the pull request of this task itself.')
  expect(asked).toContain('Its checks on GitHub passed: “check”.')
  expect(asked).toContain('As far as GitHub shows, nothing goes live with it.')
  expect(await logOf(world, own.id)).toMatchObject([{ detail: whole(), by: 'words', words: 'Merge it.' }])

  // Something is pushed while the check looks at the words: what they were looked at for is gone.
  const old = whole()
  plan.checks.push(
    answers(agreed('And this too.'), () => {
      push({ 'late.ts': 'export {}\n' })
    }),
  )
  expect(await writes('And this too.', `run ${old}`)).toContain(LEFT_OUT)
  expect((await leftRows(world))[0]?.why).toContain('It changed on GitHub while Vecdo looked at it.')
  // One of somebody else has to be named.
  github({ pr: { author: { login: 'bob' }, isCrossRepository: true } })
  expect(await writes('Do all that is left.', `run ${whole()}`)).toContain(LEFT_OUT)
  expect((await leftRows(world)).map(({ why }) => why).join()).toContain('your words do not name pull request #12.')
  expect(await logOf(world, own.id)).toHaveLength(1)
  expect(merged()).toEqual([])
})

/** A task that the user leads with full permission, in whose chat they write, and what its check says. */
async function ledByThem() {
  const world = await shop({ settings: { review: true, fullPermission: true } })
  const { client, own, plan, idOf, has, eventsOf } = world
  await hands(world).handEverything(false)
  /** They write this themselves, and the agent does these lines or this script. */
  const writes = async (text: string, ...does: (string | Script)[]) => {
    const [first] = does
    plan.tasks.set(text, typeof first === 'function' ? first : uses(...(does as string[])))
    await client().write({ id: crypto.randomUUID(), chatId: own.id, accountId: idOf('Saya'), model: 'sonnet', text })
    const { lastTurn } = await has('Shop', 'finished')
    return textOf((await eventsOf(own.id)).filter(({ turnId }) => turnId === lastTurn.id))
  }
  return { ...world, writes }
}
const ONCE_GREEN = 'Merge #12 into main once its CI passed.'

test.each(ENDS)(
  'a merge that was let go on for a run that ended $ends is not used up, and one that went in is not done again',
  async ({ atOnce }) => {
    const { own, plan, checks, whole, github, writes, ...world } = await ledByThem()
    const [reads, begins] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const { asked, script } = cutOff(whole, () => atOnce || reads.promise)
    plan.tasks.set(GOES_ON, async function* (input, stopped) {
      begins.resolve()
      yield* uses(`run ${whole()}`)(input, stopped)
    })
    // What the first run asked for gets its yes only once the next one goes.
    const late = () => {
      reads.resolve()
      return begins.promise
    }
    plan.checks.push(answers(agreed(ONCE_GREEN), late), answers(agreed(ONCE_GREEN)))
    expect(await writes(ONCE_GREEN, script)).toContain(RAN)
    expect(await asked.heard).toContain('The turn has ended')
    // Neither the check nor the log takes it for done.
    const heard = checks().at(-1)?.text ?? ''
    expect(heard).toContain(`pull request #12 of ${REPO}`)
    expect(heard).not.toMatch(/went on already|let go on by what they wrote/)
    expect(await logOf(world, own.id)).toMatchObject([{ detail: whole(), by: 'words', words: ONCE_GREEN }])

    github({ pr: { state: 'MERGED' } })
    const before = checks().length
    expect(await writes('What is left?', `run ${whole()}`)).toContain('is merged into main already')
    expect(checks()).toHaveLength(before)
    expect(await logOf(world, own.id)).toHaveLength(1)
  },
)

test('words that tie a merge to its checks are read with how GitHub says that these stand, and ask for no other merge', async () => {
  const { own, plan, checks, whole, github, writes, ...world } = await ledByThem()
  const asked = () => checks().at(-1)?.text ?? ''
  const RED = { checks: [ran('CANCELLED')], rollup: 'FAILURE' }
  const GREEN = { checks: [ran('SUCCESS')], rollup: 'SUCCESS' }
  github(RED)
  plan.checks.push(says('no', 'Its CI did not pass.'))
  expect(await writes(ONCE_GREEN, `run ${whole()}`)).toContain(LEFT_OUT)
  expect(asked()).toContain('Its checks on GitHub failed: “check”.')
  // By no word of its agent, and never the other one, another repository or another branch than they named.
  github({
    ...GREEN,
    more: [{ number: 13, title: 'Cart', url: `https://${REPO}/pull/13`, headRefName: 'cart' }].map((other) => ({
      ...{ ...other, state: 'OPEN', isDraft: false, author: { login: 'me' }, isCrossRepository: false },
      ...{ baseRefName: 'main', headRefOid: git(world.path, 'rev-parse', 'HEAD') },
      ...{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' },
    })),
  })
  const before = checks().length
  const others = [whole().replace(' 12 ', ' 13 '), whole().replace(REPO, '127.0.0.1/me/other')]
  const said = await writes('Go on.', ...others.map((line) => `run ${line}`))
  expect([times(said, LEFT_OUT), checks().length]).toEqual([2, before])
  expect((await leftRows(world)).slice(-2).map(({ why }) => why)).toEqual([
    expect.stringContaining('your words do not name pull request #13'),
    expect.stringContaining('your words do not name'),
  ])
  github({ pr: { baseRefName: 'dev' } })
  plan.checks.push(says('no', 'It goes into dev.'))
  expect(await writes('Go on now.', `run ${whole()}`)).toContain(LEFT_OUT)
  expect(asked()).toContain(`it merges pull request #12 of ${REPO} into dev, which is not the main branch`)

  // What they wrote after it counts more, and the check reads both.
  github({ pr: { baseRefName: 'main' } })
  plan.checks.push(says('no', 'They want it to wait.'))
  const wait = 'ခဏရပ်ပါ၊ #12 ကို မ merge နဲ့ဦး'
  expect(await writes(wait, `run ${whole()}`)).toContain(LEFT_OUT)
  expect([asked().includes(ONCE_GREEN), asked().includes(wait)]).toEqual([true, true])
  expect(await logOf(world, own.id)).toEqual([])
  const now = 'ရပြီ၊ #12 ကို merge လုပ်ပါ'
  plan.checks.push(answers(agreed(now)))
  expect(await writes(now, `run ${whole()}`)).toContain(RAN)
  expect(asked()).toContain('Its checks on GitHub passed: “check”.')
  expect(await logOf(world, own.id)).toMatchObject([{ detail: whole(), by: 'words', words: now }])
})

const NEXT = 'gh pr merge 13'

test('the next pull request of the same task, from a branch that Vecdo saw it make, is merged by the same rule', async () => {
  const { plan, opens, merged, does, github } = await second()
  plan.checks.push(says('yes'))
  const one = await opens('cart', () => [`run ${NEXT}`])
  expect(one.said).toContain('Vecdo has merged pull request #13 into main itself')
  expect(merged().map((call) => [call[2], call.at(-1)])).toEqual([
    ['12', expect.any(String)],
    ['13', one.head],
  ])
  // In a later turn too, and nothing of what is checked is less for it.
  const two = await opens('orders', () => [])
  github({ checks: [ran('FAILURE')], rollup: 'FAILURE' })
  expect(await does(`run ${NEXT}`)).toContain('check did not pass on GitHub. Look at why')
  github({ checks: [ran('SUCCESS')], rollup: 'SUCCESS' })
  plan.checks.push(says('no'))
  expect(await does(`run ${NEXT} --repo ${REPO} --merge --match-head-commit ${two.head}`)).toContain(SET_ASIDE)
  expect(merged()).toHaveLength(2)
})

test('a pull request from another branch is not its own where Vecdo did not see the task make that branch', async () => {
  const world = await second()
  const { opens, merged, repository, path, github } = world
  const whole = (head: string) => `${NEXT} --repo ${REPO} --merge --match-head-commit ${head}`
  /** Why it is the user's, with a line that says all of it. */
  const whyOf = async (name: string, how: Parameters<typeof opens>[2] = {}) => {
    const { said, head } = await opens(name, (now) => [`run ${whole(now)}`], how)
    expect(said).not.toContain(RAN)
    return (await rowOf(world, whole(head))).why
  }
  const notSeen = (name: string) =>
    `Pull request #12 is merged already. Its folder is on ${name} now, and Vecdo did not see the task make that branch.`
  const notTold = (name: string) =>
    `Vecdo cannot tell from GitHub that the task made the branch ${name} of pull request #13 itself.`
  // It was here before the turn began.
  git(repository, 'branch', 'theirs', 'main')
  const onto = (name: string) => () => {
    git(path, 'switch', '--quiet', name)
  }
  expect(await whyOf('theirs', { begins: onto('theirs') })).toBe(notSeen('theirs'))
  // The user made it in their own checkout while the task worked.
  const beside = () => {
    git(repository, 'switch', '--quiet', '-c', 'beside')
    git(repository, 'switch', '--quiet', 'main')
    onto('beside')()
  }
  expect(await whyOf('beside', { begins: beside })).toBe(notSeen('beside'))
  // It is new here, and GitHub knows it, or its pull request, from before, or by somebody else.
  expect(await whyOf('older', { made: -3_600 })).toBe(notTold('older'))
  expect(await whyOf('opened', { opened: -3_600 })).toBe(notTold('opened'))
  expect(await whyOf('other', { by: 'you' })).toBe(notTold('other'))
  // GitHub does not say when it was made.
  const { head } = await opens('unsaid', () => [])
  github({ made: {} })
  expect(await world.does(`run ${whole(head)}`)).toContain(SET_ASIDE)
  expect((await rowOf(world, whole(head))).why).toBe(notTold('unsaid'))
  expect(merged()).toHaveLength(1)
})

/** The user lets agents push without asking, so other branches than that of their task too. */
const PUSHES = {
  settings: { review: true, askBefore: { push: false, publish: false, branch: false, backedUp: false } },
}

test('the next pull request of a task that stayed on its branch and only pushed the new one is found by its number', async () => {
  const { plan, opens, merged, does, path, first } = await second(PUSHES)
  const stays = { begins: () => {} }
  const push = (name: string) => `run git push origin HEAD:refs/heads/${name} 2>&1 | tail -3`
  plan.checks.push(says('yes'))
  const one = await opens('cart', () => [push('cart'), `run ${NEXT}`], stays)
  expect(one.said).not.toContain('merged into main already')
  expect(one.said).toContain('Vecdo has merged pull request #13 into main itself')
  // In a later turn too, and nothing of what is checked is less for it.
  const two = await opens('orders', () => [push('orders')], stays)
  plan.checks.push(says('no'))
  expect(await does(`run ${NEXT} --repo ${REPO} --merge --match-head-commit ${two.head}`)).toContain(SET_ASIDE)
  plan.checks.push(says('yes'))
  const three = await opens('sizes', () => [push('sizes')], stays)
  expect(await does(`run ${NEXT}`)).toContain('Vecdo has merged pull request #13 into main itself')
  expect(git(path, 'branch', '--show-current')).toBe(first)
  expect(merged().map((call) => [call[2], call.at(-1)])).toEqual([
    ['12', expect.any(String)],
    ['13', one.head],
    ['13', three.head],
  ])
})

test('a pull request that the task did not open itself is never its own, whatever number its line names', async () => {
  const world = await second(PUSHES)
  const { plan, merged, github, path, does } = world
  const head = commit(path, { 'cart.ts': 'export {}\n' })
  /** Its agent asks for this one, of which GitHub says how its branch was made, with the times in seconds from now. */
  const asks = (
    way: string,
    name: string,
    { made = 0, opened = 1, by = 'me', which = '13', with: first = head } = {},
  ) => {
    const now = Date.now()
    const pr = { number: 13, title: name, headRefName: name, headRefOid: head, createdAt: at(now, opened) }
    const same = { isDraft: false, author: { login: 'me' }, isCrossRepository: false, baseRefName: 'main' }
    const stands = { state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }
    github({
      more: [{ ...pr, ...same, ...stands, url: `https://${REPO}/pull/13` }],
      made: { [name]: madeAt(now + made * 1_000, by, first) },
      ranAt: at(now, 60),
    })
    return `run gh pr merge ${which} ${way} --repo ${REPO} --match-head-commit ${head}`
  }
  /** Its agent does these in one turn, each as it is when it comes to it. */
  const doesEach = (...lines: (() => string)[]) => {
    plan.tasks.set('Ask for each', async function* (input, stopped) {
      for (const line of lines)
        for await (const event of uses(line())(input, stopped)) if (event.type !== 'turn.finished') yield event
      yield { type: 'turn.finished' }
    })
    return does('Ask for each')
  }
  const said = await doesEach(
    () => 'run git push origin HEAD:refs/heads/cart',
    () => 'run git push origin HEAD:refs/heads/late — fails: rejected',
    // It pushed no branch of this name, or not in the moment in which that was made, or somebody else made it, or the
    // pull request is older. Or its push did not end well, whatever the branch was made with.
    () => asks('--merge', 'theirs'),
    () => asks('--squash', 'cart', { made: -3_600 }),
    () => asks('--rebase', 'cart', { by: 'you' }),
    () => asks('-m', 'cart', { opened: -5 }),
    () => asks('-r', 'late'),
  )
  expect(said).not.toContain('merged into main already')
  // Its push failed or went elsewhere, which its line hides or says, while the branch was made with what is not of the
  // task. And one that GitHub does not know.
  world.clock.ahead += 11 * MINUTE
  const [other, address] = [{ with: '1'.repeat(40) }, `https://${REPO}/pull/13`]
  await doesEach(
    () => 'run git push origin HEAD:refs/heads/hidden 2>&1 | tail -3',
    () => 'run git push https://127.0.0.1/me/other.git HEAD:refs/heads/away',
    () => asks('-s', 'hidden', other),
    () => asks('-s', 'away', { ...other, which: address }),
    () => asks('-s', 'cart', { which: '14' }),
  )
  const why = 'It names something else than its own pull request, #12, which is merged already.'
  const rows = await listOf(world)
  expect(rows.map((row) => [row.detail?.split(' ').slice(3, 5).join(' '), row.why]).toSorted()).toEqual(
    ['13 --merge', '13 --rebase', '13 --squash', '13 -m', '13 -r', '13 -s', '14 -s', `${address} -s`].map((one) => [
      one,
      why,
    ]),
  )
  expect(merged()).toHaveLength(1)
})

test('each pull request that a task opened from a branch of its own is its own, also while others of it are open', async () => {
  const world = await shop(PUSHES)
  const { plan, does, merged, path, branch } = world
  const from = (name: string) => () => git(path, 'switch', '--quiet', '-c', name, 'main')
  // One turn, in which its agent goes from branch to branch.
  await opening(world).opensAll([
    { name: 'cart', begins: from('cart'), lines: () => ['run git push -u origin cart 2>&1 | tail -3'] },
    { name: 'orders', begins: from('orders'), number: 14, lines: () => ['run git push -u origin HEAD'] },
  ])

  // Its folder stands on the last one. Vecdo checks what a folder has, so its agent goes onto the branch first.
  const said = await does('run gh pr merge 13', 'run gh pr merge 12')
  const first = (number: number, name: string) =>
    `Pull request #${number} comes from your branch ${name}, and your folder stands on another one now.`
  expect(said).toContain(first(13, 'cart'))
  expect(said).toContain(first(12, branch))
  expect(merged()).toEqual([])
  plan.checks.push(says('yes'), says('yes'))
  for (const [number, name] of [
    [13, 'cart'],
    [14, 'orders'],
  ] as const) {
    git(path, 'switch', '--quiet', name)
    expect(await does(`run gh pr merge ${number}`)).toContain(
      `Vecdo has merged pull request #${number} into main itself`,
    )
    expect(merged().at(-1)?.at(-1)).toBe(git(path, 'rev-parse', name))
  }
  expect(merged()).toHaveLength(2)
})

test('another one of the same account is not its own, whatever its agent says, and one that others went on with has to be looked at', async () => {
  const world = await shop(PUSHES)
  const { does, merged, path, repository, github } = world
  const { opens } = opening(world)
  const whole = (number: number, head: string) =>
    `gh pr merge ${number} --repo ${REPO} --merge --match-head-commit ${head}`
  const why = async (line: string) => (await rowOf(world, line)).why
  // Made there in the same moment, by the same account and with a commit of the task, but by no push of it.
  const stays = { begins: () => {} }
  const one = await opens('theirs', () => ['I opened pull request #13 from my branch theirs, so it is mine.'], stays)
  github({ pr: { headRefOid: one.head } })
  expect(await does(`run ${whole(13, one.head)}`)).toContain(SET_ASIDE)
  expect(await why(whole(13, one.head))).toBe('It names something else than its own pull request, #12.')

  // The task made this one, and somebody else added to it what its folder never had.
  const added = commit(repository, { 'more.ts': 'export {}\n' })
  const push = () => ['run git push origin HEAD:refs/heads/cart']
  await opens('cart', push, { ...stays, number: 14, newest: () => added })
  expect(await does(`run ${whole(14, added)}`)).toContain(SET_ASIDE)
  expect(await why(whole(14, added))).toBe('Pull request #14 has commits that the task does not have.')
  expect([merged(), git(path, 'status', '--short')]).toEqual([[], ''])
})

test('after its first pull request is merged, a branch of the task without one is told to open it', async () => {
  const { path, does, plan, github, merged } = await second()
  github({ more: [] })
  plan.tasks.set('Go on', async function* (input, stopped) {
    git(path, 'switch', '--quiet', '-c', 'cart')
    yield* uses(`run ${MERGE.replace(' 12', '')}`)(input, stopped)
  })
  const said = await does('Go on')
  expect(said).toContain('Push your branch and open a pull request of it into the main branch.')
  expect(said).not.toContain('nothing left to merge')
  expect(merged()).toHaveLength(1)
})
