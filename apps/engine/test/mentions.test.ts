import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { findPaths, scoreOf } from '../src/find-files.ts'
import { mentionsIn } from '../src/instructions.ts'
import { addAccount, collect, connect, ended, temporaryFolder, temporaryRepository, textOf } from './helpers.ts'

test('"@" finds files and the folders they are in: by their name first, then by the path, then by its letters', () => {
  const files = [
    'src/app/page.tsx',
    'src/app/layout.tsx',
    'src/components/Page.tsx',
    'README.md',
    'docs/package-guide.md',
  ]
  expect(scoreOf('src/app/page.tsx', 'page.tsx')).toBe(0)
  expect(scoreOf('src/app/page.tsx', 'pag')).toBe(1)
  expect(scoreOf('src/app/page.tsx', 'age')).toBe(2)
  expect(scoreOf('src/app/page.tsx', 'app/p')).toBe(3)
  expect(scoreOf('src/app/page.tsx', 'sapt')).toBe(4)
  expect(scoreOf('src/app/page.tsx', 'zzz')).toBeNull()
  expect(findPaths(files, 'page').map(({ path }) => path)).toEqual([
    'src/app/page.tsx',
    'src/components/Page.tsx',
    'docs/package-guide.md', // only its letters
  ])
  expect(findPaths(files, 'app')).toEqual([
    { path: 'src/app', kind: 'folder' },
    { path: 'src/app/page.tsx', kind: 'file' },
    { path: 'src/app/layout.tsx', kind: 'file' },
  ])
  // On Windows people write the way to a file with \, and git with /.
  if (process.platform === 'win32') expect(findPaths(files, 'app\\p')).toEqual(findPaths(files, 'app/p'))
  // Without words, what is at the top, folders first.
  expect(findPaths(files, '', 3)).toEqual([
    { path: 'docs', kind: 'folder' },
    { path: 'src', kind: 'folder' },
    { path: 'README.md', kind: 'file' },
  ])
})

test('skills and MCP servers named with "/" and "@" are said to every agent, other words are not', () => {
  const skills = [
    { name: 'review', path: '/skills/review' },
    { name: 'deploy', path: '/skills/deploy' },
  ]
  expect(mentionsIn('/review the page, then ask @figma.', skills, ['figma', 'linear'])).toBe(
    '\n\nThe user names these in the message, to be used for it:\n' +
      `- The skill "review": read ${join('/skills/review', 'SKILL.md')} first, and follow it.\n` +
      '- The tools of the MCP server "figma".',
  )
  expect(mentionsIn('Look at src/review and me@figma.com', skills, ['figma'])).toBe('')
  expect(mentionsIn('/unknown @src/app.ts', skills, ['figma'])).toBe('')
})

test('a message with "/skill" tells the agent where the skill is, and "@" finds the files of the task', async () => {
  const repository = temporaryRepository()
  mkdirSync(join(repository, '.agents/skills/review'), { recursive: true })
  writeFileSync(join(repository, '.agents/skills/review/SKILL.md'), '---\nname: review\ndescription: Reviews.\n---\n')
  mkdirSync(join(repository, 'src'))
  writeFileSync(join(repository, 'src/page.tsx'), 'export {}\n')
  execFileSync('git', ['-C', repository, 'add', '-A'])
  execFileSync('git', ['-C', repository, 'commit', '--quiet', '-m', 'Skill'])
  writeFileSync(join(repository, 'notes.md'), 'Not committed yet\n')
  const echo = echoAdapter({ delayMs: 1 })
  const engine = await startEngine(join(temporaryFolder(), 'data'), {
    ...{ echo, claude: echo, codex: echo, antigravity: echo },
  })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  // Before a task, the folder of the project, also what is not committed.
  const before = await client.request('files.find', { projectId: project.id, query: 'notes' })
  expect(before).toEqual([{ path: 'notes.md', kind: 'file' }])

  const workspace = await client.request('workspace.create', {
    id: randomUUID(),
    projectId: project.id,
    name: 'Look',
  })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Look' })
  const found = await client.request('files.find', {
    projectId: project.id,
    workspaceId: workspace.id,
    query: 'page',
  })
  expect(found).toEqual([{ path: 'src/page.tsx', kind: 'file' }])

  const accountId = await addAccount(client, 'echo')
  const events = await collect(client, chat.id)
  const text = '/review @src/page.tsx'
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  await ended(events)
  expect(textOf(events)).toContain(
    `- The skill "review": read ${join(workspace.path, '.agents', 'skills', 'review', 'SKILL.md')} first`,
  )
})
