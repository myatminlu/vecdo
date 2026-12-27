import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { git, needs, setup, write } from './clean-up-setup.ts'
import { isAlive, notOnWindowsYet } from './helpers.ts'

// Cleaning up with what the other tests of it pretend: the programs that this computer itself says run, the shells of
// Vecdo's own terminals, and Restore, which brings a task back after its folder went.

/** A computer with many other tests on it may answer late, and what it does not answer keeps every task. */
const LATE = { timeout: 60_000, interval: 1_000 }

notOnWindowsYet(
  'this computer itself says which program is in a folder, and a shell that only waits does not keep it',
  async (context) => {
    await needs(context, 'ps', 'ps', ['-p', String(process.pid)])
    const { cleanUp, terminals, addProject, finished, gone, there } = setup({ real: true })
    const { id: projectId } = await addProject()
    const served = await finished('Served', projectId)
    const typed = await finished('Typed', projectId)
    const quiet = await finished('Quiet', projectId)
    const all = [served, typed, quiet].map(({ workspace }) => workspace)

    // What an agent left behind, a program in a terminal of Vecdo, and a terminal in which nothing runs.
    const left = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], {
      cwd: served.workspace.path,
    })
    onTestFinished(() => void left.kill('SIGKILL'))
    await new Promise((resolve) => left.stdout.once('data', resolve))
    const shown = new Map<string, string>()
    const viewer = {
      output: (id: string, data: string) => void shown.set(id, (shown.get(id) ?? '') + data),
      exited: () => {},
      behind: () => 0,
    }
    const shellIn = async (workspaceId: string, line: string) => {
      const id = randomUUID()
      terminals.open({ id, workspaceId, cols: 80, rows: 24 }, viewer)
      terminals.write(id, `echo "is $((40+2))"; ${line}\n`)
      await vi.waitFor(() => expect(shown.get(id)).toContain('is 42'), LATE)
    }
    await shellIn(typed.workspace.id, 'sleep 600')
    await shellIn(quiet.workspace.id, 'true')
    const [shell = 0] = terminals.shellsOf(quiet.workspace.id)
    expect(isAlive(shell)).toBe(true)
    await vi.waitFor(async () => expect(await terminals.busyTask(typed.workspace.id)).toBe(true), LATE)

    const found = await vi.waitFor(async () => {
      const found = await cleanUp.find(all.map(({ id }) => id))
      expect(found.items).toHaveLength(1)
      return found
    }, LATE)
    expect(found.card?.tasks.map(({ name }) => name)).toEqual(['Quiet'])
    const why = (name: string) => found.stays.find((one) => one.name === name)?.why
    expect(why('Served')).toMatch(/^node(\.exe)? uses its folder$/i)
    expect(why('Typed')).toBe('A program runs in its terminal')

    // The folder of the quiet one goes, and its shell with it. What works in the others goes on.
    const result = await cleanUp.clean(found.items, [quiet.workspace.id])
    expect(result.tasks).toEqual([{ workspaceId: quiet.workspace.id, state: 'gone', why: null }])
    expect(gone(quiet.workspace)).toBe(true)
    expect(isAlive(shell)).toBe(false)
    expect(terminals.shellsOf(quiet.workspace.id)).toEqual([])
    expect([there(served.workspace), there(typed.workspace), isAlive(left.pid ?? 0)]).toEqual([true, true, true])

    // Once nothing uses it, it may go too.
    left.kill('SIGKILL')
    await vi.waitFor(async () => expect((await cleanUp.find([served.workspace.id])).items).toHaveLength(1), LATE)
  },
  120_000,
)

test('Restore brings back what went with its branch, its commits and its files, and an old card does not take it again', async (context) => {
  await needs(context, 'another sandbox, in which git writes a branch', 'sandbox-exec', [
    ...['-p', '(version 1)(allow default)', '/usr/bin/true'],
  ])
  const { cleanUp, workspaces, store, addProject, finished, gone, there } = setup()
  const { id: projectId } = await addProject()
  const { workspace, chat } = await finished('Login page', projectId)
  const { id, path } = workspace
  write(join(path, 'node_modules', 'react.js'), 'react\n')
  const { items } = await cleanUp.find([id])
  expect((await cleanUp.clean(items, [id])).tasks).toMatchObject([{ state: 'gone' }])
  expect(gone(workspace)).toBe(true)

  await workspaces.restore(id)
  expect(there(workspace)).toBe(true)
  expect(readFileSync(join(path, 'login-page.txt'), 'utf8')).toBe(`login-page.txt of ${workspace.branch}\n`)
  expect(store.listChats(id).map((one) => one.id)).toEqual([chat.id])
  // What the card said does not come back: what was installed.
  expect(existsSync(join(path, 'node_modules'))).toBe(false)

  // A press for the card of before finds another folder than it saw then. A new card may take it.
  expect((await cleanUp.clean(items, [id])).tasks).toMatchObject([
    { state: 'stays', why: 'Something happened in it since the card was made' },
  ])
  expect(there(workspace)).toBe(true)
  const again = await cleanUp.find([id])
  expect((await cleanUp.clean(again.items, [id])).tasks).toMatchObject([{ state: 'gone' }])

  // Its branch was deleted since, as merged ones are, and git cleaned up its commits: the backup still has them.
  const { path: repository } = store.getProject(projectId)
  const head = git(repository, 'rev-parse', workspace.branch)
  git(repository, 'branch', '--quiet', '-D', workspace.branch)
  git(repository, 'reflog', 'expire', '--expire=all', '--expire-unreachable=all', '--all')
  git(repository, 'gc', '--quiet', '--prune=now')
  expect(() => git(repository, 'cat-file', '-e', `${head}^{commit}`)).toThrow()
  await workspaces.restore(id)
  expect(git(path, 'rev-parse', 'HEAD')).toBe(head)
  expect(readFileSync(join(path, 'login-page.txt'), 'utf8')).toBe(`login-page.txt of ${workspace.branch}\n`)
  expect(git(path, 'status', '--porcelain')).toBe('')
})
