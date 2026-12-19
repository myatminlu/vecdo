import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Account } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { BUILTIN, frontMatter, Skills } from '../src/skills.ts'
import { connect, temporaryFolder, temporaryRepository } from './helpers.ts'

function skill(folder: string, name: string, about = `---\nname: ${name}\ndescription: About ${name}.\n---\nSteps.\n`) {
  mkdirSync(join(folder, name), { recursive: true })
  writeFileSync(join(folder, name, 'SKILL.md'), about)
}

test('the name and the description come from the YAML at the top, also in quotes and over several lines', () => {
  expect(frontMatter('---\nname: deploy\ndescription: Ships it.\n---\n# Deploy')).toEqual({
    name: 'deploy',
    description: 'Ships it.',
  })
  expect(frontMatter(`---\nname: "a-b"\ndescription: 'It''s "fine".'\nlicense: MIT\n---\n`)).toEqual({
    name: 'a-b',
    description: 'It\'s "fine".',
  })
  expect(
    frontMatter('---\r\nname: long\r\ndescription: >-\r\n  First line\r\n  second line.\r\nother: x\r\n---\r\n'),
  ).toEqual({ name: 'long', description: 'First line second line.' })
  expect(frontMatter('# No YAML at all')).toEqual({ name: '', description: '' })
})

test('Vecdo brings its own skills along: each can be turned off, and one of the user or project of the same name wins', () => {
  const user = temporaryFolder()
  const repository = temporaryFolder()
  const linkDir = temporaryFolder()
  const off: string[] = []
  const skills = new Skills(user, { linkDir, off: () => off })
  const linked = (folder: string | null) =>
    folder ? readdirSync(folder).map((name) => [name, readlinkSync(join(folder, name)) === join(BUILTIN, name)]) : []
  const all = [
    ...['bug-fixing', 'code-implementation', 'code-quality-check', 'decision-making'],
    ...['git-safely', 'local-setup', 'show-ui-first'],
  ]
  expect(linked(skills.folders(repository).builtin)).toEqual(all.map((name) => [name, true]))
  // The same choice is the same folder, so that every turn does not make another one.
  expect(skills.folders(repository).builtin).toBe(skills.folders(temporaryFolder()).builtin)
  expect(skills.list(null).map(({ name, scope }) => [name, scope])).toEqual(all.map((name) => [name, 'builtin']))

  // The user's own of the same name wins, and so does the project's.
  skill(user, 'bug-fixing')
  skill(join(repository, '.agents/skills'), 'decision-making')
  expect(linked(skills.folders(repository).builtin).map(([name]) => name)).toEqual([
    'code-implementation',
    'code-quality-check',
    'git-safely',
    'local-setup',
    'show-ui-first',
  ])
  expect(skills.list(repository).map(({ name, scope }) => [name, scope])).toEqual([
    ['bug-fixing', 'user'],
    ['code-implementation', 'builtin'],
    ['code-quality-check', 'builtin'],
    ['decision-making', 'project'],
    ['git-safely', 'builtin'],
    ['local-setup', 'builtin'],
    ['show-ui-first', 'builtin'],
  ])
  // Turned off, it is not shown to agents, but still listed, so that it can be turned on again.
  off.push('code-quality-check', 'code-implementation', 'git-safely', 'local-setup', 'show-ui-first')
  expect(skills.folders(repository).builtin).toBeNull()
  expect(skills.list(repository).filter(({ scope }) => scope === 'builtin')).toHaveLength(5)
})

test("the skills of the user's other agents come along for every agent, before Vecdo's of the same name", () => {
  const user = temporaryFolder()
  const linkDir = temporaryFolder()
  const claude = temporaryFolder()
  const plugin = temporaryFolder()
  skill(claude, 'campus')
  skill(claude, 'bug-fixing') // like one of Vecdo's own: the user's other agent wins
  skill(plugin, 'figma-use')
  skill(plugin, 'campus') // the same name again: the first folder wins
  const off: string[] = []
  const others = [
    { folder: claude, from: 'Claude Code' },
    { folder: plugin, from: 'the figma plugin of Claude Code' },
    { folder: join(claude, 'missing'), from: 'Codex' },
  ]
  const skills = new Skills(user, { linkDir, off: () => off, others: () => others })
  expect(skills.list(null).map(({ name, scope, from }) => [name, scope, from ?? null])).toEqual([
    ['bug-fixing', 'agent', 'Claude Code'],
    ['campus', 'agent', 'Claude Code'],
    ['code-implementation', 'builtin', null],
    ['code-quality-check', 'builtin', null],
    ['decision-making', 'builtin', null],
    ['figma-use', 'agent', 'the figma plugin of Claude Code'],
    ['git-safely', 'builtin', null],
    ['local-setup', 'builtin', null],
    ['show-ui-first', 'builtin', null],
  ])
  const given = () => {
    const folder = skills.folders(temporaryFolder()).builtin ?? ''
    return readdirSync(folder)
      .sort()
      .map((name) => [name, readlinkSync(join(folder, name))])
  }
  expect(given()).toEqual([
    ['bug-fixing', join(claude, 'bug-fixing')],
    ['campus', join(claude, 'campus')],
    ['code-implementation', join(BUILTIN, 'code-implementation')],
    ['code-quality-check', join(BUILTIN, 'code-quality-check')],
    ['decision-making', join(BUILTIN, 'decision-making')],
    ['figma-use', join(plugin, 'figma-use')],
    ['git-safely', join(BUILTIN, 'git-safely')],
    ['local-setup', join(BUILTIN, 'local-setup')],
    ['show-ui-first', join(BUILTIN, 'show-ui-first')],
  ])
  // Turned off, or the user has their own of the same name: agents do not get it from here.
  off.push('figma-use')
  skill(user, 'campus')
  expect(given().map(([name]) => name)).toEqual([
    'bug-fixing',
    'code-implementation',
    'code-quality-check',
    'decision-making',
    'git-safely',
    'local-setup',
    'show-ui-first',
  ])
})

test('each CLI says where it keeps skills: Claude Code also those of the plugins that are on', () => {
  const home = temporaryFolder()
  const figma = join(home, 'plugins/cache/official/figma/2.0.0')
  writeFileSync(
    join(home, 'settings.json'),
    JSON.stringify({ enabledPlugins: { 'figma@official': true, 'vercel@official': false, 'gone@official': true } }),
  )
  mkdirSync(join(home, 'plugins'), { recursive: true })
  writeFileSync(
    join(home, 'plugins/installed_plugins.json'),
    JSON.stringify({
      version: 2,
      plugins: { 'figma@official': [{ installPath: figma }], 'vercel@official': [{ installPath: join(home, 'v') }] },
    }),
  )
  const claude = new ClaudeAdapter({
    guard: (command) => command,
    historyDir: home,
    linkDir: home,
    checkDir: home,
    tmpDir: home,
  })
  expect(claude.skillFolders({ family: 'claude', home, kind: 'login' } as Account)).toEqual([
    { folder: join(home, 'skills'), from: 'Claude Code' },
    { folder: join(figma, 'skills'), from: 'the figma plugin of Claude Code' },
  ])
  const codex = new CodexAdapter({ guard: (command) => command })
  expect(codex.skillFolders({ family: 'codex', home, kind: 'login' } as Account)).toEqual([
    { folder: join(home, 'skills'), from: 'Codex' },
  ])
})

test('the skills of the user and of a project, where a project skill wins', () => {
  const user = temporaryFolder()
  const repository = temporaryFolder()
  const project = join(repository, '.agents/skills')
  skill(user, 'review')
  skill(user, 'deploy')
  skill(project, 'deploy', '---\nname: deploy\ndescription: Deploys this project.\n---\n')
  skill(user, '.hidden')
  mkdirSync(join(user, 'empty')) // no SKILL.md
  symlinkSync(join(user, 'nowhere'), join(user, 'broken'))
  writeFileSync(join(user, 'notes.txt'), 'not a skill')
  // The folder name counts when the YAML has no name.
  skill(user, 'unnamed', '---\ndescription: Without a name.\n---\n')

  const skills = new Skills(user, { builtin: join(user, 'none') })
  expect(skills.folders(repository)).toEqual({ user, project, builtin: null, off: [] })
  expect(skills.folders(temporaryFolder())).toEqual({ user, project: null, builtin: null, off: [] })
  expect(new Skills(join(user, 'missing'), { builtin: join(user, 'none') }).folders(repository)).toEqual({
    ...{ user: null, project },
    ...{ builtin: null, off: [] },
  })
  expect(skills.list(repository).map(({ name, scope, description }) => [name, scope, description])).toEqual([
    ['deploy', 'project', 'Deploys this project.'],
    ['review', 'user', 'About review.'],
    ['unnamed', 'user', 'Without a name.'],
  ])
  expect(skills.list(null).map(({ name, scope }) => [name, scope])).toEqual([
    ['deploy', 'user'],
    ['review', 'user'],
    ['unnamed', 'user'],
  ])
})

test('clients see the skills of the user and of each project', async () => {
  const folder = temporaryFolder()
  const user = join(folder, 'skills')
  skill(user, 'review')
  const repository = temporaryRepository()
  skill(join(repository, '.agents/skills'), 'release')
  execFileSync('git', ['-C', repository, 'add', '-A'])
  execFileSync('git', ['-C', repository, 'commit', '--quiet', '-m', 'Skill'])
  const echo = echoAdapter()
  const engine = await startEngine(
    join(folder, 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { userSkills: user },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  // Vecdo's own come along too.
  const own = [
    'bug-fixing',
    'code-implementation',
    'code-quality-check',
    'decision-making',
    'git-safely',
    'local-setup',
  ]
  expect((await client.request('skill.list', {})).map(({ name }) => name)).toEqual([...own, 'review', 'show-ui-first'])
  const all = (await client.request('skill.list', { projectId: project.id })).filter(({ scope }) => scope !== 'builtin')
  expect(all).toEqual([
    {
      name: 'release',
      description: 'About release.',
      scope: 'project',
      path: join(repository, '.agents/skills/release'),
      origin: null,
    },
    { name: 'review', description: 'About review.', scope: 'user', path: join(user, 'review'), origin: null },
  ])
})
