import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { mergesByTool } from '../src/decisions.ts'
import { GitHub, type MergeMethod, type PullCheck, type PullNow } from '../src/github.ts'
import { isAbout, mergeIn, standingOf } from '../src/own-merges.ts'
import { temporaryFolder } from './helpers.ts'

// What counts as a request for a merge while the user is not asked, and when GitHub says that a pull request is green.
// How the engine goes by it is in vecdo-bot-merges.test.ts.

const ask = (which: string | null, more: { repo?: string; commit?: string; way?: MergeMethod } = {}) => ({
  ...{ which, repo: null, commit: null, way: null },
  ...more,
})

describe('a line asks for a merge only when that is all it does', () => {
  test.each([
    ['gh pr merge', ask(null)],
    ['gh pr merge 12', ask('12')],
    ['gh pr merge 12 --merge', ask('12', { way: 'merge' })],
    ['gh  pr merge -s "12"', ask('12', { way: 'squash' })],
    ['gh pr merge vecdo/shop --rebase', ask('vecdo/shop', { way: 'rebase' })],
    ['gh pr merge 12 --repo me/shop', ask('12', { repo: 'me/shop' })],
    ['gh pr merge -R me/shop --match-head-commit=abc 12', ask('12', { repo: 'me/shop', commit: 'abc' })],
    // Of two ways at once gh takes none, so it says as little how as without one.
    ['gh pr merge 12 --merge -m', ask('12', { way: 'merge' })],
    ['gh pr merge 12 --merge --squash', ask('12')],
  ])('%s', (line, asked) => {
    expect(mergeIn(line, 'sh')).toEqual(asked)
  })

  test.each([
    // Around the rules, later, or with something that is gone then.
    'gh pr merge 12 --admin',
    'gh pr merge 12 --auto',
    'gh pr merge 12 --disable-auto',
    'gh pr merge 12 --delete-branch',
    'gh pr merge 12 -d',
    'gh pr merge 12 -md',
    'gh pr merge 12 --subject "Shop"',
    // More than one, or nobody knows which.
    'gh pr merge 12 13',
    'gh pr merge ""',
    'gh pr merge $PR',
    'gh pr merge $(cat number)',
    'gh pr merge `cat number`',
    'gh pr merge 12 --repo',
    'gh pr merge 12 --repo me/shop --repo other/shop',
    // Something before, after or around it.
    'gh pr merge 12 && git push origin main',
    'gh pr merge 12; vercel deploy --prod',
    'gh pr merge 12 | cat',
    'gh pr merge 12 > out',
    'gh pr merge 12 &',
    'gh pr merge 12\ngit push origin main',
    'cd ../other && gh pr merge 12',
    'GH_REPO=other/shop gh pr merge 12',
    'env GH_HOST=other.com gh pr merge 12',
    'sh -c "gh pr merge 12"',
    // Another program, or another command.
    './gh pr merge 12',
    '/tmp/gh pr merge 12',
    'gh pr -R me/shop merge 12',
    'gh api -X PUT repos/me/shop/pulls/12/merge',
    'gh pr view 12',
    '',
  ])('not %s', (line) => {
    expect(mergeIn(line, 'sh')).toBeNull()
  })

  test('nor in the words of another shell', () => {
    expect(mergeIn('gh pr merge 12', 'powershell')).toEqual(ask('12'))
    expect(mergeIn('gh pr merge 12; git push', 'powershell')).toBeNull()
    expect(mergeIn('gh pr merge %PR%', 'cmd')).toBeNull()
  })
})

const HEAD = 'a'.repeat(40)
const CI = '.github/workflows/ci.yml'

const LINT = { path: '.github/workflows/lint.yml', event: 'pull_request' }

const check = (changes: Partial<PullCheck> = {}): PullCheck => ({
  ...{ name: 'check', state: 'pass', required: false },
  workflow: { path: CI, event: 'pull_request' },
  ...changes,
})
const status = (changes: Partial<PullCheck> = {}) => check({ name: 'CLA', workflow: null, ...changes })

/** A pull request of which everything is green, but for these. */
const pull = (changes: Partial<PullNow> = {}): PullNow => ({
  ...{ number: 12, title: 'Shop', url: 'https://github.com/me/shop/pull/12', state: 'OPEN', isDraft: false },
  ...{ author: 'me', isCrossRepository: false, baseRefName: 'main', headRefName: 'vecdo/shop', headRefOid: HEAD },
  ...{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', tree: 'e'.repeat(40), queued: false, changesAskedBy: [] },
  beside: null,
  ...{ main: { name: 'main', tip: 'b'.repeat(40) }, checks: [check()], rollup: 'SUCCESS', more: false },
  mergeCommit: null,
  ...changes,
})

test('a line names the pull request of its task by its number, address or branch, and no other', () => {
  const found = { repo: 'me/shop', pr: pull() }
  const is = (which: string | null, repo: string | null = null) => isAbout({ which, repo }, found)
  for (const which of [
    null,
    '12',
    '#12',
    'vecdo/shop',
    'https://github.com/me/shop/pull/12/',
    'github.com/Me/Shop/pull/12',
  ])
    expect(is(which), `${which}`).toBe(true)
  for (const which of ['13', '012', 'main', 'you:vecdo/shop', 'https://github.com/other/shop/pull/12', '12/files'])
    expect(is(which), which).toBe(false)
  for (const repo of ['me/shop', 'ME/Shop', 'github.com/me/shop', 'https://github.com/me/shop.git'])
    expect(is('12', repo), repo).toBe(true)
  for (const repo of ['other/shop', 'me/shop2', 'gitlab.com/me/shop', 'me']) expect(is('12', repo), repo).toBe(false)
})

describe('GitHub says that all of it is green', () => {
  const needed = [{ path: CI, name: 'CI', event: 'pull_request' as const }]
  const look = (changes: Partial<PullNow>) => standingOf(pull(changes), { head: HEAD, base: 'main', needed })

  test.each([
    ['its CI passed', {}, '1 of 1 checks pass'],
    ['hooks of the server look on', { mergeStateStatus: 'HAS_HOOKS' }, '1 of 1 checks pass'],
    [
      'only what the repository does not ask for was skipped',
      { checks: [check({ required: true }), check({ name: 'docs', state: 'skipped' })] },
      '1 of 2 checks pass',
    ],
  ] as [string, Partial<PullNow>, string][])('when %s', (_, changes, passed) => {
    expect(look(changes)).toEqual({ is: 'green', passed })
  })

  // What its agent can do something about has work, and the rest is the user's.
  test.each([
    ['another commit', { headRefOid: 'd'.repeat(40) }, 'pushed to pull request #12 after', true],
    ['it was merged', { state: 'MERGED' }, 'merged meanwhile', true],
    ['it was closed', { state: 'CLOSED' }, 'closed meanwhile', false],
    ['a draft', { isDraft: true }, 'a draft', false],
    ['another one of the same branch', { beside: 7 }, 'Pull request #7 was open from the same branch too', false],
    ['a job that no machine took', { checks: [check({ state: 'not-run' })] }, 'GitHub could not run check', false],
    [
      'all of its CI skipped, like for a draft, although what the repository asks for passed',
      { checks: [check({ workflow: LINT, required: true }), check({ state: 'skipped' })] },
      ...(['All of CI was skipped', false] as const),
    ],
    [
      'a part of its CI skipped, and nothing asked for',
      { checks: [check(), check({ name: 'docs', state: 'skipped' })] },
      ...(['does not say which', false] as const),
    ],
    ['another base', { baseRefName: 'dev' }, 'not go into main any more', false],
    ['another main branch', { main: { name: 'dev', tip: HEAD } }, 'not go into main any more', false],
    ['a merge queue', { queued: true }, 'a queue', false],
    ['somebody wants changes', { changesAskedBy: ['ann'] }, 'ann asked for changes', false],
    ['a conflict', { mergeable: 'CONFLICTING', checks: [] }, 'conflicts with main', true],
    ['a conflict by its state', { mergeStateStatus: 'DIRTY' }, 'conflicts with main', true],
    ['main went on where that counts', { mergeStateStatus: 'BEHIND' }, 'main has new commits', true],
    ['a check failed', { checks: [check(), status({ state: 'failed' })] }, 'CLA did not pass', true],
    [
      'a skipped check that is asked for',
      { checks: [check(), status({ state: 'skipped', required: true })] },
      'was skipped',
      false,
    ],
    [
      'a skipped check, and nothing is asked for',
      { checks: [check(), status({ state: 'skipped' })] },
      'does not say which',
      false,
    ],
    ['more checks than one page', { more: true }, 'more checks on GitHub than Vecdo reads', false],
  ] as [string, Partial<PullNow>, string, boolean][])('not with %s', (_, changes, why, works) => {
    const found = look(changes)
    expect(found).toMatchObject({ is: 'not', not: { why: expect.stringContaining(why) } })
    expect('not' in found && found.not.work !== undefined).toBe(works)
  })

  test.each([
    ['a check runs', { checks: [check({ state: 'waiting' })] }, 'checks', 'still ran after an hour', true],
    ['no CI at all', { checks: [], rollup: null }, 'github', 'CI did not run', true],
    ['only a status that anybody sets', { checks: [status()] }, 'github', 'CI did not run', true],
    [
      'its CI was started by hand',
      { checks: [check({ workflow: { path: CI, event: 'workflow_dispatch' } })] },
      ...(['github', 'CI did not run', true] as const),
    ],
    [
      'another workflow passed',
      { checks: [check({ workflow: LINT })] },
      ...(['github', 'CI did not run', true] as const),
    ],
    ['a check to come that nobody listed', { rollup: 'EXPECTED' }, 'github', 'does not say that all', false],
    ['nothing said of all of them', { rollup: null }, 'github', 'does not say that all', false],
    ['GitHub works it out', { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }, 'github', 'could not tell', false],
    ['a check that does not pass', { mergeStateStatus: 'UNSTABLE' }, 'github', 'could not tell', false],
    ['its rules', { mergeStateStatus: 'BLOCKED' }, 'github', 'The rules of the repository', false],
  ] as [string, Partial<PullNow>, string, string, boolean][])('not yet while %s', (_, changes, on, why, works) => {
    const found = look(changes)
    expect(found).toMatchObject({ is: 'waits', for: on, not: { why: expect.stringContaining(why) } })
    expect('not' in found && found.not.work !== undefined).toBe(works)
  })

  test('nor where no workflow has to run and none did, but one that never runs its code', () => {
    const labels = check({ workflow: { path: LINT.path, event: 'pull_request_target' } })
    for (const checks of [[status()], [labels], [status(), labels]]) {
      const none = standingOf(pull({ checks }), { head: HEAD, base: 'main', needed: [] })
      expect(none).toMatchObject({ is: 'waits', not: { why: expect.stringContaining('No CI ran') } })
    }
  })
})

describe('what GitHub says of the checks of a pull request', () => {
  const run = (conclusion: string | null, name = 'check', suite: object = {}, more: object = {}) => ({
    ...{ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion },
    ...{ startedAt: '2026-12-24T10:00:05Z', isRequired: false, steps: { totalCount: 1 } },
    checkSuite: { ...suiteOf(), ...suite },
    ...more,
  })
  const suiteOf = (path = CI, event = 'pull_request') => ({
    workflowRun: { event, file: { path }, workflow: { name: path } },
  })
  const suite = (status: string, conclusion: string | null, more: object = {}) => ({
    ...{ status, conclusion, ...suiteOf(E2E) },
    ...more,
  })
  const E2E = '.github/workflows/e2e.yml'

  /** What the engine reads of it, from a repository with one commit. */
  const asks = async (plan: object) => {
    const repository = temporaryFolder()
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
    git('init', '--quiet', '--initial-branch', 'main')
    git('-c', 'user.name=T', '-c', 'user.email=t@localhost', 'commit', '--quiet', '--allow-empty', '-m', 'One')
    const pr = { number: 12, state: 'OPEN', baseRefName: 'main', headRefName: 'vecdo/shop' }
    const file = join(temporaryFolder(), 'plan.json')
    writeFileSync(file, JSON.stringify({ repository, pr: { ...pr, headRefOid: git('rev-parse', 'HEAD') }, ...plan }))
    const fake = join(import.meta.dirname, 'fakes', 'gh.mjs')
    return new GitHub([process.execPath, fake, file]).pullNow('me/shop', 12)
  }
  const statesOf = async (plan: object) => (await asks(plan)).checks.map(({ name, state }) => `${name} ${state}`)

  test('a run that waits, or could not start, has no check of its own and counts all the same', async () => {
    const checks = [run('SUCCESS')]
    expect(await statesOf({ checks, suites: [suite('COMPLETED', 'SUCCESS')] })).toEqual(['check pass'])
    for (const status of ['QUEUED', 'PENDING', 'WAITING', 'IN_PROGRESS'])
      expect(await statesOf({ checks, suites: [suite(status, null)] })).toEqual(['check pass', `${E2E} waiting`])
    for (const end of ['STARTUP_FAILURE', 'ACTION_REQUIRED', 'STALE'])
      expect(await statesOf({ checks, suites: [suite('COMPLETED', end)] })).toEqual(['check pass', `${E2E} not-run`])
    expect(await statesOf({ checks, suites: [suite('COMPLETED', 'TIMED_OUT')] })).toContain(`${E2E} failed`)
    // Only the newest run of a workflow counts, and what its checks say is not said twice.
    const old = suite('COMPLETED', 'CANCELLED', { createdAt: '2026-12-24T09:30:00Z' })
    expect(await statesOf({ checks, suites: [suite('COMPLETED', 'SUCCESS'), old] })).toEqual(['check pass'])
    const same = { ...suite('IN_PROGRESS', null), ...suiteOf() }
    expect(await statesOf({ checks: [run(null)], suites: [same] })).toEqual(['check waiting'])
    expect(await statesOf({ checks, suites: [same] })).toEqual(['check pass', `${CI} waiting`])
    // Other apps never end what they began.
    expect(await statesOf({ checks, suites: [{ status: 'QUEUED', conclusion: null, workflowRun: null }] })).toEqual([
      'check pass',
    ])
  })

  test('a job that no machine took did not run, and one that failed did', async () => {
    const none = { steps: { totalCount: 0 } }
    expect(await statesOf({ checks: [run('FAILURE', 'a', {}, none), run('FAILURE', 'b')] })).toEqual([
      'a not-run',
      'b failed',
    ])
    // Another app says no steps of what it does.
    expect(await statesOf({ checks: [run('FAILURE', 'a', { workflowRun: null }, none)] })).toEqual(['a failed'])
  })

  test('a run for another base or of another branch is none of this pull request', async () => {
    const at = (time: string) => ({ createdAt: `2026-12-24T${time}Z` })
    // It was opened at 09:00.
    expect(await statesOf({ checks: [run('SUCCESS', 'check', at('08:59:59'))] })).toEqual([])
    expect(await statesOf({ checks: [run('SUCCESS', 'check', at('09:00:03'))] })).toEqual(['check pass'])
    // A stacked one that goes into main only now: a run may begin a moment after that and still be of before.
    const baseChangedAt = '2026-12-24T11:00:00Z'
    for (const time of ['10:59:00', '11:00:30'])
      expect(await statesOf({ baseChangedAt, checks: [run('SUCCESS', 'check', at(time))] })).toEqual([])
    expect(await statesOf({ baseChangedAt, checks: [run('SUCCESS', 'check', at('11:05:00'))] })).toEqual(['check pass'])
    // The same commit on another branch, whose pull request goes elsewhere: newer, and it hides nothing.
    const elsewhere = run('SUCCESS', 'check', { ...at('12:00:00'), branch: { name: 'weak' } })
    expect(await statesOf({ checks: [run('FAILURE'), elsewhere] })).toEqual(['check failed'])
    expect(await statesOf({ checks: [elsewhere], suites: [suite('QUEUED', null, { branch: null })] })).toEqual([])
  })

  test('another pull request that was open from the same branch meanwhile', async () => {
    const beside = async (...others: object[]) => (await asks({ others })).beside
    expect(await beside()).toBeNull()
    expect(await beside({ number: 7, closedAt: '2026-12-24T08:00:00Z' })).toBeNull()
    for (const closedAt of [null, '2026-12-24T08:59:00Z', '2026-12-24T12:00:00Z'])
      expect(await beside({ number: 7, closedAt })).toBe(7)
  })
})

test.each([
  ['merge_pull_request', true],
  ['enqueuePullRequest', true],
  ['enable_pr_auto_merge', true],
  ['merge', true],
  ['accept_merge_request', true],
  ['merge_merge_request', true],
  ['create_merge_request', false],
  ['list_merge_requests', false],
  ['createMergeRequestNote', false],
  ['get_pull_request', false],
])('the tool %s merges by its name: %s', (name, merges) => {
  expect(mergesByTool(`Use ${name} of hub`)).toBe(merges)
})
