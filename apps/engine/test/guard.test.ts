import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { hostGuard, macGuard } from '../src/guard.ts'

// Temporary folders are always writable, so the files to protect have to be somewhere else.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))

test.runIf(process.platform === 'darwin')('existing files outside the workspace cannot be changed or deleted', () => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-test-')))
  onTestFinished(() => rmSync(folder, { recursive: true }))
  const inside = join(folder, 'in "quotes" ထဲမှာ')
  const outside = join(folder, 'outside')
  for (const path of [inside, outside]) {
    mkdirSync(path)
    writeFileSync(join(path, 'keep'), 'original')
  }
  const sh = (script: string) => {
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', script, 'sh', outside], [inside, join(outside, '.config*')])
    return spawnSync(file, args, { cwd: inside }).status === 0
  }

  expect(sh('echo changed > keep && mv keep renamed && rm renamed')).toBe(true)
  expect(sh('echo new > "$1/new" && mkdir "$1/folder"')).toBe(true)
  expect(sh('rm -f "$1/keep"')).toBe(false)
  expect(sh('echo gone > "$1/keep"')).toBe(false)
  expect(sh('echo more >> "$1/keep"')).toBe(false)
  expect(sh('echo x > mine && mv -f mine "$1/keep"')).toBe(false)
  expect(sh('mv "$1/keep" stolen')).toBe(false)
  expect(sh('rm -rf "$1"')).toBe(false)
  expect(sh('cd "$1" && echo 1 > .config && echo 2 > .config.new && mv -f .config.new .config')).toBe(true)
  expect(sh('cd "$1" && echo 1 > xconfig && echo 2 > xconfig')).toBe(false) // the dot is a dot
  expect(readFileSync(join(outside, 'keep'), 'utf8')).toBe('original')
  expect(existsSync(join(outside, 'new'))).toBe(true)
})

test.runIf(process.platform === 'darwin')('the settings and hooks of git stay closed, also in open folders', () => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-test-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const repository = join(folder, 'shop')
  const worktree = join(folder, 'task')
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  mkdirSync(repository)
  git('init', '--quiet', '--initial-branch=main')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'First')
  git('worktree', 'add', '--quiet', '-b', 'task', worktree)
  // What an agent gets: its worktree and the git folder with the commits.
  const common = join(repository, '.git')
  const sh = (script: string) => {
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', script, 'sh', common], [worktree, common])
    return spawnSync(file, args, { cwd: worktree }).status === 0
  }

  expect(sh('echo new > file.txt && git add file.txt && git -c user.name=A -c user.email=a@b commit -qm Work')).toBe(
    true,
  )
  expect(sh('git config user.name Agent')).toBe(false)
  expect(sh('echo "[core] fsmonitor = evil" >> "$1/config"')).toBe(false)
  expect(sh('echo evil > "$1/hooks/pre-commit"')).toBe(false)
  expect(sh('rm -rf "$1/hooks"')).toBe(false)
  expect(sh('echo "gitdir: /tmp/evil" > .git')).toBe(false)
  expect(sh('echo /tmp/evil > "$1/worktrees/task/commondir"')).toBe(false)
  expect(readFileSync(join(common, 'config'), 'utf8')).not.toContain('evil')
  expect(existsSync(join(common, 'hooks/pre-commit'))).toBe(false)
  expect(execFileSync('git', ['-C', worktree, 'log', '--format=%s'], { encoding: 'utf8' })).toBe('Work\nFirst\n')
})

test.runIf(process.platform === 'darwin')('a reviewer runs pnpm and builds, but cannot change the code', () => {
  const worktree = realpathSync(mkdtempSync(join(base, '.guard-review-')))
  onTestFinished(() => rmSync(worktree, { recursive: true, force: true }))
  writeFileSync(join(worktree, 'README.md'), 'original\n')
  mkdirSync(join(worktree, 'packages/web/node_modules'), { recursive: true })
  // What the engine opens for a reviewer: what git ignores, and the temporary files of pnpm.
  const writable = [join(worktree, 'packages/web/node_modules'), join(worktree, '_tmp_*'), join(worktree, '*/*/_tmp_*')]
  const sh = (script: string) => {
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', script], writable)
    return spawnSync(file, args, { cwd: worktree }).status === 0
  }
  expect(sh('echo x > _tmp_10573_67b0e3 && rm _tmp_10573_67b0e3')).toBe(true)
  expect(sh('cd packages/web && echo x > _tmp_1_ab && rm _tmp_1_ab')).toBe(true)
  expect(sh('cd packages/web/node_modules && echo 1 > a && echo 2 > a && rm a')).toBe(true)
  expect(sh('echo changed >> README.md')).toBe(false)
  expect(sh('echo x > new.ts && rm new.ts')).toBe(false) // made, but not removed: the engine removes it
  expect(readFileSync(join(worktree, 'README.md'), 'utf8')).toBe('original\n')
})

test.runIf(process.platform === 'darwin')('nothing may make what starts programs at the next login or terminal', () => {
  const home = realpathSync(mkdtempSync(join(base, '.guard-home-')))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const { HOME } = process.env
  process.env.HOME = home
  onTestFinished(() => {
    process.env.HOME = HOME
  })
  const [file = '', ...args] = macGuard(['/bin/sh', '-c', 'echo x > "$1"', 'sh'], [])
  const make = (path: string) => spawnSync(file, [...args, join(home, path)]).status === 0
  mkdirSync(join(home, 'Library'))
  expect(make('Library/LaunchAgents')).toBe(false)
  expect(make('.zshenv')).toBe(false)
  expect(make('.gitconfig')).toBe(false)
  expect(make('.ssh')).toBe(false)
  expect(make('notes.txt')).toBe(true) // new files elsewhere, as before
})

test.runIf(process.platform === 'darwin')(
  'the settings of a CLI stay closed in its open folder, while it writes the rest',
  () => {
    const home = realpathSync(mkdtempSync(join(base, '.guard-cli-')))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    mkdirSync(join(home, 'projects/-Users-me-shop/memory'), { recursive: true })
    writeFileSync(join(home, 'settings.json'), '{}')
    const closed = ['settings.json', 'hooks', 'projects/*/memory', 'policy-limits.json*'].map((name) =>
      join(home, name),
    )
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', 'echo x > "$1"', 'sh'], [home], closed)
    const write = (path: string) => spawnSync(file, [...args, join(home, path)]).status === 0
    expect(write('settings.json')).toBe(false)
    expect(write('hooks')).toBe(false)
    expect(write('projects/-Users-me-shop/memory/MEMORY.md')).toBe(false)
    expect(write('policy-limits.json.signature')).toBe(false)
    expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe('{}')
    // What the CLI writes during a turn.
    expect(write('history.jsonl')).toBe(true)
    expect(write('projects/-Users-me-shop/session.jsonl')).toBe(true)
  },
)

test.runIf(process.platform !== 'darwin')('without a data guard no agent starts', () => {
  // Windows says which Windows has one: its guard needs Windows 11 with MXC, which the Windows of GitHub has not.
  const why = process.platform === 'win32' ? 'This Windows has no data guard' : 'only run on macOS'
  expect(() => hostGuard()(['true'], [])).toThrow(why)
})
