import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { windowsGuard } from '../src/guard.ts'
import { realPath } from '../src/platform.ts'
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
