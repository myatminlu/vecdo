import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { OwnBranches } from '../src/own-branches.ts'
import type { Store } from '../src/store.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// Which branches the engine tells as made by a task itself, by git alone.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

type Row = ReturnType<Store['ownBranches']>[number]

/** A task in a worktree on its branch, and one that `other` is of, with what the store keeps of both. */
function tasks() {
  const repository = temporaryRepository()
  const folder = join(temporaryFolder(), 'task')
  git(repository, 'worktree', 'add', '--quiet', '-b', 'vecdo/task', folder)
  const workspaces = [
    { id: 'task', path: folder, branch: 'vecdo/task' },
    { id: 'other', path: '/nowhere', branch: 'vecdo/other' },
  ]
  let rows: Row[] = []
  const store = {
    getChat: (id: string) => ({ workspaceId: id }),
    getWorkspace: (id: string) => workspaces.find((one) => one.id === id),
    listWorkspaces: () => workspaces,
    ownBranches: (id?: string) => rows.filter(({ workspaceId }) => id === undefined || workspaceId === id),
    addOwnBranch: (row: Row) => {
      const isThere = rows.some((one) => one.workspaceId === row.workspaceId && one.branch === row.branch)
      if (!isThere) rows.push(row)
    },
    keepOwnBranches: (id: string, there: string[]) => {
      rows = rows.filter(({ workspaceId, branch }) => workspaceId !== id || there.includes(branch))
    },
  } as unknown as Store
  const own = new OwnBranches(store)
  let turns = 0
  /** What the task does in one turn, and where it stands then: while it runs, and once it has ended. */
  const turn = async (work: () => void) => {
    const now = { id: String(turns++), chatId: 'task' }
    await own.begins(now)
    work()
    const during = await own.standsOn(now)
    await own.ended(now.id)
    expect(await own.standsOn(now)).toEqual(during)
    return during && { branch: during.branch, isOwn: during.since !== null }
  }
  return { repository, folder, workspaces, turn, addRow: (row: Row) => void rows.push(row), rows: () => rows }
}

test('a branch that the task made in a turn is its own from then on, until it is gone', async () => {
  const { folder, turn, rows } = tasks()
  const from = Date.now()
  expect(await turn(() => {})).toEqual({ branch: 'vecdo/task', isOwn: false })
  expect(await turn(() => git(folder, 'switch', '--quiet', '-c', 'next'))).toEqual({ branch: 'next', isOwn: true })
  expect(await turn(() => {})).toEqual({ branch: 'next', isOwn: true })
  expect(rows()).toEqual([{ workspaceId: 'task', path: folder, branch: 'next', since: expect.any(Number) }])
  expect(rows()[0]?.since).toBeGreaterThanOrEqual(from)
  // Gone and there again, maybe by somebody else: the next turn begins without it.
  git(folder, 'switch', '--quiet', 'vecdo/task')
  git(folder, 'branch', '-D', 'next')
  expect(await turn(() => {})).toEqual({ branch: 'vecdo/task', isOwn: false })
  expect(rows()).toEqual([])
  // On no branch there is nothing to tell.
  expect(await turn(() => git(folder, 'switch', '--quiet', '--detach'))).toBeNull()
})

test('what was there before, is shared, or is of somebody else is never told as made by the task', async () => {
  const { repository, folder, workspaces, turn, addRow, rows } = tasks()
  const onto = (name: string, ...how: string[]) => git(folder, 'switch', '--quiet', ...how, name)
  const isNot = async (branch: string, work: () => void) =>
    expect([branch, await turn(work)]).toEqual([branch, { branch, isOwn: false }])
  git(repository, 'branch', 'before')
  await isNot('before', () => onto('before'))
  // On the server, as this repository knew it.
  git(repository, 'update-ref', 'refs/remotes/origin/feature/away', 'HEAD')
  await isNot('feature/away', () => onto('feature/away', '-c'))
  await isNot('release/2', () => onto('release/2', '-c'))
  await isNot('vecdo/other', () => onto('vecdo/other', '-c'))
  addRow({ workspaceId: 'other', path: '/nowhere', branch: 'of-other', since: 1 })
  await isNot('of-other', () => onto('of-other', '-c'))
  // Made meanwhile in the user's own checkout, or in the folder of another task, which went on since.
  await isNot('mine', () => {
    git(repository, 'switch', '--quiet', '-c', 'mine')
    git(repository, 'switch', '--quiet', '-')
    onto('mine')
  })
  const beside = join(temporaryFolder(), 'beside')
  git(repository, 'worktree', 'add', '--quiet', '-b', 'vecdo/beside', beside)
  await isNot('theirs', () => {
    git(beside, 'switch', '--quiet', '-c', 'theirs')
    git(beside, 'switch', '--quiet', 'vecdo/beside')
    onto('theirs')
  })
  // Without the log of each folder nobody can tell.
  const logs = [folder, repository].map((of) => join(git(of, 'rev-parse', '--absolute-git-dir'), 'logs', 'HEAD'))
  for (const [index, log] of logs.entries())
    await isNot(`unlogged-${index}`, () => {
      onto(`unlogged-${index}`, '-c')
      rmSync(log)
    })
  expect(rows().filter(({ workspaceId }) => workspaceId === 'task')).toEqual([])
  expect(workspaces).toHaveLength(2)
})
