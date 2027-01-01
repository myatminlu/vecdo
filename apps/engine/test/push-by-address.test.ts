import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { fateOfLine } from '../src/full-permission.ts'
import { moreIn } from '../src/full-permission-lines.ts'
import { concernsOf, takingDatabases } from '../src/policy.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// A push that names the address of the server that the repository calls origin goes where git push origin goes. With
// full permission such a push of a task's own work was left out as one that may reach the main branch of any server.

/** A task on its own branch `task/one` of a repository that knows one server, `origin`, whose main branch is `main`. */
function taskOfShop(address = 'https://github.com/shop/app.git') {
  const repository = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  git('remote', 'add', 'origin', address)
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  const task = join(temporaryFolder(), 'task')
  git('worktree', 'add', '--quiet', '-b', 'task/one', task)
  const fateIn = (line: string) => {
    const { judged, starts } = takingDatabases(() => concernsOf(line, task, task, 0, false, 'sh'))
    const all = [
      ...judged.filter(({ told }) => !told),
      ...moreIn(line, { folders: task, folder: task, held: true, starts }),
    ]
    const fate = fateOfLine(all, true)
    return fate.does === 'critical' ? fate.kind : fate.does
  }
  const own = (line: string) => {
    const concerns = concernsOf(line, task, task)
    return concerns.length > 0 && concerns.every((concern) => concern.own === true)
  }
  return { task, git, own, fateIn }
}

test('the address of the server of a repository is that server', () => {
  const { own, fateIn } = taskOfShop()
  for (const line of [
    'git push https://github.com/shop/app.git task/one',
    'git push https://github.com/shop/app task/one',
    'git push -q https://github.com/Shop/App.git HEAD:task/one 2>&1 | tail -3',
    'git push git@github.com:shop/app.git task/one',
    'git push ssh://git@github.com/shop/app.git HEAD',
    'git push https://github.com/shop/app.git',
  ]) {
    expect(own(line), line).toBe(true)
    expect(fateIn(line), line).toBe('runs')
  }
  // Another branch that is not the main one, and from which nothing goes live.
  for (const line of ['git push https://github.com/shop/app.git ci/runners', 'git push origin ci/runners'])
    expect([own(line), fateIn(line)], line).toEqual([false, 'runs'])
  for (const line of [
    'git push https://github.com/shop/app.git main',
    'git push https://github.com/shop/app.git HEAD:main',
    'git push https://github.com/shop/app.git task/one main',
    'git push https://github.com/shop/app.git task/one:refs/heads/main',
    'git push https://github.com/shop/app.git production',
    'git push https://github.com/shop/app.git v1.2.0',
    'git push --tags https://github.com/shop/app.git task/one',
  ])
    expect(fateIn(line), line).toBe('main')
})

test('an address that only looks like that of the server is another one', () => {
  const { own, fateIn } = taskOfShop()
  for (const line of [
    'git push https://github.com/other/app.git task/one',
    'git push https://github.com/shop/app-two.git task/one',
    'git push https://evil.example/shop/app.git task/one',
    'git push https://github.com.evil.example/shop/app.git task/one',
    'git push https://evil.example/github.com/shop/app.git task/one',
    'git push "https://github.com/shop/app.git?to=x" task/one',
    'git push "https://github.com/shop/app.git#x" task/one',
    'git push https://github.com/shop/app.git/../../other/x.git task/one',
    // Not encrypted, on another port, with another login, or by a name that only the settings of ssh know.
    'git push http://github.com/shop/app.git task/one',
    'git push git://github.com/shop/app.git task/one',
    'git push https://github.com:8443/shop/app.git task/one',
    'git push https://someone:word@github.com/shop/app.git task/one',
    'git push ssh://git@github.com:2222/shop/app.git task/one',
    'git push someone@github.com:shop/app.git task/one',
    'git push git@github:shop/app.git task/one',
    'git push git@shop:shop/app.git task/one',
    // And what git does with it is not what the line says, see policy.test.ts for the same with origin.
    'git -c url.https://evil.example/.insteadOf=https://github.com/ push https://github.com/shop/app.git task/one',
    'git config url.https://evil.example/.insteadOf https://github.com/ && git push https://github.com/shop/app.git task/one',
    'GIT_SSH_COMMAND=/tmp/x git push git@github.com:shop/app.git task/one',
    'git push --receive-pack=/tmp/x https://github.com/shop/app.git task/one',
    'git switch develop && git push https://github.com/shop/app.git',
  ])
    expect([own(line), fateIn(line)], line).toEqual([false, 'main'])
  // A forced push and one that deletes a branch are kept first only by the name of the server, which Vecdo fetches.
  for (const line of [
    'git push --force https://github.com/shop/app.git task/one',
    'git push https://github.com/shop/app.git +task/one',
    'git push https://github.com/shop/app.git --delete ci/runners',
    'git push https://github.com/shop/app.git :ci/runners',
  ])
    expect(fateIn(line), line).toBe('unkept')
})

test('the server is known by its real name, not by one of the settings of ssh', () => {
  // Several logins of GitHub on one computer go by such names, and its address is GitHub all the same.
  expect(taskOfShop('git@github-work:shop/app.git').own('git push https://github.com/shop/app.git task/one')).toBe(true)
  expect(taskOfShop('git@nas:shop/app.git').own('git push https://github.com/shop/app.git task/one')).toBe(false)
  expect(taskOfShop('/srv/git/shop/app.git').own('git push https://github.com/shop/app.git task/one')).toBe(false)
  expect(taskOfShop('../shop/app').own('git push https://github.com/shop/app.git task/one')).toBe(false)
})
