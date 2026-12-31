import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { lossText } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { git, setup, write } from './clean-up-setup.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// Archiving a task frees its folder. What git ignores there and nobody makes again, like `.env` or a folder of data, no
// backup keeps, and neither what is in another repository there, so it goes for good: never without a word, and never
// because a task was only hidden.

/** What git reads first in the folder of a task. Windows writes into no hidden file, as git makes this one there. */
const writeGit = (path: string, text: string) => {
  rmSync(join(path, '.git'))
  writeFileSync(join(path, '.git'), text)
}

test('what would go for good is named, and nothing that comes again or that the project has too', async () => {
  const { workspaces, addProject, make } = setup()
  const project = await addProject()
  write(join(project.path, '.env'), 'SAME=1\n')
  const { workspace } = await make(project.id, 'Shop')
  const losses = async () => (await workspaces.losses([workspace.id]))[0]
  expect(await losses()).toEqual({ workspaceId: workspace.id, names: [], known: true })

  // An install and a build make these again, git keeps those, and the copied file is in the project.
  write(join(workspace.path, 'node_modules', 'react', 'index.js'), 'react\n')
  write(join(workspace.path, 'dist', 'app.js'), 'built\n')
  write(join(workspace.path, 'notes.txt'), 'not committed\n')
  write(join(workspace.path, '.env'), 'SAME=1\n')
  expect(await losses()).toMatchObject({ names: [], known: true })

  // Changed, it is another one. A folder is one name, whatever is in it, and an empty one or a link is none.
  write(join(workspace.path, '.env'), 'OWN=1\n')
  write(join(workspace.path, '.gitignore'), 'node_modules/\ndist/\n.env\ndata/\nempty/\nlink\n')
  write(join(workspace.path, 'data', 'a.db'), 'rows\n')
  write(join(workspace.path, 'data', 'b.db'), 'rows\n')
  mkdirSync(join(workspace.path, 'empty'))
  symlinkSync(temporaryFolder(), join(workspace.path, 'link'), 'junction')
  const lost = await losses()
  expect(lost).toEqual({ workspaceId: workspace.id, names: ['.env', 'data/'], known: true })
  expect(lost && lossText(lost)).toBe('only its folder has .env, data/')
})

test('a task that would lose files stays until exactly these may go, and one that loses nothing goes at once', async () => {
  const { store, workspaces, addProject, make, gone, there } = setup()
  const project = await addProject()
  const plain = await make(project.id, 'Plain')
  write(join(plain.workspace.path, 'node_modules', 'react.js'), 'react\n')
  await workspaces.archive(plain.workspace.id)
  expect(gone(plain.workspace)).toBe(true)

  const { workspace } = await make(project.id, 'Shop')
  write(join(workspace.path, '.env'), 'OWN=1\n')
  // Whoever asks, also an older app that does not know of it. Agents read this, so no name of a file is in it.
  await expect(workspaces.archive(workspace.id)).rejects.toMatchObject({
    code: 'invalid',
    message:
      'Only the folder of "Shop" has a file or folder that would go for good. Nothing was archived. Hide it instead, or say that they may go.',
  })
  expect(there(workspace)).toBe(true)
  expect(readFileSync(join(workspace.path, '.env'), 'utf8')).toBe('OWN=1\n')

  // What came up since the user read the names is not among those that they let go.
  writeFileSync(join(workspace.path, '.gitignore'), '.env\n*.p12\n')
  write(join(workspace.path, 'release.p12'), 'key\n')
  await expect(workspaces.archive(workspace.id, { losing: ['.env'] })).rejects.toMatchObject({ code: 'invalid' })
  await expect(workspaces.archive(workspace.id, { losing: ['.ENV', 'release'] })).rejects.toThrow(
    'has 2 files or folders that would go for good',
  )
  expect(there(workspace)).toBe(true)
  // Exactly these, also when one of them is not there any more.
  await workspaces.archive(workspace.id, { losing: ['.env', 'release.p12', 'data/'] })
  expect(gone(workspace)).toBe(true)
  // Archived already, there is nothing left to lose or to refuse.
  expect((await workspaces.archive(workspace.id)).archivedAt).toBe(store.getWorkspace(workspace.id).archivedAt)
  expect(await workspaces.losses([workspace.id])).toEqual([{ workspaceId: workspace.id, names: [], known: true }])
})

test('a file that comes while the folder is kept does not go without a word either', async () => {
  const { workspaces, addProject, make, gone, there } = setup()
  const { workspace } = await make((await addProject()).id, 'Shop')
  // What ends its terminals comes after the first look, and here it writes a file, like a program outside of Vecdo.
  let late: string | null = '.env'
  workspaces.useLeaving(
    async ({ path }) => {
      if (late) write(join(path, late), 'OWN=1\n')
    },
    () => {},
    () => () => {},
  )
  await expect(workspaces.archive(workspace.id)).rejects.toThrow('has a file or folder that would go for good')
  expect(there(workspace)).toBe(true)
  expect(readFileSync(join(workspace.path, '.env'), 'utf8')).toBe('OWN=1\n')
  late = null
  await workspaces.archive(workspace.id, { losing: ['.env'] })
  expect(gone(workspace)).toBe(true)
})

/** A repository of somebody else, with one file. */
const library = () => {
  const path = temporaryRepository()
  write(join(path, 'lib.txt'), 'lib\n')
  git(path, 'add', '-A')
  git(path, 'commit', '--quiet', '-m', 'Library')
  return path
}

test('another repository in the folder is named, because nothing keeps what is in it', async () => {
  const { workspaces, addProject, make, gone, there } = setup()
  const project = await addProject()
  const { workspace } = await make(project.id, 'Shop')
  const { id, path } = workspace
  const left = async () => {
    const [losses] = await workspaces.losses([id])
    const { files, onlyHere } = await workspaces.goesWith(id)
    expect(onlyHere).toEqual(losses?.names)
    expect(await workspaces.leftIn(id)).toMatchObject({ changed: true, files, onlyHere, read: true })
    return { names: losses?.names, files }
  }
  // One that was cloned, another worktree, and one in what git ignores, which is named by that already.
  git(path, 'clone', '--quiet', library(), 'vendor/lib')
  write(join(path, 'vendor', 'lib', 'fix.txt'), 'Nobody has this\n')
  git(path, 'worktree', 'add', '--quiet', '-b', 'inner', '.trees/inner')
  write(join(path, '.gitignore'), 'data/\n')
  git(path, 'clone', '--quiet', library(), 'data/lib')
  expect(await left()).toEqual({ names: ['data/', '.trees/inner/', 'vendor/lib/'], files: 1 })
  // Without a commit git cannot even add one, and all else is kept as always.
  write(join(path, 'fresh one', 'a.txt'), 'a\n')
  git(join(path, 'fresh one'), 'init', '--quiet')
  write(join(path, 'vendor', 'notes.txt'), 'later\n')
  // This one was begun around files that the project has, so they are files of the task like any other.
  write(join(path, 'src', 'app.ts'), 'export const app = 1\n')
  git(path, 'add', 'src')
  git(join(path, 'src'), 'init', '--quiet')
  write(join(path, 'src', 'new.ts'), 'export const isNew = true\n')
  const names = ['data/', '.trees/inner/', 'fresh one/', 'vendor/lib/']
  expect(await left()).toEqual({ names, files: 4 })

  await expect(workspaces.archive(id)).rejects.toThrow('has 4 files or folders that would go for good')
  await expect(workspaces.archive(id, { losing: names.slice(1) })).rejects.toMatchObject({ code: 'invalid' })
  expect(there(workspace)).toBe(true)
  await workspaces.archive(id, { losing: names })
  expect(gone(workspace)).toBe(true)
  // Told once: what is left of it now are its files, which come back with it.
  expect(await workspaces.goesWith(id)).toMatchObject({ files: 4, onlyHere: [], read: true })
  await workspaces.restore(id)
  const open = git(path, 'status', '--porcelain', '--untracked-files=all').split('\n')
  expect(open.map((line) => line.trim())).toEqual([
    'M .gitignore',
    ...['src/app.ts', 'src/new.ts', 'vendor/notes.txt'].map((file) => `?? ${file}`),
  ])
  expect(existsSync(join(path, 'fresh one'))).toBe(false)
})

test('a submodule that is set up is named too, and one that nobody set up has nothing to lose', async () => {
  const { workspaces, addProject, make, gone } = setup()
  const project = await addProject()
  const local = ['-c', 'protocol.file.allow=always', 'submodule']
  git(project.path, ...local, 'add', '--quiet', library(), 'vendor/lib')
  git(project.path, 'commit', '--quiet', '-m', 'With a submodule')
  const { workspace: plain } = await make(project.id, 'Plain')
  expect(await workspaces.losses([plain.id])).toMatchObject([{ names: [], known: true }])
  await workspaces.archive(plain.id)
  expect(gone(plain)).toBe(true)

  const { workspace } = await make(project.id, 'Shop')
  git(workspace.path, ...local, 'update', '--init', '--quiet')
  write(join(workspace.path, 'vendor', 'lib', 'fix.txt'), 'Nobody has this\n')
  expect(await workspaces.losses([workspace.id])).toMatchObject([{ names: ['vendor/lib/'], known: true }])
  await expect(workspaces.archive(workspace.id)).rejects.toMatchObject({ code: 'invalid' })
  await workspaces.archive(workspace.id, { losing: ['vendor/lib/'] })
  expect(gone(workspace)).toBe(true)
  expect(await workspaces.goesWith(workspace.id)).toMatchObject({ files: 0, onlyHere: [], read: true })
})

test('each repository of a task is looked at, and a name says in which one it is', async () => {
  const { workspaces, addProject, make, gone, there } = setup()
  const { id: projectId } = await addProject()
  const { path: server } = await addProject('server')
  await workspaces.setRepositories(projectId, [server])
  const { workspace } = await make(projectId, 'Shop')
  const [second] = (await workspaces.addRepository(workspace.id, server)).repositories
  if (!second) throw new Error('It has no second folder')
  write(join(second.path, '.env'), 'OWN=1\n')
  const [lost] = await workspaces.losses([workspace.id])
  expect(lost).toMatchObject({ names: ['server/.env'], known: true })
  // The same name in the first folder is another file.
  await expect(workspaces.archive(workspace.id, { losing: ['.env'] })).rejects.toMatchObject({ code: 'invalid' })
  expect(there(workspace)).toBe(true)
  await workspaces.archive(workspace.id, { losing: lost?.names })
  expect([gone(workspace), existsSync(second.path)]).toEqual([true, false])
})

test('a folder that cannot be read is not taken for one without such files', async () => {
  const { workspaces, addProject, make, there } = setup()
  const project = await addProject()
  const { workspace } = await make(project.id, 'Shop')
  write(join(workspace.path, '.env'), 'OWN=1\n')
  const link = readFileSync(join(workspace.path, '.git'), 'utf8')
  writeGit(workspace.path, 'broken\n')
  const [lost] = await workspaces.losses([workspace.id])
  expect(lost).toEqual({ workspaceId: workspace.id, names: [], known: false })
  expect(lost && lossText(lost)).toBe('Vecdo could not read its folder')
  await expect(workspaces.archive(workspace.id, { losing: [] })).rejects.toMatchObject({
    code: 'invalid',
    message: expect.stringContaining('Vecdo could not read the folder of "Shop"'),
  })
  expect(there(workspace)).toBe(true)
  // Told so, the user may still let all of it go.
  writeGit(workspace.path, link)
  await workspaces.archive(workspace.id, { losing: null })
  expect(existsSync(workspace.path)).toBe(false)
  // A folder that somebody removed has nothing to lose any more.
  const other = await make(project.id, 'Other')
  git(project.path, 'worktree', 'remove', '--force', other.workspace.path)
  expect(await workspaces.losses([other.workspace.id])).toMatchObject([{ names: [], known: true }])
})

test('the chats of This computer and of a folder without git are looked at the same way', async () => {
  const { workspaces, make } = setup()
  const folder = join(temporaryFolder(), 'papers')
  write(join(folder, 'letter.txt'), 'Dear\n')
  write(join(folder, '.gitignore'), '*.key\n')
  write(join(folder, 'same.key'), 'same\n')
  const papers = await workspaces.addProject({ id: '00000000-0000-4000-8000-000000000001', path: folder })
  const { workspace } = await make(papers.id, 'Letter')
  write(join(workspace.path, 'same.key'), 'same\n')
  write(join(workspace.path, 'letter.txt'), 'Dear all\n')
  expect(await workspaces.losses([workspace.id])).toMatchObject([{ names: [], known: true }])
  write(join(workspace.path, 'own.key'), 'own\n')
  expect(await workspaces.losses([workspace.id])).toMatchObject([{ names: ['own.key'], known: true }])
  git(workspace.path, 'clone', '--quiet', library(), 'lib')
  expect(await workspaces.losses([workspace.id])).toMatchObject([{ names: ['own.key', 'lib/'], known: true }])
  expect(await workspaces.leftIn(workspace.id)).toMatchObject({ files: 1, onlyHere: ['own.key', 'lib/'], read: true })
  // One without a commit that the user began in the folder itself keeps no task from being looked at.
  write(join(folder, 'mine', 'a.txt'), 'a\n')
  git(join(folder, 'mine'), 'init', '--quiet')
  expect(await workspaces.leftIn(workspace.id)).toMatchObject({ files: 1, onlyHere: ['own.key', 'lib/'], read: true })

  const computer = await workspaces.computer('00000000-0000-4000-8000-000000000002')
  const { workspace: chat } = await make(computer.id, 'About me')
  write(join(chat.path, 'found.md'), 'found\n')
  expect(await workspaces.losses([chat.id])).toMatchObject([{ names: [], known: true }])
  await workspaces.archive(chat.id)
  expect(existsSync(chat.path)).toBe(false)
})

test('tasks that nobody used are archived without those that are hidden or would lose a file', async () => {
  const { store, storage, addProject, make, turn, gone, there } = setup({ unusedMs: -1 })
  const { id: projectId } = await addProject()
  const task = async (name: string) => {
    const made = await make(projectId, name)
    turn(made.chat.id)
    return made.workspace
  }
  const [quiet, hidden, keeps, unread] = [
    await task('Quiet'),
    await task('Hidden'),
    await task('Keeps'),
    await task('Unread'),
  ]
  store.hideWorkspaces([hidden.id], true)
  write(join(keeps.path, '.env'), 'OWN=1\n')
  writeGit(unread.path, 'broken\n')

  // Also where somebody named the hidden one.
  const chosen = [quiet, hidden, keeps, unread].map(({ id }) => id)
  const { freed, stayed } = await storage.clean('unused', chosen)
  expect(freed).toBeGreaterThan(0)
  expect(stayed).toEqual([
    { workspaceId: keeps.id, why: 'only its folder has .env' },
    { workspaceId: unread.id, why: 'Vecdo could not read its folder' },
  ])
  expect(gone(quiet)).toBe(true)
  expect([hidden, keeps, unread].map(there)).toEqual([true, true, true])
  // Hidden or not, what it takes on the disk is told.
  const measured = await storage.measure()
  expect(measured.projects[0]?.tasks.map(({ workspaceId }) => workspaceId)).toContain(hidden.id)
})

test('a hidden task that is archived stays hidden, and Restore puts it into the lists again', async () => {
  const { store, workspaces, addProject, make, there } = setup()
  const { id: projectId } = await addProject()
  const { workspace } = await make(projectId, 'Shop')
  store.hideWorkspaces([workspace.id], true)
  const hiddenAt = store.getWorkspace(workspace.id).hiddenAt
  expect(await workspaces.archive(workspace.id)).toMatchObject({ archivedAt: expect.any(Number), hiddenAt })
  expect(await workspaces.restore(workspace.id)).toMatchObject({ archivedAt: null, hiddenAt: null })
  expect(there(workspace)).toBe(true)
})

test('a finished task that is hidden never goes by itself, and on a card it stands apart', async () => {
  const { store, storage, cleanUp, addProject, finished, gone, there } = setup({ finishedMs: -1 })
  const { id: projectId } = await addProject()
  const [shown, hidden] = [await finished('Shown', projectId), await finished('Hidden', projectId)]
  for (const { chat } of [shown, hidden]) store.readChat(chat.id, store.getChat(chat.id).lastSeq)
  store.changeSettings({ cleanUpFinished: true })
  store.hideWorkspaces([hidden.workspace.id], true)

  const { card } = await cleanUp.find(null)
  const doubts = Object.fromEntries((card?.tasks ?? []).map(({ name, doubt }) => [name, doubt]))
  expect(doubts).toEqual({ Shown: null, Hidden: 'It is hidden, not finished with' })
  expect(await storage.cleanFinished()).toEqual([shown.workspace.id])
  expect(gone(shown.workspace)).toBe(true)
  expect(there(hidden.workspace)).toBe(true)

  // The user may tick it themselves, and shown again it is as any other.
  store.hideWorkspaces([hidden.workspace.id], false)
  const again = await cleanUp.find(null)
  expect(again.card?.tasks).toMatchObject([{ name: 'Hidden', doubt: null }])
  store.hideWorkspaces([hidden.workspace.id], true)
  const { tasks } = await cleanUp.clean(again.items, [hidden.workspace.id])
  expect(tasks).toEqual([{ workspaceId: hidden.workspace.id, state: 'gone', why: null }])
})
