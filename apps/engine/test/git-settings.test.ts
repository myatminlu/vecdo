import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { gitSettings, hooksInSettings, includedBy } from '../src/git-settings.ts'
import { engineGit, UNGUARDED_GIT, unguardedGit, withoutHooks } from '../src/guard.ts'
import { concernsOf } from '../src/policy.ts'
import { knowsNamedHooks, temporaryFolder, temporaryRepository } from './helpers.ts'

// The settings files of git as Vecdo reads them, and the hooks that they define by a name, which the engine turns off for
// every git of its own. Here git only lists what it would run: that nothing of it runs is in hooks-off.test.ts.

// The settings of whoever runs the tests are not theirs.
let home = ''
beforeEach(() => {
  home = temporaryFolder()
  vi.stubEnv('XDG_CONFIG_HOME', home)
  mkdirSync(join(home, 'git'))
  return () => void vi.unstubAllEnvs()
})

const git = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
const hookOf = (name: string, event = 'reference-transaction') =>
  `[hook "${name}"]\n\tevent = ${event}\n\tcommand = ./${event}.sh\n`
const settingsOf = (folder: string) => join(folder, '.git', 'config')

test('settings are read as git reads them', () => {
  const text = [
    '\uFEFF[Core]\r',
    '\thooksPath = .hooks ; a comment\r',
    '[alias] p = push --force # another',
    '[a] [filter "x.\\"y\\" ]z"] clean = "one; \\"two\\"" \\',
    '  three',
    '\tsmudge',
    '# [hook "none"] command = no',
    '[hook.Old] command = old',
    '[broken',
    'name = still there',
    '[include]path=more',
  ].join('\n')
  expect(gitSettings(text)).toEqual([
    ['core.hookspath', '.hooks'],
    ['alias.p', 'push --force'],
    ['filter.x."y" ]z.clean', 'one; "two"   three'],
    ['filter.x."y" ]z.smudge', 'true'],
    ['hook.old.command', 'old'],
    ['hook.old.name', 'still there'],
    ['include.path', 'more'],
  ])
  const file = join(home, 'config')
  writeFileSync(file, '[a]\n\tb = "x # y" \\\n z ; c\n[c "D.e"] f\n[g] [h] i = "j\\tk"\n')
  const said = execFileSync('git', ['config', '--file', file, '--null', '--list'], { encoding: 'utf8' })
  const read = gitSettings('[a]\n\tb = "x # y" \\\n z ; c\n[c "D.e"] f\n[g] [h] i = "j\\tk"\n')
  expect(read.map(([key, value]) => (value === 'true' ? key : `${key}\n${value}`))).toEqual(
    said.split('\0').filter(Boolean),
  )
})

test('what settings include counts too, also under a condition', () => {
  const settings = gitSettings('[include]\n\tpath = a\n[includeIf "gitdir:~/x.y/"]\n\tpath = /b\n[include]\n\tpath =\n')
  expect(includedBy('/home/me/.gitconfig', settings)).toEqual([resolve('/home/me/a'), resolve('/b')])
})

test.skipIf(process.platform === 'win32')(
  'the hooks of all settings are found, of the user and of the repository, wherever git works in it',
  () => {
    const repository = temporaryRepository()
    expect(hooksInSettings(repository)).toEqual([])
    const worktree = join(temporaryFolder(), 'other')
    git(repository, 'worktree', 'add', '--quiet', '--detach', worktree)
    git(repository, 'config', 'extensions.worktreeConfig', 'true')
    writeFileSync(join(home, 'git', 'config'), hookOf('of the user', 'pre-push'))
    appendFileSync(settingsOf(repository), `${hookOf('own')}[include]\n\tpath = ../more\n`)
    writeFileSync(join(repository, 'more'), '[a] [hook "a.b=c"] command = x')
    const all = ['a.b=c', 'of the user', 'own']
    const inside = join(repository, 'a', 'b')
    mkdirSync(inside, { recursive: true })
    const link = join(temporaryFolder(), 'link')
    symlinkSync(inside, link)
    for (const folder of [repository, inside, worktree, link, join(repository, '.git')])
      expect(hooksInSettings(folder).toSorted(), folder).toEqual(all)
    expect(hooksInSettings(null)).toEqual(['of the user'])
    // Settings of one worktree alone.
    git(worktree, 'config', '--worktree', 'hook.here.command', 'x')
    expect(hooksInSettings(worktree)).toContain('here')
    expect(hooksInSettings(repository)).not.toContain('here')
  },
)

test('every git of the engine is started so', () => {
  const sources = join(import.meta.dirname, '..', 'src')
  const without = readdirSync(sources, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && file !== 'guard.ts')
    .filter((file) => readFileSync(join(sources, file), 'utf8').includes('...UNGUARDED_GIT'))
  expect(without).toEqual([])
})

test('the git of the engine turns each of them off by its name', () => {
  const repository = temporaryRepository()
  expect(unguardedGit(repository)).toEqual([...UNGUARDED_GIT, '-C', repository])
  writeFileSync(join(home, 'git', 'config'), hookOf('lint.all', 'pre-push'))
  appendFileSync(settingsOf(repository), hookOf('own'))
  const off = ['-c', 'hook.lint.all.enabled=false', '-c', 'hook.own.enabled=false']
  expect(engineGit(null)).toEqual([...UNGUARDED_GIT, ...off.slice(0, 2)])
  expect(unguardedGit(repository)).toEqual([...UNGUARDED_GIT, ...off, '-C', repository])
  // One that Vecdo could not turn off so, or cannot read, stops the git that would run it.
  appendFileSync(settingsOf(repository), hookOf('a=b'))
  expect(() => unguardedGit(repository)).toThrow(/a=b/)
  writeFileSync(
    settingsOf(repository),
    Buffer.from([...Buffer.from('[hook "'), 0xff, ...Buffer.from('"] command = x')]),
  )
  expect(() => unguardedGit(repository)).toThrow(/cannot read the name of a hook/)
  expect(() => withoutHooks(repository)).toThrow(/cannot read the name of a hook/)
})

test.runIf(knowsNamedHooks)('git says that it would run none of them then', () => {
  const repository = temporaryRepository()
  writeFileSync(join(home, 'git', 'config'), hookOf('of the user'))
  appendFileSync(settingsOf(repository), `${hookOf('own')}${hookOf('x.y=z')}`)
  const list = ['hook', 'list', 'reference-transaction']
  const listed = (args: string[], env: NodeJS.ProcessEnv = process.env) =>
    execFileSync('git', args, { env, encoding: 'utf8', stdio: 'pipe' }).trim().split('\n')
  const [all, off] = [['of the user', 'own', 'x.y=z'], (name: string) => `disabled\t${name}`]
  expect(listed(['-C', repository, ...list])).toEqual(all)
  expect(listed(['-C', repository, ...list], withoutHooks(repository))).toEqual(all.map(off))
  writeFileSync(settingsOf(repository), hookOf('own'))
  expect(listed([...unguardedGit(repository), ...list])).toEqual(['of the user', 'own'].map(off))
})

test.skipIf(process.platform === 'win32')(
  'a pipe in the place of settings keeps nobody waiting, and no git starts',
  () => {
    const repository = temporaryRepository()
    appendFileSync(settingsOf(repository), '[include]\n\tpath = ../pipe\n')
    execFileSync('mkfifo', [join(repository, 'pipe')])
    expect(() => unguardedGit(repository)).toThrow(/cannot read the settings of git/)
  },
)

// What a line of an agent runs by them, which is judged like a script of the project.
test.skipIf(process.platform === 'win32')(
  'the command of such a hook counts as part of what a line does, where git runs it',
  () => {
    const repository = temporaryRepository()
    mkdirSync(join(repository, 'sub'))
    const asked = (line: string) => concernsOf(line, [repository], undefined, 0, 'full').map(({ title }) => title)
    const settings = '[hook "ship"]\n\tevent = pre-commit\n\tcommand = git push --force origin main\n'
    const push = asked('git push --force origin main')
    expect(push).not.toEqual([])
    expect(asked('git commit -m x')).toEqual([])
    writeFileSync(join(home, 'git', 'config'), settings)
    for (const line of ['git commit -m x', 'cd sub && git commit -m x', 'git hook run pre-commit'])
      expect(asked(line), line).toEqual(push)
    // Not for what runs other hooks, or none.
    for (const line of [
      'git commit --no-verify -m x',
      'git status',
      'git hook run commit-msg',
      'git hook list pre-commit',
    ])
      expect(asked(line), line).toEqual([])
    writeFileSync(join(home, 'git', 'config'), '')
    // Nor is one free that the line itself brings.
    const own = `git -c hook.x.event=pre-commit -c hook.x.command='git push --force origin main' commit -m x`
    expect(asked(own)).toEqual(expect.arrayContaining(push))
    const before = `git config hook.x.command 'git push --force origin main' && git commit -m x`
    expect(asked(before)).not.toEqual([])
  },
)
