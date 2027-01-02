import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, realpathSync, renameSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { CleanUp } from '../src/clean-up.ts'
import type { Running } from '../src/computer-look.ts'
import { isWindows } from '../src/platform.ts'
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

test('a task that is not done keeps its folder, also when all its work is in the main branch', async () => {
  const { here, cleanUp, storage, addProject, finished, gone, there, why } = setup()
  const { id: projectId } = await addProject()
  const { workspace } = await finished('Shop', projectId)
  here.open = 'checks run on #12'
  const [seen] = (await storage.finished(projectId)).tasks
  expect(seen).toMatchObject({ finished: false, commits: 0, files: 0, open: 'checks run on #12' })
  // Nobody finds it by itself, and who names it hears why.
  expect((await cleanUp.find(null)).items).toEqual([])
  expect(await why(workspace)).toBe('It is not done: checks run on #12')
  expect(await cleanUp.goes(workspace.id)).toEqual({ went: false, why: 'It is not done: checks run on #12' })

  // Its agent asks something after the card was made.
  here.open = null
  const { items } = await cleanUp.find([workspace.id])
  expect(items).toHaveLength(1)
  here.open = 'asks you something'
  expect((await cleanUp.clean(items, [workspace.id])).tasks).toEqual([
    { workspaceId: workspace.id, state: 'stays', why: 'It is not done: asks you something' },
  ])
  expect(there(workspace)).toBe(true)
  here.open = null
  await cleanUp.clean(items, [workspace.id])
  expect(gone(workspace)).toBe(true)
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
  // One that was built there, like an app, and that works elsewhere. Windows does not say where the file of a program is,
  // and moves no folder with one that runs.
  const built = isWindows ? '/Shop' : join(path, 'dist', 'Shop.app', 'Shop')
  expect(await runs(program(50, 1, built, { folder: '/' }))).toBe(isWindows ? null : 'Shop uses its folder')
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
  await says('Docker did not say which containers use its folder')
  here.containers = []
  // Podman, which nobody can ask: also when no container of Docker is there.
  const [system, ...others] = here.programs
  here.programs = [...(system ? [system] : []), program(901, 1, '/usr/bin/conmon')]
  await says(
    'Something that is not Docker may run containers now, like Podman or a virtual machine, and Vecdo cannot see whether one uses its folder',
  )
  here.programs = [...(system ? [system] : []), ...others]
  here.mounts = null
  await says('Vecdo could not see whether another disk is mounted in its folder')
  here.mounts = []
  renameSync(join(workspace.path, '.git'), join(workspace.path, 'git-elsewhere'))
  await says('Vecdo could not read its folder')
})

test('what only git has of a folder keeps it: stashes of its own, a rebase, commits of no branch, another worktree', async () => {
  const { store, cleanUp, addProject, finished, merged, why, gone } = setup()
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

  // A repository that was cloned into it, of which the main branch only names a commit: git says nothing of its files. So
  // the user reads which one it is.
  const nested = await finished('Nested', projectId)
  const library = join(nested.workspace.path, 'vendor', 'library')
  git(repository, 'clone', '--quiet', repository, library)
  merged(nested.workspace, 'uses.txt')
  write(join(library, 'fix.txt'), 'Nobody has this\n')
  expect(git(nested.workspace.path, '-c', 'diff.ignoreSubmodules=dirty', 'status', '--porcelain')).toBe('')
  expect(await why(nested.workspace)).toBe('Only its folder has vendor/library/')

  // What git keeps for each worktree by itself: a lock, a ref, and the log of what was done in it.
  const marked = await finished('Marked', projectId)
  git(repository, 'worktree', 'lock', marked.workspace.path)
  expect(await why(marked.workspace)).toBe('Somebody locked it in git')
  git(repository, 'worktree', 'unlock', marked.workspace.path)
  git(marked.workspace.path, 'update-ref', 'refs/worktree/tried', 'HEAD')
  expect(await why(marked.workspace)).toBe('Git has refs that go with its folder')
  git(marked.workspace.path, 'update-ref', '-d', 'refs/worktree/tried')
  expect(await why(marked.workspace)).toBeNull()
  // After some months git leaves out the lines of a log, and it is told in some repositories to have none at all.
  git(marked.workspace.path, 'reflog', 'expire', '--expire=all', 'HEAD')
  expect(await why(marked.workspace)).toBeNull()
  const silent = await addProject('silent')
  git(silent.path, 'config', 'core.logAllRefUpdates', 'false')
  expect(await why((await finished('Silent', silent.id)).workspace)).toBe('Git has no log of what was done in it')

  // The way in which git keeps branches since 2.45 where it is told so, in which Restore could not put one back.
  const tables = await addProject('tables')
  git(tables.path, 'refs', 'migrate', '--ref-format=reftable')
  expect(await why((await finished('Tables', tables.id)).workspace)).toBe(
    'Git keeps its branches in a way in which Vecdo cannot restore it yet',
  )

  // Another branch that it made, like for a second pull request. The bot does not hear its name, which an agent chose.
  const second = await finished('Second', projectId)
  git(second.workspace.path, 'checkout', '--quiet', '-b', 'fix-the-rest')
  write(join(second.workspace.path, 'rest.txt'), 'The rest\n')
  git(second.workspace.path, 'add', '-A')
  git(second.workspace.path, 'commit', '--quiet', '-m', 'The rest')
  git(second.workspace.path, 'checkout', '--quiet', second.workspace.branch)
  store.keepMadeBranches(second.workspace.id, second.workspace.path, [second.workspace.branch, 'fix-the-rest', 'gone'])
  expect((await cleanUp.find([second.workspace.id])).stays).toMatchObject([
    {
      why: 'Its branch fix-the-rest is not in the main branch',
      brief: 'Another branch of it is not in the main branch',
    },
  ])
  git(repository, 'merge', '--quiet', '--squash', 'fix-the-rest')
  git(repository, 'commit', '--quiet', '-m', 'The rest')
  expect(await why(second.workspace)).toBeNull()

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
  const { store, addProject, turn, finished, merged, why } = setup()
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
  // Written with other letters, where the disk finds it all the same, and the project ignores only what is in the folder.
  for (const [title, name] of [
    ['Other letters', 'Shop.dmg'],
    ['Letters that English does not have', 'Übersicht.dmg'],
  ] as const) {
    const other = await finished(title, projectId)
    write(join(other.workspace.path, '.gitignore'), 'node_modules/\ndist/*\n!dist/keep.txt\n.env\n.context/\n')
    merged(other.workspace, 'dist/keep.txt')
    write(join(other.workspace.path, 'dist', name), 'the installer\n')
    const written = join(other.workspace.path, 'dist', name.toLowerCase())
    const hands = turn(other.chat.id, null)
    store.append(hands, {
      ...{ type: 'delivered', title: null },
      items: [{ kind: 'large', name, size: 90e6, from: written, title: null }],
    })
    store.append(hands, { type: 'turn.finished' })
    expect(await why(other.workspace)).toBe(
      existsSync(written) ? `Only its folder has ${join('dist', name.toLowerCase())}` : null,
    )
  }

  // The main chat hands over what this task built: a folder of which git ignores only what is in it, and a link.
  const main = await finished('Main', projectId)
  const built = await finished('Built', projectId)
  store.setLead(built.workspace.id, main.chat.id)
  const out = join(built.workspace.path, 'release')
  write(join(out, '.gitignore'), '*\n!.gitignore\n')
  merged(built.workspace, 'release/README.md')
  write(join(out, 'Shop.dmg'), 'the installer\n')
  write(join(temporaryFolder(), 'photos', 'one.jpg'), 'A photo\n')
  symlinkSync(temporaryFolder(), join(out, 'photos'), 'junction')
  const says = turn(main.chat.id, null)
  store.append(says, {
    ...{ type: 'delivered', title: null },
    items: [
      { kind: 'folder', from: join(out, 'photos'), title: null },
      { kind: 'folder', from: out, title: null },
    ],
  })
  store.append(says, { type: 'turn.finished' })
  expect(await why(built.workspace)).toMatch(/^Only its folder has release/)

  const notes = await finished('Notes', projectId)
  mkdirSync(join(notes.workspace.path, '.context', 'acceptance'), { recursive: true })
  expect(await why(notes.workspace)).toBeNull()
  write(join(notes.workspace.path, '.context', 'acceptance', 'one.png'), 'a picture\n')
  expect(await why(notes.workspace)).toBe('Only its folder has .context/acceptance')

  // Only the notes in its first folder are Vecdo's own.
  const deeper = await finished('Deeper', projectId)
  write(join(deeper.workspace.path, 'apps', 'web', 'index.ts'), 'web\n')
  merged(deeper.workspace, 'apps/web/a.ts')
  write(join(deeper.workspace.path, 'apps', 'web', '.context', 'notes.md'), 'What I found\n')
  expect(await why(deeper.workspace)).toBe('Only its folder has apps/web/.context/')

  const secret = await finished('Secret', projectId)
  write(join(secret.workspace.path, '.env'), 'NAME=value\n')
  expect(await why(secret.workspace)).toBe('Only its folder has .env')
  write(join(secret.workspace.path, 'new.txt'), 'new\n')
  expect(await why(secret.workspace)).toBe('1 file not committed · only its folder has .env')
})

test('a change that git was told not to look at keeps a task, and is kept when it is archived', async () => {
  const { dataDir, workspaces, addProject, make, turn, merged, why, gone } = setup()
  const { id: projectId, path: repository } = await addProject()
  const { workspace, chat } = await make(projectId, 'Settings')
  turn(chat.id)
  const { path, id } = workspace
  for (const name of ['here.json', 'there.json', 'away.json']) write(join(path, name), '{}\n')
  merged(workspace, 'more.txt')
  git(path, 'update-index', '--skip-worktree', 'here.json', 'away.json')
  git(path, 'update-index', '--assume-unchanged', 'there.json')
  // As a sparse checkout leaves files out: nothing changed, and nothing is missed.
  unlinkSync(join(path, 'away.json'))
  expect(await why(workspace)).toBeNull()

  write(join(path, 'here.json'), '{"mine": 1}\n')
  expect(git(path, 'status', '--porcelain')).toBe('')
  expect(await why(workspace)).toBe('1 file not committed')
  write(join(path, 'there.json'), '{"mine": 2}\n')
  expect(await why(workspace)).toBe('2 files not committed')
  // The user archives it themselves, and the backup has both.
  await workspaces.archive(id)
  expect(gone(workspace)).toBe(true)
  const kept = `refs/vecdo/${id}/archived`
  const backup = join(dataDir, 'backups', `${projectId}.git`)
  expect(git(backup, 'show', `${kept}:here.json`)).toBe('{"mine": 1}')
  expect(git(backup, 'show', `${kept}:there.json`)).toBe('{"mine": 2}')
  expect(git(backup, 'show', `${kept}:away.json`)).toBe('{}')
  expect(git(repository, 'status', '--porcelain')).toBe('')
})

// As root nothing is closed.
test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a folder that git may not read keeps a task: git only warns, and says that nothing is new',
  async () => {
    const { addProject, finished, why } = setup()
    const { id: projectId } = await addProject()
    const { workspace } = await finished('Database', projectId)
    const data = join(workspace.path, 'pgdata')
    write(join(data, 'one'), 'rows\n')
    chmodSync(data, 0o000)
    onTestFinished(() => chmodSync(data, 0o755))
    expect(git(workspace.path, 'status', '--porcelain')).toBe('')
    expect(await why(workspace)).toBe('Vecdo could not read its folder')
  },
)
