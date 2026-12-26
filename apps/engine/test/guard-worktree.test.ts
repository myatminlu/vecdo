import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { keepData, windowsGuard } from '../src/guard.ts'
import { linkFolder, realPath } from '../src/platform.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// A task works in a worktree, whose .git is a file. A reviewer may write the temporary files of pnpm, which lie at
// `_tmp_*`, `*/_tmp_*` and deeper in it, and the guard of Windows opens what is there of them: it must never look into the
// .git file, or into another file beside the folders, as if it were a folder. On Windows a review was skipped with
// "ENOTDIR: not a directory, scandir '…\.git'". The policy is only written here, so this runs everywhere.
test('the guard of Windows opens the temporary files of pnpm in a worktree, whose .git is a file', () => {
  const repository = temporaryRepository()
  const worktree = join(temporaryFolder(), 'task')
  execFileSync('git', ['-C', repository, 'worktree', 'add', '--quiet', '-b', 'task', worktree], { stdio: 'pipe' })
  expect(readFileSync(join(worktree, '.git'), 'utf8')).toMatch(/^gitdir: /)
  writeFileSync(join(worktree, 'package.json'), '{}')
  mkdirSync(join(worktree, 'web', '_tmp_42'), { recursive: true })
  mkdirSync(join(worktree, '_tmp_7'))

  const policies = join(temporaryFolder(), 'policies')
  const guard = windowsGuard('vecdo-windows.exe', policies)
  const writable = ['_tmp_*', '*/_tmp_*', '*/*/_tmp_*', '*/*/*/_tmp_*'].map((pattern) => join(worktree, pattern))
  const command = guard(['codex', 'exec'], writable)
  expect(command.slice(0, 3)).toEqual(['vecdo-windows.exe', 'run', '--guard'])

  const [file = ''] = readdirSync(policies)
  const policy = JSON.parse(readFileSync(join(policies, file), 'utf8')) as { writable: string[] }
  expect(policy.writable).toEqual(
    expect.arrayContaining([realPath(join(worktree, '_tmp_7')), realPath(join(worktree, 'web', '_tmp_42'))]),
  )
  expect(policy.writable.some((path) => path.includes('.git'))).toBe(false)
})

// Where Vecdo runs as an administrator, what it makes belongs to the group of the administrators, in which nobody is in
// the guard of Windows, so that git refused the folder of every task ("detected dubious ownership", 2026-12-26). It is
// told of the folders of the task, and of nothing else: everywhere else it asks whose a folder is. The policy is only
// written here, so this runs everywhere.
test('git in the guard of Windows takes the folders of the task for the user’s own, and no other', () => {
  const base = temporaryFolder()
  const data = join(base, 'data')
  keepData(data)
  const project = temporaryRepository()
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
  const worktree = (path: string, branch: string) => {
    git(project, 'worktree', 'add', '--quiet', '-b', branch, path)
    return path
  }
  const task = worktree(join(data, 'workspaces', "a friend's app", 'task'), 'task')
  const other = worktree(join(data, 'workspaces', 'other', 'task'), 'other')

  /** What git says that it was told, as it reads it itself. */
  const told = (writable: string[], looked: string[] = []) => {
    const guard = windowsGuard('vecdo-windows.exe', join(base, 'policies'))
    const [, , , file = ''] = guard(['codex'], writable, [], [], looked)
    const { environment = {} } = JSON.parse(readFileSync(file, 'utf8')) as { environment?: Record<string, string> }
    const { GIT_CONFIG_PARAMETERS: _, ...env } = process.env
    const read = spawnSync('git', ['config', '--show-scope', '--get-all', 'safe.directory'], {
      ...{ cwd: base, encoding: 'utf8', env: { ...env, ...environment } },
    })
    expect(read.stderr).toBe('')
    const lines = read.stdout.split('\n').filter((line) => line.startsWith('command\t'))
    return lines.map((line) => line.slice('command\t'.length))
  }
  const named = (...folders: string[]) =>
    folders.map((folder) => realPath(folder).split(sep).join('/')).flatMap((folder) => [folder, `${folder}/*`])

  // The task's own, with what its agent makes in it, and the folders of the other repositories that it may change.
  expect(told([task, join(project, '.git')])).toEqual(named(task))
  expect(told([task, join(project, '.git'), other])).toEqual(named(task, other))
  // A reviewer may write nothing there, and reads it with git too.
  expect(told([], [task])).toEqual(named(task))

  // Not the user's checkout, nor a worktree of theirs, nor another folder of the data folder.
  const theirs = worktree(join(base, 'theirs'), 'theirs')
  const account = join(data, 'accounts', 'one')
  mkdirSync(account, { recursive: true })
  git(account, 'init', '--quiet')
  expect(told([project, theirs, account, join(data, 'workspaces')])).toEqual([])
  // Nor one whose .git file names the git folder of someone else, or that of another task.
  const forged = join(data, 'workspaces', 'forged')
  mkdirSync(forged)
  for (const place of [join(theirs, '.git'), join(project, '.git'), join(project, '.git', 'worktrees', 'task')]) {
    writeFileSync(join(forged, '.git'), `gitdir: ${place}\n`)
    expect(told([forged])).toEqual([])
  }
  // Nor what a link in the place of a task's folder leads to.
  const link = join(data, 'workspaces', 'link')
  linkFolder(theirs, link)
  expect(told([link])).toEqual([])
})

test('what the user gave git by its variable stays beside the folders of the task', () => {
  const base = temporaryFolder()
  keepData(join(base, 'data'))
  const task = join(base, 'data', 'workspaces', 'task')
  execFileSync('git', ['-C', temporaryRepository(), 'worktree', 'add', '--quiet', '-b', 'task', task], {
    stdio: 'pipe',
  })
  vi.stubEnv('GIT_CONFIG_PARAMETERS', "'core.longpaths=true' 'user.name=A Friend'")
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const [, , , file = ''] = windowsGuard('vecdo-windows.exe', join(base, 'policies'))(['codex'], [task])
  const { environment = {} } = JSON.parse(readFileSync(file, 'utf8')) as { environment?: Record<string, string> }
  const read = (name: string) =>
    execFileSync('git', ['config', '--get', name], {
      ...{ cwd: base, encoding: 'utf8', env: { ...process.env, ...environment } },
    }).trim()
  expect(environment.GIT_CONFIG_PARAMETERS).toContain('safe.directory=')
  expect([read('user.name'), read('core.longpaths')]).toEqual(['A Friend', 'true'])
})
