import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { isInside, wholePath } from '../src/locate.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  notOnWindowsYet,
  temporaryFolder,
  temporaryRepository,
} from './helpers.ts'

// The links of a chat: where the files and folders are that it names, as the owner asked on 2026-12-09. A file of the
// task opens beside the chat, and every one that is there shows in Finder, but only in the places that are the user's.

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })

/** An engine whose "home folder" is a temporary one, because every folder of a test is temporary. */
async function setup() {
  const home = temporaryFolder()
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, ownFolders: [home] },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const repository = temporaryRepository()
  mkdirSync(join(repository, 'docs/brand/logo'), { recursive: true })
  writeFileSync(join(repository, 'docs/brand/kit.zip'), Buffer.from([80, 75, 3, 4, 0]))
  writeFileSync(join(repository, 'docs/brand/logo/mark.svg'), '<svg/>\n')
  writeFileSync(join(repository, '.gitignore'), '.env\nbuild/\n')
  git(repository, 'add', '--all')
  git(repository, 'commit', '--quiet', '-m', 'Brand')
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  return { client, home, repository, project }
}

test('a file or folder that a chat names is found in the task, opens there, and only shows in Finder what git leaves out', async () => {
  const { client, repository, project } = await setup()
  const task = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Brand' })
  const { path } = task
  writeFileSync(join(path, 'new.txt'), 'not committed\n')
  writeFileSync(join(path, '.env'), 'SECRET=1\n')
  mkdirSync(join(path, 'build'))
  const locate = (...paths: string[]) => client.request('workspace.locate', { id: task.id, paths })
  const own = (at: string, kind: 'file' | 'folder' = 'file') => ({
    kind,
    disk: at ? join(path, at) : path,
    task: { repository: null, path: at },
  })

  expect(
    await locate('docs/brand/kit.zip', 'docs/brand/logo/', './new.txt', join(path, 'docs/brand/logo/mark.svg'), '.'),
  ).toEqual([
    own('docs/brand/kit.zip'),
    own('docs/brand/logo', 'folder'),
    own('new.txt'),
    own('docs/brand/logo/mark.svg'),
    own('', 'folder'),
  ])
  // What git leaves out is there, and only shown in Finder. What is not there is not a link.
  expect(await locate('.env', 'build', 'nothing.txt', 'docs/brand/kit.zip/inside')).toEqual([
    { kind: 'file', disk: join(path, '.env'), task: null },
    { kind: 'folder', disk: join(path, 'build'), task: null },
    null,
    null,
  ])
  // The user's own folder of the project is theirs: shown, never opened in Vecdo.
  expect(await locate(join(repository, 'README.md'))).toEqual([
    { kind: 'file', disk: join(repository, 'README.md'), task: null },
  ])
})

test('outside the task, only places that are the user’s are shown, and never one of another computer', async () => {
  const { client, home, project } = await setup()
  const accountId = await addAccount(client, 'echo')
  const task = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Report' })
  const locate = (...paths: string[]) => client.request('workspace.locate', { id: task.id, paths })
  mkdirSync(join(home, 'Desktop'))
  writeFileSync(join(home, 'Desktop/report.pdf'), '%PDF-1.7\n')
  const elsewhere = temporaryFolder()
  writeFileSync(join(elsewhere, 'notes.md'), '# Notes\n')
  const shared = temporaryFolder()
  writeFileSync(join(shared, 'brief.md'), '# Brief\n')

  expect(await locate(join(home, 'Desktop/report.pdf'), join(home, 'Desktop'))).toEqual([
    { kind: 'file', disk: join(home, 'Desktop/report.pdf'), task: null },
    { kind: 'folder', disk: join(home, 'Desktop'), task: null },
  ])
  // A folder that nobody gave Vecdo, and one that the user shares only later.
  expect(await locate(join(elsewhere, 'notes.md'), join(shared, 'brief.md'), '/')).toEqual([null, null, null])
  // Another computer: the system would go there and sign in.
  expect(await locate('//server/share/notes.md', '\\\\server\\share\\notes.md', `/${elsewhere}/notes.md`)).toEqual([
    null,
    null,
    null,
  ])
  // A link in the task does not lead out of the places that are shown.
  symlinkSync(elsewhere, join(task.path, 'out'))
  expect(await locate('out/notes.md', 'out')).toEqual([null, null])

  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: task.id, title: 'Report' })
  const events = await collect(client, chat.id)
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'Read the brief' },
    folders: [shared],
  })
  await ended(events)
  expect(await locate(join(shared, 'brief.md'), join(elsewhere, 'notes.md'))).toEqual([
    { kind: 'file', disk: join(shared, 'brief.md'), task: null },
    null,
  ])
})

test('what a task handed over or showed from another place shows in Finder as it was listed, and nothing else there', async () => {
  const { client, project } = await setup()
  const accountId = await addAccount(client, 'echo')
  const task = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Export' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: task.id, title: 'Export' })
  const events = await collect(client, chat.id)
  const locate = (...paths: string[]) => client.request('workspace.locate', { id: task.id, paths })
  let turns = 0
  const say = async (text: string) => {
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    await ended(events, ++turns)
  }
  const handOver = (...deliver: string[]) =>
    say(`It is there.\n\n\`\`\`vecdo-status\n${JSON.stringify({ deliver })}\n\`\`\``)
  // A place that nobody gave Vecdo, like another disk.
  const disk = temporaryFolder()
  mkdirSync(join(disk, 'export'))
  writeFileSync(join(disk, 'export/report.pdf'), '%PDF-1.7\n')
  writeFileSync(join(disk, 'shot.png'), 'png')
  writeFileSync(join(disk, 'other.txt'), 'not handed over\n')
  const [folder, report, shot, other] = ['export', 'export/report.pdf', 'shot.png', 'other.txt'].map((name) =>
    join(disk, name),
  ) as [string, string, string, string]
  expect(await locate(folder, report, shot, other)).toEqual([null, null, null, null])

  // The engine looked at them itself when the answer ended, and stored where they are.
  await handOver(folder, report)
  await say(`tool show_file ${JSON.stringify({ path: shot, title: 'The export' })}`)
  expect(await locate(folder, report, shot, other, disk)).toEqual([
    { kind: 'folder', disk: folder, task: null },
    { kind: 'file', disk: report, task: null },
    { kind: 'file', disk: shot, task: null },
    // Only those very paths: not what lies beside them, nor the folder above.
    null,
    null,
  ])
  // Words alone hand nothing over: a path that an answer only names stays closed.
  await say(`The rest is in ${other}`)
  expect(await locate(other)).toEqual([null])

  // A link in the task that leads out is named only once it was listed, and then as the link that it is.
  symlinkSync(other, join(task.path, 'rest.txt'))
  expect(await locate('rest.txt')).toEqual([null])
  await handOver('rest.txt')
  expect(await locate('rest.txt', other)).toEqual([
    { kind: 'file', disk: join(task.path, 'rest.txt'), task: null },
    null,
  ])

  // Another task of the project is told nothing about them.
  const next = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Next' })
  expect(await client.request('workspace.locate', { id: next.id, paths: [folder, report, shot] })).toEqual([
    null,
    null,
    null,
  ])
})

test('a file of another repository that the task changes opens in its folder there', async () => {
  const { client, project } = await setup()
  const backend = temporaryRepository()
  await client.request('project.repositories', { projectId: project.id, paths: [backend] })
  const task = await client.request('workspace.create', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Payments' },
    repositories: [backend],
  })
  const folder = task.repositories[0]?.path ?? ''
  writeFileSync(join(folder, 'api.txt'), 'new endpoint\n')
  expect(
    await client.request('workspace.locate', {
      id: task.id,
      paths: [join(folder, 'api.txt'), join(backend, 'README.md')],
    }),
  ).toEqual([
    { kind: 'file', disk: join(folder, 'api.txt'), task: { repository: backend, path: 'api.txt' } },
    // The user's own checkout of it.
    { kind: 'file', disk: join(backend, 'README.md'), task: null },
  ])
})

notOnWindowsYet(
  'a path as written in a chat becomes a whole path, never one of another computer or another user',
  () => {
    const task = '/Users/me/vecdo/workspaces/brand'
    const home = '/Users/me'
    expect(wholePath('docs/brand/kit.zip', task, home)).toBe('/Users/me/vecdo/workspaces/brand/docs/brand/kit.zip')
    expect(wholePath(' ./docs/../README.md ', task, home)).toBe('/Users/me/vecdo/workspaces/brand/README.md')
    expect(wholePath('/tmp/render.mp4', task, home)).toBe('/tmp/render.mp4')
    expect(wholePath('~/Desktop/report.pdf', task, home)).toBe('/Users/me/Desktop/report.pdf')
    expect(wholePath('~', task, home)).toBe('/Users/me')
    for (const other of ['~root/.ssh', '//server/share', '\\\\server\\share', 'a\0b', '  ']) {
      expect(wholePath(other, task, home)).toBeNull()
    }
    expect(isInside('/Users/me', '/Users/me')).toBe(true)
    expect(isInside('/Users/me', '/Users/me/Desktop')).toBe(true)
    expect(isInside('/Users/me', '/Users/meg/Desktop')).toBe(false)
  },
)
