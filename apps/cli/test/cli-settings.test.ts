import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EngineClient } from '@vecdo/client'
import { expect, onTestFinished, test } from 'vitest'
import { terminalSigner } from '../../engine/src/device-key.ts'
import { NOTES, setup } from './cli-setup.ts'

// What the user sets from the command line, for all projects and for one. Tasks and projects are in cli.test.ts.

test('the skills and the MCP servers that every agent gets', async () => {
  const { folder, repository, vecdo } = setup()
  // Only those Vecdo brings along at first.
  const own = (await vecdo('skills')).output
  expect(own).toContain('Brought along by Vecdo:\n  bug-fixing')
  expect(own).toContain('vecdo skills off <name>')
  const off = (await vecdo('skills', 'off', 'bug-fixing')).output
  expect(off).toMatch(/bug-fixing +off/)
  expect((await vecdo('skills', 'on', 'bug-fixing')).output).not.toMatch(/bug-fixing +off/)
  expect((await vecdo('skills', 'off', 'review')).output).toContain('There is no skill "review". There are: bug-fixing')
  const skill = (where: string, name: string) => {
    mkdirSync(join(where, name), { recursive: true })
    writeFileSync(join(where, name, 'SKILL.md'), `---\nname: ${name}\ndescription: How to ${name}.\n---\n`)
  }
  skill(join(folder, '.agents/skills'), 'review')
  skill(join(repository, '.agents/skills'), 'release')
  // The names stand in one column with those of Vecdo, the longest of which is code-implementation.
  const row = (name: string, about: string) => `  ${name.padEnd('code-implementation'.length)}  ${about}`
  expect((await vecdo('skills')).output).toContain(
    `For all projects, in ~/.agents/skills:\n${row('review', 'How to review.')}\nFor this project, in .agents/skills:\n${row('release', 'How to release.')}\n`,
  )
  // Any skill can be turned off now, also one of the user.
  expect((await vecdo('skills', 'off', 'review')).output).toMatch(/review +off/)
  await vecdo('skills', 'on', 'review')
  // From a folder, which is linked, and taken away again.
  const drafts = join(folder, 'drafts')
  skill(drafts, 'docs-writer')
  const linked = await vecdo('skills', 'add', join(drafts, 'docs-writer'))
  expect(linked.output).toContain('Added from')
  expect(linked.output).toContain(': docs-writer')
  expect((await vecdo('skills')).output).toContain(row('docs-writer', 'How to docs-writer.'))
  expect((await vecdo('skills', 'remove', 'docs-writer')).output).toContain('docs-writer is taken away.')
  expect((await vecdo('skills')).output).not.toContain('docs-writer')

  expect((await vecdo('mcp')).output).toContain('No MCP servers yet.')
  const notes = fileURLToPath(new URL('../../engine/test/fakes/notes-mcp.mjs', import.meta.url))
  const added = await vecdo('mcp', 'add', 'notes', '--', process.execPath, notes, 'stdio')
  // Like an agent, a program only starts in the data guard, which only exists on macOS and Windows 11 for now.
  const macOS = process.platform === 'darwin'
  if (macOS) {
    // Not trusted yet, so every tool asks.
    expect(added.output).toContain('notes  3 tools, all ask you first\n')
    expect(added.output).toContain('Agents get its tools from their next message on.')
    expect((await vecdo('mcp')).output).toMatch(/^notes {2}3 tools, all ask you first\n {2}\S*node .+\n$/)
  } else if (process.platform === 'win32') {
    // The Windows of GitHub has no guard: its MXC needs Windows 11.
    expect(added.output).toContain('This Windows has no data guard')
  } else {
    expect(added.output).toContain('can only run on macOS and Windows 11 for now')
  }
  const trusted = await vecdo('mcp', 'trust', 'notes')
  expect(trusted.output).toContain('Agents use the tools notes marks as only reading without asking.')
  if (macOS) expect(trusted.output).toContain('notes  3 tools, 2 ask you first\n')
  mkdirSync(join(folder, 'notes'))
  const given = await vecdo('mcp', 'folders', 'notes', join(folder, 'notes'))
  expect(given.output).toContain(`\n  may change files in ${NOTES}\n`)
  expect(given.output).toContain(`temporary folders, notes may change files in ${NOTES}.`)
  expect((await vecdo('mcp', 'folders', 'notes')).output).toContain('notes may change files only in its own folder')
  expect((await vecdo('mcp', 'add', 'notes', '--', 'other')).output).toContain('There is a server "notes" already')
  expect((await vecdo('mcp', 'add', 'Bad Name', '--', 'x')).output).toContain('Use small letters, digits and hyphens')
  expect((await vecdo('mcp', 'add', 'nothing')).output).toContain('Say what to start or where it is')
  expect((await vecdo('mcp', 'add', 'web', '--url', 'https://example.com/mcp', '--header', 'oops')).output).toContain(
    'A header looks like "Name: value"',
  )
  expect((await vecdo('mcp', 'login', 'notes')).output).toContain('notes is a program on this computer')
  expect((await vecdo('mcp', 'remove', 'notes')).output).toContain('Removed notes.')
  expect((await vecdo('mcp', 'remove', 'notes')).output).toContain('There is no MCP server "notes"')
}, 150_000)

test('the checks of a repository, found or set', async () => {
  const { repository, vecdo } = setup()
  expect((await vecdo('checks')).output).toBe(
    'No checks were found in this project. Set them, like: vecdo checks set "npm test"\n',
  )
  writeFileSync(join(repository, 'package.json'), JSON.stringify({ scripts: { test: 'node -e 1' } }))
  const intro = 'They run after an agent has changed something, and what fails goes back to the agent:'
  expect((await vecdo('checks')).output).toBe(`Found in the project. ${intro}\n  test: npm run test\n`)
  expect((await vecdo('checks', 'set', 'pnpm check', 'pnpm build')).output).toBe(
    `Set by you. ${intro}\n  pnpm check\n  pnpm build\n`,
  )
  expect((await vecdo('checks', 'off')).output).toContain('No checks run for this project.')
  expect((await vecdo('checks', 'auto')).output).toContain('  test: npm run test')
  expect((await vecdo('checks', 'set')).output).toContain('Say what to run')
  expect((await vecdo('checks', 'sometimes')).output).toContain('Unknown: checks sometimes')
}, 150_000)

test('who reviews a change', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const rest = 'reviews every change that is more than documentation, in a clean session, after the checks.\n'
  expect((await vecdo('review')).output).toBe(`The agent that did the work ${rest}`)
  expect((await vecdo('review', 'by', 'Parrot')).output).toBe(`echo Parrot (echo) ${rest}`)
  expect((await vecdo('review', 'by', 'same')).output).toBe(`The agent that did the work ${rest}`)
  expect((await vecdo('review', 'off')).output).toBe('Changes are not reviewed. Turn it on with: vecdo review on\n')
  expect((await vecdo('review', 'on')).output).toBe(`The agent that did the work ${rest}`)
  expect((await vecdo('review', 'by', 'Nobody')).output).toContain('There is no account "Nobody"')
  expect((await vecdo('review', 'sometimes')).output).toContain('Say "vecdo review on"')
}, 150_000)

test('the model that new tasks start with', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('models')).output).toMatch(/Echo\n {2}Echo echo {2}← new tasks\n/)
  expect((await vecdo('models', 'echo', 'echo', 'high')).output).toContain(
    'New tasks of Echo start with echo, effort high.',
  )
  expect((await vecdo('models')).output).toContain('← new tasks, high, set by you')
  expect((await vecdo('models', 'echo', 'other')).output).toContain('Echo has no model "other". It has: echo')
  expect((await vecdo('models', 'echo', 'echo', 'extreme')).output).toContain('The effort is one of')
  const started = await vecdo('new', 'Hello')
  expect(started.output).toContain('echo Parrot, echo, high')
  expect((await vecdo('models', 'echo', 'auto')).output).toContain('the default model of its CLI')
}, 150_000)

test('when agents ask, and what is always allowed', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const asking = (await vecdo('ask')).output
  expect(asking).toContain('They ask before pushing to other branches, merging or deploying.')
  expect(asking).toContain('They do not ask before pushing their own branch or opening its pull request.')
  expect(asking).toContain('A question waits until you answer.')
  const off = (await vecdo('ask', 'push', 'off')).output
  expect(off).toContain('They do not ask before pushing to other branches, merging or deploying.')
  expect((await vecdo('ask', 'after', '15')).output).toContain('A question waits 15 minutes, then the agent goes on')
  expect((await vecdo('ask', 'after', 'soon')).output).toContain('Say "vecdo ask after 15", in minutes')
  expect((await vecdo('ask', 'sometimes')).output).toContain('Say "vecdo ask push off"')
  expect((await vecdo('allowed')).output).toContain('Nothing is always allowed in shop.')
  const ran = await vecdo('new', 'run git push')
  expect(ran.output).toContain('I would run it now: git push')
  expect((await vecdo('allowed', 'remove', '1')).output).toContain('Say the number of one')
}, 150_000)

test('work goes on while the user is away, until the user says otherwise', async () => {
  const { vecdo } = setup()
  const at = (await vecdo('nonstop')).output
  expect(at).toContain(
    'goes on with the same account when the limit resets. At the end of the budget of an API key it waits',
  )
  expect(at).toContain('goes on when Vecdo runs again.')
  expect(at).toContain('The computer stays awake while agents work or wait for a limit')
  expect((await vecdo('nonstop', 'reset', 'off')).output).toContain('A task that a limit stopped waits for you.')
  expect((await vecdo('nonstop', 'restart', 'off')).output).toContain('waits for you: vecdo continue')
  expect((await vecdo('nonstop', 'awake', 'off')).output).toContain('The computer may go to sleep while agents work.')
  // Docker, as the owner asked on 2026-12-29: opened when work needs it, and closed again only when the user wants that.
  expect(at).toContain('Docker that is closed is opened when work needs it, with what the project uses in it.')
  expect((await vecdo('nonstop', 'docker', 'close')).output).toContain(', and closed again after the work.')
  expect((await vecdo('nonstop', 'docker', 'off')).output).toContain('Docker that is closed stays closed')
  expect((await vecdo('nonstop', 'docker', 'on')).output).toContain('with what the project uses in it.')
  expect((await vecdo('nonstop', 'docker', 'maybe')).output).toContain('"docker off"')
  // What tasks leave running, as the owner chose on 2027-01-02.
  expect(at).toContain('ends once nobody has used it for a while.')
  expect((await vecdo('nonstop', 'servers', 'off')).output).toContain('goes on until somebody ends it.')
  expect((await vecdo('nonstop', 'servers', 'on')).output).toContain('ends once nobody has used it for a while.')
  expect((await vecdo('nonstop', 'sometimes')).output).toContain('Say "vecdo nonstop reset off"')
}, 150_000)

test('automations are listed, started now and turned off from the command line', async () => {
  const { home, repository, vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('automations')).output).toContain('No automations yet. Make one in the app, under Automations.')
  // They are made in the app.
  const found = JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8'))
  // As the user, where there is no app: with the key of the terminal, which stands in for it.
  const client = await EngineClient.connect({ ...found, device: terminalSigner(home) })
  onTestFinished(() => client.close())
  const [account] = await client.request('account.list', {})
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  await client.request('automation.save', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Dependency check', prompt: 'Checked the dependencies.' },
    ...{ schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] }, accountId: account?.id ?? '', model: 'echo' },
  })
  const listed = (await vecdo('automations')).output
  expect(listed).toContain('1. Dependency check  Every weekday at 9:00 am · asks first · shop · Parrot echo')
  expect(listed).toMatch(/next .+9:00 am · not run yet/)
  expect((await vecdo('automations', 'run', 'dependency check')).output).toMatch(
    /Dependency check runs now: vecdo watch dependency-check-/,
  )
  expect((await vecdo('automations', 'off', '1')).output).toContain('Dependency check is off.')
  expect((await vecdo('automations')).output).toMatch(/off · last .+: ran/)
  expect((await vecdo('automations', 'on', 'Dependency check')).output).toContain('runs at its times again, from now')
  expect((await vecdo('automations', 'run', 'nightly')).output).toContain(
    'There is no automation "nightly". You have: "Dependency check"',
  )
}, 150_000)

test('the Decider is off at first, learns or is on when the user says, and keeps to a limit a day', async () => {
  const { vecdo } = setup()
  expect((await vecdo('decider')).output).toContain('The Decider is off: you answer the questions of agents.')
  const learning = (await vecdo('decider', 'learn')).output
  expect(learning).toContain('The Decider learns: it answers the questions of agents only for itself')
  expect(learning).toContain('It makes at most 100 decisions a day.')
  const on = (await vecdo('decider', 'on')).output
  expect(on).toContain('Production, deleting, money and access are always yours.')
  expect((await vecdo('decider', 'limit', 'unlimited')).output).toContain('It has no limit a day.')
  const others = (await vecdo('decider', 'second', 'others')).output
  expect(others).toContain('The agent that asked thinks.')
  expect(others).toContain('The second opinion: an agent of another family, with your accounts.')
  expect((await vecdo('decider', 'depth', 'deep')).output).toContain(
    'A council questions every answer it gives itself.',
  )
  expect((await vecdo('decider', 'sure', '90')).output).toContain('Less sure than 90%, it leaves the question to you.')
  expect((await vecdo('decider', 'sure', '20')).output).toContain('Say "vecdo decider sure 80", from 50 to 99.')
  expect((await vecdo('decider', 'limit', '0')).output).toContain('Say "vecdo decider limit 100"')
  expect((await vecdo('decider', 'sometimes')).output).toContain('Say "vecdo decider learn"')
  expect((await vecdo('decider', 'log')).output).toContain('The Decider has not thought about anything yet.')
}, 150_000)

test('an account gets another name and is removed, and an old task still names it', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  await vecdo('new', 'Fix the login')
  expect((await vecdo('accounts', 'rename', 'Parrot', 'Magpie')).output).toBe('Parrot is called Magpie now.\n')
  expect((await vecdo('accounts', 'rename', 'Magpie')).output).toContain('Say the new name')
  const removed = (await vecdo('accounts', 'remove', 'Magpie')).output
  expect(removed).toContain('Removed echo Magpie from Vecdo. Its old chats still name it.')
  expect(removed).toContain('Its sign-in stays in the folder of echo itself')
  expect((await vecdo('accounts')).output).toContain('No accounts yet')
  expect((await vecdo('watch', 'fix-the-login')).output).toContain('> Fix the login\necho Magpie, echo')
  expect((await vecdo('say', 'fix-the-login', 'More')).output).toContain('No account is signed in')
}, 150_000)

test('the secrets of a task are listed without their values, and one is removed by its name', async () => {
  const { home, vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  await vecdo('new', 'Fix the login')
  expect((await vecdo('secret', 'fix-the-login')).output).toBe('fix-the-login has no secrets.\n')
  // A secret is given in the app, or kept by an agent. Its value is made of parts: no password of anyone.
  const found = JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8'))
  const client = await EngineClient.connect({ ...found, device: terminalSigner(home) })
  onTestFinished(() => client.close())
  const [chat] = await client.request('chat.list', {})
  const chatId = chat?.id ?? ''
  const value = ['Xy7', 'pq9', 'Zz4'].join('-')
  await client.request('secret.add', { chatId, name: 'test-admin', value })
  await client.request('secret.add', { chatId, name: 'staging-db', value: `${value}-2` })
  const listed = (await vecdo('secret', 'fix-the-login')).output
  expect(listed).toContain('🔑 test-admin (hidden) · from you')
  expect(listed).toContain('🔑 staging-db (hidden) · from you')
  expect(listed).toContain('Remove it: vecdo secret rm')
  expect(listed).not.toContain(value)

  const which = await vecdo('secret', 'rm', 'fix-the-login')
  expect(which.output).toBe('Which one: vecdo secret rm fix-the-login <name>\n')
  expect(which.code).toBe(1)
  const removed = await vecdo('secret', 'rm', 'fix-the-login', 'test-admin')
  expect(removed.output).toBe('Removed test-admin. The agent of fix-the-login can no longer read it.\n')
  expect(removed.code).toBe(0)
  // Only that one is gone, with its value: the other stays as it was.
  expect((await client.request('secret.list', { chatId })).map(({ name }) => name)).toEqual(['staging-db'])
  expect((await client.request('secret.reveal', { chatId, name: 'staging-db' })).value).toBe(`${value}-2`)
  await expect(client.request('secret.reveal', { chatId, name: 'test-admin' })).rejects.toThrow('no such secret')
  const again = await vecdo('secret', 'rm', 'fix-the-login', 'test-admin')
  expect(again.output).toBe('fix-the-login has no secret "test-admin". Its secrets: vecdo secret fix-the-login\n')
  expect(again.code).toBe(1)
  // Words that are no name of a secret are explained in one line too, whatever is asked of them.
  for (const what of ['rm', 'reveal', 'copy']) {
    const wrong = await vecdo('secret', what, 'fix-the-login', 'Not A Name')
    expect(wrong.output).toBe('fix-the-login has no secret "Not A Name". Its secrets: vecdo secret fix-the-login\n')
    expect(wrong.code).toBe(1)
  }
  expect((await vecdo('secret', 'rm', 'missing', 'x')).output).toContain('There is no task "missing"')
  expect((await vecdo('--help')).output).toContain(
    'vecdo secret rm <task> <name>           remove one that is no longer needed. Its agent can no longer read it',
  )
}, 150_000)
