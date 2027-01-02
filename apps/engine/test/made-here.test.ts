import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { MadeHere } from '../src/made-here.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// Which branches a folder of a task made itself, by what git wrote down there, for the pull requests that are shown.

const START = Date.parse('2027-01-01T03:00:00Z') / 1000

/** A project with a server, and a task of it in a worktree, in which git runs at a time of its own. */
function world() {
  const repository = temporaryRepository()
  const server = temporaryFolder()
  let now = START
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], {
      ...{ encoding: 'utf8', stdio: 'pipe' },
      env: { ...process.env, GIT_COMMITTER_DATE: `${now} +0000`, GIT_AUTHOR_DATE: `${now} +0000` },
    }).trim()
  git(server, 'init', '--quiet', '--bare', '--initial-branch=main')
  git(repository, 'remote', 'add', 'origin', server)
  git(repository, 'push', '--quiet', 'origin', 'main')
  const folder = (name: string) => {
    const path = join(temporaryFolder(), name)
    git(repository, 'worktree', 'add', '--quiet', '-b', `vecdo/${name}`, path)
    return path
  }
  const task = folder('task')
  const made = new MadeHere()
  const all = async (at = task) => (await made.in(at)).map(({ branch }) => branch)
  /** So many seconds go by. */
  const later = (seconds: number) => {
    now += seconds
  }
  const work = (cwd: string) => git(cwd, 'commit', '--quiet', '--allow-empty', '-m', `Work at ${now}`)
  const push = (cwd: string, ...names: string[]) => git(cwd, 'push', '--quiet', 'origin', ...names)
  return { repository, server, task, folder, git, later, work, push, all, made }
}

test('every branch that a task made and pushed in one answer is its own, and not only the one on which it stands', async () => {
  const { task, git, later, work, push, all, made } = world()
  later(60)
  for (const name of ['fix/photos', 'ci/runners', 'vecdo/client-address']) {
    git(task, 'switch', '--quiet', '-c', name, 'origin/main')
    work(task)
    push(task, name)
    later(60)
    // Also while the turn still runs, each as soon as the server has it.
    expect((await all())[0]).toBe(name)
  }
  expect(await all()).toEqual(['vecdo/client-address', 'ci/runners', 'fix/photos'])
  const [newest] = await made.in(task)
  expect(newest).toEqual({
    ...{ branch: 'vecdo/client-address', since: (START + 180) * 1000 },
    tip: git(task, 'rev-parse', 'vecdo/client-address'),
  })
  // One that no server has can have no pull request, and one that is gone there has none that is open.
  git(task, 'switch', '--quiet', '-c', 'only-here')
  git(task, 'push', '--quiet', 'origin', ':ci/runners')
  expect(await all()).toEqual(['vecdo/client-address', 'fix/photos'])
  // A new engine knows the same.
  expect((await new MadeHere().in(task)).map(({ branch }) => branch)).toEqual(['vecdo/client-address', 'fix/photos'])
})

test('a branch that a task gave another name, or onto which it went later, is its own too', async () => {
  const { task, git, later, work, push, all } = world()
  // The one that Vecdo made for it, hours ago.
  later(5 * 60 * 60)
  git(task, 'branch', '-m', 'vecdo/task', 'feat/fit-table')
  work(task)
  push(task, 'feat/fit-table')
  expect(await all()).toEqual(['feat/fit-table'])
  git(task, 'branch', 'chore/limits')
  later(90)
  git(task, 'switch', '--quiet', 'chore/limits')
  git(task, 'branch', '-m', 'chore/limits', 'chore/time-limits')
  push(task, 'chore/time-limits')
  expect(await all()).toEqual(['chore/time-limits', 'feat/fit-table'])
  // Somebody looks at it in the user's own folder later: it stays the one of the task.
  later(60)
  git(task, 'switch', '--quiet', '--detach')
  expect(await all()).toEqual(['chore/time-limits', 'feat/fit-table'])
})

test('a branch that a task only pushed, without going onto it, is its own where it made the commit', async () => {
  const { task, folder, git, later, work, push, all } = world()
  later(60)
  work(task)
  push(task, 'HEAD:refs/heads/vecdo/second')
  expect(await all()).toEqual(['vecdo/second'])
  // Of a commit that another task made it is not, whoever pushed it.
  const other = folder('other')
  later(60)
  work(other)
  push(other, 'HEAD:refs/heads/vecdo/of-other')
  later(60)
  git(task, 'reset', '--quiet', '--hard', git(other, 'rev-parse', 'HEAD'))
  push(task, 'HEAD:refs/heads/vecdo/again')
  expect(await all()).toEqual(['vecdo/second'])
  expect(await all(other)).toEqual(expect.arrayContaining(['vecdo/of-other']))
})

test('a branch of somebody else, which a task only looked at, is never its own', async () => {
  const { repository, server, task, folder, git, later, work, push, all } = world()
  // A colleague pushed these from another computer.
  const colleague = join(temporaryFolder(), 'colleague')
  git(repository, 'clone', '--quiet', server, colleague)
  for (const name of ['feature/a', 'feature/b', 'feature/c', 'feature/d']) {
    git(colleague, 'switch', '--quiet', '-c', name, 'origin/main')
    git(colleague, '-c', 'user.name=Su', '-c', 'user.email=su@example.com', 'commit', '-q', '--allow-empty', '-m', name)
    push(colleague, name)
  }
  later(60)
  git(task, 'fetch', '--quiet', 'origin')
  git(task, 'switch', '--quiet', 'feature/a')
  git(task, 'switch', '--quiet', '-c', 'feature/b', '--track', 'origin/feature/b')
  git(task, 'fetch', '--quiet', 'origin', 'feature/c')
  git(task, 'switch', '--quiet', '-c', 'feature/c', 'FETCH_HEAD')
  git(task, 'fetch', '--quiet', 'origin', 'feature/d:feature/d')
  git(task, 'switch', '--quiet', 'feature/d')
  expect(await all()).toEqual([])
  // Nor one of the user or of another task, whose folder stood on it first, nor one that is older than that.
  const beside = folder('beside')
  for (const [who, name] of [
    [repository, 'mine'],
    [beside, 'theirs'],
  ] as const) {
    git(who, 'switch', '--quiet', '-c', name)
    push(who, name)
    later(30)
    git(who, 'switch', '--quiet', '-')
    later(30)
    git(task, 'switch', '--quiet', name)
  }
  git(repository, 'branch', 'old')
  push(repository, 'old')
  later(60 * 60)
  git(task, 'switch', '--quiet', 'old')
  expect(await all()).toEqual([])
  // One on which everybody works, whoever made it. What only goes out from there, like a release, has a name of its own.
  git(task, 'switch', '--quiet', '-c', 'dev')
  push(task, 'dev')
  expect(await all()).toEqual([])
  git(task, 'switch', '--quiet', '-c', 'hotfix/prices')
  work(task)
  push(task, 'hotfix/prices')
  expect(await all()).toEqual(['hotfix/prices'])
})

test('without the log of git nobody can tell, and in a folder without git there is none', async () => {
  const { task, git, push, all } = world()
  git(task, 'switch', '--quiet', '-c', 'next')
  push(task, 'next')
  expect(await all()).toEqual(['next'])
  rmSync(join(git(task, 'rev-parse', '--absolute-git-dir'), 'logs', 'HEAD'))
  expect(await all()).toEqual([])
  expect(await all(temporaryFolder())).toEqual([])
})
