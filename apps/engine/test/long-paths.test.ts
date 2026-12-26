import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { withLongPaths } from '../src/platform.ts'
import { connect, temporaryFolder, temporaryRepository } from './helpers.ts'

// Programs of Windows take paths of 260 characters at most, git too unless `core.longpaths` is on. The folder of a task
// is deeper than the user's own checkout, so a repository that works there could not be checked out here.

test('a task begins with files whose paths are too long for Windows, and the git of its agent sees them', async () => {
  const repository = temporaryRepository()
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' })
  const folders = ['packages', ...Array.from({ length: 6 }, () => 'a-folder-with-a-long-name-in-it')]
  const deep = `${folders.join('/')}/index.ts`
  mkdirSync(dirname(join(repository, deep)), { recursive: true })
  writeFileSync(join(repository, deep), 'export {}\n')
  git(repository, '-c', 'core.longpaths=true', 'add', '-A')
  git(repository, '-c', 'core.longpaths=true', 'commit', '--quiet', '-m', 'Deep')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(join(temporaryFolder(), 'data'), {
    ...{ echo, claude: echo, codex: echo, antigravity: echo },
  })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const workspace = await client.request('workspace.create', {
    ...{ id: randomUUID(), projectId: project.id, name: 'A task with a name of the usual length for one' },
  })
  expect(join(workspace.path, deep).length).toBeGreaterThan(260)
  expect(existsSync(join(workspace.path, deep))).toBe(true)
  // As an agent or a terminal runs it: with the environment of the engine, and no option of its own.
  expect(git(workspace.path, 'status', '--porcelain')).toBe('')
  expect(git(workspace.path, 'ls-files', '--deleted')).toBe('')
})

test('what the user gave git in the same variable stays, and git reads both', () => {
  expect(withLongPaths(undefined)).toBe("'core.longpaths=true'")
  expect(withLongPaths("'core.longpaths=false'")).toBe("'core.longpaths=false'")
  const both = withLongPaths("'user.name=A Friend'")
  const read = (name: string) =>
    execFileSync('git', ['config', '--get', name], {
      ...{ encoding: 'utf8', env: { ...process.env, GIT_CONFIG_PARAMETERS: both } },
    }).trim()
  expect([read('user.name'), read('core.longpaths')]).toEqual(['A Friend', 'true'])
})
