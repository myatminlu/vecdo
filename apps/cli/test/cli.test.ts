import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EngineClient } from '@vecdo/client'
import { expect, onTestFinished, test, vi } from 'vitest'
import { terminalSigner } from '../../engine/src/device-key.ts'
import { notOnWindowsYet } from '../../engine/test/helpers.ts'
import { parseAnswer } from '../src/answer.ts'
import { taskName } from '../src/tasks.ts'
import { NOTES, SLOW_MS, setup } from './cli-setup.ts'

test('a task from the first command to the last', async () => {
  const { home, repository, vecdo } = setup()
  expect((await vecdo('accounts')).output).toContain('No accounts yet')
  expect((await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')).output).toContain('Added echo Parrot')
  expect((await vecdo('accounts')).output).toMatch(/echo +Parrot/)

  const started = await vecdo('new', 'Fix the login')
  expect(started.code).toBe(0)
  expect(started.output).toContain('Task fix-the-login in shop')
  expect(started.output).toContain('> Fix the login\necho Parrot, echo\n\nFix the login\n\nDone.')
  const folder = /Folder (.+)/.exec(started.output)?.[1] ?? ''
  expect(existsSync(join(folder, 'README.md'))).toBe(true)

  const more = await vecdo('say', 'fix-the-login', 'and', 'logout')
  expect(more.output).toContain('> and logout')
  expect(more.output).not.toContain('> Fix the login') // only the new part

  // Once Vecdo knows that nothing in it is open, like whether its project is on GitHub.
  const isDone = async () =>
    expect((await vecdo('tasks')).output).toMatch(/shop .*\n +fix-the-login +done +echo Parrot\n/)
  await vi.waitFor(isDone, { timeout: SLOW_MS, interval: 300 })
  const all = (await vecdo('watch', 'fix-the-login')).output
  expect(all).toContain('> Fix the login')
  expect(all).toContain('> and logout')
  expect(execFileSync('git', ['-C', repository, 'status', '--porcelain']).toString()).toBe('')

  expect((await vecdo('quit')).output).toContain('The engine is stopped')
  expect((await vecdo('quit')).output).toContain('was not running')
  expect((await vecdo('tasks')).output).toContain('fix-the-login') // starts the engine again
  expect(readFileSync(join(home, 'engine.log'), 'utf8')).toContain('is listening')
}, 150_000)

test('what the user hid or archived in the app has a list of its own, and a message shows a hidden task again', async () => {
  const { home, vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  await vecdo('new', 'Fix the login')
  await vecdo('new', 'Tidy the docs')
  const asks = vecdo('new', 'ask Which colour? | Red | Blue')
  const waits = async () => expect((await vecdo('decisions')).output).toContain('Which colour?\n  1  Red')
  await vi.waitFor(waits, { timeout: SLOW_MS, interval: 300 })
  expect((await vecdo('tasks', '--hidden')).output).toBe('Nothing is hidden.\n')
  expect((await vecdo('tasks', '--archived')).output).toBe('Nothing is archived.\n')

  // As in the app, for which the key of the terminal stands in where there is none.
  const found = JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8'))
  const client = await EngineClient.connect({ ...found, device: terminalSigner(home) })
  onTestFinished(() => client.close())
  const idOf = async (name: string) =>
    (await client.request('workspace.list', {})).find((workspace) => taskName(workspace) === name)?.id ?? ''
  const login = await idOf('fix-the-login')
  await client.request('workspace.hide', { workspaceIds: [login, await idOf('ask-which-colour-red')], hidden: true })
  await client.request('workspace.archive', { id: await idOf('tidy-the-docs') })
  const all = (await vecdo('tasks')).output
  expect(all).not.toMatch(/fix-the-login|ask-which|tidy-the-docs/)
  expect(all).toContain('2 more that you hid: vecdo tasks --hidden')
  expect(all).toContain('1 archived: vecdo tasks --archived')
  const hidden = (await vecdo('tasks', '--hidden')).output
  expect(hidden).toMatch(/fix-the-login +done +echo Parrot\n/)
  expect(hidden).toMatch(/ask-which-colour-red +needs you +echo Parrot +Which colour\?\n/)
  expect((await vecdo('tasks', '--archived')).output).toMatch(
    /tidy-the-docs +archived +echo Parrot +at \d+:\d\d [ap]m\n/,
  )
  // What waited there when they hid it is no news, and it is said that there is more.
  const nobody = (await vecdo('decisions')).output
  expect(nobody).toContain('Nobody waits for you.\n\n1 more in tasks that you hid. See them: vecdo tasks --hidden')

  // It is found by its name as before, and what the user says to it shows it again. An answer does not.
  expect((await vecdo('answer', 'ask-which-colour-red', '2')).output).toContain('Which colour? Blue')
  await asks
  await vecdo('say', 'fix-the-login', 'and', 'logout')
  const after = (await vecdo('tasks')).output
  expect(after).toMatch(/fix-the-login +done/)
  expect(after).toContain('1 more that you hid')
}, 150_000)

test('a task waits for the user and goes on after the answer', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
  const task = vecdo('new', 'ask Which colour? | Red | Blue')
  const waiting = async () => {
    const { output } = await vecdo('decisions')
    expect(output).toContain('Which colour?\n  1  Red\n  2  Blue')
  }
  await vi.waitFor(waiting, { timeout: SLOW_MS, interval: 300 })
  expect((await vecdo('tasks')).output).toMatch(/ask-which-colour-red +needs you +echo Parrot +Which colour\?\n/)
  expect((await vecdo('answer', 'ask-which-colour-red', '2')).output).toContain('Which colour? Blue')
  const { output } = await task
  expect(output).toContain('Waiting for you\nWhich colour?\n  1  Red')
  expect(output).toContain('Answer with: vecdo answer ask-which-colour-red')
  expect(output).toContain('Answer: Blue')
  expect(output).toContain('You said: Blue\n\nDone.')

  const push = vecdo('say', 'ask-which-colour-red', 'run git push origin main')
  const asksToPush = async () =>
    expect((await vecdo('decisions')).output).toContain('Push to the server?\ngit push origin main\n  1  Allow')
  await vi.waitFor(asksToPush, { timeout: SLOW_MS, interval: 300 })
  await vecdo('answer', 'ask-which-colour-red', 'after', 'lunch')
  expect((await push).output).toContain('The user did not allow this. They said: after lunch')
  expect((await vecdo('answer', 'ask-which-colour-red', '1')).output).toContain('does not wait for an answer')

  // Stopping the engine does not wait for an answer either.
  const left = vecdo('say', 'ask-which-colour-red', 'run git push origin main')
  await vi.waitFor(asksToPush, { timeout: SLOW_MS, interval: 300 })
  expect((await vecdo('quit')).output).toContain('The engine is stopped')
  expect((await left).code).toBe(1)
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
}, 150_000)

test('what the user has to do outside Vecdo is among the decisions until it is done', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  // Longer than this test may take: the job ends with the engine, never by itself while the commands still look.
  const task = vecdo('new', 'job 600000 Watch the keychain | Allow the dialog of macOS')
  const waits = async () =>
    expect((await vecdo('decisions')).output).toContain('Allow the dialog of macOS\nFor you to do\n')
  await vi.waitFor(waits, { timeout: SLOW_MS, interval: 300 })
  // There is nothing to answer.
  expect((await vecdo('decisions')).output).not.toContain('Answer with')
  expect((await vecdo('tasks')).output).toMatch(/job-600000\S* +needs you +echo Parrot +Allow the dialog of macOS\n/)
  await vecdo('quit')
  await task
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
}, 150_000)

test('work that was cut off goes on with one command', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  // Cut off, it waits for "continue" here. That it goes on by itself is tested in the engine.
  await vecdo('nonstop', 'restart', 'off')
  expect((await vecdo('continue')).output).toContain('Nothing was cut off')
  const cut = [vecdo('new', 'ask One? | Yes'), vecdo('new', 'ask Two? | Yes')]
  const bothWait = async () => expect((await vecdo('decisions')).output).toMatch(/One\?.*Two\?|Two\?.*One\?/s)
  await vi.waitFor(bothWait, { timeout: SLOW_MS, interval: 300 })
  await vecdo('quit')
  await Promise.all(cut)

  expect((await vecdo('tasks')).output).toMatch(
    /ask-one-yes +stopped by a problem +echo Parrot +Cut off when Vecdo ended.*Go on .*: vecdo continue/s,
  )
  const { output } = await vecdo('continue')
  expect(output).toContain('ask-one-yes goes on.')
  expect(output).toContain('ask-two-yes goes on.')
  const bothDone = async () => expect((await vecdo('tasks')).output.match(/-yes +done /g)).toHaveLength(2)
  await vi.waitFor(bothDone, { timeout: SLOW_MS, interval: 300 })
  const again = (await vecdo('continue', 'ask-one-yes')).output
  expect(again).toContain('> Go on where you stopped.')
  expect(again).not.toContain('cut off') // only the first time
}, 150_000)

test('everything that works is paused with one command, and goes on with another', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('pause')).output).toContain('No task works now.')
  expect((await vecdo('resume')).output).toContain('Nothing is paused.')
  const watching = [vecdo('new', 'ask One? | Yes'), vecdo('new', 'ask Two? | Yes')]
  const bothWait = async () => expect((await vecdo('decisions')).output).toMatch(/One\?.*Two\?|Two\?.*One\?/s)
  await vi.waitFor(bothWait, { timeout: SLOW_MS, interval: 300 })

  const paused = (await vecdo('pause')).output
  expect(paused).toMatch(
    /Paused: ask-(one|two)-yes, ask-(one|two)-yes\. 2 questions are kept\. Follow-ups and automations/,
  )
  expect(paused).toContain('Go on with everything: vecdo resume')
  // Who watched them hears that they are paused, and their questions wait for nobody meanwhile.
  for (const { output } of await Promise.all(watching)) {
    expect(output).toContain('Paused by you. Its question is kept and comes back when it goes on.')
  }
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
  expect((await vecdo('tasks')).output).toMatch(/ask-one-yes +paused.*Go on with what is paused: vecdo resume/s)

  // One of them by its name: everything else stays held, until all of it is resumed. It is asked again what it had asked
  // before, so it does not work yet, and the answer says so.
  const first = (await vecdo('resume', 'ask-one-yes')).output
  expect(first).toContain('ask-one-yes goes on later: It waits for your answer.')
  expect(first).not.toContain('Going on:')
  expect(first).toContain('Everything else is still held, like follow-ups and automations. End that: vecdo resume')
  const rest = (await vecdo('resume')).output
  expect(rest).toContain('ask-two-yes goes on later: It waits for your answer.')
  expect(rest).not.toContain('ask-one-yes')
  expect(rest).not.toContain('still held')
  // The questions are back, and the tasks go on with the answers.
  await vi.waitFor(bothWait, { timeout: SLOW_MS, interval: 300 })
  await vecdo('answer', 'ask-one-yes', '1')
  await vecdo('answer', 'ask-two-yes', '1')
  const bothDone = async () => expect((await vecdo('tasks')).output.match(/-yes +done /g)).toHaveLength(2)
  await vi.waitFor(bothDone, { timeout: SLOW_MS, interval: 300 })

  // One task by its name: nothing else is held, and "continue" resumes it too.
  const one = vecdo('say', 'ask-one-yes', 'ask Three? | Yes')
  const asksThree = async () => expect((await vecdo('decisions')).output).toContain('Three?')
  await vi.waitFor(asksThree, { timeout: SLOW_MS, interval: 300 })
  expect((await vecdo('pause', 'ask-one-yes')).output).toMatch(/^Paused: ask-one-yes\. One question is kept\.\n/)
  await one
  const again = (await vecdo('continue', 'ask-one-yes')).output
  expect(again).toContain('ask-one-yes goes on later: It waits for your answer.')
  await vi.waitFor(asksThree, { timeout: SLOW_MS, interval: 300 })
}, 150_000)

test('a task is marked as done with one command, which ends what runs there only once the user said so', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  await vecdo('new', 'Add the login')
  // Nothing runs there, so it is done at once.
  const quiet = await vecdo('enough', 'add-the-login')
  expect(quiet).toMatchObject({ code: 0 })
  expect(quiet.output).toContain('Marked add-the-login as done. ')
  expect(quiet.output).toContain('Take it back: vecdo enough add-the-login undo')
  expect((await vecdo('enough', 'add-the-login')).output).toContain('add-the-login is marked as done already.')
  expect((await vecdo('enough', 'add-the-login', 'undo')).output).toContain('add-the-login is as it was before.')

  const working = vecdo('new', 'job 3600000 Building the app')
  const task = 'job-3600000-building-the'
  const isAtIt = async () => (await vecdo('tasks')).output.includes(`${task}  watching`)
  await vi.waitFor(async () => expect(await isAtIt()).toBe(true), { timeout: SLOW_MS, interval: 300 })
  // Nobody is there to be asked, as in a script: it says what would end, and how, and nothing has happened.
  const told = await vecdo('enough', task)
  expect(told.code).toBe(1)
  const ends = '“Building the app”, for which its agent waits'
  expect(told.output).toBe(
    `Nothing has changed yet. This ends with it, and undo does not start it again:\n  ${ends}\nMark it as done all the same: vecdo enough ${task} --anyway\n`,
  )
  expect(await isAtIt()).toBe(true)
  const done = await vecdo('enough', task, '--anyway')
  expect(done.code).toBe(0)
  expect(done.output).toBe(
    `Marked ${task} as done. This ended with it, and undo does not start it again: ${ends}. It goes on only when you write there what you want. Take it back: vecdo enough ${task} undo\n`,
  )
  // Who watched it hears that it ended.
  await working
  expect(await isAtIt()).toBe(false)
}, 150_000)

test('rules and notes', async () => {
  const { vecdo, pipe } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await pipe('Use tabs.', 'edit', 'rules')).output).toContain('Saved the rules for shop.')
  expect((await pipe('Use tabs.', 'edit', 'rules')).output).toContain('Nothing changed.')
  expect((await pipe('Be nice.', 'edit', 'rules', '--all')).output).toContain('Saved the rules for all projects.')
  expect(await vecdo('edit', 'rules')).toMatchObject({ code: 1, output: expect.stringContaining('is empty') })
  expect(await vecdo('edit', 'tasks')).toMatchObject({ code: 1, output: expect.stringContaining('You can edit') })
  await vecdo('new', 'Fix the login')
  const project = (await vecdo('notes')).output
  expect(project).toContain('--- rules.md\nUse tabs.')
  expect(project).toContain('`vecdo/fix-the-login`, last turn finished')
  expect((await vecdo('notes', 'fix-the-login')).output).toMatch(/--- brief\.md.*Fix the login.*--- progress\.md/s)
}, 150_000)

test('effort and the changes of a task from the command line', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const started = await vecdo('new', 'Fix it', '-e', 'high')
  expect(started.output).toContain('> Fix it\necho Parrot, echo, high')
  expect((await vecdo('say', 'fix-it', 'more')).output).toContain('echo Parrot, echo, high') // it stays
  expect((await vecdo('say', 'fix-it', 'more', '-e', 'max')).output).toContain('Echo has no effort "max"')
  expect((await vecdo('say', 'fix-it', 'more', '-e', 'loud')).output).toContain('The effort is one of: low, medium')
  expect((await vecdo('diff', 'fix-it')).output).toContain('Nothing has changed yet.')
  const folder = /Folder (.+)/.exec(started.output)?.[1] ?? ''
  writeFileSync(join(folder, 'README.md'), 'changed\n')
  const { output } = await vecdo('diff', 'fix-it')
  expect(output).toContain('-x\n\\ No newline at end of file\n+changed')
}, 150_000)

test('without an app the terminal takes over what was allowed before the devices had keys, and says what', async () => {
  const { home, vecdo } = setup()
  expect((await vecdo('ask')).output).not.toContain('Vecdo keeps')
  await vecdo('quit')
  // As a version before the keys left it: a setting of what agents may do, which no device signed.
  const Database = createRequire(new URL('../../engine/package.json', import.meta.url))('better-sqlite3')
  const db = new Database(join(home, 'data.db'))
  db.prepare("insert or replace into setting (key, value) values ('review', 'false')").run()
  db.close()
  const first = (await vecdo('ask')).output
  expect(first).toContain(
    'Vecdo keeps what you allowed before, now with the key of this terminal:\n  Stop reviewing the work of agents',
  )
  expect((await vecdo('ask')).output).not.toContain('Vecdo keeps')
}, 150_000)

test('a typed answer is a number, several numbers or own words', () => {
  const options = ['Red', 'Blue', 'Green'].map((label) => ({ label, description: null }))
  expect(parseAnswer({ options, multiple: false }, ' 2 ')).toBe('Blue')
  expect(parseAnswer({ options, multiple: true }, '1, 3')).toBe('Red, Green')
  expect(parseAnswer({ options, multiple: false }, '1, 3')).toBe('1, 3')
  expect(parseAnswer({ options, multiple: false }, '7')).toBe('7')
  expect(parseAnswer({ options, multiple: false }, '2 colours, red first')).toBe('2 colours, red first')
  expect(parseAnswer({ options: [], multiple: false }, 'အပြာရောင်')).toBe('အပြာရောင်')
})

test('mistakes are explained in one line', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const mistakes: [string[], string][] = [
    [['nonsense'], 'Unknown command "nonsense"'],
    [['new'], 'Say what to do'],
    [['new', 'x', '-a', 'Nobody'], 'There is no account "Nobody". You have: echo/Parrot'],
    [['new', 'x', '-p', tmpdir()], 'holds the data of Vecdo'], // a folder without git, but with the data inside
    [['say', 'missing', 'x'], 'There is no task "missing"'],
    [['accounts', 'add', 'copilot', 'X'], 'Say which agent and a name'],
    [['auto-switch', 'maybe'], 'auto-switch on'],
    [['accounts', '--wrong'], "Unknown option '--wrong'"],
  ]
  for (const [args, message] of mistakes) {
    const { code, output } = await vecdo(...args)
    expect(output).toContain(message)
    expect(output).not.toContain('    at ') // no stack trace
    expect(code, args.join(' ')).toBe(1)
  }
}, 150_000)

test('a folder without git works like a repository, and apply puts a task into it', async () => {
  const { folder, vecdo } = setup()
  const plain = join(folder, 'notes')
  mkdirSync(plain)
  writeFileSync(join(plain, 'ideas.md'), 'Ideas\n')
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const started = await vecdo('new', 'Hello', '-p', plain)
  expect(started.output).toContain('Task hello in notes')
  expect(started.output).toContain('Hello\n\nDone.')
  expect((await vecdo('tasks')).output).toContain(`notes ${plain}, no git`)
  expect((await vecdo('apply', 'hello')).output).toContain(`${NOTES} has all changes of this task already.`)
  expect(existsSync(join(plain, '.git'))).toBe(false)
  await vecdo('new', 'In the repository')
  expect((await vecdo('apply', 'in-the-repository')).output).toContain('shop is a repository: merge the branch')
}, 150_000)

test('a task on a new branch from another one, or on one that is there already', async () => {
  const { repository, vecdo } = setup()
  execFileSync('git', ['-C', repository, 'branch', 'feature'])
  execFileSync('git', ['-C', repository, 'branch', 'idle'])
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('new', 'From it', '--from', 'feature')).output).toContain('Task from-it in shop')
  expect((await vecdo('new', 'Go on', '--branch', 'feature')).output).toContain('Task feature in shop')
  const branches = (await vecdo('branches')).output
  expect(branches).toMatch(/ {2}feature +\d+m +the task feature\n/)
  expect(branches).toMatch(/ {2}main +\d+m +checked out in the repository\n/)
  expect(branches).toMatch(/ {2}vecdo\/from-it +\d+m +the task from-it\n/)
  expect(branches).toMatch(/ {2}idle +\d+m +merged\n/) // nobody has it, and all of it is in main
  expect(branches).toMatch(/\n\nA task can go on with one that nobody has: vecdo new "what to do" --branch <name>\n$/)
  const again = await vecdo('new', 'Again', '--branch', 'feature')
  expect(again.code).toBe(1)
  // By the name that the user sees, which is "Go on" until the agent of that task wrote a title.
  expect(again.output).toMatch(/feature is checked out in the folder of the task ".+"\. Git lets only one folder/)
}, 150_000)

test('a folder without git gets git when you say so, and apply can be undone', async () => {
  const { folder, vecdo } = setup()
  // The name of the user for the first commit, in the home folder of the test.
  writeFileSync(join(folder, '.gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n')
  const plain = join(folder, 'notes')
  mkdirSync(plain)
  writeFileSync(join(plain, 'ideas.md'), 'Ideas\n')
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const started = await vecdo('new', 'Hello', '-p', plain)
  writeFileSync(join(/Folder (.+)/.exec(started.output)?.[1] ?? '', 'plan.md'), 'Plan\n')
  expect((await vecdo('git', 'connect', '-p', plain)).output).toContain(
    `These tasks have changes that are not in ${NOTES} yet, so it has no git yet:\n  hello: plan.md`,
  )
  expect(existsSync(join(plain, '.git'))).toBe(false)
  expect((await vecdo('apply', 'hello')).output).toContain(`Put into ${NOTES}: plan.md`)
  expect((await vecdo('apply', 'hello', '--undo')).output).toContain(`Removed from ${NOTES}: plan.md`)
  expect(existsSync(join(plain, 'plan.md'))).toBe(false)
  await vecdo('apply', 'hello')
  const connected = (await vecdo('git', 'connect', '-p', plain)).output
  expect(connected).toContain(`${NOTES} has git now, on the branch `)
  expect(connected).toMatch(/has git now, on the branch \S+, with a first commit of its files\./)
  expect(execFileSync('git', ['-C', plain, 'ls-files'], { encoding: 'utf8' })).toBe('ideas.md\nplan.md\n')
  expect((await vecdo('git', 'connect', '-p', plain)).output).toContain(`${NOTES} has git already.`)
}, 150_000)

test('a project knows the other repositories of its product, which its agents read', async () => {
  const { folder, vecdo } = setup()
  const backend = join(folder, 'shop-api')
  mkdirSync(backend)
  expect((await vecdo('repos')).output).toContain(
    'shop has no other repositories. Add one, like: vecdo repos add ../backend',
  )
  const added = (await vecdo('repos', 'add', backend)).output
  expect(added).toContain('shop is one part of a product.')
  expect(added).toContain('shop-api')
  expect((await vecdo('repos', 'add', join(folder, 'missing'))).output).toContain('There is no folder')
  expect((await vecdo('repos', 'remove', backend)).output).toContain('shop has no other repositories.')
}, 150_000)

notOnWindowsYet(
  'repositories with chats of Claude Code are brought in, and their chats are listed',
  async () => {
    const { folder, repository, vecdo } = setup()
    // A chat of Claude Code in its own folder, below the home folder of this test.
    const chats = join(folder, '.claude/projects', repository.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(chats, { recursive: true })
    const lines = [
      { type: 'ai-title', aiTitle: 'Fix the login', sessionId: 's1' },
      { type: 'user', cwd: repository, sessionId: 's1', message: { role: 'user', content: 'Fix it' } },
    ]
    writeFileSync(join(chats, 's1.jsonl'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
    expect((await vecdo('import')).output).toMatch(
      /^1 repository has chats, 1 is not added yet:\n {2}shop +1 chat +\d+m {2}Claude · ~\/shop\n/,
    )
    expect((await vecdo('import', 'shop')).output).toContain('Added shop, 1 chat.')
    expect((await vecdo('import')).output).toMatch(/0 are not added yet:\n.*· ~\/shop · added\n/s)
    expect((await vecdo('import', 'nothing')).output).toContain('No repository with chats is called "nothing"')
    expect((await vecdo('chats')).output).toMatch(/^ {2}1 +\d+m {2}Claude +Fix the login\n/)
    // Its login is not an account of Vecdo in this test.
    expect((await vecdo('chats', 'open', '1')).output).toContain(
      'First add the Claude account that has this chat: vecdo accounts add claude "Main" --default',
    )
    expect((await vecdo('chats', 'open', '9')).output).toContain('There is no chat "9"')
  },
  150_000,
)
