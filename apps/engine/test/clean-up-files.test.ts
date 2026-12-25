import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Backups } from '../src/backups.ts'
import { Workspaces } from '../src/workspaces.ts'
import { git, needs, setup, write } from './clean-up-setup.ts'
import { notOnWindowsYet, temporaryFolder } from './helpers.ts'

// The files of a finished task as git, the project and Vecdo's own backup have them: which ones nobody makes again, which
// ones are as git checked them out, and what becomes of a folder when Vecdo ends in the middle of removing it.

/** The folder that git has of a worktree. */
const adminOf = (path: string) => git(path, 'rev-parse', '--absolute-git-dir')

/** A project with a finished task, and what the backup kept of it. */
async function one(name = 'Login page') {
  const own = setup()
  const shop = await own.addProject()
  const { workspace } = await own.finished(name, shop.id)
  const inBackup = (...args: string[]) => git(join(own.dataDir, 'backups', `${shop.id}.git`), ...args)
  const ref = `refs/vecdo/${workspace.id}/archived`
  const go = async () => {
    const { items } = await own.cleanUp.find([workspace.id])
    return (await own.cleanUp.clean(items, [workspace.id])).tasks
  }
  return { ...own, shop, workspace, inBackup, ref, go }
}
/** Commits all of a folder. */
const commit = (path: string, message: string) => {
  git(path, 'add', '-A')
  git(path, 'commit', '--quiet', '-m', message)
}

test('a file that git ignores keeps its task also in a folder that is called like a build, unless the project says it is one', async () => {
  const { shop, make, merged, turn, why } = await one()
  write(join(shop.path, 'build', 'icon.txt'), 'icon\n')
  write(join(shop.path, 'src', 'coverage', 'claims.ts'), 'claims\n')
  write(join(shop.path, 'coverage', '.gitignore'), '*\n!.gitignore\n')
  const ignore = readFileSync(join(shop.path, '.gitignore'), 'utf8')
  write(join(shop.path, '.gitignore'), `${ignore}*.p12\n*.sqlite\n*.pyc\n/out/build/*\n!/out/build/keep.txt\n`)
  write(join(shop.path, 'out', 'build', 'keep.txt'), 'keep\n')
  commit(shop.path, 'Its own files in build/')
  const { workspace, chat } = await make(shop.id, 'Installer')
  turn(chat.id)
  merged(workspace, 'first.ts')
  const only = async (...names: string[]) => {
    const files = names.map((name) => join(workspace.path, name))
    for (const file of files) write(file, 'The only one\n')
    expect(git(workspace.path, 'status', '--porcelain')).toBe('')
    const said = await why(workspace)
    for (const file of files) rmSync(file)
    return said
  }
  expect(await only('build/developer-id.p12')).toBe('Only its folder has build/developer-id.p12')
  expect(await only('src/coverage/.env')).toBe('Only its folder has src/coverage/.env')
  expect(await only('src/coverage/claims.sqlite')).toBe('Only its folder has src/coverage/claims.sqlite')
  // Not in a folder either in which there is nothing else, and that nobody ignores as a whole.
  expect(await only('certs/dist.p12', 'other/build/release.p12')).toBe(
    'Only its folder has certs/dist.p12, other/build/release.p12',
  )
  // What tools make, as the project says in each of the ways in which it can.
  expect(
    await only(
      ...['dist/app.js', 'node_modules/react/index.js', 'packages/web/dist/app.js', 'coverage/lcov.info'],
      ...['out/build/app.js', 'src/coverage/claims.pyc', 'tools/__pycache__/old.pyc'],
    ),
  ).toBeNull()
})

test('what a package that the project removed has left behind keeps no task', async () => {
  const { shop, make, merged, turn, why, cleanUp, gone } = await one()
  write(join(shop.path, 'packages', 'old', 'index.ts'), 'old\n')
  commit(shop.path, 'A package')
  const { workspace, chat } = await make(shop.id, 'Clean')
  turn(chat.id)
  merged(workspace, 'first.ts')
  write(join(workspace.path, 'packages', 'old', 'node_modules', 'react.js'), 'react\n')
  write(join(workspace.path, 'packages', 'old', 'dist', 'app.js'), 'app\n')
  git(shop.path, 'rm', '--quiet', '-r', 'packages/old')
  git(shop.path, 'commit', '--quiet', '-m', 'Nobody uses it')
  git(workspace.path, 'merge', '--quiet', '--no-edit', 'main')
  // Git lists the folder itself beside what is in it.
  expect(existsSync(join(workspace.path, 'packages', 'old', 'dist'))).toBe(true)
  expect(await why(workspace)).toBeNull()
  // The only copy of something in there keeps it as before, by its own name alone.
  write(join(workspace.path, 'packages', 'old', '.env'), 'ONE=1\n')
  expect(await why(workspace)).toBe('Only its folder has packages/old/.env')
  rmSync(join(workspace.path, 'packages', 'old', '.env'))
  const { items } = await cleanUp.find([workspace.id])
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toMatchObject([{ state: 'gone', why: null }])
  expect(gone(workspace)).toBe(true)
})

test('a file that git would commit otherwise than it checked it out is as git says, and is kept as it is', async () => {
  const { shop, make, turn, why, cleanUp, workspaces, inBackup, there, gone } = await one()
  // Committed with the line ends of Windows and with what a notebook gave, before the project said how it wants both.
  write(join(shop.path, 'gradlew.bat'), 'rem one\r\nrem two\r\n')
  write(join(shop.path, 'half.bat'), 'rem one\r\nrem two\n')
  write(join(shop.path, 'model.ipynb'), 'code\noutput: 3 hours\n')
  commit(shop.path, 'As they were')
  write(join(shop.path, '.gitattributes'), '*.bat text eol=crlf\n*.ipynb filter=nb\n')
  git(shop.path, 'config', 'filter.nb.clean', 'grep -v ^output')
  git(shop.path, 'config', 'filter.nb.smudge', 'cat')
  git(shop.path, 'add', '.gitattributes')
  git(shop.path, 'commit', '--quiet', '-m', 'How we want them')
  /** A finished task whose list of files git trusts, like after a checkout that took a while. */
  const settled = async (name: string) => {
    const { workspace, chat } = await make(shop.id, name)
    turn(chat.id)
    const settle = () => {
      const later = new Date(Date.now() + 5_000)
      utimesSync(join(adminOf(workspace.path), 'index'), later, later)
    }
    settle()
    write(join(workspace.path, 'more.txt'), `${name}\n`)
    git(workspace.path, 'add', 'more.txt')
    settle()
    git(workspace.path, 'commit', '--quiet', '-m', name)
    git(shop.path, 'merge', '--quiet', '--squash', workspace.branch)
    git(shop.path, 'commit', '--quiet', '-m', name)
    settle()
    expect(git(workspace.path, '--no-optional-locks', 'status', '--porcelain')).toBe('')
    return workspace
  }
  const first = await settled('First')
  expect(readFileSync(join(first.path, 'half.bat'), 'utf8')).toBe('rem one\r\nrem two\r\n')
  const tree = git(first.path, 'rev-parse', 'HEAD^{tree}')
  expect(await why(first)).toBeNull()
  const { items } = await cleanUp.find([first.id])
  expect((await cleanUp.clean(items, [first.id])).tasks).toMatchObject([{ state: 'gone', why: null }])
  expect(gone(first)).toBe(true)
  expect(inBackup('rev-parse', `refs/vecdo/${first.id}/archived^{tree}`)).toBe(tree)

  // The same when the user archives one themselves. And what somebody did change is kept as it is now.
  const second = await settled('Second')
  write(join(second.path, 'gradlew.bat'), 'rem three\r\n')
  write(join(second.path, 'model.ipynb'), 'better code\noutput: 4 hours\n')
  expect(there(second)).toBe(true)
  await workspaces.archive(second.id)
  const ref = `refs/vecdo/${second.id}/archived`
  expect(
    inBackup('diff-tree', '-r', '--name-only', git(shop.path, 'rev-parse', second.branch), ref).split('\n'),
  ).toEqual(['gradlew.bat', 'model.ipynb'])
  expect(inBackup('show', `${ref}:gradlew.bat`)).toBe('rem three')
  expect(inBackup('show', `${ref}:model.ipynb`)).toBe('better code')
  expect(readdirSync(join(dirname(second.path), '..')).filter((name) => /\.(named|out)$/.test(name))).toEqual([])
})

test('what was changed in a folder that a sparse checkout leaves out is kept too', async () => {
  const { shop, make, workspaces, inBackup, gone } = await one()
  write(join(shop.path, 'docs', 'guide.md'), 'Old\n')
  write(join(shop.path, 'docs', 'other.md'), 'Other\n')
  write(join(shop.path, 'app', 'main.ts'), 'main\n')
  commit(shop.path, 'Docs')
  const { workspace } = await make(shop.id, 'Sparse')
  git(workspace.path, 'sparse-checkout', 'set', 'app')
  expect(existsSync(join(workspace.path, 'docs'))).toBe(false)
  write(join(workspace.path, 'docs', 'guide.md'), 'New\n')
  write(join(workspace.path, 'docs', 'added.md'), 'Added\n')
  await workspaces.archive(workspace.id)
  expect(gone(workspace)).toBe(true)
  const kept = (name: string) => inBackup('show', `refs/vecdo/${workspace.id}/archived:docs/${name}`)
  expect([kept('guide.md'), kept('added.md'), kept('other.md')]).toEqual(['New', 'Added', 'Other'])
})

test('a folder that moved when the engine ended comes back also where the data folder is behind a link', async () => {
  const { dataDir, store, workspace, there } = await one()
  const link = join(temporaryFolder(), 'vecdo')
  symlinkSync(dataDir, link, 'junction')
  const place = (name: string) => join(link, name)
  const { path } = workspace
  write(join(path, 'work.ts'), 'Nobody committed it\n')
  renameSync(path, join(dirname(path), `.leaving-${randomUUID()}-${basename(path)}`))
  await new Workspaces(
    ...([store, new Backups(place('backups')), place('workspaces'), place('folders'), link] as const),
  ).removeLeftovers()
  expect(there(workspace)).toBe(true)
  expect(readFileSync(join(path, 'work.ts'), 'utf8')).toBe('Nobody committed it\n')
})

/**
 * A task that was archived, with its folder as it was when the engine ended right after it had moved: `known` with git's
 * own folder of it, which goes once all was looked at.
 */
async function cutOff({ known }: { known: boolean }) {
  const own = await one()
  const { workspaces, workspace, dataDir, store } = own
  const { path } = workspace
  const [admin, away] = [adminOf(path), temporaryFolder()]
  let aside = ''
  await workspaces.archive(workspace.id, {
    moved: () => {
      aside = join(dirname(path), readdirSync(dirname(path)).find((name) => name.startsWith('.leaving-')) ?? '')
      cpSync(aside, join(away, 'folder'), { recursive: true, verbatimSymlinks: true })
      cpSync(admin, join(away, 'admin'), { recursive: true })
    },
  })
  cpSync(join(away, 'folder'), aside, { recursive: true, verbatimSymlinks: true })
  if (known) cpSync(join(away, 'admin'), admin, { recursive: true })
  const begin = () =>
    new Workspaces(
      ...([
        store,
        new Backups(join(dataDir, 'backups')),
        join(dataDir, 'workspaces'),
        join(dataDir, 'folders'),
      ] as const),
      dataDir,
    ).removeLeftovers()
  return { ...own, aside, admin, begin }
}

test('what was written last in a folder is kept also when the engine ended before it looked, and git forgets the folder', async () => {
  const { shop, workspace, inBackup, ref, aside, begin } = await cutOff({ known: true })
  write(join(aside, 'last-words.txt'), 'Written while it went\n')
  await begin()
  expect(existsSync(aside)).toBe(false)
  expect(inBackup('show', `${ref}:last-words.txt`)).toBe('Written while it went')
  expect(inBackup('show', `${ref}:login-page.txt`)).toContain('login-page.txt of')
  expect(git(shop.path, 'worktree', 'list')).not.toContain(workspace.branch)
  git(shop.path, 'branch', '--quiet', '-D', workspace.branch)
})

test('what is left of a folder that was being removed never takes the place of what was kept of it', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => errors.mockRestore())
  // Git forgot it before: the removing had begun.
  const begun = await cutOff({ known: false })
  const was = begun.inBackup('rev-parse', begun.ref)
  rmSync(join(begun.aside, 'login-page.txt'))
  await begun.begin()
  expect([existsSync(begun.aside), begun.inBackup('rev-parse', begun.ref)]).toEqual([false, was])
  // And when git still knows it, but something of it cannot be read.
  const half = await cutOff({ known: true })
  const whole = half.inBackup('rev-parse', half.ref)
  rmSync(join(half.aside, 'login-page.txt'))
  write(join(half.aside, 'last-words.txt'), 'Written while it went\n')
  await half.begin()
  expect([existsSync(half.aside), half.inBackup('rev-parse', half.ref)]).toEqual([false, whole])
})

test('Restore does not take something else in the place of a folder for the task', async () => {
  const { workspaces, workspace, go, gone, there } = await one()
  expect(await go()).toMatchObject([{ state: 'gone' }])
  // An editor that still had a file of it open.
  const saved = join(workspace.path, 'src', 'form.ts')
  write(saved, 'Saved again\n')
  await expect(workspaces.restore(workspace.id)).rejects.toThrow(
    `Something else is where the folder of "Login page" was: ${workspace.path}. Move it away and try again.`,
  )
  expect(there(workspace)).toBe(false)
  expect(readFileSync(saved, 'utf8')).toBe('Saved again\n')
  rmSync(workspace.path, { recursive: true })
  expect(gone(workspace)).toBe(true)
})

test('Restore that fails in the middle leaves the branch where it was, and works the next time', async (context) => {
  await needs(context, 'another sandbox, in which git writes a branch', 'sandbox-exec', [
    ...['-p', '(version 1)(allow default)', '/usr/bin/true'],
  ])
  const { shop, workspaces, workspace, there, gone } = await one()
  const { path, branch, id } = workspace
  const head = git(path, 'rev-parse', 'HEAD')
  write(join(path, 'logo.psd'), 'Not committed\n')
  // A filter that cannot do its work once, like the one of git-lfs without the internet.
  write(join(shop.path, '.git', 'info', 'attributes'), '*.psd filter=art\n')
  git(shop.path, 'config', 'filter.art.clean', 'cat')
  git(shop.path, 'config', 'filter.art.smudge', 'false')
  git(shop.path, 'config', 'filter.art.required', 'true')
  await workspaces.archive(id)
  await expect(workspaces.restore(id)).rejects.toThrow()
  expect([gone(workspace), git(shop.path, 'rev-parse', branch)]).toEqual([true, head])
  git(shop.path, 'config', 'filter.art.smudge', 'cat')
  await workspaces.restore(id)
  expect([there(workspace), git(path, 'rev-parse', 'HEAD')]).toEqual([true, head])
  expect(git(path, 'status', '--porcelain')).toBe('?? logo.psd')
})

notOnWindowsYet(
  'a folder without git that takes longer to read than a look has is read to its end all the same',
  async () => {
    const { dataDir, store, workspaces, cleanUp, make, turn } = setup({ lookMs: 2_500 })
    const folder = join(temporaryFolder(), 'films')
    write(join(folder, 'notes.txt'), 'Notes\n')
    const { id } = await workspaces.addProject({ id: randomUUID(), path: folder })
    const { workspace, chat } = await make(id, 'Cut the film')
    turn(chat.id)
    expect(store.getWorkspace(workspace.id).copy).toBe(true)
    write(join(workspace.path, 'notes.txt'), 'Better notes\n')
    write(join(folder, 'notes.txt'), 'Better notes\n')
    // Reading what is new there takes 5 seconds, like a big film on a slow disk.
    write(join(folder, '.gitattributes'), '*.mov filter=slow\n')
    write(join(folder, 'film.mov'), 'A film\n')
    git(join(dataDir, 'folders', `${id}.git`), 'config', 'filter.slow.clean', 'sleep 5; cat')
    const look = async () => {
      const { items, stays } = await cleanUp.find([workspace.id])
      return items.length > 0 ? null : stays[0]?.why
    }
    expect(await look()).toBe('Vecdo could not read its folder')
    await vi.waitFor(async () => expect(await look()).toBeNull(), { timeout: 40_000, interval: 500 })
  },
)
