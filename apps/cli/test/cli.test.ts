import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { parseAnswer } from '../src/answer.ts'

const VECDO = fileURLToPath(new URL('../bin/vecdo.js', import.meta.url))

function setup() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'vecdo-cli-')))
  const home = join(folder, 'data')
  const repository = join(folder, 'shop')
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', repository])
  writeFileSync(join(repository, 'README.md'), 'x')
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args])
  git('add', '-A')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'First')
  const pipe = (input: string, ...args: string[]) =>
    new Promise<{ code: number; output: string }>((resolve) => {
      const child = execFile(
        process.execPath,
        [VECDO, ...args],
        { cwd: repository, env: { ...process.env, VECDO_HOME: home, NO_COLOR: '1' } },
        (error, stdout, stderr) => resolve({ code: Number(error?.code ?? 0), output: stdout + stderr }),
      )
      child.stdin?.end(input)
    })
  const vecdo = (...args: string[]) => pipe('', ...args)
  onTestFinished(async () => {
    await vecdo('quit')
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  })
  return { home, repository, vecdo, pipe }
}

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

  expect((await vecdo('tasks')).output).toMatch(/shop .*\n +fix-the-login +finished +echo Parrot/)
  const all = (await vecdo('watch', 'fix-the-login')).output
  expect(all).toContain('> Fix the login')
  expect(all).toContain('> and logout')
  expect(execFileSync('git', ['-C', repository, 'status', '--porcelain']).toString()).toBe('')

  expect((await vecdo('quit')).output).toContain('The engine is stopped')
  expect((await vecdo('quit')).output).toContain('was not running')
  expect((await vecdo('tasks')).output).toContain('fix-the-login') // starts the engine again
  expect(readFileSync(join(home, 'engine.log'), 'utf8')).toContain('is listening')
}, 60_000)

test('a task waits for the user and goes on after the answer', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
  const task = vecdo('new', 'ask Which colour? | Red | Blue')
  const waiting = async () => {
    const { output } = await vecdo('decisions')
    expect(output).toContain('Which colour?\n  1  Red\n  2  Blue')
  }
  await vi.waitFor(waiting, { timeout: 15_000, interval: 300 })
  expect((await vecdo('tasks')).output).toMatch(/ask-which-colour-red +waiting/)
  expect((await vecdo('answer', 'ask-which-colour-red', '2')).output).toContain('Which colour? Blue')
  const { output } = await task
  expect(output).toContain('Waiting for you\nWhich colour?\n  1  Red')
  expect(output).toContain('Answer with: vecdo answer ask-which-colour-red')
  expect(output).toContain('Answer: Blue')
  expect(output).toContain('You said: Blue\n\nDone.')

  const push = vecdo('say', 'ask-which-colour-red', 'run git push')
  const asksToPush = async () =>
    expect((await vecdo('decisions')).output).toContain('Push to the server?\ngit push\n  1  Allow')
  await vi.waitFor(asksToPush, { timeout: 15_000, interval: 300 })
  await vecdo('answer', 'ask-which-colour-red', 'after', 'lunch')
  expect((await push).output).toContain('The user did not allow this. They said: after lunch')
  expect((await vecdo('answer', 'ask-which-colour-red', '1')).output).toContain('does not wait for an answer')

  // Stopping the engine does not wait for an answer either.
  const left = vecdo('say', 'ask-which-colour-red', 'run git push')
  await vi.waitFor(asksToPush, { timeout: 15_000, interval: 300 })
  expect((await vecdo('quit')).output).toContain('The engine is stopped')
  expect((await left).code).toBe(1)
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
}, 60_000)

test('work that was cut off goes on with one command', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('continue')).output).toContain('Nothing was cut off')
  const cut = [vecdo('new', 'ask One? | Yes'), vecdo('new', 'ask Two? | Yes')]
  const bothWait = async () => expect((await vecdo('decisions')).output).toMatch(/One\?.*Two\?|Two\?.*One\?/s)
  await vi.waitFor(bothWait, { timeout: 15_000, interval: 300 })
  await vecdo('quit')
  await Promise.all(cut)

  expect((await vecdo('tasks')).output).toMatch(/ask-one-yes +interrupted.*Go on .*: vecdo continue/s)
  const { output } = await vecdo('continue')
  expect(output).toContain('ask-one-yes goes on.')
  expect(output).toContain('ask-two-yes goes on.')
  const bothDone = async () => expect((await vecdo('tasks')).output.match(/finished/g)).toHaveLength(2)
  await vi.waitFor(bothDone, { timeout: 15_000, interval: 300 })
  const again = (await vecdo('continue', 'ask-one-yes')).output
  expect(again).toContain('> Go on where you stopped.')
  expect(again).not.toContain('cut off') // only the first time
}, 60_000)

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
  expect(project).toContain('`vecdo/fix-the-login`, finished')
  expect((await vecdo('notes', 'fix-the-login')).output).toMatch(/--- brief\.md.*Fix the login.*--- progress\.md/s)
}, 60_000)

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
}, 60_000)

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
    [['new', 'x', '-p', tmpdir()], 'not a git repository'],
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
}, 60_000)
