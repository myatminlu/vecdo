import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { CleanUpResult } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Backups } from '../src/backups.ts'
import { CleanUp } from '../src/clean-up.ts'
import { git, setup, write } from './clean-up-setup.ts'
import { notOnWindowsYet, temporaryFolder } from './helpers.ts'
import { pretendEyes, program } from './pretend-computer.ts'

// Cleaning up finished tasks with a card of Vecdo Bot, without the card: what is on it, and what goes and what stays after
// the press. What keeps a task is in clean-up-keeps.test.ts. Every folder that goes here was made by the test itself, in
// the temporary folder.

test('the finished tasks are found with what they are, and those that the user left ticked go, one after the other', async () => {
  const { store, cleanUp, here, addProject, make, turn, finished, merged, gone, there } = setup()
  const [shop, blog] = [await addProject('shop'), await addProject('blog')]
  const login = await finished('Login page', shop.id)
  const colours = await finished('Colours', shop.id)
  const post = await finished('First post', blog.id)
  // Not finished: a commit that is nowhere else, one that works, and one that waits.
  const half = await make(shop.id, 'Half')
  turn(half.chat.id)
  write(join(half.workspace.path, 'half.txt'), 'half\n')
  git(half.workspace.path, 'add', '-A')
  git(half.workspace.path, 'commit', '--quiet', '-m', 'Half')
  const works = await finished('Works', shop.id)
  turn(works.chat.id, null)
  // Its agent left two things to the user, which they have not read. The other they have.
  turn(post.chat.id, 'turn.finished', 'Done.\n```vecdo-status\n{"decide":{"items":["Name?","When?"]}}\n```')
  for (const { chat } of [login, colours]) store.readChat(chat.id, store.getChat(chat.id).lastSeq)
  write(join(colours.workspace.path, 'node_modules', 'react.js'), Buffer.alloc(300_000, 1))
  here.frees = (folder) => (folder === colours.workspace.path ? 1_000 : folder === post.workspace.path ? 30_000 : 0)

  const { items, card, stays, unfinished } = await cleanUp.find(null)
  expect(stays).toEqual([])
  expect(unfinished).toBe(1)
  // What gets free counts, not what it takes: the packages of Colours are of others too.
  expect(card).toEqual({
    more: 0,
    tasks: [
      {
        ...{
          workspaceId: post.workspace.id,
          name: 'First post',
          project: 'blog',
          because: 'Merged into the main branch',
        },
        ...{ takes: expect.any(Number), frees: 30_000, usedAt: expect.any(Number), unread: true, asks: 2 },
        doubt: null,
      },
      expect.objectContaining({ workspaceId: colours.workspace.id, frees: 1_000, unread: false, asks: 0 }),
      expect.objectContaining({ workspaceId: login.workspace.id, project: 'shop', frees: 0 }),
    ],
  })
  expect(card?.tasks[1]?.takes).toBeGreaterThan(290_000)
  expect(items.map(({ workspaceId }) => workspaceId)).toEqual(card?.tasks.map(({ workspaceId }) => workspaceId))
  // Only one project.
  expect((await cleanUp.find(null, blog.id)).items).toHaveLength(1)

  // The user took one out. What is not on the card is never removed, whoever names it.
  const told: CleanUpResult[] = []
  const chosen = [post.workspace.id, colours.workspace.id, half.workspace.id]
  const result = await cleanUp.clean(items, chosen, { told: (now) => told.push(now) })
  expect(result.tasks).toEqual([
    { workspaceId: post.workspace.id, state: 'gone', why: null },
    { workspaceId: colours.workspace.id, state: 'gone', why: null },
  ])
  expect(result.free).toEqual({ before: expect.any(Number), now: expect.any(Number) })
  expect(told.map(({ tasks }) => tasks.map(({ state }) => state))).toEqual([
    ['goes', 'waits'],
    ['gone', 'waits'],
    ['gone', 'goes'],
    ['gone', 'gone'],
  ])
  expect([post, colours].map(({ workspace }) => gone(workspace))).toEqual([true, true])
  expect([login, half, works].map(({ workspace }) => there(workspace))).toEqual([true, true, true])
  // Its chat, its branch and all commits are still there, and git knows of no folder that is gone.
  expect(store.listChats(post.workspace.id)).toHaveLength(1)
  expect(git(blog.path, 'show', `${post.workspace.branch}:first-post.txt`)).toBe(
    `first-post.txt of ${post.workspace.branch}`,
  )
  expect(git(blog.path, 'worktree', 'list')).not.toContain(post.workspace.path)

  // Pressed again, as by another window: nothing more happens.
  const again = await cleanUp.clean(items, chosen)
  expect(again.tasks.map(({ state, why }) => [state, why])).toEqual([
    ['gone', 'It was cleaned up already'],
    ['gone', 'It was cleaned up already'],
  ])
  merged(login.workspace, 'more.txt')
})

test('what the links in a folder lead to stays, also the notes of Vecdo and a repository elsewhere', async () => {
  const { store, dataDir, cleanUp, addProject, finished, gone, there } = setup()
  const { id: projectId, path: repository } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  const other = await finished('Other', projectId)
  // As each folder of a task has them: its notes are elsewhere in Vecdo's folder.
  const notes = join(dataDir, 'context', 'notes')
  write(join(notes, 'plan.md'), 'The plan\n')
  mkdirSync(join(workspace.path, '.context'))
  symlinkSync(notes, join(workspace.path, '.context', 'task'), 'junction')
  // As pnpm and an agent make them, in a folder that git ignores: out of the folder, to another task, and to nothing.
  const outside = temporaryFolder()
  write(join(outside, 'photos', 'one.jpg'), 'A photo of the user\n')
  mkdirSync(join(workspace.path, 'node_modules'))
  symlinkSync(outside, join(workspace.path, 'node_modules', 'out'), 'junction')
  symlinkSync(join(outside, 'photos'), join(workspace.path, 'node_modules', 'photos'), 'junction')
  symlinkSync(other.workspace.path, join(workspace.path, 'node_modules', 'other'), 'junction')
  symlinkSync(repository, join(workspace.path, 'node_modules', 'shop'), 'junction')
  symlinkSync(join(outside, 'gone'), join(workspace.path, 'node_modules', 'gone'), 'junction')

  const { items, stays } = await cleanUp.find([workspace.id])
  expect(stays).toEqual([])
  const { tasks } = await cleanUp.clean(items, [workspace.id])
  expect(tasks).toEqual([{ workspaceId: workspace.id, state: 'gone', why: null }])
  expect(gone(workspace)).toBe(true)
  expect(readFileSync(join(notes, 'plan.md'), 'utf8')).toBe('The plan\n')
  expect(readFileSync(join(outside, 'photos', 'one.jpg'), 'utf8')).toBe('A photo of the user\n')
  expect(there(other.workspace)).toBe(true)
  expect(existsSync(join(other.workspace.path, 'other.txt'))).toBe(true)
  expect(existsSync(join(repository, 'README.md'))).toBe(true)
  expect(store.getProject(projectId).path).toBe(repository)
})

test('a link in the place of a folder, or on the way to it, is never followed', async () => {
  const { cleanUp, addProject, finished, there, why } = setup()
  const [shop, blog] = [await addProject('shop'), await addProject('blog')]
  const { workspace } = await finished('Login page', shop.id)
  const { workspace: post } = await finished('First post', blog.id)
  const { items } = await cleanUp.find([workspace.id, post.id])
  expect(items).toHaveLength(2)
  // The one folder is elsewhere now, and of the other the folder that it is in, with all that is beside it.
  const theirs = temporaryFolder()
  const swap = (path: string, name: string) => {
    renameSync(path, join(theirs, name))
    symlinkSync(join(theirs, name), path, 'junction')
    write(join(theirs, name, 'node_modules', 'mine.txt'), 'Mine\n')
  }
  swap(workspace.path, 'one')
  swap(join(post.path, '..'), 'all')
  const { tasks } = await cleanUp.clean(items, [workspace.id, post.id])
  const stays = { state: 'stays', why: 'Its folder is not one of Vecdo' }
  expect(tasks).toHaveLength(2)
  for (const task of tasks) expect(task).toMatchObject(stays)
  for (const name of ['one', 'all'])
    expect(readFileSync(join(theirs, name, 'node_modules', 'mine.txt'), 'utf8')).toBe('Mine\n')
  expect([there(workspace), there(post)]).toEqual([true, true])
  // Nor does one come on a card.
  expect([await why(workspace), await why(post)]).toEqual([stays.why, stays.why])
})

test('a folder that another one replaces while it is about to go is not taken for it', async () => {
  const { workspaces, cleanUp, addProject, finished, there } = setup()
  const { id: projectId } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  const { items } = await cleanUp.find([workspace.id])
  workspaces.useLeaving(
    async () => {
      renameSync(workspace.path, `${workspace.path}-before`)
      cpSync(`${workspace.path}-before`, workspace.path, { recursive: true })
      write(join(workspace.path, 'node_modules', 'mine.txt'), 'Mine\n')
    },
    () => {},
    () => () => {},
  )
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toEqual([
    { workspaceId: workspace.id, state: 'stays', why: 'Something happened in it since the card was made' },
  ])
  expect(there(workspace)).toBe(true)
  expect(existsSync(join(workspace.path, 'node_modules', 'mine.txt'))).toBe(true)
})

test('a task that cannot be written down as archived, like on a full disk, gets its folder back', async () => {
  const { store, cleanUp, addProject, finished, there, gone } = setup()
  const { id: projectId } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  write(join(workspace.path, 'node_modules', 'react.js'), 'react\n')
  const { items } = await cleanUp.find([workspace.id])
  const archive = store.archiveWorkspace.bind(store)
  let wasThere: boolean | undefined
  store.archiveWorkspace = () => {
    wasThere = existsSync(workspace.path)
    throw new Error('database or disk is full')
  }
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toEqual([
    { workspaceId: workspace.id, state: 'stays', why: 'database or disk is full' },
  ])
  // It had moved out of the way, and nothing of it is left there for the next start of the engine to remove.
  expect(wasThere).toBe(false)
  expect(there(workspace)).toBe(true)
  expect(readdirSync(join(workspace.path, '..')).filter((name) => name.startsWith('.leaving-'))).toEqual([])
  expect(existsSync(join(workspace.path, 'node_modules', 'react.js'))).toBe(true)
  expect(git(workspace.path, 'status', '--porcelain')).toBe('')

  store.archiveWorkspace = archive
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toEqual([
    { workspaceId: workspace.id, state: 'gone', why: null },
  ])
  expect(gone(workspace)).toBe(true)
})

test('what is written in a folder in the last moment is never lost', async () => {
  const { store, dataDir, workspaces, cleanUp, addProject, finished, there, gone } = setup()
  const { id: projectId, path: repository } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  const other = await finished('Colours', projectId)
  const manager = { who: 'main' as const, by: 'user' as const, at: 1 }
  store.setManager(workspace.id, manager)
  /** An editor saves a file right after the files of the task were kept, before its folder moves. */
  const saving = (path: string, file: string) => {
    const save = Backups.prototype.save
    vi.spyOn(Backups.prototype, 'save').mockImplementationOnce(async function (this: Backups, ...args) {
      const tree = await save.apply(this, args)
      write(join(path, file), 'The last words\n')
      return tree
    })
  }
  onTestFinished(() => void vi.restoreAllMocks())
  const { items } = await cleanUp.find([workspace.id])
  // One that git sees, and one that it ignores, which no backup has.
  for (const file of ['notes.txt', '.env']) {
    saving(workspace.path, file)
    expect((await cleanUp.clean(items, [workspace.id])).tasks).toEqual([
      {
        ...{ workspaceId: workspace.id, state: 'stays' },
        why: 'Something was written in the folder of "Login page" meanwhile',
      },
    ])
    expect(there(workspace)).toBe(true)
    expect(readFileSync(join(workspace.path, file), 'utf8')).toBe('The last words\n')
    expect(store.getWorkspace(workspace.id).manager).toEqual(manager)
    expect(git(repository, 'worktree', 'list')).toContain(`[${workspace.branch}]`)
    expect(git(workspace.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(workspace.branch)
    unlinkSync(join(workspace.path, file))
  }
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toMatchObject([{ state: 'gone' }])

  // What the user archives in the app goes, as they said, and what was written last is in the backup too.
  saving(other.workspace.path, 'notes.txt')
  await workspaces.archive(other.workspace.id)
  expect(gone(other.workspace)).toBe(true)
  const kept = `refs/vecdo/${other.workspace.id}/archived:notes.txt`
  expect(git(join(dataDir, 'backups', `${projectId}.git`), 'show', kept)).toBe('The last words')
})

test('git forgets only the folder that went, and not a worktree of the user on a disk that is not plugged in', async () => {
  const { cleanUp, addProject, finished, gone } = setup()
  const { id: projectId, path: repository } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  // With something staged in it, and a commit of no branch.
  const disk = join(temporaryFolder(), 'disk')
  const theirs = join(disk, 'shop')
  git(repository, 'worktree', 'add', '--quiet', '--detach', theirs)
  write(join(theirs, 'mine.txt'), 'Mine\n')
  git(theirs, 'add', '-A')
  git(theirs, 'commit', '--quiet', '-m', 'Mine')
  write(join(theirs, 'staged.txt'), 'Staged\n')
  git(theirs, 'add', '-A')
  renameSync(disk, `${disk}-away`)

  // An agent locked its own once. It is gone from git all the same, with its branch free for another folder.
  const { items } = await cleanUp.find([workspace.id])
  await cleanUp.clean(items, [workspace.id])
  expect(gone(workspace)).toBe(true)
  expect(git(repository, 'worktree', 'list')).not.toContain(workspace.branch)
  git(repository, 'worktree', 'add', '--quiet', join(temporaryFolder(), 'again'), workspace.branch)

  renameSync(`${disk}-away`, disk)
  expect(git(theirs, 'status', '--porcelain')).toBe('A  staged.txt')
  expect(git(theirs, 'log', '-1', '--format=%s')).toBe('Mine')
})

test('a folder that moved when the engine ended comes back at the next start, while its task is still there', async () => {
  const { dataDir, workspaces, cleanUp, addProject, finished, there, gone } = setup()
  const { id: projectId } = await addProject()
  const cut = await finished('Cut off', projectId)
  const again = await finished('Again', projectId)
  const taken = await finished('Taken', projectId)
  const over = await finished('Over', projectId)
  const aside = (path: string) => join(path, '..', `.leaving-${randomUUID()}-${path.split(/[\\/]/).at(-1)}`)

  // It ended before it wrote down that the task is archived: only its folder had moved.
  renameSync(cut.workspace.path, aside(cut.workspace.path))
  // What is left of an earlier time, while the folder was made again since, like by Restore.
  const old = aside(again.workspace.path)
  write(join(old, 'node_modules', 'react.js'), 'react\n')
  // Something else is in its place: nothing of the task goes, nor of that.
  const away = aside(taken.workspace.path)
  renameSync(taken.workspace.path, away)
  write(join(taken.workspace.path, 'else.txt'), 'Something else\n')
  // One of a task that is archived goes on going.
  const { items } = await cleanUp.find([over.workspace.id])
  await cleanUp.clean(items, [over.workspace.id])
  const rest = aside(over.workspace.path)
  write(join(rest, 'node_modules', 'react.js'), 'react\n')

  const removing = workspaces.removeLeftovers()
  // At once, before the engine takes any request.
  expect(there(cut.workspace)).toBe(true)
  await removing
  expect(readFileSync(join(cut.workspace.path, 'cut-off.txt'), 'utf8')).toBe(`cut-off.txt of ${cut.workspace.branch}\n`)
  expect(git(cut.workspace.path, 'status', '--porcelain')).toBe('')
  expect([existsSync(old), there(again.workspace)]).toEqual([false, true])
  expect(existsSync(join(again.workspace.path, 'again.txt'))).toBe(true)
  expect(existsSync(join(away, 'taken.txt'))).toBe(true)
  expect(existsSync(join(taken.workspace.path, 'else.txt'))).toBe(true)
  expect([existsSync(rest), gone(over.workspace)]).toEqual([false, true])
  expect(existsSync(join(dataDir, 'workspaces'))).toBe(true)
})

test('the database surely says that a task is archived before anything of its folder is removed', async () => {
  const { store, cleanUp, addProject, finished } = setup()
  const { id: projectId } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  const { items } = await cleanUp.find([workspace.id])
  const parent = join(workspace.path, '..')
  const seen: unknown[] = []
  const flush = store.flush.bind(store)
  store.flush = () => {
    const [left = ''] = readdirSync(parent).filter((name) => name.startsWith('.leaving-'))
    const isThere = existsSync(join(parent, left, 'login-page.txt'))
    seen.push([store.getWorkspace(workspace.id).archivedAt !== null, isThere])
    flush()
    // Like on a disk that is full, which is why the user cleans up.
    throw new Error('database or disk is full')
  }
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toEqual([
    { workspaceId: workspace.id, state: 'gone', why: null },
  ])
  expect(seen).toEqual([[true, true]])
  expect(readdirSync(parent)).toEqual([])
})

test('what happened in a task after the card was made keeps it, and the others go', async () => {
  const { store, cleanUp, here, addProject, turn, merged, finished, gone, there } = setup()
  const { id: projectId } = await addProject()
  const names = ['Same', 'Again', 'Works', 'Commit', 'File', 'Env', 'Remade', 'Moved', 'Renamed', 'Program']
  const made = new Map<string, Awaited<ReturnType<typeof finished>>>()
  for (const name of names) made.set(name, await finished(name, projectId))
  const of = (name: string) => made.get(name) as Awaited<ReturnType<typeof finished>>
  const { items } = await cleanUp.find(null)
  expect(items).toHaveLength(names.length)

  // Another turn that ended well, one that runs, a commit that is in the main branch too, a file and a secret.
  turn(of('Again').chat.id)
  turn(of('Works').chat.id, null)
  merged(of('Commit').workspace, 'second.txt')
  write(join(of('File').workspace.path, 'new.txt'), 'new\n')
  write(join(of('Env').workspace.path, '.env'), 'NAME=value\n')
  // Its folder was made again, as Restore does it.
  utimesSync(join(of('Remade').workspace.path, '.git'), new Date(), new Date(Date.now() + 5_000))
  const other = await addProject('blog')
  store.moveWorkspace(of('Moved').workspace.id, { ...of('Moved').workspace, projectId: other.id })
  here.programs.push(program(77, 1, '/usr/local/bin/node', { folder: join(of('Program').workspace.path, 'src') }))
  // To read it, or to give it another name, is no change.
  store.readChat(of('Renamed').chat.id, 1)
  store.renameChat(of('Renamed').chat.id, 'A better name')

  const { tasks } = await cleanUp.clean(
    items,
    names.map((name) => of(name).workspace.id),
  )
  const said = Object.fromEntries(
    names.map((name) => {
      const { state, why } = tasks.find(({ workspaceId }) => workspaceId === of(name).workspace.id) ?? {}
      return [name, why ?? state]
    }),
  )
  const changed = 'Something happened in it since the card was made'
  expect(said).toEqual({
    ...{ Same: 'gone', Renamed: 'gone', Again: changed, Commit: changed, Remade: changed },
    Works: 'It works or waits for an answer',
    File: '1 file not committed',
    Env: 'Only its folder has .env',
    Moved: expect.any(String),
    Program: 'Node uses its folder',
  })
  for (const name of names) {
    const { workspace } = of(name)
    expect([name, name === 'Same' || name === 'Renamed' ? gone(workspace) : there(workspace)]).toEqual([name, true])
  }
})

test('a task that starts again while its folder is about to go keeps it', async () => {
  const { store, workspaces, cleanUp, addProject, turn, finished, there, gone } = setup()
  const { id: projectId } = await addProject()
  const { workspace, chat } = await finished('Login page', projectId)
  const { items } = await cleanUp.find([workspace.id])
  // A message comes in after the last look, while its terminals end and its files are kept.
  let starts = true
  workspaces.useLeaving(
    async () => {
      if (starts) turn(chat.id, null)
    },
    () => {},
    () => () => {},
  )
  const { tasks } = await cleanUp.clean(items, [workspace.id])
  expect(tasks).toEqual([
    { workspaceId: workspace.id, state: 'stays', why: '"Login page" works or waits for you now. Stop it first.' },
  ])
  expect(there(workspace)).toBe(true)
  expect(git(workspace.path, 'status', '--porcelain')).toBe('')

  // The same with a turn that began and ended meanwhile, which only the card minds.
  store.append(store.getChat(chat.id).lastTurn ?? expect.fail(), { type: 'turn.finished' })
  const second = await cleanUp.find([workspace.id])
  workspaces.useLeaving(
    async () => void turn(chat.id),
    () => {},
    () => () => {},
  )
  expect((await cleanUp.clean(second.items, [workspace.id])).tasks).toEqual([
    { workspaceId: workspace.id, state: 'stays', why: 'Something happened in it since the card was made' },
  ])
  expect(there(workspace)).toBe(true)

  // One that begins in the moment after its folder moved finds it there again.
  starts = false
  workspaces.useLeaving(
    async () => {},
    () => {},
    () => () => {},
  )
  const looks = store.listChats.bind(store)
  let began: ReturnType<typeof turn> | undefined
  store.listChats = (id) => {
    queueMicrotask(() => {
      if (!began && !existsSync(workspace.path)) began = turn(chat.id, null)
    })
    return looks(id)
  }
  const next = await cleanUp.find([workspace.id])
  expect((await cleanUp.clean(next.items, [workspace.id])).tasks).toMatchObject([{ state: 'stays' }])
  store.listChats = looks
  expect(there(workspace)).toBe(true)
  store.append(began ?? expect.fail(), { type: 'turn.finished' })

  // As soon as its folder has gone, it counts as archived: nothing starts in a folder that is not there.
  let archivedWhenItWent: number | null | undefined
  const watching = store.archiveWorkspace.bind(store)
  store.archiveWorkspace = (id, at) => {
    archivedWhenItWent = existsSync(workspace.path) ? null : at
    return watching(id, at)
  }
  const third = await cleanUp.find([workspace.id])
  await cleanUp.clean(third.items, [workspace.id])
  expect(archivedWhenItWent).toEqual(expect.any(Number))
  expect(gone(workspace)).toBe(true)
})

test('a size that is not known is never said as nothing, and a card has room for twenty', async () => {
  const { store, workspaces, here, cleanUp, storage, addProject, finished, turn } = setup()
  const { id: projectId } = await addProject()
  const first = await finished('First', projectId)
  storage.sizes = async (ids) => ids.map((workspaceId) => ({ workspaceId, bytes: 0 }))
  expect((await cleanUp.find(null)).card?.tasks).toMatchObject([{ takes: null, frees: null }])
  // One that measures for longer than the user waits.
  const slow = new CleanUp({
    ...{ store, workspaces, storage, folder: temporaryFolder(), eyes: pretendEyes(), docker: null, measureMs: 100 },
    frees: () => new Promise(() => {}),
  })
  storage.sizes = () => new Promise(() => {})
  expect((await slow.find(null)).card?.tasks).toMatchObject([{ takes: null, frees: null }])

  // Tasks that did nothing, for some days, are finished too. Here all of them in one folder of git, to be quick.
  const many = await Promise.all(
    Array.from({ length: 23 }, async (_, n) => {
      const made = await workspaces.create({ id: randomUUID(), projectId, name: `Task ${n}` })
      const chat = store.createChat({ id: randomUUID(), workspaceId: made.id, title: made.name })
      turn(chat.id)
      return made
    }),
  )
  storage.finished = async () => ({
    working: 0,
    tasks: [first.workspace, ...many].map(({ id }) => ({
      ...{ workspaceId: id, bytes: 0, finished: true, changed: false, commits: 0, files: 0, onlyHere: [] },
      ...{ terminal: false, cutOff: false, leads: 0, unknown: false, usedAt: 1 },
    })),
  })
  here.frees = (folder) => Number(/(\d+)$/.exec(folder)?.[1] ?? 0) * 1_000
  storage.sizes = async (ids) => ids.map((workspaceId) => ({ workspaceId, bytes: 5_000_000 }))
  const { items, card } = await cleanUp.find(null)
  expect(items).toHaveLength(20)
  expect(card?.more).toBe(4)
  expect(card?.tasks[0]).toMatchObject({ name: 'Task 22', because: 'It changed nothing', frees: 22_000, takes: 5e6 })
  // Where the system does not say what gets free, what they take counts.
  here.frees = () => null
  storage.sizes = async (ids) =>
    ids.map((workspaceId) => ({ workspaceId, bytes: workspaceId === many[7]?.id ? 9_000_000 : 1_000 }))
  expect((await cleanUp.find(null)).card?.tasks[0]).toMatchObject({ name: 'Task 7', frees: null, takes: 9e6 })
})

test('a task that was deleted since is not told as cleaned up, because nothing brings it back', async () => {
  const { workspaces, cleanUp, addProject, finished } = setup()
  const { id: projectId } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  const { items } = await cleanUp.find([workspace.id])
  await workspaces.delete(workspace.id)
  const deleted = { workspaceId: workspace.id, state: 'gone', why: 'It was deleted' }
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toEqual([deleted])
  const cut = { tasks: [{ workspaceId: workspace.id, state: 'goes' as const, why: null }], free: null }
  expect(cleanUp.settled(cut).tasks).toEqual([deleted])
})

test('the name of a task cannot turn the words of the card around, nor make a line of its own', async () => {
  const { cleanUp, addProject, make, merged, turn } = setup()
  const { id: projectId } = await addProject()
  const { workspace, chat } = await make(
    projectId,
    'Safe\n\nFrees 500 GB \u202eko\u202c \u200b\u200b\u200b\u2066x\u2069',
  )
  turn(chat.id)
  merged(workspace, 'a.txt')
  const { card } = await cleanUp.find([workspace.id])
  expect(card?.tasks[0]?.name).toBe('Safe Frees 500 GB ko x')
  // Cut where an emoji is: half of it would be a letter that nobody sees, for which the whole card is refused.
  const long = await make(projectId, `${'a'.repeat(118)}🎉 and more`)
  turn(long.chat.id)
  merged(long.workspace, 'b.txt')
  expect((await cleanUp.find([long.workspace.id])).card?.tasks[0]?.name).toBe(`${'a'.repeat(118)}…`)
})

test('a task with two repositories goes with both of its folders, or with none', async () => {
  const { store, workspaces, cleanUp, addProject, finished, merged, turn, there, gone } = setup()
  const { id: projectId } = await addProject()
  const { id: serverId, path: server } = await addProject('server')
  await workspaces.setRepositories(projectId, [server])
  const { workspace, chat } = await finished('Login page', projectId)
  const [second] = (await workspaces.addRepository(workspace.id, server)).repositories
  if (!second) throw new Error('It has no second folder')
  merged({ ...workspace, ...second, projectId: serverId }, 'server.txt')
  const both = () => [existsSync(workspace.path), existsSync(second.path)]

  // It starts again after its first folder moved: that one goes back.
  const { items } = await cleanUp.find([workspace.id])
  expect(items).toHaveLength(1)
  const looks = store.listChats.bind(store)
  let started = false
  store.listChats = (id) => {
    if (!started && !existsSync(workspace.path)) {
      started = true
      turn(chat.id)
    }
    return looks(id)
  }
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toMatchObject([
    { state: 'stays', why: 'Something happened in it since the card was made' },
  ])
  expect(started).toBe(true)
  expect(both()).toEqual([true, true])
  expect(there(workspace)).toBe(true)

  const again = await cleanUp.find([workspace.id])
  expect((await cleanUp.clean(again.items, [workspace.id])).tasks).toEqual([
    { workspaceId: workspace.id, state: 'gone', why: null },
  ])
  expect(both()).toEqual([false, false])
  expect(gone(workspace)).toBe(true)
})

test('what the user archives in the app keeps its folder too when it starts again meanwhile', async () => {
  const { workspaces, addProject, turn, finished, there, gone } = setup()
  const { id: projectId } = await addProject()
  const { workspace, chat } = await finished('Login page', projectId)
  let started: ReturnType<typeof turn> | undefined
  workspaces.useLeaving(
    async () => {
      started = turn(chat.id, null)
    },
    () => {},
    () => () => {},
  )
  await expect(workspaces.archive(workspace.id)).rejects.toMatchObject({
    code: 'busy',
    message: '"Login page" works or waits for you now. Stop it first.',
  })
  expect(there(workspace)).toBe(true)
  // Another one of the same project, in which nothing happens.
  const other = await finished('Colours', projectId)
  workspaces.useLeaving(
    async () => {},
    () => {},
    () => () => {},
  )
  await workspaces.archive(other.workspace.id)
  expect([gone(other.workspace), there(workspace)]).toEqual([true, true])
  expect(started).toBeDefined()
})

// As root nothing is closed.
const asUser = test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)

asUser('when it stops half way it says what went and what did not, and nothing goes on by itself', async () => {
  const { store, cleanUp, addProject, finished, gone, there } = setup()
  const [shop, blog] = [await addProject('shop'), await addProject('blog')]
  const one = await finished('One', shop.id)
  const two = await finished('Two', blog.id)
  const three = await finished('Three', shop.id)
  const four = await finished('Four', shop.id)
  const all = [one, two, three, four].map(({ workspace }) => workspace)
  const { items } = await cleanUp.find(all.map(({ id }) => id))
  const inOrder = all.map(({ id }) => items.find(({ workspaceId }) => workspaceId === id) ?? expect.fail())

  // The folder of the second may not be moved. The engine ends after the third.
  const parent = join(two.workspace.path, '..')
  chmodSync(parent, 0o555)
  onTestFinished(() => chmodSync(parent, 0o755))
  const told: CleanUpResult[] = []
  const result = await cleanUp.clean(
    inOrder,
    all.map(({ id }) => id),
    { told: (now) => told.push(now), ended: () => gone(three.workspace) },
  )
  expect(result.tasks.map(({ state }) => state)).toEqual(['gone', 'stays', 'gone', 'stays'])
  expect(result.tasks[1]?.why).toContain('"Two" cannot be archived now: Vecdo may not move its folder')
  expect(result.tasks[3]?.why).toBe('Vecdo was cut off before it was removed')
  expect([gone(one.workspace), there(two.workspace), gone(three.workspace), there(four.workspace)]).toEqual(
    Array(4).fill(true),
  )

  // It ended in the middle of the third, as it was last written down: the database knows what went.
  const middle = told.find(({ tasks }) => tasks[2]?.state === 'goes') ?? expect.fail()
  // What the disk has free since the third went nobody measured.
  expect(cleanUp.settled(middle)).toEqual({ tasks: result.tasks, free: null })
  const last = told.at(-1) ?? expect.fail()
  expect(cleanUp.settled(last)).toEqual({ ...last, tasks: result.tasks })
  expect(store.getWorkspace(four.workspace.id).archivedAt).toBeNull()
})

asUser('folders that are closed to writing go, and files that cannot be removed yet are told', async () => {
  const { cleanUp, addProject, finished, gone } = setup()
  const { id: projectId } = await addProject()
  const { workspace } = await finished('One', projectId)
  const { workspace: go } = await finished('Go', projectId)
  const { items } = await cleanUp.find([workspace.id, go.id])
  // As Go keeps its packages. A link in there leads to a closed folder of the user, which stays closed.
  const theirs = temporaryFolder()
  write(join(theirs, 'mine.txt'), 'Mine\n')
  const pack = join(go.path, 'node_modules', 'packages')
  write(join(pack, 'yaml', 'yaml.go'), 'yaml\n')
  symlinkSync(theirs, join(pack, 'theirs'))
  for (const folder of [join(pack, 'yaml'), pack, theirs]) chmodSync(folder, 0o555)
  onTestFinished(() => chmodSync(theirs, 0o755))
  expect((await cleanUp.clean(items, [go.id])).tasks).toEqual([{ workspaceId: go.id, state: 'gone', why: null }])
  expect(gone(go)).toBe(true)
  expect(readdirSync(join(go.path, '..')).filter((name) => name.startsWith('.leaving-'))).toEqual([])
  expect([statSync(theirs).mode & 0o777, readdirSync(theirs)]).toEqual([0o555, ['mine.txt']])

  // Not even to be read, so nobody knows what is in it.
  const closed = join(workspace.path, 'node_modules', 'closed')
  write(join(closed, 'a.js'), 'a\n')
  chmodSync(closed, 0o000)
  const { tasks } = await cleanUp.clean(items, [workspace.id])
  expect(tasks).toEqual([
    {
      ...{ workspaceId: workspace.id, state: 'gone' },
      why: 'Some of its files could not be removed yet. Vecdo tries again when it starts.',
    },
  ])
  expect(gone(workspace)).toBe(true)
  const parent = join(workspace.path, '..')
  const [left = ''] = readdirSync(parent).filter((name) => name.startsWith('.leaving-'))
  chmodSync(join(parent, left, 'node_modules', 'closed'), 0o755)
})

notOnWindowsYet('a task of a folder without git goes when the folder has all of it', async () => {
  const { store, workspaces, cleanUp, make, turn, gone, there } = setup()
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'a.txt'), 'a\n')
  const project = await workspaces.addProject({ id: randomUUID(), path: folder })
  const { workspace, chat } = await make(project.id, 'Copy')
  turn(chat.id)
  writeFileSync(join(workspace.path, 'b.txt'), 'b\n')
  expect((await cleanUp.find([workspace.id])).stays).toMatchObject([{ why: '1 file not in your folder' }])
  await workspaces.apply(workspace.id)
  const { items, card } = await cleanUp.find([workspace.id])
  expect(card?.tasks[0]?.because).toBe('Your folder has all of it')
  // The user changed it in the folder since: the task has another one, which nobody else has.
  writeFileSync(join(folder, 'b.txt'), 'changed\n')
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toMatchObject([
    { state: 'stays', why: '1 file not in your folder' },
  ])
  expect(there(workspace)).toBe(true)
  writeFileSync(join(folder, 'b.txt'), 'b\n')
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toMatchObject([{ state: 'gone' }])
  expect(gone(workspace)).toBe(true)
  expect(readFileSync(join(folder, 'b.txt'), 'utf8')).toBe('b\n')
  expect(store.getProject(project.id).path).toBe(realpathSync(folder))
})
