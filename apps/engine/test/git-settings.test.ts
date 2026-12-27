import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { gitSettings, hooksInSettings, pathInSettings, settingsFrom } from '../src/git-settings.ts'
import { engineGit, UNGUARDED_GIT, unguardedGit, withoutHooks } from '../src/guard.ts'
import { concernsOf } from '../src/policy.ts'
import { knowsHooksWithoutName, knowsNamedHooks, temporaryFolder, temporaryRepository } from './helpers.ts'

// The settings files of git as Vecdo reads them, and the hooks that they define, which the engine turns off for every git
// of its own. Here git only lists what it would run: that nothing of it runs is in hooks-off.test.ts.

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
const NAMELESS = hookOf('').replace(' ""', '')
const settingsOf = (folder: string) => join(folder, '.git', 'config')
/** A file by the home folder of this user, as ~name/…, without writing into it. */
const byName = (file: string) => `~${userInfo().username}${'/..'.repeat(20)}${file}`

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
  for (const text of [
    '[a]\n\tb = "x # y" \\\n z ; c\n[c "D.e"] f\n[g] [h] i = "j\\tk"\n',
    // Without a name, and with one that is empty.
    '[hook]\n\tevent = x\n[hook ""]\n\tevent = y\n[Hook "A.b"] EVENT = z\n',
    // Only some gaps at the end are none of the value, and those in quotes are.
    '[a]\n\tb = c \t \n\td = "e "\n\tf = g" "  \n\th = i\u00a0\n\tj = \u3000k \\\n\n\tl =\n',
  ]) {
    writeFileSync(file, text)
    const said = execFileSync('git', ['config', '--file', file, '--null', '--list'], { encoding: 'utf8' })
    expect(gitSettings(text).map(([key, value]) => (value === 'true' ? key : `${key}\n${value}`))).toEqual(
      said.split('\0').filter(Boolean),
    )
  }
})

test('what settings include counts too, also under a condition', () => {
  const texts: Record<string, string> = {
    '/home/me/.gitconfig':
      '[include]\n\tpath = a\n[includeIf "gitdir:~/x.y/"]\n\tpath = /b\n[include]\n\tpath =\n\tpath = ~/c\n',
    '/home/me/a': '[include]\n\tpath = .gitconfig\n\tpath = :(optional)d\n',
  }
  const asked: string[] = []
  const read = (file: string) => {
    asked.push(file)
    return texts[file] ?? null
  }
  const { found, isWhole } = settingsFrom(['/home/me/.gitconfig'], read, '/home/me')
  expect(asked).toEqual([
    ...['/home/me/.gitconfig', '/home/me/a', '/home/me/d', '/home/me/:(optional)d', '/b', '/home/me/c'],
  ])
  expect(found.map(({ file }) => file)).toEqual(['/home/me/.gitconfig', '/home/me/a'])
  expect(isWhole).toBe(true)
  // Where Vecdo cannot tell which file it is, or they are without an end, it says so, and still reads the others.
  const some = settingsFrom(['/x'], (file) =>
    file === '/x' ? '[include]\n\tpath = :(new)y\n\tpath = /z\n' : file === '/z' ? '[a] b\n' : null,
  )
  expect([some.found.map(({ file }) => file), some.isWhole]).toEqual([['/x', '/z'], false])
  let n = 0
  expect(settingsFrom(['/0'], () => `[include] path = /${++n}\n`).isWhole).toBe(false)
  expect(n).toBeLessThan(1000)
})

test('a path of the settings is the one that git takes', () => {
  expect(pathInSettings('~/a')).toBe(`${homedir()}/a`)
  expect(pathInSettings(':(optional)~/a')).toBe(`${homedir()}/a`)
  expect(pathInSettings('a/~b')).toBe('a/~b')
  for (const unclear of ['~vecdo-no-such-user/a', ':(new)a', 'a\uFFFDb'])
    expect(pathInSettings(unclear), unclear).toBeNull()
})

test.skipIf(process.platform === 'win32')('also one by the name of a user, or beside git itself', () => {
  for (const path of [`~${userInfo().username}/a/b`, `~${userInfo().username}`, '%(prefix)/etc/a']) {
    const said = execFileSync('git', ['-c', `x.y=${path}`, 'config', '--type=path', '--get', 'x.y'], {
      encoding: 'utf8',
    })
    expect(resolve(pathInSettings(path) ?? ''), path).toBe(resolve(said.trim()))
  }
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
    const all = ['hook.a.b=c', 'hook.of the user', 'hook.own']
    const inside = join(repository, 'a', 'b')
    mkdirSync(inside, { recursive: true })
    const link = join(temporaryFolder(), 'link')
    symlinkSync(inside, link)
    for (const folder of [repository, inside, worktree, link, join(repository, '.git')])
      expect(hooksInSettings(folder).toSorted(), folder).toEqual(all)
    expect(hooksInSettings(null)).toEqual(['hook.of the user'])
    // Settings of one worktree alone.
    git(worktree, 'config', '--worktree', 'hook.here.command', 'x')
    expect(hooksInSettings(worktree)).toContain('hook.here')
    expect(hooksInSettings(repository)).not.toContain('hook.here')
  },
)

test.skipIf(process.platform === 'win32')('also one without a name, and those in a file by the name of a user', () => {
  const [repository, other] = [temporaryRepository(), temporaryFolder()]
  const settings = readFileSync(settingsOf(repository), 'utf8')
  const hooksOf = (more: string) => {
    writeFileSync(settingsOf(repository), `${settings}${more}`)
    return hooksInSettings(repository)
  }
  expect(hooksOf(NAMELESS)).toEqual(['hook'])
  expect(hooksOf(hookOf(''))).toEqual(['hook.'])
  expect(hooksOf('[hook]\n\tcommand = x\n')).toEqual(['hook'])
  writeFileSync(join(other, 'more'), `${NAMELESS}${hookOf('more')}`)
  expect(hooksOf(`[include]\n\tpath = ${byName(join(other, 'more'))}\n`)).toEqual(['hook', 'hook.more'])
  // Behind a link, ".." is where the system goes, not where the words lead.
  mkdirSync(join(other, 'in'))
  symlinkSync(join(other, 'in'), join(repository, 'link'))
  writeFileSync(join(repository, 'more'), hookOf('beside'))
  expect(hooksOf('[include]\n\tpath = ../more\n\tpath = ../link/../more\n')).toEqual([
    ...['hook.beside', 'hook', 'hook.more'],
  ])
  // One that Vecdo cannot find is not taken for one that is not there.
  expect(() => hooksOf('[include]\n\tpath = ~vecdo-no-such-user/more\n')).toThrow(/cannot tell which files/)
  expect(() => unguardedGit(repository)).toThrow(/cannot tell which files/)
})

test('every git of the engine is started so', () => {
  const sources = join(import.meta.dirname, '..', 'src')
  const without = readdirSync(sources, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && file !== 'guard.ts')
    .filter((file) => readFileSync(join(sources, file), 'utf8').includes('...UNGUARDED_GIT'))
  expect(without).toEqual([])
})

test('the git of the engine turns each of them off by itself', () => {
  const repository = temporaryRepository()
  expect(unguardedGit(repository)).toEqual([...UNGUARDED_GIT, '-C', repository])
  writeFileSync(join(home, 'git', 'config'), hookOf('lint.all', 'pre-push'))
  appendFileSync(settingsOf(repository), `${hookOf('own')}${NAMELESS}`)
  const off = ['hook.lint.all', 'hook.own', 'hook'].flatMap((hook) => ['-c', `${hook}.enabled=false`])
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
  const more = join(temporaryFolder(), 'more')
  writeFileSync(more, hookOf('more'))
  // On Windows by its whole path: from ~name nothing leads to another drive, and "\" would begin an escape.
  const path = process.platform === 'win32' ? more.replaceAll('\\', '/') : byName(more)
  const included = `[include]\n\tpath = ${path}\n`
  writeFileSync(join(home, 'git', 'config'), hookOf('of the user'))
  appendFileSync(settingsOf(repository), `${hookOf('own')}${hookOf('x.y=z')}${included}${NAMELESS}`)
  const list = ['hook', 'list', 'reference-transaction']
  const listed = (args: string[], env: NodeJS.ProcessEnv = process.env) =>
    execFileSync('git', args, { env, encoding: 'utf8', stdio: 'pipe' }).replace(/\n$/, '').split('\n')
  // The last one has no name, where git takes such a one at all.
  const nameless = knowsHooksWithoutName ? [''] : []
  const [all, off] = [['of the user', 'own', 'x.y=z', 'more', ...nameless], (name: string) => `disabled\t${name}`]
  expect(listed(['-C', repository, ...list])).toEqual(all)
  expect(listed(['-C', repository, ...list], withoutHooks(repository))).toEqual(all.map(off))
  for (const hooks of [NAMELESS, hookOf(''), `${NAMELESS}${hookOf('')}`, included, hookOf('own')]) {
    writeFileSync(settingsOf(repository), hooks)
    const names = listed(['-C', repository, ...list])
    if (knowsHooksWithoutName || [included, hookOf('own')].includes(hooks)) expect(names, hooks).toHaveLength(2)
    expect(listed([...unguardedGit(repository), ...list]), hooks).toEqual(names.map(off))
  }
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
    const more = join(temporaryFolder(), 'more')
    writeFileSync(more, settings)
    // Also without a name, and in a file by the name of a user.
    for (const text of [settings.replace(' "ship"', ''), `[include]\n\tpath = ${byName(more)}\n`, settings]) {
      writeFileSync(join(home, 'git', 'config'), text)
      for (const line of ['git commit -m x', 'cd sub && git commit -m x', 'git hook run pre-commit'])
        expect(asked(line), `${text}${line}`).toEqual(push)
    }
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
