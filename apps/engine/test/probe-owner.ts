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
say('is', userInfo().username, '| administrator', /S-1-5-32-544/.test(groups), '| high', /S-1-16-12288/.test(groups))

const helper = windowsHelper()
if (!helper || !(await windowsHasGuard(helper))) throw new Error('no guard here')

// The image of GitHub tells every git of the system that each folder is safe, which no computer of a user does.
const system = spawnSync('git', ['config', '--system', '--get-all', 'safe.directory'], { encoding: 'utf8' })
say('safe.directory of the image:', JSON.stringify(system.stdout.trim()))
const base = realPath(mkdtempSync(join(homedir(), 'vecdo-owner-')))
const settings = join(base, 'gitconfig')
writeFileSync(settings, '[user]\n\tname = T\n\temail = t@t\n[init]\n\tdefaultBranch = main\n')
const plain = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: settings }
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: plain, windowsHide: true }).trim()
const ownerOf = (path: string) =>
  spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Acl -LiteralPath '${path}').Owner`], {
    encoding: 'utf8',
  }).stdout.trim()

// As the engine makes them: the user's project, and the worktree of a task in the data folder.
const [project, data] = [join(base, 'project'), join(base, 'data')]
const task = join(data, 'workspaces', 'task')
mkdirSync(project)
mkdirSync(join(data, 'workspaces'), { recursive: true })
git(project, 'init', '--quiet')
writeFileSync(join(project, 'one.txt'), 'one')
git(project, 'add', '-A')
git(project, 'commit', '--quiet', '-m', 'one')
git(project, 'worktree', 'add', '--quiet', '-b', 'task', task)
say('owner of the task:', ownerOf(task), '| of its .git:', ownerOf(join(task, '.git')))
say('outside the guard:', JSON.stringify(git(task, 'status', '--short', '--branch')))

keepData(data)
const guard = windowsGuard(helper, join(base, 'policies'))
const common = join(project, '.git')
const slashes = (path: string) => path.replaceAll('\\', '/')
const told = (...folders: string[]) => ({
  GIT_CONFIG_PARAMETERS: folders.map((folder) => `'safe.directory=${slashes(folder)}'`).join(' '),
})
const inGuard = (cwd: string, writable: string[], env: Record<string, string>, ...command: string[]) => {
  const [file = '', ...args] = guard(command, writable)
  const run = spawnSync(file, args, {
    ...{ cwd, encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...plain, ...env } },
  })
  return JSON.stringify({ status: run.status, said: `${run.stdout}${run.stderr}`.trim().slice(0, 300) })
}
const open = [task, common]

say('1 task, git told nothing:', inGuard(task, open, {}, 'git', 'status', '--short', '--branch'))
say('2 task, git told of it:', inGuard(task, open, told(task), 'git', 'status', '--short', '--branch'))
writeFileSync(join(task, 'two.txt'), 'two')
say('3 add:', inGuard(task, open, told(task), 'git', 'add', '-A'))
say('4 commit:', inGuard(task, open, told(task), 'git', 'commit', '--quiet', '-m', 'two'))
say('5 log, nothing may be written:', inGuard(task, [], told(task), 'git', 'log', '--oneline'))
say('6 the project of the user:', inGuard(project, open, told(task), 'git', 'status', '--short'))

// What the agent makes in the guard itself.
const nested = join(task, 'nested')
say('7 init in the task:', inGuard(task, open, told(task), 'git', 'init', '--quiet', 'nested'))
say('  owner:', ownerOf(nested))
say('8 nested, told of the task:', inGuard(nested, open, told(task), 'git', 'status', '--short'))
say('9 nested, told of all in the task:', inGuard(nested, open, told(task, `${task}/*`), 'git', 'status', '--short'))
const temporary = realPath(mkdtempSync(join(tmpdir(), 'vecdo-owner-')))
say('10 init in the temporary folder:', inGuard(temporary, open, told(task), 'git', 'init', '--quiet', 'own'))
say('  owner:', ownerOf(join(temporary, 'own')))
say('11 there:', inGuard(join(temporary, 'own'), open, told(task), 'git', 'status', '--short'))

// The bash of Git for Windows changes some variables for the programs that it starts.
const bash = 'C:\\Program Files\\Git\\bin\\bash.exe'
if (existsSync(bash)) {
  const read = spawnSync(bash, ['-c', 'git config --get-all safe.directory'], {
    ...{ cwd: base, encoding: 'utf8', env: { ...plain, ...told(task, "C:/Users/O'Brien x/y".replaceAll("'", "'\\''")) } },
  })
  say('12 through bash:', JSON.stringify(`${read.stdout}${read.stderr}`.trim()))
}

// A repository of someone else, whose settings start a program.
const theirs = join(base, 'theirs')
const marker = join(temporary, 'ran.txt')
mkdirSync(theirs)
git(theirs, 'init', '--quiet')
git(theirs, 'config', 'core.fsmonitor', `echo ran > '${slashes(marker)}' #`)
git(theirs, 'config', 'core.fsmonitorHookVersion', '2')
say('13 of the user, git runs its program:', JSON.stringify(git(theirs, 'status', '--short')), existsSync(marker))
const given = spawnSync('icacls.exe', [theirs, '/setowner', '*S-1-5-18', '/T', '/Q'], { encoding: 'utf8' })
say('  given to the system:', given.status, ownerOf(theirs))
rmSync(marker, { force: true })
say('14 theirs in the guard, told of the task:', inGuard(theirs, open, told(task), 'git', 'status', '--short'))
say('  its program ran:', existsSync(marker))
// What it would be with every folder safe, which Vecdo never says: it shows that the program could run at all.
say('15 theirs, told of it by hand:', inGuard(theirs, open, told(theirs), 'git', 'status', '--short'))
say('  its program ran:', existsSync(marker))
say('done')
