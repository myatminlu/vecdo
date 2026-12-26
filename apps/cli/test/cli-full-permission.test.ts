import { expect, test, vi } from 'vitest'
import { SLOW_MS, setup } from './cli-setup.ts'

// Full permission from the command line, with an engine of its own: the risk comes first, then nothing waits, what is the
// user's is set aside for them, and what was done can be read afterwards. How each of them is written is in
// full-permission.test.ts.

test('the risk is told before full permission is on, and one project can keep asking', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  // Nobody has said it yet, so agents ask.
  expect((await vecdo('ask')).output).toContain('Full permission is off.')
  const told = (await vecdo('ask', 'full', 'on')).output
  expect(told).toContain('Nobody looks at a step before it runs.')
  expect(told).toContain('Nothing has changed yet. Turn it on: vecdo ask full on --anyway')
  expect((await vecdo('ask')).output).toContain('Full permission is off.')

  const on = (await vecdo('ask', 'full', 'on', '--anyway')).output
  expect(on).toContain('Full permission is on.')
  // The risk stays where the user reads what agents may do, and a question about the work holds up nothing for long.
  expect(on).toContain('Nobody looks at a step before it runs.')
  expect(on).toContain('A question waits 15 minutes, then the agent goes on')
  expect((await vecdo('ask', 'publish', 'off')).output).toContain(
    'You turned off being asked before publishing, so agents do that too.',
  )

  expect((await vecdo('ask', 'full', 'off', '--project', '.')).output).toBe('Full permission is off in shop.\n')
  expect((await vecdo('ask')).output).toContain('Not so in shop.')
  // There it asks as before, and waits.
  const asks = vecdo('new', 'run gh pr merge 12 --squash')
  await vi.waitFor(
    async () => expect((await vecdo('decisions')).output).toContain('Merge the pull request?\ngh pr merge 12 --squash'),
    { timeout: SLOW_MS, interval: 200 },
  )
  await vecdo('answer', 'run-gh-pr-merge-12', '1')
  expect((await asks).output).toContain('I would run it now: gh pr merge 12 --squash')
  // As in the settings, that is on again here, so the risk comes first here too.
  expect((await vecdo('ask', 'full', 'settings', '--project', '.')).output).toContain('Nothing has changed yet.')
  expect((await vecdo('ask', 'full', 'settings', '--project', '.', '--anyway')).output).toContain(
    'Full permission is on in shop, as in the settings.',
  )
}, 150_000)

test('nothing waits, what is the user’s is set aside for them, and what was done can be read', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  await vecdo('ask', 'full', 'on', '--anyway')
  expect((await vecdo('log')).output).toBe('Nothing was done without asking yet.\n')

  const ran = (await vecdo('new', 'run ./build.sh')).output
  expect(ran).toContain('I would run it now: ./build.sh')
  expect(ran).toContain('Done without asking · 1: Run a script that Vecdo cannot read first. See them: vecdo log')
  const merges = (await vecdo('new', 'run gh pr merge 12 --squash')).output
  expect(merges).toContain('This is not possible now, so it has not been done.')
  expect(merges).not.toContain('Waiting for you')
  await vecdo('new', 'run gh release create v1.0')

  // No agent waits, and what they did not do is one step for the user.
  expect((await vecdo('decisions')).output).toBe(
    'Nobody waits for you.\nSet aside for you: 2. No agent waits for it. vecdo aside\n',
  )
  const { output } = await vecdo('aside')
  expect(output).toContain('Set aside for you · 2')
  const idOf = (title: string) => new RegExp(`^(\\S{4,}) {2}${title} `, 'm').exec(output)?.[1] ?? ''
  const merge = idOf('Merge the pull request')
  expect((await vecdo('aside', merge)).output).toContain('gh pr merge 12 --squash\nIt merges into what others use.')
  expect((await vecdo('aside', 'drop', merge)).output).toContain('Dropped. Its task does not do it.')
  expect((await vecdo('aside')).output).toContain('Set aside for you · 1')
  // Where no app is known, like on a server, the terminal lets a task do one.
  const release = await vecdo('aside', 'do', idOf('Publish a release'))
  expect(release.output).toContain('gh release create v1.0')
  expect(release.output).toContain('You let its task do it, once.')
  expect((await vecdo('aside', 'do')).output).toContain('Say which, like "vecdo aside do 3f9a".')

  // The log has what was done and not what was set aside, for a person and for a program.
  const log = (await vecdo('log')).output
  expect(log).toContain('Run a script that Vecdo cannot read first')
  expect(log).toContain('./build.sh')
  expect(log).not.toContain('gh pr merge')
  expect((await vecdo('log', 'nowhere')).output).toBe('Nothing that was done without asking has "nowhere".\n')
  const [first] = (await vecdo('log', 'build', '--json')).output.trim().split('\n')
  expect(JSON.parse(first ?? '')).toMatchObject({ project: 'shop', command: './build.sh', unread: true })
}, 150_000)
