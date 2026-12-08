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
