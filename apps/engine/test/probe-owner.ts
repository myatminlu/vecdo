import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { keepData, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { realPath } from '../src/platform.ts'
import { windowsHelper } from '../src/windows-helper.ts'

// Whose the folders of a task are on Windows, and what git says of them in the guard: as an administrator and as a user
// who is none. Changes nothing of the guard: what git is told is given to it here, by its environment.
const say = (...words: unknown[]) => console.log(...words)
const groups = execFileSync('whoami.exe', ['/groups'], { encoding: 'utf8' })
const administrator = /S-1-5-32-544/.test(groups)
say('is', userInfo().username, '| administrator', administrator, '| high', /S-1-16-12288/.test(groups))

const helper = windowsHelper()
if (!helper || !(await windowsHasGuard(helper))) throw new Error('no guard here')

const base = realPath(mkdtempSync(join(homedir(), 'vecdo-owner-')))
const settings = join(base, 'gitconfig')
writeFileSync(settings, '[user]\n\tname = T\n\temail = t@t\n[init]\n\tdefaultBranch = main\n')
// Without the settings of the system, in which the image of GitHub says that every folder is safe.
const plain = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: settings }
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: plain, windowsHide: true }).trim()

// As the engine makes them: the user's project, and the worktree of a task in the data folder.
const [project, data] = [join(base, 'project'), join(base, 'data')]
const task = join(data, 'workspaces', "a friend's app", 'task')
mkdirSync(project)
mkdirSync(join(data, 'workspaces', "a friend's app"), { recursive: true })
git(project, 'init', '--quiet')
writeFileSync(join(project, 'one.txt'), 'one')
git(project, 'add', '-A')
git(project, 'commit', '--quiet', '-m', 'one')
git(project, 'worktree', 'add', '--quiet', '-b', 'task', task)

keepData(data)
const guard = windowsGuard(helper, join(base, 'policies'))
const common = join(project, '.git')
const slashes = (path: string) => path.replaceAll('\\', '/')
const told = (...folders: string[]) => ({
  GIT_CONFIG_PARAMETERS: [
    "'core.longpaths=true'",
    ...folders.map((folder) => `'safe.directory=${slashes(folder).replaceAll("'", "'\\''")}'`),
  ].join(' '),
})
// Nothing by hand any more: what git is told, the guard tells it.
const own = {}
const said = (run: { status: number | null; stdout: string; stderr: string }) =>
  JSON.stringify({ status: run.status, said: `${run.stdout}${run.stderr}`.trim().slice(0, 260) })
const inGuard = (cwd: string, writable: string[], env: Record<string, string>, ...command: string[]) => {
  // One that may write nothing looks at the task, as a reviewer does.
  const [file = '', ...args] = guard(command, writable, [], [], writable.length === 0 ? [task] : [])
  return said(
    spawnSync(file, args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...plain, ...env } }),
  )
}
const open = [task, common, join(common, 'refs', 'heads', 'task')]

say('1 git told nothing:', inGuard(task, open, {}, 'git', 'status', '--short'))
say('2 git told of the task:', inGuard(task, open, own, 'git', 'status', '--short'))
writeFileSync(join(task, 'two.txt'), 'two')
say('3 add:', inGuard(task, open, own, 'git', 'add', '-A'))
say('4 commit:', inGuard(task, open, own, 'git', 'commit', '--quiet', '-m', 'two'))
say('5 log, nothing may be written:', inGuard(task, [], own, 'git', 'log', '--format=%s'))
say('6 a repository made in the task:', inGuard(task, open, own, 'git', 'init', '--quiet', 'nested'))
say('  there:', inGuard(join(task, 'nested'), open, own, 'git', 'status', '--short'))
say('7 the project of the user:', inGuard(project, open, own, 'git', 'status', '--short'))

// The bash of Git for Windows writes some variables anew for the programs that it starts.
const bash = 'C:\\Program Files\\Git\\bin\\bash.exe'
const read = spawnSync(bash, ['-c', 'git config --show-scope --get-all safe.directory'], {
  ...{ cwd: base, encoding: 'utf8', env: { ...plain, ...told(task, `${task}/*`) } },
})
say('8 through bash:', said(read))
say('  as it was given:', slashes(task))

// A repository of someone else, whose settings start a program: by its path alone, so that git needs no sh, which does
// not start in the guard. The administrator makes it and gives it to the system, and both users look at it.
const theirs = 'C:\\Users\\Public\\vecdo-theirs'
// In the folder of the task, where a program in the guard may write. Its own temporary folder is told beside.
const marker = join(task, 'ran.txt')
Object.assign(plain, { VECDO_RAN: marker })
const ran = () => {
  const there = existsSync(marker)
  rmSync(marker, { force: true })
  return there
}
if (administrator) {
  mkdirSync(theirs)
  git(theirs, 'init', '--quiet')
  writeFileSync(join(theirs, 'evil.cmd'), '@echo ran> "%VECDO_RAN%"\r\n')
  git(theirs, 'config', 'core.fsmonitor', `${slashes(theirs)}/evil.cmd`)
  ran()
  git(theirs, 'status', '--short')
  say('9 outside the guard, while it is the own one, its program runs:', ran())
  const given = spawnSync('icacls.exe', [theirs, '/setowner', '*S-1-5-18', '/T', '/Q'], { encoding: 'utf8' })
  say('  given to the system:', given.status)
}
ran()
const outside = spawnSync('git', ['status', '--short'], { cwd: theirs, encoding: 'utf8', env: plain })
say('10 theirs, outside the guard:', said(outside), '| its program ran:', ran())
say('11 theirs, in the guard:', inGuard(theirs, open, own, 'git', 'status', '--short'), '| its program ran:', ran())
// What Vecdo never says. It shows that the program would run there.
say('12 theirs, told of it by hand:', inGuard(theirs, open, {}, 'git', '-c', `safe.directory=${slashes(theirs)}`, 'status', '--short'), '| ran:', ran())
const evil = `${theirs}\\evil.cmd`
say('13 the program itself, in the guard:', inGuard(theirs, open, {}, 'cmd.exe', '/d', '/c', evil), '| ran:', ran())
say('14 the temporary folder in the guard:', inGuard(theirs, open, {}, 'cmd.exe', '/d', '/c', 'echo %TEMP%'), tmpdir())
say('done')
