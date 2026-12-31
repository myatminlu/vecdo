import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { Many } from '../src/many.ts'
import { git, setup, write } from './clean-up-setup.ts'
import { temporaryFolder } from './helpers.ts'

// Many tasks with one request (many.ts): each is looked at when its turn comes, one that cannot go keeps none of the
// others, and nothing goes for good but what the user was told.

/** The real store, git and folders. `open`: what is open in a task, by its id. */
function world() {
  const made = setup()
  const open = new Map<string, string>()
  const many = new Many({ ...made, open: (id) => open.get(id) ?? null })
  const tasks = (...workspaces: Workspace[]) => ({ tasks: workspaces.map(({ id }) => ({ workspaceId: id })) })
  /** As the app does it: it looks, shows that to the user, and sends back how each was. */
  const seen = async (...workspaces: Workspace[]) => {
    const looked = await many.look({ workspaceIds: workspaces.map(({ id }) => id) })
    return { tasks: looked.map(({ workspaceId, mark }) => ({ workspaceId, mark })) }
  }
  const lookAt = async ({ id }: Workspace) => {
    const [look] = await many.look({ workspaceIds: [id] })
    if (!look) throw new Error('It is gone')
    const { workspaceId: _, mark: __, ...found } = look
    return found
  }
  const isThere = ({ id }: Workspace) => made.store.findWorkspace(id) !== undefined
  const branches = (projectId: string) =>
    git(made.store.getProject(projectId).path, 'branch', '--format=%(refname:short)').split('\n')
  return { ...made, open, many, tasks, seen, lookAt, isThere, branches }
}
const NOTHING = { files: 0, onlyHere: [], commits: 0, known: true }
const branchOf = ({ branch }: Workspace, becomes: string, commits = 0) => ({
  branches: [{ name: branch, becomes, commits }],
})
const commit = (path: string, file: string) => {
  write(join(path, file), `${file}\n`)
  git(path, 'add', '-A')
  git(path, 'commit', '--quiet', '-m', file)
}

test('many are archived with one request, and each that cannot go says why and keeps none of the others', async () => {
  const { store, many, open, addProject, make, turn, gone, there, workspaces } = world()
  const { id } = await addProject()
  const names = ['Works', 'Asks', 'Has a file', 'Done', 'Gone', 'Archived', 'Changed'] as const
  const made = Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await make(id, name)] as const)),
  ) as Record<(typeof names)[number], Awaited<ReturnType<typeof make>>>
  const of = (name: (typeof names)[number]) => made[name].workspace
  for (const name of names) turn(made[name].chat.id, name === 'Works' ? null : 'turn.finished')
  open.set(of('Asks').id, 'it asks you something')
  write(join(of('Has a file').path, '.env'), 'OWN=1\n')
  write(join(of('Changed').path, 'notes.txt'), 'not committed\n')
  await workspaces.delete(of('Gone').id)
  await workspaces.archive(of('Archived').id)
  const { archivedAt } = store.getWorkspace(of('Archived').id)

  const all = { tasks: names.map((name) => ({ workspaceId: of(name).id })) }
  const first = await many.archive(all)
  expect(first).toEqual({
    done: [of('Done').id, of('Archived').id, of('Changed').id],
    left: [
      { workspaceId: of('Works').id, why: 'It works or waits for you now. Stop it first.' },
      { workspaceId: of('Asks').id, why: 'It is not done: it asks you something.', for: 'open' },
      {
        workspaceId: of('Has a file').id,
        why: 'Only its folder has a file or folder that would go for good.',
        for: 'loses',
        losses: { workspaceId: of('Has a file').id, names: ['.env'], known: true },
      },
      { workspaceId: of('Gone').id, why: 'It was deleted meanwhile.' },
    ],
  })
  expect(gone(of('Done')) && gone(of('Changed'))).toBe(true)
  expect(there(of('Works')) && there(of('Asks')) && there(of('Has a file'))).toBe(true)
  // Repeated, it does nothing twice.
  expect(await many.archive(all)).toEqual(first)
  expect(store.getWorkspace(of('Archived').id).archivedAt).toBe(archivedAt)

  // The user was told what is open in one and what only the folder of the other has.
  const told = [
    { workspaceId: of('Asks').id, open: true },
    { workspaceId: of('Has a file').id, losing: ['.env'] },
  ]
  expect(await many.archive({ tasks: told })).toEqual({ done: told.map(({ workspaceId }) => workspaceId), left: [] })

  // All of them come back, with what was not committed.
  const back = await many.restore({ workspaceIds: names.map((name) => of(name).id) })
  expect(back.left).toEqual([{ workspaceId: of('Gone').id, why: 'It was deleted meanwhile.' }])
  expect(back.done).toHaveLength(6)
  expect(readFileSync(join(of('Changed').path, 'notes.txt'), 'utf8')).toBe('not committed\n')
})

test('what came up after the user was told of a task keeps it: a question, or another file', async () => {
  const { many, open, addProject, make, there } = world()
  const { id } = await addProject()
  const { workspace } = await make(id, 'Shop')
  write(join(workspace.path, '.gitignore'), '.env\n*.p12\n')
  write(join(workspace.path, '.env'), 'OWN=1\n')
  write(join(workspace.path, 'release.p12'), 'key\n')
  const one = { workspaceId: workspace.id }
  // They let one file go, and there are two by now.
  const { left } = await many.archive({ tasks: [{ ...one, losing: ['.env'] }] })
  expect(left).toMatchObject([{ for: 'loses', losses: { names: ['.env', 'release.p12'] } }])
  // The files may go, and nobody told them of the question.
  open.set(workspace.id, 'it asks you something')
  expect((await many.archive({ tasks: [{ ...one, losing: ['.env', 'release.p12'] }] })).left).toMatchObject([
    { for: 'open' },
  ])
  expect(there(workspace)).toBe(true)
})

test('before tasks are deleted it is said what goes for good with each, and what becomes of its branch', async () => {
  const { store, many, lookAt, addProject, make, finished, workspaces } = world()
  const project = await addProject()
  const { workspace: empty } = await make(project.id, 'Empty')
  expect(await lookAt(empty)).toEqual({ ...NOTHING, ...branchOf(empty, 'goes') })

  // Its work is in the main branch by a squash merge, which git does not see: so the branch stays, and nothing is lost.
  const { workspace: done } = await finished('Done', project.id)
  expect(await lookAt(done)).toEqual({ ...NOTHING, ...branchOf(done, 'stays') })

  const { workspace: open } = await make(project.id, 'Open')
  commit(open.path, 'one.txt')
  commit(open.path, 'two.txt')
  write(join(open.path, 'README.md'), 'changed\n')
  write(join(open.path, 'new', 'file.txt'), 'new\n')
  write(join(open.path, '.env'), 'OWN=1\n')
  const opened = { ...NOTHING, files: 2, onlyHere: ['.env'], ...branchOf(open, 'stays', 2) }
  expect(await lookAt(open)).toEqual(opened)

  // What was pushed is on the server, so git lets the branch go.
  const server = temporaryFolder()
  git(server, 'init', '--quiet', '--bare')
  git(project.path, 'remote', 'add', 'origin', server)
  const { workspace: pushed } = await make(project.id, 'Pushed')
  commit(pushed.path, 'three.txt')
  git(pushed.path, 'push', '--quiet', '-u', 'origin', pushed.branch)
  expect(await lookAt(pushed)).toEqual({ ...NOTHING, ...branchOf(pushed, 'pushed', 1) })

  // Archived, all but the ignored file is kept, and goes for good all the same when the task is deleted.
  await workspaces.archive(open.id, { losing: ['.env'] })
  expect(await lookAt(open)).toEqual({ ...opened, onlyHere: [] })
  // Its branch was set back by hand since, and is told once: the newest commit is nowhere else then.
  git(project.path, 'branch', '--force', open.branch, `${open.branch}~1`)
  expect(await lookAt(open)).toEqual({ ...opened, onlyHere: [], commits: 1, ...branchOf(open, 'stays', 1) })
  // It was deleted: then all of its commits are nowhere else, and go with it.
  git(project.path, 'branch', '-D', open.branch)
  expect(await lookAt(open)).toEqual({ ...opened, onlyHere: [], commits: 2, branches: [] })
  await workspaces.restore(open.id)
  expect(await lookAt(open)).toEqual({ ...opened, onlyHere: [] })

  // One that is gone is left out, and a folder that cannot be read is not taken for an empty one.
  rmSync(join(empty.path, '.git'))
  expect(await lookAt(empty)).toMatchObject({ known: false })
  expect(await many.look({ workspaceIds: [randomUUID()] })).toEqual([])
  expect(store.listWorkspaces()).toHaveLength(4)
})

test('commits that no branch has are told as lost, also of an archived task and once git has cleaned them up', async () => {
  const { many, lookAt, seen, isThere, addProject, make, workspaces } = world()
  const project = await addProject()
  const { workspace } = await make(project.id, 'Loose')
  // An agent left the branch, like to look at an older commit, and went on there.
  git(workspace.path, 'checkout', '--quiet', '--detach')
  const early = await seen(workspace)
  commit(workspace.path, 'one.txt')
  commit(workspace.path, 'two.txt')
  const lost = { ...NOTHING, commits: 2, ...branchOf(workspace, 'goes') }
  expect(await lookAt(workspace)).toEqual(lost)
  expect((await many.delete(early)).left).toMatchObject([{ for: 'changed' }])
  // A tag has them, or a branch that the agent made, which stays.
  git(workspace.path, 'tag', 'two')
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, ...branchOf(workspace, 'goes') })
  const tagged = await seen(workspace)
  git(workspace.path, 'tag', '-d', 'two')
  // Nobody told the user that they go too: the tag had them when they looked.
  expect((await many.delete(tagged)).left).toMatchObject([{ for: 'changed' }])
  git(workspace.path, 'checkout', '--quiet', '-b', 'pages')
  const own = [...branchOf(workspace, 'goes').branches, { name: 'pages', becomes: 'stays', commits: 2 }]
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, branches: own })
  await workspaces.archive(workspace.id)
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, branches: own })
  await workspaces.restore(workspace.id)
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, branches: own })
  git(workspace.path, 'checkout', '--quiet', '--detach')
  git(workspace.path, 'branch', '-D', 'pages')

  // Archived, only the backups have them, also after git has cleaned them up in the repository.
  const last = git(workspace.path, 'rev-parse', 'HEAD')
  await workspaces.archive(workspace.id)
  expect(await lookAt(workspace)).toEqual(lost)
  git(project.path, 'reflog', 'expire', '--expire=now', '--all')
  git(project.path, 'gc', '--quiet', '--prune=now')
  expect(() => git(project.path, 'cat-file', '-e', last)).toThrow()
  expect(await lookAt(workspace)).toEqual(lost)
  // The main branch has their work by now, in a commit of its own.
  write(join(project.path, 'one.txt'), 'one.txt\n')
  commit(project.path, 'two.txt')
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, ...branchOf(workspace, 'goes') })
  expect(isThere(workspace)).toBe(true)
})

test('tasks are deleted only as they were when the user was told, and what changed since keeps one of them', async () => {
  const { store, many, seen, isThere, branches, addProject, make, turn } = world()
  const { id } = await addProject()
  const [plain, worked, wrote, committed, works] = await Promise.all(
    ['Plain', 'Worked', 'Wrote', 'Committed', 'Works'].map((name) => make(id, name)),
  )
  if (!plain || !worked || !wrote || !committed || !works) throw new Error('Not made')
  const all = [plain, worked, wrote, committed, works].map(({ workspace }) => workspace)
  const asked = await seen(...all)
  // In the seconds in which they read it: another turn, a file, a commit and one that began to work.
  turn(worked.chat.id)
  write(join(wrote.workspace.path, 'notes.txt'), 'new\n')
  write(join(committed.workspace.path, 'one.txt'), 'one\n')
  git(committed.workspace.path, 'add', '-A')
  git(committed.workspace.path, 'commit', '--quiet', '-m', 'One')
  turn(works.chat.id, null)

  const why = 'Something changed in it since you were shown what goes with it.'
  expect(await many.delete(asked)).toEqual({
    done: [plain.workspace.id],
    left: [
      ...[worked, wrote, committed].map(({ workspace }) => ({ workspaceId: workspace.id, why, for: 'changed' })),
      { workspaceId: works.workspace.id, why: 'It works or waits for you now. Stop it first.' },
    ],
    kept: [],
  })
  expect(existsSync(plain.workspace.path)).toBe(false)
  expect(all.map(isThere)).toEqual([false, true, true, true, true])
  expect(branches(id)).not.toContain(plain.workspace.branch)

  // Told again how they are now, they go. The branch with a commit of its own stays and is named.
  const again = await seen(worked.workspace, wrote.workspace, committed.workspace)
  expect(await many.delete(again)).toEqual({
    done: again.tasks.map(({ workspaceId }) => workspaceId),
    left: [],
    kept: [committed.workspace.branch],
  })
  expect(branches(id)).toContain(committed.workspace.branch)
  // The same once more: they are gone, which is what was asked.
  expect(await many.delete(again)).toMatchObject({ done: again.tasks.map(({ workspaceId }) => workspaceId), left: [] })
  expect(store.listWorkspaces(id).map(({ name }) => name)).toEqual(['Works'])
})

test('the chat of Vecdo Bot is never archived or deleted with others', async () => {
  const { store, many, seen, there, addProject, make } = world()
  const { id } = await addProject()
  const [bot, other] = [await make(id, 'Vecdo Bot'), await make(id, 'Other')]
  store.changeBot({ chatId: bot.chat.id, workspaceId: bot.workspace.id })
  store.switchBot(true)
  const both = [bot.workspace, other.workspace]
  const isBot = 'This is the chat of Vecdo Bot. Turn the bot off in Settings › Vecdo Bot first.'
  expect(await many.delete(await seen(...both))).toMatchObject({
    done: [other.workspace.id],
    left: [{ workspaceId: bot.workspace.id, why: isBot }],
  })
  expect(await many.archive({ tasks: [{ workspaceId: bot.workspace.id }] })).toEqual({
    done: [],
    left: [{ workspaceId: bot.workspace.id, why: isBot }],
  })
  expect(there(bot.workspace)).toBe(true)
})

test('a copy of a folder without git loses what is not put into the folder, and a chat of This computer all it made', async () => {
  const { workspaces, lookAt, make } = world()
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'letter.txt'), 'Dear\n')
  const project = await workspaces.addProject({ id: randomUUID(), path: folder })
  const { workspace } = await make(project.id, 'Letter')
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, branches: [] })
  writeFileSync(join(workspace.path, 'letter.txt'), 'Dear all\n')
  writeFileSync(join(workspace.path, 'second.txt'), 'Second\n')
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, files: 2, branches: [] })
  // One of them is in the folder like that, whoever wrote it there.
  writeFileSync(join(folder, 'second.txt'), 'Second\n')
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, files: 1, branches: [] })
  await workspaces.archive(workspace.id)
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, files: 1, branches: [] })
  writeFileSync(join(folder, 'letter.txt'), 'Dear all\n')
  expect(await lookAt(workspace)).toEqual({ ...NOTHING, branches: [] })

  // An agent can commit in such a copy, and that goes with it like all else.
  const { workspace: committed } = await make(project.id, 'Committed')
  commit(committed.path, 'third.txt')
  commit(committed.path, 'fourth.txt')
  writeFileSync(join(committed.path, 'fifth.txt'), 'Fifth\n')
  expect(await lookAt(committed)).toEqual({ ...NOTHING, files: 3, branches: [] })
  await workspaces.archive(committed.id)
  expect(await lookAt(committed)).toEqual({ ...NOTHING, files: 3, branches: [] })
  writeFileSync(join(folder, 'third.txt'), 'third.txt\n')
  expect(await lookAt(committed)).toEqual({ ...NOTHING, files: 2, branches: [] })
  // Its folder was gone before it was archived, so that nothing was kept: only its branch still has what it did.
  const { workspace: lost } = await make(project.id, 'Lost')
  commit(lost.path, 'sixth.txt')
  // Windows refuses for a moment while something still has it open.
  rmSync(lost.path, { recursive: true, maxRetries: 10 })
  await workspaces.archive(lost.id)
  expect(await lookAt(lost)).toEqual({ ...NOTHING, files: 1, branches: [] })

  const computer = await workspaces.computer(randomUUID())
  const { workspace: chat } = await make(computer.id, 'What takes room?')
  expect(await lookAt(chat)).toEqual({ ...NOTHING, branches: [] })
  mkdirSync(join(chat.path, 'report'))
  writeFileSync(join(chat.path, 'report', 'room.md'), 'Films\n')
  expect(await lookAt(chat)).toEqual({ ...NOTHING, files: 1, branches: [] })
  commit(chat.path, 'plan.md')
  expect(await lookAt(chat)).toEqual({ ...NOTHING, files: 2, branches: [] })
  await workspaces.archive(chat.id)
  expect(await lookAt(chat)).toEqual({ ...NOTHING, files: 2, branches: [] })
})
