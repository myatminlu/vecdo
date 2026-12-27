import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Decisions } from '../src/decisions.ts'
import { gitEnv, gitProgram, hasMinimumGuard, unguardedGit, withoutHooks } from '../src/guard.ts'
import { free, logOf, outside } from './full-permission-setup.ts'
import { knowsHooksWithoutName, knowsNamedHooks, temporaryFolder, temporaryRepository } from './helpers.ts'

// That no hook of a repository runs with a git of the engine, nor with one that it lets run outside the data guard. The
// hooks here are real and leave a mark, and each test shows first or last that they work for git as such.

const posix = test.skipIf(process.platform === 'win32')
const git = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

/** Which hooks ran since it was asked last, of those that `add` gives a repository. */
function marked() {
  const [marks, scripts] = [temporaryFolder(), temporaryFolder()]
  const script = (name: string) => {
    const path = join(scripts, name)
    writeFileSync(path, `#!/bin/sh\ntouch "${join(marks, name)}"\n`, { mode: 0o755 })
    return path
  }
  const add = (repository: string) => {
    const hook = (header: string, name: string) =>
      `[${header}]\n\tevent = reference-transaction\n\tcommand = ${script(name)}\n`
    // One by a name, one without, and one in a file that is named by the home folder of this user.
    const more = join(scripts, 'more')
    writeFileSync(more, hook('hook "more"', 'included'))
    const include = `[include]\n\tpath = ~${userInfo().username}${'/..'.repeat(20)}${more}\n`
    const settings = [hook('hook "mark"', 'by-name'), hook('hook', 'without-name'), include]
    appendFileSync(join(repository, '.git', 'config'), settings.join(''))
    const hooks = join(repository, '.git', 'hooks')
    mkdirSync(hooks, { recursive: true })
    writeFileSync(join(hooks, 'reference-transaction'), `#!/bin/sh\nexec ${script('in-folder')}\n`, { mode: 0o755 })
  }
  const ran = () => {
    const found = readdirSync(marks).toSorted()
    for (const name of found) rmSync(join(marks, name))
    return found
  }
  const named = knowsNamedHooks ? ['by-name', 'in-folder', 'included'] : ['in-folder']
  return { add, ran, all: [...named, ...(knowsHooksWithoutName ? ['without-name'] : [])] }
}

posix('no hook runs with the environment of a line that runs outside the data guard by itself', () => {
  const [repository, { add, ran, all }] = [temporaryRepository(), marked()]
  add(repository)
  git(repository, 'branch', 'old')
  expect(ran()).toEqual(all)
  execFileSync('git', ['branch', '-D', 'old'], { cwd: repository, env: withoutHooks(repository), stdio: 'pipe' })
  expect(git(repository, 'branch', '--list', 'old')).toBe('')
  expect(ran()).toEqual([])
})

posix('nor with a git of the engine itself', () => {
  const [repository, { add, ran, all }] = [temporaryRepository(), marked()]
  add(repository)
  execFileSync(gitProgram(), [...unguardedGit(repository), 'branch', 'next'], { env: gitEnv(), stdio: 'pipe' })
  expect(git(repository, 'branch', '--list', 'next')).toBe('next')
  expect(ran()).toEqual([])
  git(repository, 'branch', 'more')
  expect(ran()).toEqual(all)
})

test.runIf(hasMinimumGuard())('nor one that comes after Vecdo looked for the last time', async () => {
  const { add, ran, all } = marked()
  const world = await free()
  const { path } = world.project
  git(path, 'branch', 'old')
  // Once the line is in the log, nothing looks at its repository any more: the env files are kept, and it runs.
  const keepEnv = Decisions.prototype.keepEnv
  const spy = vi.spyOn(Decisions.prototype, 'keepEnv').mockImplementation(async function (
    this: Decisions,
    turn,
    folders,
  ) {
    await keepEnv.call(this, turn, folders)
    if ((await logOf(world, turn.chatId)).length > 0) add(path)
  })
  onTestFinished(() => spy.mockRestore())
  const shop = await world.task('Shop', outside('git branch -D old'))
  await world.has('Shop', 'finished')
  expect(await logOf(world, shop.id)).toHaveLength(1)
  expect(git(path, 'branch', '--list', 'old')).toBe('')
  expect(ran()).toEqual([])
  git(path, 'branch', 'more')
  expect(ran()).toEqual(all)
})
