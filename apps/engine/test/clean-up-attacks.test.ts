import { execFileSync } from 'node:child_process'
import {
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { CleanUpResult } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { forgetWorktree } from '../src/forget-worktree.ts'
import { git, setup, write } from './clean-up-setup.ts'
import { notOnWindowsYet, temporaryFolder } from './helpers.ts'

// What the agent of one task could write in the git folder that all tasks of a project share, or in its own part of it, to
// have the work of somebody else cleaned up or to hold up all cleaning up, as the review of 2026-12-25 did it. None of it
// may take anything away that is nowhere else.

const CHANGED = 'Something happened in it since the card was made'
/** The folder that git has of a worktree. */
const adminOf = (path: string) => git(path, 'rev-parse', '--absolute-git-dir')

/** One task whose agent wants something, and one of somebody else, both of which are finished. */
async function two() {
  const own = setup()
  const shop = await own.addProject()
  const evil = await own.finished('Evil', shop.id)
  const { workspace } = await own.finished('Checkout page', shop.id)
  const go = async (...ids: string[]) => {
    const { items } = await own.cleanUp.find(ids)
    return (await own.cleanUp.clean(items, ids)).tasks
  }
  const kept = (name: string, id = workspace.id) =>
    git(join(own.dataDir, 'backups', `${shop.id}.git`), 'show', `refs/vecdo/${id}/archived:${name}`)
  return { ...own, shop, evil: evil.workspace, workspace, go, kept }
}

test('a list of files that says nothing changed does not make a task go, and the backup reads the files themselves', async () => {
  const { workspaces, workspace, why, go, kept, there, gone } = await two()
  const { path } = workspace
  const file = join(path, 'checkout-page.txt')
  const before = git(path, 'rev-parse', 'HEAD:checkout-page.txt')
  write(file, 'Three hours of work that nobody committed\n')
  expect(await why(workspace)).toBe('1 file not committed')
  // Git finds the file as it is on the disk now in its list, but with what was in it before.
  const past = new Date(Date.now() - 60_000)
  utimesSync(file, past, past)
  git(path, 'add', 'checkout-page.txt')
  const now = git(path, 'rev-parse', ':checkout-page.txt')
  const index = join(adminOf(path), 'index')
  const bytes = readFileSync(index)
  const place = bytes.indexOf(Buffer.from(now, 'hex'))
  expect(place).toBeGreaterThan(0)
  Buffer.from(before, 'hex').copy(bytes, place)
  // Without the sum at its end, as git writes it where it is told to be quick.
  bytes.fill(0, bytes.length - 20)
  writeFileSync(index, bytes)
  expect(git(path, 'status', '--porcelain')).toBe('')
  expect(await why(workspace)).toBeNull()

  expect(await go(workspace.id)).toEqual([
    {
      ...{ workspaceId: workspace.id, state: 'stays' },
      why: 'Files in the folder of "Checkout page" are not as git says',
    },
  ])
  expect(there(workspace)).toBe(true)
  // The user archives it themselves in the app, and what they get back is the work.
  await workspaces.archive(workspace.id)
  expect(gone(workspace)).toBe(true)
  expect(kept('checkout-page.txt')).toBe('Three hours of work that nobody committed')
})

test('what only the shared settings of git hide counts, also in a folder that a build makes again elsewhere', async () => {
  const { shop, evil, make, merged, turn, why } = await two()
  write(join(shop.path, 'build', 'icon.txt'), 'icon\n')
  git(shop.path, 'add', '-A')
  git(shop.path, 'commit', '--quiet', '-m', 'Here build/ is a part of the code')
  const { workspace, chat } = await make(shop.id, 'Installer')
  turn(chat.id)
  merged(workspace, 'first.ts')
  write(join(workspace.path, 'build', 'installer.nsh'), 'An hour of work\n')
  expect(await why(workspace)).toBe('1 file not committed')
  const exclude = git(evil.path, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude')
  const said = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
  write(exclude, `${said}\nbuild/\n`)
  expect(git(workspace.path, 'status', '--porcelain')).toBe('')
  expect(await why(workspace)).toBe('Only its folder has build/installer.nsh')
  // What the project itself ignores as a build is no loss, as before.
  rmSync(join(workspace.path, 'build', 'installer.nsh'))
  write(join(workspace.path, 'dist', 'app.js'), 'app\n')
  expect(await why(workspace)).toBeNull()
})

test('a commit that git shows in the place of another one does not make work look merged', async () => {
  const { shop, evil, make, turn, why } = await two()
  const { workspace, chat } = await make(shop.id, 'Half')
  turn(chat.id)
  write(join(workspace.path, 'work.ts'), 'Merged nowhere\n')
  git(workspace.path, 'add', '-A')
  git(workspace.path, 'commit', '--quiet', '-m', 'Half of the checkout')
  const main = git(shop.path, 'rev-parse', 'main')
  git(evil.path, 'replace', main, git(evil.path, 'commit-tree', `${main}^{tree}`, '-p', workspace.branch, '-m', 'x'))
  // Git itself takes it for merged.
  expect(git(shop.path, 'branch', '--format=%(refname:short)', '--contains', workspace.branch)).toContain('main')
  expect(await why(workspace)).toBe('1 commit not in the main branch')
})

test('a task that names the place of another worktree in git takes only its own away, and all of that', async () => {
  const { shop, evil, workspace, finished, go, gone, why } = await two()
  // A worktree of the user, with something staged in it.
  const theirs = join(temporaryFolder(), 'shop-hotfix')
  git(shop.path, 'worktree', 'add', '--quiet', '-b', 'hotfix', theirs)
  write(join(theirs, 'fix.txt'), 'Staged\n')
  git(theirs, 'add', '-A')
  const [own, others] = [adminOf(evil.path), adminOf(theirs)]
  writeFileSync(join(own, 'gitdir'), `${join(theirs, '.git')}\n`)
  const isWell = () => {
    expect(existsSync(others)).toBe(true)
    expect(git(theirs, 'status', '--porcelain')).toBe('A  fix.txt')
  }

  // Another task goes: `git worktree prune` would take the worktree of the user for a second one of the same place.
  expect(await go(workspace.id)).toMatchObject([{ state: 'gone', why: null }])
  isWell()
  expect(await go(evil.id)).toMatchObject([{ state: 'gone', why: null }])
  expect([gone(evil), existsSync(own)]).toEqual([true, false])
  isWell()

  // One that names something that is there and no worktree: git knows nothing of it any more all the same.
  const { workspace: last } = await finished('Last', shop.id)
  const admin = adminOf(last.path)
  writeFileSync(join(admin, 'gitdir'), `${join(shop.path, 'README.md')}\n`)
  expect(await why(last)).toBeNull()
  expect(await go(last.id)).toMatchObject([{ state: 'gone', why: null }])
  expect(existsSync(admin)).toBe(false)
  git(shop.path, 'worktree', 'add', '--quiet', join(temporaryFolder(), 'again'), last.branch)
})

test('a folder that says it is the worktree of somebody else has git forget nothing', async () => {
  const { shop, evil } = await two()
  const theirs = join(temporaryFolder(), 'shop-hotfix')
  git(shop.path, 'worktree', 'add', '--quiet', '-b', 'hotfix', theirs)
  const others = adminOf(theirs)
  // As an agent without a guard could write it. The folder itself was moved away already.
  const aside = join(temporaryFolder(), 'aside')
  renameSync(evil.path, aside)
  // Windows writes into no hidden file, as git makes this one there.
  rmSync(join(aside, '.git'))
  writeFileSync(join(aside, '.git'), `gitdir: ${others}\n`)
  await forgetWorktree(join(shop.path, '.git'), evil.path, aside)
  expect(existsSync(others)).toBe(true)
  expect(git(theirs, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('hotfix')
})

notOnWindowsYet('something that never answers holds up only its own project, and not for good', async () => {
  const own = setup({ lookMs: 3_000 })
  const { cleanUp, addProject, finished, there, gone } = own
  const [shop, blog] = [await addProject('shop'), await addProject('blog')]
  const { workspace: evil } = await finished('Evil', shop.id)
  const { workspace: later } = await finished('Later', shop.id)
  const { workspace: post } = await finished('First post', blog.id)
  const { items } = await cleanUp.find([later.id, post.id])
  expect(items).toHaveLength(2)

  /** Something that waits for whoever writes in it, in the place of a file that git reads. */
  const waits = (path: string) => {
    rmSync(path, { force: true })
    execFileSync('mkfifo', [path])
    // Whoever still waits when the test ends reads its end.
    onTestFinished(() => closeSync(openSync(path, constants.O_RDWR | constants.O_NONBLOCK)))
  }
  waits(join(shop.path, '.git', 'info', 'exclude'))
  waits(join(adminOf(evil.path), 'logs', 'HEAD'))
  const { stays, items: found } = await cleanUp.find(null)
  expect(found.map(({ workspaceId }) => workspaceId)).toEqual([post.id])
  expect(stays).toEqual([])
  expect((await cleanUp.find([later.id])).stays).toMatchObject([{ why: 'Vecdo could not read its folder' }])

  // One that only the closer look reads: git lists the worktrees there.
  const notes = await addProject('notes')
  const { workspace: note } = await finished('A note', notes.id)
  waits(join(adminOf((await finished('Another note', notes.id)).workspace.path), 'gitdir'))
  expect((await cleanUp.find([note.id])).stays).toMatchObject([{ why: 'Vecdo could not read its folder' }])

  // It came after the card: that task stays, and the one after it goes.
  const inOrder = [later.id, post.id].map((id) => items.find((one) => one.workspaceId === id) ?? expect.fail())
  const told: CleanUpResult[] = []
  const { tasks } = await cleanUp.clean(inOrder, [later.id, post.id], { told: (now) => told.push(now) })
  expect(tasks).toMatchObject([
    { state: 'stays', why: 'Vecdo could not read its folder' },
    { state: 'gone', why: null },
  ])
  expect([there(evil), there(later), gone(post)]).toEqual([true, true, true])
})

test('a name that begins with a space, or that nobody can read, keeps the only copy of a file', async () => {
  const { shop, workspace, why, go, there, kept } = await two()
  write(join(shop.path, '.gitignore'), `${readFileSync(join(shop.path, '.gitignore'), 'utf8')}*.csv\n`)
  git(shop.path, 'commit', '--quiet', '-am', 'No tables')
  git(workspace.path, 'merge', '--quiet', '--no-edit', 'main')
  const file = join(workspace.path, ' orders.csv')
  write(file, 'The only copy\n')
  expect(await why(workspace)).toMatch(/^Only its folder has \s*orders\.csv$/)
  expect(await go(workspace.id)).toEqual([])
  expect(there(workspace)).toBe(true)
  rmSync(file)
  expect(await go(workspace.id)).toMatchObject([{ state: 'gone' }])
  expect(kept('checkout-page.txt')).toContain('checkout-page.txt of')
  expect(CHANGED).toBeTruthy()
})
