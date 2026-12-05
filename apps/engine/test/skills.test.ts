import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { frontMatter, Skills } from '../src/skills.ts'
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

  const skills = new Skills(user)
  expect(skills.folders(repository)).toEqual({ user, project })
  expect(skills.folders(temporaryFolder())).toEqual({ user, project: null })
  expect(new Skills(join(user, 'missing')).folders(repository)).toEqual({ user: null, project })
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
  expect((await client.request('skill.list', {})).map(({ name }) => name)).toEqual(['review'])
  const all = await client.request('skill.list', { projectId: project.id })
  expect(all).toEqual([
    {
      name: 'release',
      description: 'About release.',
      scope: 'project',
      path: join(repository, '.agents/skills/release'),
    },
    { name: 'review', description: 'About review.', scope: 'user', path: join(user, 'review') },
  ])
})
