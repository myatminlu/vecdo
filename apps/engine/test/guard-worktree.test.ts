import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  // Nor another folder that its agent may write, like that of its caches or of its account, which it made look like one.
  const caches = join(data, 'caches', 'task')
  for (const folder of [caches, account]) {
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(join(folder, 'admin'), { recursive: true })
    writeFileSync(join(folder, '.git'), `gitdir: ${join(folder, 'admin')}\n`)
    writeFileSync(join(folder, 'admin', 'gitdir'), `${join(folder, '.git')}\n`)
  }
  expect(told([task, caches, account])).toEqual(named(task))
  // Nor what a link in the place of a task's folder leads to.
  const link = join(data, 'workspaces', 'link')
  linkFolder(theirs, link)
  expect(told([link])).toEqual([])
})

// All of it goes by one variable, so what one of them writes must not take away what another one has in it.
test('git in the guard of Windows reads the folders of the task, that it does no upkeep, and what the user gave it', () => {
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
  const folder = realPath(task).split(sep).join('/')
  // As it runs without the network of the engine, and with it, which has variables of its own and the caches of the task.
  const policies = join(base, 'policies')
  const through = windowsGuard('vecdo-windows.exe', policies, base, { proxy: '127.0.0.1:1', bin: null })
  const caching = through.caching?.(task)
  expect(caching).toBeDefined()
  for (const guard of [windowsGuard('vecdo-windows.exe', policies), through, caching ?? through]) {
    /** What git itself answers when it is told as in the guard with these folders to write: only what the variable says. */
    const read = (writable: string[]) => {
      const [, , , file = ''] = guard(['codex'], writable)
      const { environment = {} } = JSON.parse(readFileSync(file, 'utf8')) as { environment?: Record<string, string> }
      const answer = (...args: string[]) => {
        const { stdout } = spawnSync('git', ['config', '--show-scope', ...args], {
          ...{ cwd: base, encoding: 'utf8', env: { ...process.env, ...environment } },
        })
        const lines = stdout.split('\n').filter((line) => line.startsWith('command\t'))
        return lines.map((line) => line.slice('command\t'.length))
      }
      return {
        user: [...answer('--get', 'user.name'), ...answer('--get', 'core.longpaths')],
        upkeep: [...answer('--get', 'maintenance.auto'), ...answer('--get', 'gc.auto')],
        safe: answer('--get-all', 'safe.directory'),
      }
    }
    const always = { user: ['A Friend', 'true'], upkeep: ['false', '0'] }
    expect(read([task])).toEqual({ ...always, safe: [folder, `${folder}/*`] })
    // Without a folder of a task the rest stays as it is.
    expect(read([base])).toEqual({ ...always, safe: [] })
  }
})
