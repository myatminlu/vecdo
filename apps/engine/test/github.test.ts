import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { GitHub } from '../src/github.ts'
import { temporaryFolder } from './helpers.ts'

/** A GitHub CLI that answers like `gh api --paginate … --jq …`, or fails like one that is not signed in. */
function fakeGh(answer: string, fails = false): string[] {
  const script = join(temporaryFolder(), 'gh.mjs')
  const lines = JSON.stringify(answer)
  writeFileSync(
    script,
    fails
      ? `process.stderr.write(${lines}); process.exit(4)`
      : `import { appendFileSync } from 'node:fs'
appendFileSync(${JSON.stringify(`${script}.calls`)}, JSON.stringify(process.argv.slice(2)) + '\\n')
process.stdout.write(${lines})`,
  )
  return [process.execPath, script]
}

test('the repositories of the GitHub account come from the GitHub CLI, the last pushed to first', async () => {
  const command = fakeGh(
    [
      '{"name":"me/docs","private":false,"pushedAt":"2026-11-01T10:00:00Z","url":"https://github.com/me/docs.git","description":null}',
      '{"name":"me/shop","private":true,"pushedAt":"2026-12-07T10:00:00Z","url":"https://github.com/me/shop.git","description":"The shop"}',
      'not json',
      '',
    ].join('\n'),
  )
  const github = new GitHub(command)
  const repos = await github.repos()
  expect(repos).toEqual([
    {
      name: 'me/shop',
      private: true,
      pushedAt: Date.parse('2026-12-07T10:00:00Z'),
      url: 'https://github.com/me/shop.git',
      description: 'The shop',
    },
    {
      name: 'me/docs',
      private: false,
      pushedAt: Date.parse('2026-11-01T10:00:00Z'),
      url: 'https://github.com/me/docs.git',
      description: null,
    },
  ])
  await github.repos() // kept for a while
  await github.repos(true) // asked again
  const calls = readFileSync(`${command[1]}.calls`, 'utf8').trim().split('\n')
  expect(calls).toHaveLength(2)
  expect(JSON.parse(calls[0] ?? '[]').slice(0, 2)).toEqual(['api', '--paginate'])
})

test('a pull request that is not there is told as none, by its branch and by its number, and trouble as trouble', async () => {
  const says = (words: string) => new GitHub(fakeGh(words, true)).pullRequestOf('me/shop', 12)
  expect(await says('no pull requests found for branch "next"\n')).toBeNull()
  const none = 'GraphQL: Could not resolve to a PullRequest with the number of 12. (repository.pullRequest)\n'
  expect(await says(none)).toBeNull()
  const gone = "GraphQL: Could not resolve to a Repository with the name 'me/shop'. (repository)\n"
  await expect(says(gone)).rejects.toThrow('GitHub did not answer')
})

test('who brings a pull request on comes with it in the same request, and an older GitHub CLI is asked without that', async () => {
  const is = { number: 12, title: 'B', url: 'https://x/12', state: 'OPEN', headRefName: 'b', headRefOid: 'one' }
  const of = async (more: object) => {
    const command = fakeGh(JSON.stringify({ ...is, ...more }))
    const { openedAt, mergesItself, review } = (await new GitHub(command).pullRequestOf('me/shop', 12)) ?? {}
    expect(readFileSync(`${command[1]}.calls`, 'utf8').trim().split('\n')).toHaveLength(1)
    return { openedAt, mergesItself, review }
  }
  const createdAt = '2026-12-27T10:00:00Z'
  const opened = { openedAt: Date.parse(createdAt) }
  // Nothing of it says that somebody else has to do something.
  expect(await of({ createdAt, autoMergeRequest: null, reviewDecision: '', reviewRequests: [] })).toEqual(opened)
  expect(await of({ autoMergeRequest: { enabledAt: createdAt }, reviewDecision: 'APPROVED' })).toEqual({
    mergesItself: true,
  })
  const asked = [{ __typename: 'User', login: 'su' }]
  for (const [reviewDecision, reviewRequests, review] of [
    ['REVIEW_REQUIRED', asked, 'asked'],
    ['', asked, 'asked'],
    // They were asked to look once more after they wanted changes.
    ['CHANGES_REQUESTED', asked, 'asked'],
    ['CHANGES_REQUESTED', [], 'changes'],
    ['REVIEW_REQUIRED', [], 'missing'],
    ['APPROVED', asked, undefined],
  ])
    expect(await of({ reviewDecision, reviewRequests })).toEqual({ review })
  // One that is over waits for nobody.
  const over = { state: 'MERGED', autoMergeRequest: { enabledAt: createdAt }, reviewDecision: 'REVIEW_REQUIRED' }
  expect(await of(over)).toEqual({})

  const script = join(temporaryFolder(), 'older.mjs')
  writeFileSync(
    script,
    `import { appendFileSync } from 'node:fs'
appendFileSync(${JSON.stringify(`${script}.calls`)}, process.argv.at(-1) + '\\n')
if (!process.argv.at(-1).includes('reviewRequests')) process.stdout.write(${JSON.stringify(JSON.stringify(is))})
else { process.stderr.write('Unknown JSON field: "autoMergeRequest"\\nAvailable fields:\\n  number\\n'); process.exit(1) }`,
  )
  const older = new GitHub([process.execPath, script])
  expect(await older.pullRequestOf('me/shop', 12)).toMatchObject({ number: 12, state: 'OPEN' })
  expect(await older.pullRequestOf('me/shop', 'b')).toMatchObject({ number: 12 })
  // Which is found out once.
  const calls = readFileSync(`${script}.calls`, 'utf8').trim().split('\n')
  expect(calls.map((fields) => fields.includes('reviewRequests'))).toEqual([true, false, false])
})

test('without the GitHub CLI or its sign-in the user is told what to do', async () => {
  await expect(new GitHub(['vecdo-no-such-gh']).repos()).rejects.toMatchObject({ code: 'not_found' })
  const notSignedIn = fakeGh('You are not logged into any GitHub hosts. To log in, run: gh auth login\n', true)
  await expect(new GitHub(notSignedIn).repos()).rejects.toMatchObject({
    code: 'unauthorized',
    message: expect.stringContaining('gh auth login'),
  })
  const broken = fakeGh('HTTP 502: Bad Gateway\n', true)
  await expect(new GitHub(broken).repos()).rejects.toMatchObject({ code: 'internal' })
})
