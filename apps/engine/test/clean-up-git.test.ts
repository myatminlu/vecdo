import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { git, setup, write } from './clean-up-setup.ts'

/** What the system says of whose folders are in a task, where a test does not let it say so itself. */
const foreign = vi.hoisted(() => ({ said: undefined as boolean | null | undefined }))
vi.mock('../src/clean-up-look.ts', async (load) => {
  const own = await load<typeof import('../src/clean-up-look.ts')>()
  const hasForeign = (...args: Parameters<typeof own.hasForeign>) =>
    foreign.said === undefined ? own.hasForeign(...args) : Promise.resolve(foreign.said)
  return { ...own, hasForeign }
})
afterEach(() => {
  foreign.said = undefined
})

// What an agent did with git in the folder of a finished task: what of it is work that nobody else has, and what is not.

const commit = (path: string, file: string) => {
  write(join(path, file), `${file}\n`)
  git(path, 'add', '-A')
  git(path, 'commit', '--quiet', '-m', file)
}
const squashed = (repository: string, branch: string) => {
  git(repository, 'merge', '--quiet', '--squash', branch)
  git(repository, 'commit', '--quiet', '-m', `All of ${branch}`)
}

test('a repository of its own that was begun in a folder of the project keeps its task', async () => {
  const { addProject, make, turn, merged, why } = setup()
  const { id: projectId } = await addProject()
  const { workspace, chat } = await make(projectId, 'Publish')
  turn(chat.id)
  merged(workspace, 'packages/lib/index.ts')
  expect(await why(workspace)).toBeNull()
  const lib = join(workspace.path, 'packages', 'lib')
  git(lib, 'init', '--quiet')
  git(lib, 'commit', '--quiet', '--allow-empty', '-m', 'Only here')
  // Git names it nowhere, because the project has files in that folder itself.
  expect(git(workspace.path, 'status', '--porcelain', '--untracked-files=all')).toBe('')
  expect(await why(workspace)).toBe('Another repository of git is in it')
})

test('a second branch with commits that were made in the folder counts, whoever made it, and one of the user that it looked at does not', async () => {
  const { store, addProject, finished, why } = setup()
  const { id: projectId, path: repository } = await addProject()
  // A branch of the user, in the middle of something.
  git(repository, 'checkout', '--quiet', '-b', 'of-the-user')
  commit(repository, 'half.txt')
  git(repository, 'checkout', '--quiet', 'main')
  const { workspace } = await finished('Two of them', projectId)
  const { path, branch } = workspace
  git(path, 'checkout', '--quiet', 'of-the-user')
  git(path, 'checkout', '--quiet', branch)
  expect(await why(workspace)).toBeNull()

  // Nobody wrote it down, like in a turn with Full access.
  git(path, 'checkout', '--quiet', '-b', 'fix-the-rest')
  commit(path, 'rest.txt')
  write(join(path, 'README.md'), 'Later\n')
  git(path, 'stash', 'push', '--quiet')
  git(path, 'checkout', '--quiet', branch)
  expect(store.madeBranches(workspace.id, path)).not.toContain('fix-the-rest')
  expect(await why(workspace)).toBe('Its branch fix-the-rest is not in the main branch')
  squashed(repository, 'fix-the-rest')
  expect(await why(workspace)).toBe('It has 1 stashed change')
  git(path, 'stash', 'drop', '--quiet')
  expect(await why(workspace)).toBeNull()

  // Its newest commit is a merge that was made in the folder, not one of its own work.
  git(path, 'checkout', '--quiet', '-b', 'half-of-it')
  commit(path, 'half-of-it.txt')
  commit(repository, 'meanwhile.txt')
  git(path, 'merge', '--quiet', '--no-edit', 'main')
  git(path, 'checkout', '--quiet', branch)
  expect(await why(workspace)).toBe('Its branch half-of-it is not in the main branch')
  squashed(repository, 'half-of-it')
  // That of the user only moved forward in there.
  git(repository, 'branch', 'ahead-of-it', 'of-the-user')
  git(path, 'checkout', '--quiet', 'of-the-user')
  git(repository, 'checkout', '--quiet', 'ahead-of-it')
  commit(repository, 'more-of-it.txt')
  git(repository, 'checkout', '--quiet', 'main')
  git(path, 'merge', '--quiet', '--ff-only', 'ahead-of-it')
  git(path, 'checkout', '--quiet', branch)
  expect(await why(workspace)).toBeNull()
})

test('a rebase that was given up, or that put commits together, leaves nothing behind that anybody misses', async () => {
  const { addProject, make, turn, why } = setup()
  const { id: projectId, path: repository } = await addProject()
  const task = async (name: string) => {
    const { workspace, chat } = await make(projectId, name)
    turn(chat.id)
    return workspace
  }
  const quit = await task('Quit')
  commit(quit.path, 'fine.txt')
  write(join(quit.path, 'README.md'), 'Of the task\n')
  git(quit.path, 'commit', '--quiet', '-am', 'Words')
  write(join(repository, 'README.md'), 'Of the main branch\n')
  git(repository, 'commit', '--quiet', '-am', 'Other words')
  // The first commit is made again, the second one does not fit.
  expect(() => git(quit.path, 'rebase', 'main')).toThrow()
  git(quit.path, 'rebase', '--abort')
  git(quit.path, 'merge', '--quiet', '-X', 'ours', '--no-edit', 'main')
  squashed(repository, quit.branch)
  expect(await why(quit)).toBeNull()

  const tidy = await task('Tidy')
  commit(tidy.path, 'one.txt')
  commit(tidy.path, 'two.txt')
  for (const more of ['three', 'four']) {
    write(join(tidy.path, `${more}.txt`), `${more}\n`)
    git(tidy.path, 'add', '-A')
    git(tidy.path, 'commit', '--quiet', '--fixup', 'HEAD~1')
  }
  commit(repository, 'other.txt')
  git(tidy.path, '-c', 'sequence.editor=true', 'rebase', '--quiet', '--interactive', '--autosquash', 'main')
  squashed(repository, tidy.branch)
  expect(await why(tidy)).toBeNull()
  // A commit that somebody made on no branch counts as before, also in the middle of a rebase.
  git(tidy.path, 'checkout', '--quiet', '--detach')
  commit(tidy.path, 'try.txt')
  git(tidy.path, 'checkout', '--quiet', tidy.branch)
  expect(await why(tidy)).toBe('1 commit made in it is on no branch')
})

test('how a conflict was solved in a rebase that was given up later is work that nobody else has', async () => {
  const { addProject, make, turn, why } = setup()
  const { id: projectId, path: repository } = await addProject()
  const { workspace, chat } = await make(projectId, 'Solved')
  turn(chat.id)
  const { path, branch } = workspace
  const says = (folder: string, name: string, words: string) => {
    write(join(folder, name), `${words}\n`)
    git(folder, 'add', '-A')
    git(folder, 'commit', '--quiet', '-m', words)
  }
  says(path, 'README.md', 'Of the task')
  says(path, 'login.txt', 'Of the task')
  says(repository, 'README.md', 'Of the main branch')
  says(repository, 'login.txt', 'Of the main branch')
  expect(() => git(path, 'rebase', 'main')).toThrow()
  write(join(path, 'README.md'), 'Of both\n')
  git(path, 'add', '-A')
  // It goes on to the next one, which does not fit either.
  expect(() => git(path, '-c', 'core.editor=true', 'rebase', '--continue')).toThrow()
  git(path, 'rebase', '--abort')
  git(path, 'merge', '--quiet', '-X', 'ours', '--no-edit', 'main')
  squashed(repository, branch)
  expect(await why(workspace)).toBe('1 commit made in it is on no branch')
})

test('where the system does not say whose folders are in a task, it stays', async () => {
  const { addProject, finished, why, here } = setup()
  const { workspace } = await finished('Built in a container', (await addProject()).id)
  mkdirSync(join(workspace.path, 'node_modules'))
  expect(here.placed).toBe(true)
  foreign.said = null
  expect(await why(workspace)).toBe('Vecdo could not see whether somebody else has folders in it')
  foreign.said = true
  expect(await why(workspace)).toBe('Somebody else has folders in it, like a container, and Vecdo may not remove those')
  foreign.said = false
  expect(await why(workspace)).toBeNull()
})
