import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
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
  /** Whether a branch that was made on the server at this time, with this commit, is one that the task pushed. */
  const hasPushed = (branch: string, at: number, commit: string) =>
    own.hasPushed({ chatId: 'task' }, { repo: 'me/shop', branch, at, commit })
  const hadAll = (commit: string) => own.hadAll({ chatId: 'task' }, commit)
  const addRow = (row: Row) => void rows.push(row)
  return { repository, folder, workspaces, turn, addRow, rows: () => rows, ran, hasPushed, hadAll }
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

const MINUTE = 60_000
/**
 * A task that made a commit in its folder, and whether a line of it, which ran for a minute, is taken for what made a branch
 * on the server: `next`, in the middle of that minute, with that commit.
 */
function pushing() {
  const world = tasks()
  const { repository, folder, ran, hasPushed } = world
  const work = (cwd: string, date?: string) => {
    const env = { ...process.env, ...(date ? { GIT_COMMITTER_DATE: date } : {}) }
    execFileSync('git', ['-C', cwd, 'commit', '--quiet', '--allow-empty', '-m', 'Work'], { env })
    return git(cwd, 'rev-parse', 'HEAD')
  }
  git(repository, 'remote', 'add', 'origin', 'https://github.com/me/shop.git')
  git(repository, 'remote', 'add', 'other', 'git@github.com:me/other.git')
  const own = work(folder)
  const at = 100 * MINUTE
  const makes = (line: string, { branch = 'next', when = at, commit = own } = {}, middle = at) => {
    ran.splice(0, ran.length, { line, from: middle - MINUTE / 2, until: middle + MINUTE / 2 })
    return hasPushed(branch, when, commit)
  }
  return { ...world, work, at, makes }
}

test('a branch that the task only pushed is its own where a command of it did that when the server says it was made', async () => {
  const { folder, makes, at, addRow } = pushing()
  mkdirSync(join(folder, 'web'))
  for (const line of [
    'git push origin HEAD:refs/heads/next',
    'git push -u origin HEAD:next 2>&1 | tail -5',
    'git push origin next',
    'git push https://github.com/Me/shop HEAD:next',
    'git push git@github.com:me/shop.git HEAD:next',
    `cd '${folder}' && git push origin HEAD:next`,
    'cd web && git -C . push origin work:next',
    'git commit -qm "Work" && git push origin HEAD:refs/heads/next && gh pr create --base main --head next --fill',
  ])
    expect([line, await makes(line)]).toEqual([line, true])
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
    expect([line, await makes(line)]).toEqual([line, false])
  // Made before the command began, or after it ended.
  const push = (branch: string) => `git push origin HEAD:refs/heads/${branch}`
  expect(await makes(push('next'), { when: at - MINUTE })).toBe(false)
  expect(await makes(push('next'), { when: at + MINUTE })).toBe(false)
  // One that others work on too, or that is of another task.
  addRow({ workspaceId: 'other', path: '/nowhere', branch: 'of-other', since: 1 })
  for (const branch of ['main', 'dev', 'release/2', 'vecdo/other', 'of-other'])
    expect([branch, await makes(push(branch), { branch })]).toEqual([branch, false])
})

test('a push that leaves the branch to git is one of the branch on which the folder stood just then, wherever it is by now', async () => {
  const { folder, makes, work, turn } = pushing()
  const onto = (...names: string[]) => git(folder, 'switch', '--quiet', ...names)
  /** The folder went there, where git writes down when that was. */
  const wentOnto = (when: number, ...names: string[]) => {
    const env = { ...process.env, GIT_COMMITTER_DATE: new Date(when).toISOString() }
    execFileSync('git', ['-C', folder, 'switch', '--quiet', ...names], { env })
  }
  const at = Date.now()
  wentOnto(at - 3 * MINUTE, '-c', 'next')
  const commit = work(folder)
  // It went on to the next one a minute later, and stands there now.
  wentOnto(at + MINUTE, '-c', 'later')
  const unsaid = [
    'git push -u origin HEAD',
    'git push -u origin HEAD 2>&1 | tail -3',
    'git push origin',
    'git push',
    'git switch -c next && git commit -qm "Work" && git push -u origin HEAD && gh pr create --fill',
  ]
  const says = async (how: { branch?: string; when?: number }) => {
    const said: [string, boolean][] = []
    // One after the other: what its agent ran is one list.
    for (const line of unsaid) said.push([line, await makes(line, { commit, when: at, ...how }, at)])
    return said
  }
  expect(await says({})).toEqual(unsaid.map((line) => [line, true]))
  // Another branch than that on which it stood, before it went there, or after it had left again.
  for (const how of [{ branch: 'later' }, { branch: 'nexts' }, { when: at - 5 * MINUTE }, { when: at + 3 * MINUTE }])
    expect([how, await says(how)]).toEqual([how, unsaid.map((line) => [line, false])])
  // A line that names another branch is no push of this one, and what nobody can read is none either.
  for (const line of [
    'git push origin later',
    'git push origin HEAD:later',
    'git push "$WHERE" HEAD',
    'git fetch origin',
  ])
    expect([line, await makes(line, { commit, when: at }, at)]).toEqual([line, false])
  // Renamed in its place, the branch has that name from then on.
  git(folder, 'branch', '-m', 'renamed')
  const now = Date.now()
  expect(await makes('git push -u origin HEAD', { commit, when: now, branch: 'renamed' }, now)).toBe(true)
  onto('next')
  expect(await turn(() => {})).toEqual({ branch: 'next', isOwn: false })
})

test('a task had all of a commit on which its folder stood once, and of no other', async () => {
  const { repository, folder, work, hadAll } = pushing()
  const own = work(folder)
  git(folder, 'switch', '--quiet', '--detach', 'HEAD~1')
  expect(await hadAll(own)).toBe(true)
  expect(await hadAll(work(repository, '2026-12-30T10:00:00Z'))).toBe(false)
  expect(await hadAll('')).toBe(false)
})

test('a push to another repository or from another folder makes no branch of the task, nor one of which nobody can tell that', async () => {
  const { repository, folder, makes } = pushing()
  const clone = join(folder, 'clone')
  git(repository, 'clone', '--quiet', repository, clone)
  git(clone, 'remote', 'set-url', 'origin', 'https://github.com/me/shop.git')
  const push = 'git push origin HEAD:next'
  expect(await makes(push)).toBe(true)
  for (const line of [
    'git push https://github.com/else/shop HEAD:next',
    'git push https://example.com/me/shop HEAD:next',
    'git push other HEAD:next',
    'git push upstream HEAD:next',
    `git push '${repository}' HEAD:next`,
    'git push "$WHERE" HEAD:next',
    `cd '${repository}' && ${push}`,
    `git -C '${repository}' push origin HEAD:next`,
    `cd clone && ${push}`,
    `cd gone && ${push}`,
    `cd "$WHERE" && ${push}`,
    `GIT_DIR='${repository}/.git' ${push}`,
    `export GIT_DIR='${repository}/.git'; ${push}`,
    `git --git-dir='${repository}/.git' push origin HEAD:next`,
    'git -c remote.origin.url=https://github.com/else/shop push origin HEAD:next',
    `${push}; git push "$WHERE" HEAD:next`,
  ])
    expect([line, await makes(line)]).toEqual([line, false])
  // Where the remote has another address for what is pushed, that one counts.
  git(repository, 'remote', 'set-url', '--push', 'origin', 'https://github.com/else/shop.git')
  expect(await makes(push)).toBe(false)
})

test('a line that does not say how its push ended counts only where the branch was made with a commit of the task', async () => {
  const { repository, folder, makes, work } = pushing()
  const hiding = [
    'git push origin HEAD:next',
    'git push origin HEAD:next 2>&1 | tail -3',
    'git push origin HEAD:next || true',
    'true || git push origin HEAD:next',
    'git push origin HEAD:next || true; sleep 7200',
  ]
  /** What is said of each of them, where the branch was made with this commit. */
  const says = async (commit?: string) => {
    const said = new Set<boolean>()
    for (const line of hiding) said.add(await makes(line, { commit }))
    return [...said]
  }
  expect(await says()).toEqual([true])
  // Of the main branch, on which the folder began, and of another task, onto which it went once that was made.
  const before = '2026-12-30T10:00:00Z'
  const main = work(repository, before)
  git(repository, 'switch', '--quiet', '-c', 'theirs')
  const theirs = work(repository, before)
  for (const commit of [main, theirs]) git(folder, 'reset', '--quiet', '--hard', commit)
  // One that is not here, and none that GitHub says.
  for (const commit of [main, theirs, '1'.repeat(40), ''])
    expect([commit, await says(commit)]).toEqual([commit, [false]])
  // What was made in it counts wherever it stands by now, and without the log of the folder nobody can tell.
  const own = work(folder)
  git(folder, 'reset', '--quiet', '--hard', main)
  expect(await says(own)).toEqual([true])
  rmSync(join(git(folder, 'rev-parse', '--absolute-git-dir'), 'logs', 'HEAD'))
  expect(await says(own)).toEqual([false])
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
  const ends = (turn: typeof one, id: string, ok = true, more: { instead?: 'left' } = {}) =>
    store.append(turn, { type: 'tool.finished', id, ok, ...more })
  const SECOND = 1_000
  // Of each run of a CLI the steps may be called the same.
  begins(one, 'a', 'over before')
  now += SECOND
  ends(one, 'a')
  now += 30 * SECOND
  begins(one, 'a', 'git push')
  begins(one, 'b', 'failed, or the user said no to it')
  begins(one, 'c', 'shop.ts', 'edit')
  begins(one, 'd', 'never ends, like after Stop')
  begins(one, 'e', 'left out')
  begins(two, 'a', 'beside it')
  begins(other, 'a', 'of another task')
  now += 30 * SECOND
  const at = now
  now += 30 * SECOND
  begins(two, 'b', 'began after')
  for (const id of ['a', 'c']) ends(one, id)
  ends(one, 'b', false)
  ends(one, 'e', false, { instead: 'left' })
  for (const id of ['a', 'b']) ends(two, id)
  ends(other, 'a')
  const ran = (from: number, until: number) => store.ranBetween(own.workspaceId, from, until).toSorted()
  // Of one that did not end well its end does not say whether it ran at all.
  expect(ran(at, at)).toEqual(['beside it', 'git push'])
  expect(ran(at - 60 * SECOND, at)).toEqual(['beside it', 'git push', 'over before'])
  expect(ran(at, at + 60 * SECOND)).toEqual(['began after', 'beside it', 'git push'])
  expect(ran(at + 60 * SECOND, at + 90 * SECOND)).toEqual([])
})
