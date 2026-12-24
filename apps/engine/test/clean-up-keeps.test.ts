import { randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { CleanUp } from '../src/clean-up.ts'
import type { Running } from '../src/computer-look.ts'
import { container, git, setup, write } from './clean-up-setup.ts'
import { temporaryFolder } from './helpers.ts'
import { program } from './pretend-computer.ts'

// What keeps a finished task when Vecdo Bot prepares a card that cleans up: whatever waits in it, uses its folder or is
// only there, and whatever Vecdo cannot know.

const DAY = 24 * 60 * 60_000

test('what waits in a task or is planned for it keeps it', async () => {
  const { store, cleanUp, addProject, make, turn, finished, why } = setup()
  const { id: projectId } = await addProject()
  const task = async (name: string) => finished(name, projectId)
  const asks = (chatId: string, end: 'turn.finished' | null) => {
    const started = turn(chatId, null)
    const id = randomUUID()
    store.addDecision(started, {
      ...{ id, category: 'question', title: 'Which one?', detail: null, multiple: false },
      options: [{ label: 'Red', description: null }],
    })
    if (end) store.append(started, { type: end })
    return id
  }

  const waits = await task('Waits')
  asks(waits.chat.id, null)
  expect(await why(waits.workspace)).toBe('It works or waits for an answer')

  const paused = await task('Paused')
  turn(paused.chat.id, 'turn.paused')
  expect(await why(paused.workspace)).toBe('It is paused')
  const pausing = await task('Pausing')
  store.setPause({ all: null, pausing: { [pausing.chat.id]: { by: 'user', at: Date.now() } } })
  expect(await why(pausing.workspace)).toBe('It is paused')
  store.setPause({ all: null, pausing: {} })
  expect(await why(pausing.workspace)).toBeNull()

  const failed = await task('Failed')
  turn(failed.chat.id, 'turn.failed')
  expect(await why(failed.workspace)).toBe('Its last turn did not finish')

  const later = await task('Later')
  const followUp = store.addFollowUp({
    ...{
      id: randomUUID(),
      chatId: later.chat.id,
      title: 'Look at the deploy',
      prompt: 'Look',
      dueAt: Date.now() + DAY,
    },
    ...{ onlyReads: true, status: 'waiting', reason: null, turnId: randomUUID(), createdAt: Date.now() },
  })
  expect(await why(later.workspace)).toBe('It goes on by itself later: a follow-up is planned')
  store.changeFollowUp(followUp.id, { status: 'cancelled' })
  expect(await why(later.workspace)).toBeNull()

  const told = await task('Told')
  const about = { chatId: later.chat.id, turnId: randomUUID() }
  store.addWake({ id: 'one', chatId: told.chat.id, kind: 'task.finished', about, dueAt: Date.now() + DAY })
  expect(await why(told.workspace)).toBe('It is about to be told of something and goes on then')

  const copied = await task('Copied')
  store.saveLocal({
    ...{ id: randomUUID(), projectId, kind: 'database', key: 'shop_copy', name: 'shop_copy', what: 'PostgreSQL' },
    ...{ where: 'localhost:5432', bytes: null, status: 'there', madeBy: copied.workspace.id, madeByName: 'Copied' },
    ...{ madeAt: 1, reason: null, copyOf: 'shop', uses: {}, usedAt: null, seenAt: 1, lookedAt: 1, items: {} },
    ...{ backupId: null, removedBy: null, removedAt: null },
  })
  expect(await why(copied.workspace)).toBe('Its own copy of the database shop would go with it')

  // Of a task that leads another one that is still there, and one that does not exist any more.
  const main = await task('Main')
  const part = await make(projectId, 'Part')
  store.setLead(part.workspace.id, main.chat.id)
  expect(await why(main.workspace)).toBe('1 task it split off is still here')
  expect((await cleanUp.find([randomUUID()])).stays).toMatchObject([{ why: 'It was deleted' }])
})

test('a kept question and what was set aside for the user keep a task', async () => {
  const { store, addProject, turn, finished, why } = setup()
  const { id: projectId } = await addProject()
  const decision = {
    ...{ category: 'push' as const, title: 'Push?', detail: 'git push', multiple: false },
    options: [{ label: 'Allow', description: null }],
  }
  // Paused with a question, and then something else went on in the same chat.
  const kept = await finished('Kept', projectId)
  const paused = turn(kept.chat.id, null)
  store.addDecision(paused, { id: randomUUID(), ...decision })
  store.pauseTurn(paused, 'user', false)
  turn(kept.chat.id)
  expect(await why(kept.workspace)).toBe('A question of it waits for an answer')

  const aside = await finished('Aside', projectId)
  const second = randomUUID()
  const started = turn(aside.chat.id, null)
  store.addDecision(started, { id: second, ...decision })
  store.answerDecision(second, 'Deny', 'bot', false, {
    said: {
      ...{ did: 'answered', answer: 'Deny', why: 'Not now', left: null, changes: null, back: null, check: null },
      ...{ backup: null, at: Date.now() },
    },
    log: { id: randomUUID(), kind: 'aside', text: 'Set aside', chatId: aside.chat.id, at: Date.now() },
    aside: true,
  })
  store.append(started, { type: 'turn.finished' })
  expect(store.listAside(10)).toHaveLength(1)
  expect(await why(aside.workspace)).toBe('Something that it wanted to do is set aside')
})

test('who works in a folder keeps it: programs, containers, another task, and never what the engine itself has there', async () => {
  const { store, here, addProject, make, turn, finished, why, account } = setup({
    running: [program(900, 1, '/usr/bin/dockerd', { own: false })],
  })
  const { id: projectId } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  const { path } = workspace
  expect(await why(workspace)).toBeNull()
  const runs = async (...more: Running[]) => {
    const before = here.programs
    here.programs = [...before, ...more]
    const said = await why(workspace)
    here.programs = before
    return said
  }
  expect(await runs(program(50, 1, '/usr/local/bin/node', { folder: path }))).toBe('Node uses its folder')
  // By the name that the system has for it, and through one of the user.
  expect(await runs(program(50, 1, '/usr/bin/vim', { folder: realpathSync(join(path)) }))).toBe('Vim uses its folder')
  expect(
    await runs(program(50, 1, '/usr/bin/vim', { folder: path }), program(51, 1, '/bin/zsh', { folder: path })),
  ).toBe('Vim, zsh use its folder')
  // Next to it, with a name that begins the same.
  expect(await runs(program(50, 1, '/usr/local/bin/node', { folder: `${path}-2` }))).toBeNull()
  // The git that the engine itself runs there now, and the git of somebody else.
  const engine = program(process.pid, 1, '/usr/local/bin/node', { folder: '/' })
  expect(await runs(engine, program(60, process.pid, '/usr/bin/git', { folder: path }))).toBeNull()
  expect(await runs(engine, program(61, process.pid, '/usr/local/bin/claude', { folder: path }))).toBe(
    'Claude uses its folder',
  )
  expect(await runs(program(62, 1, '/usr/bin/git', { folder: path }))).toBe('Git uses its folder')
  // The shell of a terminal of Vecdo in which nothing runs ends with the folder, as always. What runs in one does not.
  here.shells = [70]
  expect(await runs(engine, program(70, process.pid, '/bin/zsh', { folder: path }))).toBeNull()
  here.busy = true
  expect(await why(workspace)).toBe('A program runs in its terminal')
  here.busy = false

  // Containers: by the label of the task, by the folder of compose, and by what they see. Not one that has stopped.
  for (const more of [{ task: workspace.id }, { folder: join(path, 'docker') }, { mounts: [join(path, 'data')] }]) {
    here.containers = [container(more)]
    expect(await why(workspace)).toBe('The container shop-db-1 uses its folder')
    here.containers = [container({ ...more, running: false })]
    expect(await why(workspace)).toBeNull()
  }
  here.containers = [container({ task: randomUUID(), folder: '/srv/shop', mounts: ['/srv/shop'] })]
  expect(await why(workspace)).toBeNull()

  // Another disk in it, which would be emptied with the folder.
  here.mounts = ['/', join(path, 'node_modules', '.cache')]
  expect(await why(workspace)).toBe('Another disk is mounted in it')
  here.mounts = ['/', `${path}-disk`]
  expect(await why(workspace)).toBeNull()

  // A task that works now and to which the user gave this folder. When it is done, nobody uses it any more.
  const reader = await make(projectId, 'Reader')
  const share = [{ name: 'login-page', path: join(path, 'src') }]
  const params = { id: randomUUID(), chatId: reader.chat.id, accountId: account.id, model: 'any', text: 'Read it' }
  const reads = store.startTurn(params, [], 'user', share as Parameters<typeof store.startTurn>[3])
  expect(await why(workspace)).toBe('The task "Reader" works with its folder')
  store.append(reads, { type: 'turn.finished' })
  expect(await why(workspace)).toBeNull()

  // A project that the user made of a folder in it.
  mkdirSync(join(path, 'node_modules', 'inner'), { recursive: true })
  store.addProject({
    ...{ id: randomUUID(), name: 'inner', path: join(path, 'node_modules', 'inner'), git: false, branch: null },
  })
  expect(await why(workspace)).toBe('The project inner is in its folder')
  turn(reader.chat.id)
})

test('what Vecdo cannot know keeps every task', async () => {
  const { here, cleanUp, addProject, finished, there, store, workspaces, storage, dataDir } = setup({
    running: [program(900, 1, '/usr/bin/dockerd', { own: false })],
  })
  const { id: projectId } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  const { items } = await cleanUp.find([workspace.id])
  expect(items).toHaveLength(1)
  const unseen = 'Vecdo could not see which programs use its folder'
  const says = async (why: string) => {
    expect((await cleanUp.find([workspace.id])).stays).toMatchObject([{ why }])
    // The same once the user pressed: nothing goes that nobody could look at.
    expect((await cleanUp.clean(items, [workspace.id])).tasks).toMatchObject([{ state: 'stays', why }])
    expect(there(workspace)).toBe(true)
  }
  // An engine that never looks at its computer offers nothing.
  const blind = new CleanUp({ store, workspaces, storage, folder: dataDir, eyes: null, docker: null })
  expect(await blind.find(null)).toMatchObject({ items: [], card: null, stays: [{ why: unseen }] })
  here.placed = false
  await says(unseen)
  here.placed = true
  here.containers = null
  await says(unseen)
  here.containers = []
  here.mounts = null
  await says('Vecdo could not see whether another disk is mounted in its folder')
  here.mounts = []
  renameSync(join(workspace.path, '.git'), join(workspace.path, 'git-elsewhere'))
  await says('Vecdo could not read its folder')
})

test('what only git has of a folder keeps it: stashes of its own, a rebase, commits of no branch, another worktree', async () => {
  const { store, cleanUp, addProject, finished, why, gone } = setup()
  const { id: projectId, path: repository } = await addProject()
  const login = await finished('Login page', projectId)
  const colours = await finished('Colours', projectId)

  // All worktrees share one stash: what one task put there is none of the others, and nothing of it ever goes.
  write(join(colours.workspace.path, 'README.md'), 'Later\n')
  git(colours.workspace.path, 'stash', 'push', '--quiet', '-m', 'for later')
  write(join(repository, 'README.md'), 'Of the user\n')
  git(repository, 'stash', 'push', '--quiet')
  expect(git(login.workspace.path, 'stash', 'list').split('\n')).toHaveLength(2)
  expect(await why(login.workspace)).toBeNull()
  expect(await why(colours.workspace)).toBe('It has 1 stashed change')
  const stash = git(repository, 'stash', 'list')
  const { items } = await cleanUp.find([login.workspace.id, colours.workspace.id])
  await cleanUp.clean(items, [login.workspace.id, colours.workspace.id])
  expect(gone(login.workspace)).toBe(true)
  expect(git(repository, 'stash', 'list')).toBe(stash)
  expect(git(repository, 'show', 'stash@{1}:README.md')).toBe('Later')

  // One that was made while the folder was on no branch says none.
  const detached = await finished('Detached', projectId)
  git(detached.workspace.path, 'checkout', '--quiet', '--detach')
  write(join(detached.workspace.path, 'README.md'), 'Without a branch\n')
  git(detached.workspace.path, 'stash', 'push', '--quiet')
  git(detached.workspace.path, 'checkout', '--quiet', detached.workspace.branch)
  expect(await why(detached.workspace)).toBe('It has 1 stashed change')

  // In the middle of a rebase, whose files are only in git's own folder of the worktree.
  const rebase = await finished('Rebase', projectId)
  const own = git(rebase.workspace.path, 'rev-parse', '--absolute-git-dir')
  mkdirSync(join(own, 'rebase-merge'))
  expect(await why(rebase.workspace)).toBe('Git is in the middle of something in it')
  renameSync(join(own, 'rebase-merge'), join(own, 'over'))
  expect(await why(rebase.workspace)).toBeNull()
  mkdirSync(join(own, 'modules', 'library'), { recursive: true })
  expect(await why(rebase.workspace)).toBe('It has submodules')

  // A commit of no branch, which only the log of this folder still names. What its branch had before stays with the branch.
  const lost = await finished('Lost', projectId)
  const { path } = lost.workspace
  git(path, 'commit', '--quiet', '--amend', '-m', 'Better words')
  expect(await why(lost.workspace)).toBeNull()
  git(path, 'checkout', '--quiet', '--detach')
  write(join(path, 'try.txt'), 'A try\n')
  git(path, 'add', '-A')
  git(path, 'commit', '--quiet', '-m', 'Try')
  git(path, 'checkout', '--quiet', lost.workspace.branch)
  expect(await why(lost.workspace)).toBe('1 commit made in it is on no branch')
  git(path, 'branch', 'tried', 'HEAD@{1}')
  expect(await why(lost.workspace)).toBeNull()

  // A worktree that an agent made in its folder, which git would forget with it.
  const outer = await finished('Outer', projectId)
  const inner = join(outer.workspace.path, 'node_modules', 'inner')
  git(outer.workspace.path, 'worktree', 'add', '--quiet', '-b', 'inner', inner)
  expect(await why(outer.workspace)).toBe('Another worktree of git is in it')
  expect(store.getWorkspace(outer.workspace.id).archivedAt).toBeNull()
})

test('what nobody else has keeps a folder: what it handed over, and what an agent wrote beside the notes', async () => {
  const { store, addProject, turn, finished, why } = setup()
  const { id: projectId } = await addProject()
  const { workspace, chat } = await finished('Release', projectId)
  const { path } = workspace
  // An installer that git ignores as a build. The chat has no copy of it: it is too large, or a whole folder.
  write(join(path, 'dist', 'Shop.dmg'), 'the installer\n')
  expect(await why(workspace)).toBeNull()
  const started = turn(chat.id, null)
  store.append(started, {
    ...{ type: 'delivered', title: null },
    items: [
      { kind: 'large', name: 'Shop.dmg', size: 90e6, from: join(path, 'dist', 'Shop.dmg'), title: 'The installer' },
      // These come back, or are not in the folder at all.
      { kind: 'folder', from: join(path, 'release'), title: null },
      { kind: 'folder', from: temporaryFolder(), title: null },
    ],
  })
  store.append(started, { type: 'turn.finished' })
  expect(await why(workspace)).toBe(`Only its folder has ${join('dist', 'Shop.dmg')}`)

  const notes = await finished('Notes', projectId)
  mkdirSync(join(notes.workspace.path, '.context', 'acceptance'), { recursive: true })
  expect(await why(notes.workspace)).toBeNull()
  write(join(notes.workspace.path, '.context', 'acceptance', 'one.png'), 'a picture\n')
  expect(await why(notes.workspace)).toBe('Only its folder has .context/acceptance')

  const secret = await finished('Secret', projectId)
  write(join(secret.workspace.path, '.env'), 'NAME=value\n')
  expect(await why(secret.workspace)).toBe('Only its folder has .env')
  write(join(secret.workspace.path, 'new.txt'), 'new\n')
  expect(await why(secret.workspace)).toBe('1 file not committed · only its folder has .env')
})
