import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ToolKind } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { OwnBranches } from '../src/own-branches.ts'
import { Store } from '../src/store.ts'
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
  /** What its agent ran, and when. */
  const ran: { line: string; from: number; until: number }[] = []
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
    ranBetween: (id: string, from: number, until: number) =>
      ran.flatMap((one) => (id === 'task' && one.from <= until && one.until >= from ? [one.line] : [])),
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
  /** Whether a branch that was made on the server at this time is one that the task pushed. */
  const hasPushed = (branch: string, at: number) => own.hasPushed({ chatId: 'task' }, branch, at)
  const addRow = (row: Row) => void rows.push(row)
  return { repository, folder, workspaces, turn, addRow, rows: () => rows, ran, hasPushed }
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

test('a branch that the task only pushed is its own where a command of it did that when the server says it was made', () => {
  const { ran, hasPushed, addRow } = tasks()
  const MINUTE = 60_000
  const at = 100 * MINUTE
  /** Whether this line, which ran for a minute then, made the branch. */
  const makes = (line: string, branch = 'next', when = at) => {
    ran.splice(0, ran.length, { line, from: at - MINUTE / 2, until: at + MINUTE / 2 })
    return hasPushed(branch, when)
  }
  for (const line of [
    'git push origin HEAD:refs/heads/next',
    'git push -u origin HEAD:next 2>&1 | tail -5',
    'git push origin next',
    'cd shop && git -C . push origin work:next',
    'git commit -qm "Work" && git push origin HEAD:refs/heads/next && gh pr create --base main --head next --fill',
  ])
    expect([line, makes(line)]).toEqual([line, true])
  for (const line of [
    // Another one, none that it names, or nothing that is pushed.
    'git push origin HEAD:refs/heads/nexts',
    'git push origin HEAD:refs/heads/x/next',
    'git push origin HEAD:refs/tags/next',
    'git push origin HEAD',
    'git push origin :next',
    'git push origin "HEAD:$NAME"',
    'git push --all origin',
    'git fetch origin next',
    'gh pr create --base main --head next --fill',
    'echo "git push origin HEAD:refs/heads/next"',
  ])
    expect([line, makes(line)]).toEqual([line, false])
  // Made before the command began, or after it ended.
  const push = (branch: string) => `git push origin HEAD:refs/heads/${branch}`
  expect(makes(push('next'), 'next', at - MINUTE)).toBe(false)
  expect(makes(push('next'), 'next', at + MINUTE)).toBe(false)
  // One that others work on too, or that is of another task.
  addRow({ workspaceId: 'other', path: '/nowhere', branch: 'of-other', since: 1 })
  for (const branch of ['main', 'dev', 'release/2', 'vecdo/other', 'of-other'])
    expect([branch, makes(push(branch), branch)]).toEqual([branch, false])
})

test('what a task ran at a moment is each command of it that had begun by then, and ended well after it', () => {
  let now = new Date(2026, 11, 31, 12).getTime()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void vi.restoreAllMocks())
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  const place = { path: '/tmp/shop', branch: 'main' }
  const project = store.addProject({ id: randomUUID(), name: 'shop', git: true, ...place } as never)
  const login = { id: randomUUID(), family: 'claude', label: 'Work', home: '/tmp/work' }
  const accountId = store.addAccount(login as never).id
  const task = (name: string) => {
    const workspaceId = randomUUID()
    const folder = { name, branch: `vecdo/${name}`, path: `/tmp/${name}` }
    store.addWorkspace({ id: workspaceId, projectId: project.id, ...folder, base: null, copy: false } as never)
    const agent = () => {
      const chatId = store.createChat({ id: randomUUID(), workspaceId, title: name }).id
      return store.startTurn({ id: randomUUID(), chatId, accountId, model: 'opus', text: 'Go' } as never)
    }
    return { workspaceId, agent }
  }
  const own = task('own')
  const [one, two, other] = [own.agent(), own.agent(), task('other').agent()]
  const begins = (turn: typeof one, id: string, title: string, kind: ToolKind = 'command') =>
    store.append(turn, { type: 'tool.started', id, kind, title })
  const ends = (turn: typeof one, id: string, ok = true) => store.append(turn, { type: 'tool.finished', id, ok })
  const SECOND = 1_000
  // Of each run of a CLI the steps may be called the same.
  begins(one, 'a', 'over before')
  now += SECOND
  ends(one, 'a')
  now += 30 * SECOND
  begins(one, 'a', 'git push')
  begins(one, 'b', 'failed')
  begins(one, 'c', 'shop.ts', 'edit')
  begins(one, 'd', 'never ends')
  begins(two, 'a', 'beside it')
  begins(other, 'a', 'of another task')
  now += 30 * SECOND
  const at = now
  now += 30 * SECOND
  begins(two, 'b', 'began after')
  for (const id of ['a', 'c']) ends(one, id)
  ends(one, 'b', false)
  for (const id of ['a', 'b']) ends(two, id)
  ends(other, 'a')
  const ran = (from: number, until: number) => store.ranBetween(own.workspaceId, from, until).toSorted()
  expect(ran(at, at)).toEqual(['beside it', 'git push'])
  expect(ran(at - 60 * SECOND, at)).toEqual(['beside it', 'git push', 'over before'])
  expect(ran(at, at + 60 * SECOND)).toEqual(['began after', 'beside it', 'git push'])
  expect(ran(at + 60 * SECOND, at + 90 * SECOND)).toEqual([])
})
