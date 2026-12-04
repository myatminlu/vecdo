import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'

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
  const vecdo = (...args: string[]) =>
    new Promise<{ code: number; output: string }>((resolve) =>
      execFile(
        process.execPath,
        [VECDO, ...args],
        { cwd: repository, env: { ...process.env, VECDO_HOME: home, NO_COLOR: '1' } },
        (error, stdout, stderr) => resolve({ code: Number(error?.code ?? 0), output: stdout + stderr }),
      ),
    )
  onTestFinished(async () => {
    await vecdo('quit')
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  })
  return { home, repository, vecdo }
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
