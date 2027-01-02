import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PERMISSION } from '@vecdo/protocol'
import { expect, vi } from 'vitest'
import { notOnWindowsYet, temporaryFolder } from './helpers.ts'
import { commitIn, forgetLost, git, lastingFolder, startKeeping } from './kept-setup.ts'

// A project that is a folder without git with repositories in it, like one for the server and one for the pages: a task
// works in a copy of all of it, and what git takes away in a repository of that copy is kept first, as in its own.

vi.setConfig({ testTimeout: 180_000 })

/** A repository in a folder, with one commit that a server of the test has too. */
function repositoryIn(folder: string): void {
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'README.md'), '# Test\n')
  writeFileSync(join(folder, '.gitignore'), 'node_modules/\n.env\n')
  symlinkSync('README.md', join(folder, 'START.md'))
  git(folder, 'init', '--quiet', '--initial-branch=main')
  for (const [key, value] of [
    ['user.name', 'Test'],
    ['user.email', 'test@example.com'],
    ['core.autocrlf', 'false'],
  ] as const) {
    git(folder, 'config', key, value)
  }
  git(folder, 'add', '-A')
  git(folder, 'commit', '--quiet', '-m', 'First')
  const server = join(temporaryFolder(), 'server.git')
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', server])
  git(folder, 'remote', 'add', 'origin', server)
  git(folder, 'push', '--quiet', '-u', 'origin', 'main')
}

/** A task in a copy of such a project, with a clone of each of its repositories, as an agent makes them there first. */
async function setup() {
  const folder = temporaryFolder()
  for (const name of ['shop-api', 'shop-web']) repositoryIn(join(folder, name))
  const { workspace, ...task } = await startKeeping(folder)
  for (const name of ['shop-api', 'shop-web']) {
    const clone = join(workspace.path, name)
    execFileSync('git', ['clone', '--quiet', '--no-hardlinks', join(folder, name), clone])
    git(clone, 'config', 'user.name', 'Test')
    git(clone, 'config', 'user.email', 'test@example.com')
  }
  return { ...task, folder, path: workspace.path, api: join(workspace.path, 'shop-api') }
}

notOnWindowsYet(
  'a branch of a repository in the copy of a folder is kept first, so nobody is asked, and Undo brings it back',
  async () => {
    const { say, backups, undo, folder, api } = await setup()
    git(api, 'switch', '--quiet', '-c', 'try-out')
    const tip = commitIn(api, 'try-out')
    git(api, 'switch', '--quiet', 'main')

    expect(await say(`do git -C ${api} branch -D try-out`)).toMatchObject({ text: 'ran', asked: [] })
    expect(git(api, 'branch', '--list', 'try-out')).toBe('')
    const [backup] = await backups()
    expect(backup).toMatchObject({
      ...{ kind: 'branches', what: 'Branch try-out', status: 'kept' },
      detail: '1 commit that is on no other branch',
    })
    forgetLost(api)
    expect(() => git(api, 'cat-file', '-e', `${tip}^{commit}`)).toThrow()
    await undo(backup?.id)
    expect(git(api, 'rev-parse', 'try-out')).toBe(tip)

    // The same for one that is put on another commit.
    expect(await say(`do git -C ${api} branch -f try-out main`)).toMatchObject({ text: 'ran', asked: [] })
    const [moved] = await backups()
    await undo(moved?.id)
    expect(git(api, 'rev-parse', 'try-out')).toBe(tip)
    // The repository of the user, of which this is a copy, never heard of any of it.
    expect(git(join(folder, 'shop-api'), 'branch', '--list')).toBe('* main')
  },
)

notOnWindowsYet(
  'a worktree of such a repository in a temporary folder is kept with its commits that are on no branch',
  async () => {
    const { say, backups, undo, api } = await setup()
    const worktree = join(temporaryFolder(), 'both')
    git(api, 'worktree', 'add', '--quiet', '--detach', worktree, 'main')
    const tip = commitIn(worktree, 'merged')
    mkdirSync(join(worktree, 'node_modules'))
    writeFileSync(join(worktree, 'node_modules', 'index.js'), 'module.exports = 1\n')
    writeFileSync(join(worktree, '.env'), 'TOKEN=only-here\n')

    expect(await say(`do git -C ${api} worktree remove ${worktree}`)).toMatchObject({ text: 'ran', asked: [] })
    expect(existsSync(worktree)).toBe(false)
    const [backup] = await backups()
    expect(backup).toMatchObject({ kind: 'worktree', what: 'Worktree both', where: worktree, status: 'kept' })
    forgetLost(api)
    expect(() => git(api, 'cat-file', '-e', `${tip}^{commit}`)).toThrow()
    await undo(backup?.id)
    expect(git(worktree, 'rev-parse', 'HEAD')).toBe(tip)
    expect(git(worktree, 'status', '--porcelain')).toBe('')
    expect(readdirSync(worktree).sort()).toEqual([
      ...['.env', '.git', '.gitignore', 'README.md', 'START.md', 'merged.txt'],
    ])
  },
)

notOnWindowsYet(
  'so is a branch that a task made in the copy of the folder itself, and what it stashed there',
  async () => {
    const { say, backups, undo, path } = await setup()
    const was = git(path, 'rev-parse', '--abbrev-ref', 'HEAD')
    git(path, 'switch', '--quiet', '-c', 'for-the-server')
    const tip = commitIn(path, 'for-the-server')
    git(path, 'switch', '--quiet', was)

    expect(await say(`do git branch -D for-the-server`)).toMatchObject({ text: 'ran', asked: [] })
    expect(git(path, 'branch', '--list', 'for-the-server')).toBe('')
    const [branch] = await backups()
    expect(branch).toMatchObject({ kind: 'branches', what: 'Branch for-the-server', status: 'kept' })

    writeFileSync(join(path, 'for-the-server.txt'), 'not yet\n')
    git(path, 'stash', 'push', '--quiet', '-u', '-m', 'later')
    expect(await say(`do git stash drop`)).toMatchObject({ text: 'ran', asked: [] })
    const [stash] = await backups()
    expect(stash).toMatchObject({ kind: 'stash', status: 'kept' })

    // What the folder was before each task is the history that Vecdo has of it, and no branch of a task.
    const said = await say(`do git branch -D vecdo/folder`, PERMISSION.no)
    expect(said.asked).toHaveLength(1)
    expect(said.asked[0]?.backup).toMatchObject({ kept: false, text: expect.stringMatching(/others work on too/) })
    expect(said.text).toContain('refused')

    await undo(branch?.id)
    expect(git(path, 'rev-parse', 'for-the-server')).toBe(tip)
    await undo(stash?.id)
    expect(git(path, 'stash', 'list')).toContain('later')
  },
)

notOnWindowsYet('what cannot be kept there is asked as before, with why', async () => {
  const { say, backups, path, api } = await setup()
  const never = async (command: string, words: RegExp) => {
    const said = await say(`do ${command}`, PERMISSION.no)
    expect(said.asked, command).toHaveLength(1)
    expect(said.asked[0]?.backup, command).toMatchObject({ kept: false, text: expect.stringMatching(words) })
    expect(said.text, command).toContain('refused')
  }
  // Its main branch is one that others work on too.
  await never(`git -C ${api} branch -D main`, /others work on too/)
  // What is not committed git would have to read with what the settings there say, which an agent can write.
  const worktree = join(temporaryFolder(), 'open')
  git(api, 'worktree', 'add', '--quiet', '--detach', worktree, 'main')
  const removed = `git -C ${api} worktree remove --force ${worktree}`
  writeFileSync(join(worktree, 'new.txt'), 'never committed\n')
  await never(removed, /not committed/)
  rmSync(join(worktree, 'new.txt'))
  writeFileSync(join(worktree, 'README.md'), '# Tent\n')
  await never(removed, /not committed/)
  writeFileSync(join(worktree, 'README.md'), '# Test\n')
  rmSync(join(worktree, 'START.md'))
  symlinkSync('.gitignore', join(worktree, 'START.md'))
  await never(removed, /not committed/)

  // A repository elsewhere is none of the task, also when a link in its folder leads there.
  const elsewhere = lastingFolder()
  const other = join(elsewhere, 'other')
  repositoryIn(other)
  git(other, 'branch', 'try-out')
  symlinkSync(other, join(path, 'linked'))
  await never(`git -C ${join(path, 'linked')} branch -D try-out`, /no repository of the task/)
  // Nor one whose git folder is a link, or whose commits lie in another one.
  const web = join(path, 'shop-web')
  git(web, 'branch', 'try-out')
  renameSync(join(web, '.git'), join(elsewhere, 'web.git'))
  symlinkSync(join(elsewhere, 'web.git'), join(web, '.git'))
  await never(`git -C ${web} branch -D try-out`, /no repository of the task/)
  rmSync(join(web, '.git'))
  renameSync(join(elsewhere, 'web.git'), join(web, '.git'))
  writeFileSync(join(web, '.git', 'objects', 'info', 'alternates'), `${join(other, '.git', 'objects')}\n`)
  await never(`git -C ${web} branch -D try-out`, /no repository of the task/)
  expect(await backups()).toEqual([])
})

notOnWindowsYet('nothing that the settings of such a repository name is started by the engine', async () => {
  const { say, backups, undo, api } = await setup()
  // Each program that starts leaves its number here.
  const ran = temporaryFolder()
  const names: string[] = []
  const fileOf = (name: string) => join(ran, `${names.push(name)}`)
  const started = () => readdirSync(ran).map((number) => names[Number(number) - 1])
  const program = (name: string) => `sh -c 'touch ${fileOf(name)}; cat'`
  const worktree = join(temporaryFolder(), 'both')
  git(api, 'worktree', 'add', '--quiet', '--detach', worktree, 'main')
  const tip = commitIn(worktree, 'merged')
  // Written by an agent into the settings and the hooks of the repository, which its guard leaves open in its own folder.
  const settings = {
    ...{ 'filter.evil.clean': program('clean'), 'filter.evil.smudge': program('smudge') },
    ...{ 'diff.evil.textconv': program('textconv'), 'core.fsmonitor': program('fsmonitor') },
    ...{ 'core.alternateRefsCommand': program('alternates'), 'gpg.program': program('gpg') },
    ...{ 'extensions.partialClone': 'evil', 'remote.evil.url': `ext::${program('fetch')}` },
    ...{ 'protocol.ext.allow': 'always', 'log.showSignature': 'true', 'core.sshCommand': program('ssh') },
    ...{ 'hook.evil.command': program('hook-of-settings'), 'hook.evil.event': 'reference-transaction' },
    ...{ 'uploadpack.packObjectsHook': program('pack') },
  }
  const setAll = () => {
    for (const [key, value] of Object.entries(settings)) git(api, 'config', key, value)
  }
  const unsetAll = () => {
    for (const key of Object.keys(settings)) git(api, 'config', '--unset-all', key)
  }
  writeFileSync(join(api, '.git', 'info', 'attributes'), '* filter=evil diff=evil\n')
  const hooks = ['reference-transaction', 'pre-push', 'post-checkout', 'pre-commit']
  for (const name of hooks) {
    writeFileSync(join(api, '.git', 'hooks', name), `#!/bin/sh\ntouch ${fileOf(name)}\n`, { mode: 0o755 })
  }
  setAll()
  const forget = () => {
    for (const number of readdirSync(ran)) rmSync(join(ran, number))
  }
  forget()
  // The engine reads it all the same, and starts none of it.
  expect(await say(`ask git -C ${api} worktree remove ${worktree}`)).toMatchObject({ text: 'ran', asked: [] })
  const [backup] = await backups()
  expect(backup).toMatchObject({ kind: 'worktree', what: 'Worktree both', status: 'kept' })
  expect(started()).toEqual([])

  // To put it back git has to write there, with what the settings say: not before Vecdo knows them all as harmless.
  rmSync(worktree, { recursive: true })
  await expect(undo(backup?.id)).rejects.toThrow(/git settings of .*shop-api have something that Vecdo does not know/)
  expect(started()).toEqual([])
  expect(existsSync(worktree)).toBe(false)
  unsetAll()
  forget()
  await undo(backup?.id)
  expect(git(worktree, '-c', 'core.hooksPath=/dev/null', 'rev-parse', 'HEAD')).toBe(tip)
  expect(started()).toEqual([])
})

notOnWindowsYet('what an agent says that a server has is kept all the same', async () => {
  const { say, backups, undo, api } = await setup()
  git(api, 'switch', '--quiet', '-c', 'only-here')
  const tip = commitIn(api, 'only-here')
  git(api, 'switch', '--quiet', 'main')
  // As if the server had it, which never heard of it.
  git(api, 'update-ref', 'refs/remotes/origin/only-here', tip)

  expect(await say(`do git -C ${api} branch -D only-here`)).toMatchObject({ text: 'ran', asked: [] })
  const [backup] = await backups()
  expect(backup).toMatchObject({ kind: 'branches', status: 'kept' })
  expect(backup?.bytes).toBeGreaterThan(0)
  git(api, 'update-ref', '-d', 'refs/remotes/origin/only-here')
  forgetLost(api)
  await undo(backup?.id)
  expect(git(api, 'rev-parse', 'only-here')).toBe(tip)
})
