import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { expect, onTestFinished, type TestContext, test, vi } from 'vitest'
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
/** What puts a branch back needs the box in which git writes it, which does not start in the guard of a task on a Mac. */
const needsTheBox = (context: TestContext) =>
  needs(context, 'another sandbox, in which git writes a branch', 'sandbox-exec', [
    ...['-p', '(version 1)(allow default)', '/usr/bin/true'],
  ])
/** The copies before every turn of a task, as the engine makes them, and Undo. */
const turnsOf = ({
  dataDir,
  shop,
  workspace,
}: Pick<Awaited<ReturnType<typeof one>>, 'dataDir' | 'shop' | 'workspace'>) => {
  const backups = new Backups(join(dataDir, 'backups'))
  const { id: workspaceId, path, branch } = workspace
  const kept = { backup: shop.id, source: shop.path, path, branch, workspaceId, scratch: workspaceId, plain: false }
  return { save: () => backups.save(kept, 'turn'), undo: () => backups.restore(kept, 'turn') }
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
  const own = '/out/build/*\n!/out/build/keep.txt\ntools/build/*.key\n'
  write(join(shop.path, '.gitignore'), `${ignore}*.p12\n*.sqlite\n*.pyc\n${own}`)
  write(join(shop.path, 'tools', 'build', 'keep.txt'), 'keep\n')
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
  // The project names it itself, in a folder of builds: nobody may commit it, which does not say that it comes again.
  expect(await only('tools/build/upload.key')).toBe('Only its folder has tools/build/upload.key')
  // A module that came without its source.
  expect(await only('vendor/licence.pyc')).toBe('Only its folder has vendor/licence.pyc')
  write(join(workspace.path, 'src', 'coverage', 'claims.py'), 'claims\n')
  commit(workspace.path, 'Its source')
  git(shop.path, 'merge', '--quiet', workspace.branch)
  // What tools make, as the project says in each of the ways in which it can.
  expect(
    await only(
      ...['dist/app.js', 'node_modules/react/index.js', 'packages/web/dist/app.js', 'coverage/lcov.info'],
      ...['out/build/app.js', 'src/coverage/claims.pyc', 'tools/__pycache__/old.pyc'],
    ),
  ).toBeNull()
})

test('packages, caches and what the system writes keep no task, whichever rule ignores them', async () => {
  const { shop, make, merged, turn, why } = await one()
  // Everything is ignored but what the project lets in, so no rule names the packages.
  write(join(shop.path, '.gitignore'), '*\n!*/\n!*.ts\n!*.txt\n!.gitignore\n')
  write(join(shop.path, 'main.ts'), 'main\n')
  write(join(shop.path, 'build', 'icon.txt'), 'icon\n')
  commit(shop.path, 'Only what we want')
  write(join(shop.path, '.git', 'info', 'exclude'), '.DS_Store\n')
  const { workspace, chat } = await make(shop.id, 'Packages')
  turn(chat.id)
  merged(workspace, 'first.ts')
  const again = ['node_modules/react/index.js', 'tools/__pycache__/old.pyc', '.DS_Store', 'src/.DS_Store']
  for (const name of [...again, 'dist/shop_darwin_arm64/shop']) write(join(workspace.path, name), 'Made again\n')
  expect(git(workspace.path, 'status', '--porcelain')).toBe('')
  expect(await why(workspace)).toBeNull()
  for (const name of ['data.csv', 'build/release.p12', 'tools/old.pyc']) {
    write(join(workspace.path, name), 'The only one\n')
    expect(await why(workspace)).toBe(`Only its folder has ${name}`)
    rmSync(join(workspace.path, name))
  }
})

test('a key that only lies in a folder of a cache keeps its task', async () => {
  const { shop, make, merged, turn, why } = await one()
  const ignore = readFileSync(join(shop.path, '.gitignore'), 'utf8')
  write(join(shop.path, '.gitignore'), `${ignore}*.p12\n`)
  commit(shop.path, 'No keys')
  const { workspace, chat } = await make(shop.id, 'Key')
  turn(chat.id)
  merged(workspace, 'first.ts')
  write(join(workspace.path, '.cache', 'release.p12'), 'The only one\n')
  expect(await why(workspace)).toBe('Only its folder has .cache/release.p12')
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

test('what a sparse checkout leaves out comes back with Restore and with Undo', async (context) => {
  await needsTheBox(context)
  const own = await one()
  const { shop, make, workspaces } = own
  for (const name of ['app/main.ts', 'docs/guide.md', 'docs/other.md']) write(join(shop.path, name), 'Old\n')
  commit(shop.path, 'Docs')
  // Each worktree of the project leaves out the same.
  git(shop.path, 'sparse-checkout', 'set', 'app')
  const { workspace } = await make(shop.id, 'Sparse')
  const docs = join(workspace.path, 'docs')
  expect(existsSync(docs)).toBe(false)
  const written = { 'guide.md': 'New\n', 'added [1].md': 'Added\n' }
  for (const [name, text] of Object.entries(written)) write(join(docs, name), text)
  const inDocs = () =>
    Object.fromEntries(readdirSync(docs).map((name) => [name, readFileSync(join(docs, name), 'utf8')]))
  const { save, undo } = turnsOf({ ...own, workspace })
  await save()
  write(join(docs, 'guide.md'), 'Of the turn\n')
  write(join(docs, 'more.md'), 'Of the turn\n')
  write(join(workspace.path, 'app', 'main.ts'), 'Of the turn\n')
  await undo()
  expect(inDocs()).toEqual(written)
  expect(readFileSync(join(workspace.path, 'app', 'main.ts'), 'utf8')).toBe('Old\n')
  await workspaces.archive(workspace.id)
  await workspaces.restore(workspace.id)
  expect(inDocs()).toEqual(written)
  // Neither is committed, as before, and git leaves out the rest.
  expect(git(workspace.path, 'status', '--porcelain').split('\n')).toEqual([
    'M docs/guide.md',
    '?? "docs/added [1].md"',
  ])
})

test('Undo works beside a file that git was told not to look at, and git leaves it alone afterwards too', async (context) => {
  await needsTheBox(context)
  const own = await one()
  const { shop, make } = own
  for (const name of ['here.json', 'there.json', 'code.ts']) write(join(shop.path, name), 'Old\n')
  commit(shop.path, 'Settings')
  const { workspace } = await make(shop.id, 'Settings')
  const file = (name: string) => join(workspace.path, name)
  for (const name of ['here.json', 'there.json']) write(file(name), 'My own\n')
  git(workspace.path, 'update-index', '--skip-worktree', 'here.json')
  git(workspace.path, 'update-index', '--assume-unchanged', 'there.json')
  const { save, undo } = turnsOf({ ...own, workspace })
  await save()
  write(file('code.ts'), 'Of the turn\n')
  write(file('here.json'), 'Of the turn\n')
  await undo()
  expect(['here.json', 'there.json', 'code.ts'].map((name) => readFileSync(file(name), 'utf8'))).toEqual([
    ...['My own\n', 'My own\n', 'Old\n'],
  ])
  expect(git(workspace.path, 'ls-files', '-v', 'here.json', 'there.json').split('\n')).toEqual([
    ...['S here.json', 'h there.json'],
  ])
  expect(git(workspace.path, 'status', '--porcelain')).toBe('')
})

test('a file in the place of a folder that git was told not to look at stops neither the copies nor Undo', async (context) => {
  await needsTheBox(context)
  const own = await one()
  const { shop, make, cleanUp } = own
  write(join(shop.path, 'build', 'tool.txt'), 'Tool\n')
  commit(shop.path, 'Tool')
  const { workspace } = await make(shop.id, 'Tool')
  git(workspace.path, 'update-index', '--skip-worktree', 'build/tool.txt')
  rmSync(join(workspace.path, 'build'), { recursive: true })
  write(join(workspace.path, 'build'), 'A file now\n')
  const { save, undo } = turnsOf({ ...own, workspace })
  await save()
  write(join(workspace.path, 'build'), 'Of the turn\n')
  await undo()
  expect(readFileSync(join(workspace.path, 'build'), 'utf8')).toBe('A file now\n')
  // It can be looked at, and has work that is nowhere else.
  expect((await cleanUp.find([workspace.id])).stays[0]?.why).not.toBe('Vecdo could not read its folder')
})

// Windows has no such names.
notOnWindowsYet('a file whose name ends like a line of Windows is not taken for another one', async () => {
  const { shop, make, workspaces, inBackup, why } = await one()
  // As macOS names the icon of a folder, and beside it one with the name that a line of it has.
  const [icon, other] = ['Icon\r', 'Icon']
  write(join(shop.path, icon), 'One\n')
  write(join(shop.path, other), 'Two\n')
  commit(shop.path, 'Icons')
  const { workspace } = await make(shop.id, 'Icons')
  write(join(workspace.path, other), 'One\n')
  write(join(workspace.path, icon), 'My new one\n')
  git(workspace.path, 'update-index', '--skip-worktree', icon)
  git(workspace.path, 'add', other)
  git(workspace.path, 'commit', '--quiet', '-m', 'Another')
  expect(git(workspace.path, 'status', '--porcelain')).toBe('')
  expect(await why(workspace)).toBe('1 commit not in the main branch · 1 file not committed')
  await workspaces.archive(workspace.id)
  expect(inBackup('show', `refs/vecdo/${workspace.id}/archived:${icon}`)).toBe('My new one')
})

test('a file comes back as it was also when the task told git to read it in another way', async (context) => {
  await needsTheBox(context)
  const { shop, make, workspaces } = await one()
  const wide = Buffer.from('hello\r\n', 'utf16le')
  write(join(shop.path, 'app.rc'), wide)
  write(join(shop.path, 'secrets.yaml'), 'plain: text\n')
  write(join(shop.path, 'gradlew.bat'), 'rem one\r\n')
  commit(shop.path, 'As they are')
  // Refuses what it did not make itself, and ends all that git does then.
  git(shop.path, 'config', 'filter.sealed.clean', 'printf "sealed "; cat')
  git(shop.path, 'config', 'filter.sealed.smudge', 'read -r kind rest; [ "$kind" = sealed ] && echo "$rest"')
  git(shop.path, 'config', 'filter.sealed.required', 'true')
  const { workspace } = await make(shop.id, 'Attributes')
  const file = (name: string) => join(workspace.path, name)
  write(file('.gitattributes'), '*.rc working-tree-encoding=UTF-16LE\n*.yaml filter=sealed\n*.bat text eol=crlf\n')
  write(file('work.txt'), 'Nobody committed it\n')
  const names = ['app.rc', 'secrets.yaml', 'gradlew.bat', 'work.txt', '.gitattributes']
  const bytes = () => Object.fromEntries(names.map((name) => [name, readFileSync(file(name)).toString('hex')]))
  const before = bytes()
  await workspaces.archive(workspace.id)
  await workspaces.restore(workspace.id)
  expect(bytes()).toEqual(before)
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
  const next = () => {
    const folders = [join(dataDir, 'workspaces'), join(dataDir, 'folders')] as const
    return new Workspaces(store, new Backups(join(dataDir, 'backups')), ...folders, dataDir)
  }
  return { ...own, aside, admin, next, begin: () => next().removeLeftovers() }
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

test('a task whose folder had only moved when the engine ended comes back for a file that nobody else has', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => errors.mockRestore())
  const cut = await cutOff({ known: true })
  const { path, id } = cut.workspace
  write(join(cut.aside, '.env'), 'STRIPE_MODE=typed a moment ago\n')
  // Also when the user presses Restore at once.
  const engine = cut.next()
  await Promise.all([engine.removeLeftovers(), engine.restore(id)])
  expect([cut.there(cut.workspace), existsSync(cut.aside)]).toEqual([true, false])
  expect(readFileSync(join(path, '.env'), 'utf8')).toContain('a moment ago')
  expect(git(path, 'status', '--porcelain', '--branch')).toBe(`## ${cut.workspace.branch}`)
  expect(await cut.why(cut.workspace)).toBe('Only its folder has .env')

  // Something else is in its place, so it stays beside that, under a name that nothing removes.
  const taken = await cutOff({ known: true })
  write(join(taken.aside, '.env'), 'STRIPE_MODE=typed a moment ago\n')
  write(join(taken.workspace.path, 'notes.md'), 'An editor saved it\n')
  await taken.begin()
  const place = dirname(taken.workspace.path)
  const left = readdirSync(place).filter((name) => /^login-page-left-[0-9a-f]{8}$/.test(name))
  expect([left.length, existsSync(taken.aside)]).toEqual([1, false])
  await taken.begin()
  expect(readFileSync(join(place, left[0] as string, '.env'), 'utf8')).toContain('a moment ago')
  expect(readdirSync(taken.workspace.path)).toEqual(['notes.md'])
  expect(taken.store.getWorkspace(taken.workspace.id).archivedAt).not.toBeNull()
  expect(id).not.toBe(taken.workspace.id)
})

test('what an earlier removal left does not take the place of the folder that was worked in since', async (context) => {
  await needsTheBox(context)
  const { workspaces, workspace, dataDir, store } = await one()
  const { path, id } = workspace
  await workspaces.archive(id)
  await workspaces.restore(id)
  write(join(path, 'new-work.txt'), 'Nobody committed it\n')
  const names = [0, 1].map(() => join(dirname(path), `.leaving-${randomUUID()}-${basename(path)}`)).sort()
  const [rest = '', whole = ''] = names
  renameSync(path, whole)
  write(join(rest, 'node_modules', 'held.js'), 'A program held it\n')
  await new Workspaces(
    ...([store, new Backups(join(dataDir, 'backups')), join(dataDir, 'workspaces'), join(dataDir, 'folders')] as const),
    dataDir,
  ).removeLeftovers()
  expect(readFileSync(join(path, 'new-work.txt'), 'utf8')).toBe('Nobody committed it\n')
  expect(git(path, 'status', '--porcelain')).toBe('?? new-work.txt')
  expect([existsSync(rest), existsSync(whole)]).toEqual([false, false])
})

test('a file that nobody else has stays also when the folder that it was written in cannot come back', async () => {
  const { store, workspace, workspaces, go, there } = await one()
  const { path } = workspace
  const archiveWorkspace = store.archiveWorkspace.bind(store)
  const archiving = vi.spyOn(store, 'archiveWorkspace').mockImplementation((id, at) => {
    // It was written after Vecdo had looked, and an editor saves another one as soon as the folder has moved.
    const aside = readdirSync(dirname(path)).find((name) => name.startsWith('.leaving-'))
    if (at !== null && aside) {
      write(join(dirname(path), aside, '.env'), 'STRIPE_MODE=typed a moment ago\n')
      write(join(path, 'notes.md'), 'An editor saved it\n')
    }
    return archiveWorkspace(id, at)
  })
  onTestFinished(() => archiving.mockRestore())
  const [task] = await go()
  const left = join(dirname(path), readdirSync(dirname(path)).find((name) => name.includes('-left-')) ?? 'none')
  expect(task).toMatchObject({
    state: 'gone',
    why: `A file was written in its folder as it went, so Vecdo kept that folder: ${left}`,
  })
  await workspaces.removeLeftovers()
  expect(readFileSync(join(left, '.env'), 'utf8')).toContain('a moment ago')
  expect([there(workspace), readdirSync(path)]).toEqual([false, ['notes.md']])
})

test('Restore, and the list of the app, wait for a task that is on its way out', async (context) => {
  await needsTheBox(context)
  const { cleanUp, workspaces, workspace, there, gone, shop } = await one()
  const { path, id, branch } = workspace
  const works = () => git(path, 'status', '--porcelain', '--branch')
  // Pressed as soon as the app shows that it is archived.
  let restored: Promise<unknown> = Promise.reject(new Error('It was not archived'))
  restored.catch(() => {})
  await workspaces.archive(id, {
    moved: () => {
      restored = workspaces.restore(id)
    },
  })
  await restored
  expect([there(workspace), works()]).toEqual([true, `## ${branch}`])

  // A card and the list at the same time.
  const { items } = await cleanUp.find([id])
  const [{ tasks }] = await Promise.all([cleanUp.clean(items, [id]), workspaces.archive(id)])
  expect([tasks[0]?.state, gone(workspace)]).toEqual(['gone', true])
  expect(git(shop.path, 'worktree', 'list')).not.toContain(branch)
  await workspaces.restore(id)
  expect([there(workspace), works()]).toEqual([true, `## ${branch}`])
})

test('git forgets a folder only once the disk surely has that its task is archived', async () => {
  const { store, workspace, go } = await one()
  const admin = adminOf(workspace.path)
  const flush = store.flush.bind(store)
  const known: boolean[] = []
  const flushing = vi.spyOn(store, 'flush').mockImplementation(() => {
    known.push(existsSync(admin))
    flush()
  })
  onTestFinished(() => flushing.mockRestore())
  expect(await go()).toMatchObject([{ state: 'gone', why: null }])
  expect([known[0], existsSync(admin)]).toEqual([true, false])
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
  await needsTheBox(context)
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
