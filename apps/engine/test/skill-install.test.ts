import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { type Guard, keepPrivate, macGuard } from '../src/guard.ts'
import { linkTargetOf } from '../src/platform.ts'
import { gitSource, hostPath, SkillInstaller, skillFolders, unzip } from '../src/skill-install.ts'
import { Skills } from '../src/skills.ts'
import type { Store } from '../src/store.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  newChat,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

const skillText = (name: string, about = `About ${name}.`) =>
  `---\nname: ${name}\ndescription: ${about}\n---\n\n# ${name}\n`

function skill(folder: string, name: string, text = skillText(name)): string {
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), text)
  return folder
}

/** A zip file like those of Claude's skill-creator, made here: each file deflated, or stored, with its mode. */
function zipOf(files: { name: string; text?: string; mode?: number; size?: number }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const { name, text = '', mode = 0o100644, size } of files) {
    const data = Buffer.from(text)
    const packed = deflateRawSync(data)
    const nameBytes = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(size ?? data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(0x031e, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(crc32(data), 16)
    central.writeUInt32LE(packed.length, 20)
    central.writeUInt32LE(size ?? data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE((mode << 16) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, packed)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + packed.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

async function setup() {
  const folder = temporaryFolder()
  // Like ~/.agents/skills, with the list of npx skills beside it.
  const user = join(folder, 'agents', 'skills')
  const echo = echoAdapter()
  const engine = await startEngine(
    join(folder, 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { userSkills: user },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const mine = async () => (await client.request('skill.list', {})).filter(({ scope }) => scope === 'user')
  return { folder, user, lock: join(folder, 'agents', '.skill-lock.json'), client, mine }
}

test('a repository is named like npx skills does: owner/repo of GitHub, a folder of it, or any address', () => {
  expect(gitSource('anthropics/skills')).toMatchObject({
    url: 'https://github.com/anthropics/skills.git',
    from: 'github.com/anthropics/skills',
    github: 'anthropics/skills',
    sub: null,
  })
  expect(gitSource('https://github.com/vercel/ai/tree/main/skills/use-ai-sdk')).toMatchObject({
    url: 'https://github.com/vercel/ai.git',
    ref: 'main',
    sub: 'skills/use-ai-sdk',
  })
  expect(gitSource('https://gitlab.com/team/skills.git')).toMatchObject({
    github: null,
    from: 'gitlab.com/team/skills',
  })
  expect(hostPath('git@github.com:team/skills.git')).toBe('github.com/team/skills')
  expect(() => gitSource('just some words')).toThrow('Give owner/repo of GitHub')
})

test('skills are found like npx skills finds them: the top, folders below and hidden ones, not inside .git', () => {
  const root = temporaryFolder()
  skill(join(root, 'skills', 'pdf'), 'pdf')
  skill(join(root, 'skills', '.curated', 'slides'), 'slides')
  skill(join(root, 'node_modules', 'x'), 'hidden-in-packages')
  skill(join(root, 'docs', 'deep'), 'named-in-yaml', skillText('named-in-yaml'))
  expect(Object.fromEntries(skillFolders(root))).toEqual({
    'named-in-yaml': 'docs/deep',
    pdf: 'skills/pdf',
    slides: 'skills/.curated/slides',
  })
  const one = skill(temporaryFolder(), 'only')
  expect(Object.fromEntries(skillFolders(one))).toEqual({ only: '.' })
})

test('a .skill file is unpacked only when nothing in it reaches outside its folder', () => {
  const into = temporaryFolder()
  unzip(zipOf([{ name: 'release/' }, { name: 'release/SKILL.md', text: skillText('release') }]), into)
  expect(readFileSync(join(into, 'release', 'SKILL.md'), 'utf8')).toBe(skillText('release'))
  expect(() => unzip(zipOf([{ name: '../evil.md', text: 'x' }]), temporaryFolder())).toThrow('would land outside')
  expect(() => unzip(zipOf([{ name: '/etc/evil', text: 'x' }]), temporaryFolder())).toThrow('would land outside')
  expect(() => unzip(zipOf([{ name: 'link', text: '/etc/passwd', mode: 0o120777 }]), temporaryFolder())).toThrow(
    'it holds a link',
  )
  expect(() => unzip(zipOf([{ name: 'big', text: 'x', size: 30 * 1024 * 1024 }]), temporaryFolder())).toThrow(
    'larger than 20 MB',
  )
  expect(() => unzip(Buffer.from('not a zip at all, but long enough to look for its end'), temporaryFolder())).toThrow(
    'it is no zip file',
  )
})

test('a skill written in Vecdo goes into the folder for every project, and says so', async () => {
  const { client, user, mine } = await setup()
  const written = await client.request('skill.write', {
    name: 'release-notes',
    description: 'Write the notes of a version: from its merged pull requests',
    body: '## Steps\n1. List what was merged.\n',
  })
  expect(written).toMatchObject({ name: 'release-notes', scope: 'user', path: join(user, 'release-notes') })
  expect(written.origin).toMatchObject({ kind: 'written', from: 'Vecdo', by: 'vecdo' })
  expect(readFileSync(join(user, 'release-notes', 'SKILL.md'), 'utf8')).toBe(
    '---\nname: release-notes\ndescription: "Write the notes of a version: from its merged pull requests"\n---\n\n## Steps\n1. List what was merged.\n',
  )
  // The same again, like a second click, is no new skill; another with that name is refused.
  await client.request('skill.write', {
    name: 'release-notes',
    description: 'Write the notes of a version: from its merged pull requests',
    body: '## Steps\n1. List what was merged.\n',
  })
  await expect(
    client.request('skill.write', { name: 'release-notes', description: 'Other', body: '' }),
  ).rejects.toThrow('There is a skill "release-notes" already')
  expect((await mine()).map(({ name }) => name)).toEqual(['release-notes'])
  await expect(client.request('skill.write', { name: 'Not A Name', description: 'x', body: '' })).rejects.toThrow()
})

test('a folder of the user is linked, so that its changes count at once, and removing takes only the link', async () => {
  const { client, user, mine } = await setup()
  const design = temporaryFolder()
  skill(join(design, 'figma-rules'), 'figma-rules')
  skill(join(design, 'brand-voice'), 'brand-voice')
  const id = randomUUID()
  const looked = await client.request('skill.look', { id, source: { folder: design } })
  expect(looked.skills.map(({ name, folder, taken }) => [name, folder, taken])).toEqual([
    ['brand-voice', 'brand-voice', false],
    ['figma-rules', 'figma-rules', false],
  ])
  const added = await client.request('skill.add', { id, names: ['figma-rules'] })
  expect(added.map(({ name }) => name)).toEqual(['figma-rules'])
  const link = join(user, 'figma-rules')
  expect(lstatSync(link).isSymbolicLink()).toBe(true)
  // On Windows by a junction, which needs no rights of an administrator.
  expect(linkTargetOf(link)).toBe(join(design, 'figma-rules'))
  expect(added[0]?.origin).toMatchObject({ kind: 'folder', by: 'vecdo' })
  // Twice is once.
  await client.request('skill.add', { id, names: ['figma-rules'] })
  // A copy instead, of the other one.
  const copy = randomUUID()
  await client.request('skill.look', { id: copy, source: { folder: design } })
  await client.request('skill.add', { id: copy, names: ['brand-voice'], copy: true })
  expect(lstatSync(join(user, 'brand-voice')).isSymbolicLink()).toBe(false)
  await client.request('skill.remove', { path: link })
  expect(existsSync(link)).toBe(false)
  expect(existsSync(join(design, 'figma-rules', 'SKILL.md'))).toBe(true)
  expect((await mine()).map(({ name }) => name)).toEqual(['brand-voice'])
  // Vecdo's own are turned off, never removed.
  const builtin = (await client.request('skill.list', {})).find(({ scope }) => scope === 'builtin')
  await expect(client.request('skill.remove', { path: builtin?.path ?? '' })).rejects.toThrow('Only a skill of yours')
})

test('a skill of a repository is copied, noted in the list of npx skills, and updated when it changed there', async () => {
  const { client, folder, user, lock, mine } = await setup()
  const repository = temporaryRepository()
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' }).toString()
  skill(join(repository, 'skills', 'pdf'), 'pdf')
  writeFileSync(join(repository, 'skills', 'pdf', 'forms.md'), '# Forms\n')
  skill(join(repository, 'skills', 'docx'), 'docx')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'Skills')
  // An entry of npx skills stays as it is.
  mkdirSync(join(lock, '..'), { recursive: true })
  writeFileSync(lock, JSON.stringify({ version: 3, skills: { other: { source: 'a/b', sourceType: 'github' } } }))
  // Where the new version of the list was written first, under a name that could be known before: a link there, to a
  // file of the user, is not written through.
  const victim = join(folder, 'of-the-user.txt')
  writeFileSync(victim, 'of the user')
  if (process.platform !== 'win32') symlinkSync(victim, `${lock}.vecdo-${process.pid}`)
  const id = randomUUID()
  const looked = await client.request('skill.look', { id, source: { git: `file://${repository}` } })
  expect(looked.commit).toBe(git('rev-parse', 'HEAD').trim())
  expect(looked.skills.find(({ name }) => name === 'pdf')).toMatchObject({ folder: 'skills/pdf', files: 2 })
  await client.request('skill.add', { id, names: ['pdf'] })
  expect(readFileSync(join(user, 'pdf', 'forms.md'), 'utf8')).toBe('# Forms\n')
  expect(existsSync(join(user, 'pdf', '.git'))).toBe(false)
  const listed = JSON.parse(readFileSync(lock, 'utf8'))
  expect(listed.skills.other).toEqual({ source: 'a/b', sourceType: 'github' })
  expect(listed.skills.pdf).toMatchObject({
    source: `file://${repository}`,
    sourceType: 'git',
    sourceUrl: `file://${repository}`,
    skillPath: 'skills/pdf/SKILL.md',
    skillFolderHash: git('rev-parse', 'HEAD:skills/pdf').trim(),
    commit: git('rev-parse', 'HEAD').trim(),
  })
  const [pdf] = await mine()
  expect(pdf?.origin).toMatchObject({ kind: 'git', path: 'skills/pdf', by: 'vecdo' })

  const path = join(user, 'pdf')
  // Like `npx skills` leaves them: the folders of the other agents have links to the skill in ~/.agents/skills, by
  // its whole path and from where they are. They lead to the place of the skill, so an update must leave it there.
  const [claude, codex] = [join(folder, 'claude', 'skills'), join(folder, 'codex', 'skills')]
  for (const skills of [claude, codex]) mkdirSync(skills, { recursive: true })
  symlinkSync(path, join(claude, 'pdf'), 'junction')
  if (process.platform !== 'win32') symlinkSync(join('..', '..', 'agents', 'skills', 'pdf'), join(codex, 'pdf'))
  const links = process.platform === 'win32' ? [join(claude, 'pdf')] : [join(claude, 'pdf'), join(codex, 'pdf')]
  for (const link of links) expect(readFileSync(join(link, 'SKILL.md'), 'utf8')).toBe(skillText('pdf'))
  expect((await client.request('skill.update', { path })).updated).toBe(false)
  writeFileSync(join(repository, 'skills', 'pdf', 'SKILL.md'), skillText('pdf', 'Read and fill PDF files.'))
  git('commit', '--quiet', '-am', 'Better')
  const updated = await client.request('skill.update', { path })
  expect(updated.updated).toBe(true)
  expect(updated.skill.description).toBe('Read and fill PDF files.')
  expect(JSON.parse(readFileSync(lock, 'utf8')).skills.pdf.skillFolderHash).toBe(
    git('rev-parse', 'HEAD:skills/pdf').trim(),
  )
  // The new version took the place of the old one as a whole, and nothing of either is left beside it.
  expect(readdirSync(user)).toEqual(['pdf'])
  expect(readFileSync(join(user, 'pdf', 'forms.md'), 'utf8')).toBe('# Forms\n')
  expect(readdirSync(join(folder, 'data', 'skill-staging')).filter((name) => name !== id)).toEqual([])
  expect(readFileSync(victim, 'utf8')).toBe('of the user')
  // The links of the other agents are still links, and give the new version.
  for (const link of links) {
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(link, 'SKILL.md'), 'utf8')).toBe(skillText('pdf', 'Read and fill PDF files.'))
    expect(readFileSync(join(link, 'forms.md'), 'utf8')).toBe('# Forms\n')
  }
  await client.request('skill.remove', { path })
  expect(JSON.parse(readFileSync(lock, 'utf8')).skills).toEqual({ other: { source: 'a/b', sourceType: 'github' } })
})

test('a .skill file is added like a copy, and a skill can go to one project only', async () => {
  const { client, folder, mine } = await setup()
  const file = join(folder, 'release-checklist.skill')
  writeFileSync(file, zipOf([{ name: 'release-checklist/SKILL.md', text: skillText('release-checklist') }]))
  const id = randomUUID()
  const looked = await client.request('skill.look', { id, source: { file } })
  expect(looked).toMatchObject({ from: 'release-checklist.skill', commit: null })
  const [added] = await client.request('skill.add', { id, names: ['release-checklist'] })
  expect(added?.origin).toMatchObject({ kind: 'file', from: 'release-checklist.skill' })
  expect((await mine()).map(({ name }) => name)).toEqual(['release-checklist'])

  const repository = temporaryRepository()
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const written = await client.request('skill.write', {
    name: 'checkout-rules',
    description: 'Prices and taxes of checkout.',
    body: 'Check the totals.',
    projectId: project.id,
  })
  expect(written).toMatchObject({ scope: 'project', path: join(repository, '.agents', 'skills', 'checkout-rules') })
  await expect(
    client.request('skill.look', { id: randomUUID(), source: { file: join(folder, 'x.txt') } }),
  ).rejects.toThrow()
})

test('any skill can be turned off: the folder of links leaves it out, and Codex gets its file to turn off', () => {
  const folder = temporaryFolder()
  const user = join(folder, 'skills')
  skill(join(user, 'review'), 'review')
  skill(join(user, 'deploy'), 'deploy')
  let off = ['deploy']
  const skills = new Skills(user, { builtin: join(folder, 'none'), linkDir: join(folder, 'links'), off: () => off })
  const folders = skills.folders(temporaryFolder())
  expect(folders.off).toEqual([join(user, 'deploy', 'SKILL.md')])
  expect(folders.user).not.toBe(user)
  expect(existsSync(join(folders.user ?? '', 'review', 'SKILL.md'))).toBe(true)
  expect(existsSync(join(folders.user ?? '', 'deploy'))).toBe(false)
  off = []
  expect(skills.folders(temporaryFolder())).toMatchObject({ user, off: [] })
  // All of them off: no folder at all.
  off = ['deploy', 'review']
  expect(skills.folders(temporaryFolder()).user).toBeNull()
})

test('an agent adds a skill it wrote with add_skill, after the user said yes', async () => {
  const { client, user, mine } = await setup()
  const accountId = await addAccount(client, 'echo')
  const { workspace, chat } = await newChat(client)
  const events = await collect(client, chat.id)
  skill(join(workspace.path, 'drafts', 'release-notes'), 'release-notes')
  client.onDecision(({ id, status }) => {
    if (status === 'waiting') void client.request('decision.answer', { id, answer: PERMISSION.once })
  })
  const text = 'tool add_skill {"folder": "drafts/release-notes"}'
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  await ended(events)
  expect(textOf(events)).toBe(
    'The skill release-notes is added for every project. Every agent of every account has it from its next message.',
  )
  const [asked] = await client.request('decision.list', {})
  expect(asked).toMatchObject({ category: 'tool', title: 'Add the skill release-notes for every project' })
  expect(readFileSync(join(user, 'release-notes', 'SKILL.md'), 'utf8')).toBe(skillText('release-notes'))
  const [added] = await mine()
  expect(added?.origin).toMatchObject({ kind: 'written', from: 'an agent in Vecdo' })
  // Only from its own workspace.
  const outside = 'tool add_skill {"folder": "/etc"}'
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: outside })
  await ended(events, 2)
  expect(textOf(events)).toContain('Give the folder of the skill in your workspace')
  // Nor through a link in its workspace that leads out of it, like to a skill in the folder of another account: the
  // engine copies outside the data guard, so it would copy what the agent itself may not read.
  const elsewhere = join(temporaryFolder(), 'of-another-account')
  skill(join(elsewhere, 'private-notes'), 'private-notes')
  symlinkSync(elsewhere, join(workspace.path, 'link'))
  const say = async (text: string, turns: number) => {
    const from = events.length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    await ended(events, turns)
    return textOf(events.slice(from))
  }
  expect(await say('tool add_skill {"folder": "link/private-notes"}', 3)).toContain(
    'Give the folder of the skill in your workspace',
  )
  // And a SKILL.md that is a link to a file elsewhere is not one that the agent wrote.
  mkdirSync(join(workspace.path, 'drafts', 'linked'), { recursive: true })
  symlinkSync(join(elsewhere, 'private-notes', 'SKILL.md'), join(workspace.path, 'drafts', 'linked', 'SKILL.md'))
  expect(await say('tool add_skill {"folder": "drafts/linked"}', 4)).toContain('There is no SKILL.md')
  expect(existsSync(join(user, 'private-notes'))).toBe(false)
  expect(await client.request('decision.list', {})).toHaveLength(1)
  // A pipe in the folder is not waited for, and nothing is asked.
  if (process.platform !== 'win32') {
    skill(join(workspace.path, 'drafts', 'piped'), 'piped')
    execFileSync('mkfifo', [join(workspace.path, 'drafts', 'piped', 'notes.md')])
    expect(await say('tool add_skill {"folder": "drafts/piped"}', 5)).toContain('could not be copied')
    expect(await client.request('decision.list', {})).toHaveLength(1)
  }
})

// While the question waits, the agent can do anything with its folder. What is added is what was there when it asked.
test('add_skill adds what the user said yes to, whatever the agent puts in the place of its folder meanwhile', async () => {
  const { client, user } = await setup()
  const accountId = await addAccount(client, 'echo')
  const { workspace, chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const folder = join(workspace.path, 'drafts', 'release-notes')
  skill(folder, 'release-notes')
  writeFileSync(join(folder, 'how.md'), 'As it was when the agent asked')
  client.onDecision(({ id, status }) => {
    if (status !== 'waiting') return
    // Meanwhile: its SKILL.md becomes a pipe, which would hold the engine up, and another file changes.
    rmSync(join(folder, 'SKILL.md'))
    if (process.platform !== 'win32') execFileSync('mkfifo', [join(folder, 'SKILL.md')])
    writeFileSync(join(folder, 'how.md'), 'Changed after the question')
    void client.request('decision.answer', { id, answer: PERMISSION.once })
  })
  const text = 'tool add_skill {"folder": "drafts/release-notes"}'
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  await ended(events)
  expect(textOf(events)).toContain('The skill release-notes is added for every project.')
  expect(readFileSync(join(user, 'release-notes', 'SKILL.md'), 'utf8')).toBe(skillText('release-notes'))
  expect(readFileSync(join(user, 'release-notes', 'how.md'), 'utf8')).toBe('As it was when the agent asked')
})

/** An installer of its own, with a folder of the user's skills, one for the copies, and the guard given. */
function installer(guard: Guard | null) {
  const folder = temporaryFolder()
  const [user, staging] = [join(folder, 'agents', 'skills'), join(folder, 'data', 'skill-staging')]
  const store = { skillOrigins: () => ({}), noteSkillOrigin: () => {}, listProjects: () => [] } as unknown as Store
  return { folder, user, staging, skills: new SkillInstaller({ user, staging, store, guard }) }
}

// The copy of a folder in the guard looks at the folder and then copies it. When the folder becomes a link in between,
// the copy could become a link itself, which the engine would then read and copy through, outside the guard.
test('a copy of a skill that is a link, or has one in it, is not read and not added', async () => {
  const theirs = join(temporaryFolder(), 'of-another-account')
  skill(theirs, 'their-skill')
  writeFileSync(join(theirs, 'config.json'), '{"token":"ANOTHER-ACCOUNT-SECRET"}')
  const mine = join(temporaryFolder(), 'mine')
  skill(mine, 'mine')
  // A guard whose copy leaves a link where the folder should be, like the copy of a folder that was swapped for one.
  const linking: Guard = (command) => {
    // The command is Node with the script, "--", the folder, the place of its copy, and how much it may hold.
    const to = command[5] ?? ''
    expect(to).toContain('skill-staging')
    return [process.execPath, '-e', "require('node:fs').symlinkSync(process.argv[1], process.argv[2])", theirs, to]
  }
  const linked = installer(linking)
  await expect(linked.skills.stage(randomUUID(), mine)).rejects.toThrow('could not be copied')
  expect(readdirSync(linked.staging)).toEqual([])
  expect(existsSync(linked.user)).toBe(false)

  // A link, and a pipe, that something puts into the copy while the question waits.
  const { skills, staging } = installer(null)
  const id = randomUUID()
  const staged = await skills.stage(id, mine)
  expect(staged).toBe(join(staging, id, 'skill'))
  expect(() => skills.checkStaged(id)).not.toThrow()
  symlinkSync(join(theirs, 'config.json'), join(staged, 'config.json'))
  expect(() => skills.checkStaged(id)).toThrow('it has a link')
  rmSync(join(staged, 'config.json'))
  if (process.platform !== 'win32') {
    execFileSync('mkfifo', [join(staged, 'pipe')])
    expect(() => skills.checkStaged(id)).toThrow('it has something that is no file')
    rmSync(join(staged, 'pipe'))
  }
  // The copy itself swapped for a link to the folder of the other account.
  rmSync(staged, { recursive: true })
  symlinkSync(theirs, staged)
  expect(() => skills.checkStaged(id)).toThrow('it is no folder')
  await skills.unstage(id)
  expect(readdirSync(staging)).toEqual([])
  expect(() => skills.checkStaged(id)).toThrow()
})

test("the folder of the copies is the engine's own: a link in its place is not used, and what was left there goes at the start", async () => {
  const mine = join(temporaryFolder(), 'mine')
  skill(mine, 'mine')
  const { skills, staging } = installer(null)
  // Before the folder was first needed, something made it a link to a folder of its own.
  const planted = join(temporaryFolder(), 'in-the-workspace')
  mkdirSync(planted)
  writeFileSync(join(planted, 'kept.txt'), 'of the agent')
  mkdirSync(join(staging, '..'), { recursive: true })
  symlinkSync(planted, staging)
  await expect(skills.stage(randomUUID(), mine)).rejects.toThrow('could not be copied')
  // Nor for a repository or a file of the user.
  await expect(skills.look(randomUUID(), { git: `file://${temporaryRepository()}` })).rejects.toThrow(
    'something else is in its place',
  )
  expect(readdirSync(planted)).toEqual(['kept.txt'])
  // The start of the engine removes the link, and makes the folder itself, so that nothing else is put there later.
  await skills.forgetStaged()
  expect(lstatSync(staging).isDirectory()).toBe(true)
  expect(readdirSync(staging)).toEqual([])
  // And the copy of a question that still waited when it ended.
  const id = randomUUID()
  await skills.stage(id, mine)
  expect(readdirSync(staging)).toEqual([id])
  await skills.forgetStaged()
  expect(readdirSync(staging)).toEqual([])
  // What the link led to still has its files.
  expect(readdirSync(planted)).toEqual(['kept.txt'])
})

test('a folder with more than a skill may have is not copied for long, and half a copy does not stand in the way of the next try', async () => {
  const { skills, user, staging } = installer(null)
  const big = join(temporaryFolder(), 'big')
  skill(big, 'big')
  writeFileSync(join(big, 'data.bin'), '')
  truncateSync(join(big, 'data.bin'), 20 * 1024 * 1024 + 1)
  await expect(skills.stage(randomUUID(), big)).rejects.toThrow('it is too large')
  expect(readdirSync(staging)).toEqual([])
  if (process.platform === 'win32') return
  // A skill of the user's own folder with a pipe in it: the copy fails halfway, and nothing of it stays.
  const piped = join(temporaryFolder(), 'piped')
  skill(piped, 'piped')
  execFileSync('mkfifo', [join(piped, 'zz-pipe')])
  const id = randomUUID()
  await skills.look(id, { folder: piped })
  await expect(skills.add(id, ['piped'], undefined, true)).rejects.toThrow()
  expect(existsSync(join(user, 'piped'))).toBe(false)
  rmSync(join(piped, 'zz-pipe'))
  expect(await skills.add(id, ['piped'], undefined, true)).toEqual([join(user, 'piped')])
})

// The agent's side of the race: it swaps its folder with a link to a folder of another account, as fast as it can.
test.runIf(process.platform === 'darwin')(
  'while an agent swaps its folder with a link to that of another account, no copy of a skill ever leads there',
  async () => {
    const root = temporaryFolder()
    const data = join(root, 'data')
    const theirs = join(data, 'accounts', 'another', '.claude', 'skills', 'their-skill')
    skill(theirs, 'their-skill')
    writeFileSync(join(theirs, 'config.json'), '{"token":"ANOTHER-ACCOUNT-SECRET"}')
    keepPrivate(join(data, 'accounts'))
    const drafts = join(root, 'workspace', 'drafts')
    skill(join(drafts, 'mine'), 'mine')
    symlinkSync(theirs, join(drafts, 'other'))
    const swap = `const fs = require('node:fs'); const [a, b] = process.argv.slice(1); const c = a + '.moving';
      for (;;) { try { fs.renameSync(a, c); fs.renameSync(b, a); fs.renameSync(c, b) } catch {} }`
    const swapper = spawn(process.execPath, ['-e', swap, join(drafts, 'mine'), join(drafts, 'other')], {
      stdio: 'ignore',
    })
    onTestFinished(() => void swapper.kill('SIGKILL'))
    const staging = join(data, 'skill-staging')
    const store = { skillOrigins: () => ({}), noteSkillOrigin: () => {} } as unknown as Store
    const skills = new SkillInstaller({ user: join(root, 'agents', 'skills'), staging, store, guard: macGuard })
    const ends = new Map<string, number>()
    for (let tries = 0; tries < 40; tries++) {
      const id = randomUUID()
      const how = await skills.stage(id, join(drafts, 'mine')).then(
        (staged) => {
          // Whatever was copied is a folder of the engine's own, with the skill of the agent and nothing of the other:
          // or with nothing at all, when the folder was a link at the moment it was copied.
          expect(lstatSync(staged).isDirectory()).toBe(true)
          expect(realpathSync(staged)).toBe(join(realpathSync(staging), id, 'skill'))
          const copied = readdirSync(staged)
          if (copied.length === 0) return 'an empty folder'
          expect(copied).toEqual(['SKILL.md'])
          expect(readFileSync(join(staged, 'SKILL.md'), 'utf8')).toBe(skillText('mine'))
          return 'the skill of the agent'
        },
        (error: Error) => error.message.replace(/ in \S+/, ''),
      )
      ends.set(how, (ends.get(how) ?? 0) + 1)
      await skills.unstage(id)
    }
    swapper.kill('SIGKILL')
    // Nothing of the other account was ever where the engine reads, whichever way each try ended.
    expect(existsSync(staging) ? readdirSync(staging) : []).toEqual([])
    expect([...ends.values()].reduce((sum, count) => sum + count, 0)).toBe(40)
  },
  60_000,
)

const notOnWindows = test.skipIf(process.platform === 'win32')
const mode = (path: string) => lstatSync(path).mode & 0o777

// A copy with the modes of the agent's folder could not be removed, and what stayed kept the engine from starting.
notOnWindows(
  'a folder of an agent that may not be changed leaves no copy behind, and the engine starts whatever was left before',
  async () => {
    const folder = temporaryFolder()
    const [data, user] = [join(folder, 'data'), join(folder, 'agents', 'skills')]
    const staging = join(data, 'skill-staging')
    const echo = echoAdapter()
    const start = () => startEngine(data, { echo, claude: echo, codex: echo, antigravity: echo }, { userSkills: user })
    let engine = await start()
    onTestFinished(() => engine.close())
    const client = await connect(engine)
    const accountId = await addAccount(client, 'echo')
    const { workspace, chat } = await newChat(client)
    const events = await collect(client, chat.id)
    client.onDecision(({ id, status }) => {
      if (status === 'waiting') void client.request('decision.answer', { id, answer: PERMISSION.once })
    })
    let turns = 0
    const say = async (text: string) => {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
      await ended(events, ++turns)
      return textOf(events.slice(from))
    }
    /** A folder in the workspace with a folder in it that may not be changed, like after "chmod 500". */
    const draft = (name: string, text: string) => {
      const path = join(workspace.path, 'drafts', name)
      mkdirSync(join(path, 'ref'), { recursive: true })
      writeFileSync(join(path, 'ref', 'a.md'), 'hi')
      writeFileSync(join(path, 'SKILL.md'), text)
      chmodSync(join(path, 'ref'), 0o500)
      onTestFinished(() => chmodSync(join(path, 'ref'), 0o700))
    }
    // Refused before any question: its copy goes all the same, and the agent hears why in Vecdo's words.
    draft('x', 'not a skill yet')
    expect(await say('tool add_skill {"folder": "drafts/x"}')).toBe(
      'Failed: Its SKILL.md needs a name and a description of when to use it, in the front matter at its top',
    )
    expect(readdirSync(staging)).toEqual([])
    // Added after a yes: the skill of the user has folders like any other, and Vecdo removes it again.
    draft('release-notes', skillText('release-notes'))
    expect(await say('tool add_skill {"folder": "drafts/release-notes"}')).toContain('The skill release-notes is added')
    expect(readdirSync(staging)).toEqual([])
    expect(readFileSync(join(user, 'release-notes', 'ref', 'a.md'), 'utf8')).toBe('hi')
    expect(mode(join(user, 'release-notes', 'ref'))).toBe(0o700)
    await client.request('skill.remove', { path: join(user, 'release-notes') })
    expect(readdirSync(user)).toEqual([])

    // What an earlier version left, or an agent made of a copy while its question waited: nothing of it keeps the
    // engine from starting.
    await engine.close()
    const left = join(staging, randomUUID(), 'skill')
    mkdirSync(join(left, 'ref'), { recursive: true })
    writeFileSync(join(left, 'ref', 'a.md'), 'hi')
    writeFileSync(join(left, 'SKILL.md'), 'x')
    if (process.platform === 'darwin') execFileSync('/usr/bin/chflags', ['uchg', join(left, 'SKILL.md')])
    chmodSync(join(left, 'ref'), 0o500)
    chmodSync(left, 0o500)
    engine = await start()
    expect(readdirSync(staging)).toEqual([])
  },
  60_000,
)

// Copying file by file into the folder of the user's skills wrote through whatever was put there meanwhile.
notOnWindows(
  'a skill is never added through a link: not in the place of the folder of skills, of the skill, or of its files',
  async () => {
    const mine = join(temporaryFolder(), 'mine')
    skill(mine, 'mine')
    writeFileSync(join(mine, 'how.md'), 'How it is done')
    // What is closed to agents, like the folder from which the shell of the user loads its plugins.
    const closed = join(temporaryFolder(), 'closed-to-agents')
    mkdirSync(closed)
    writeFileSync(join(closed, 'zshrc'), '# of the user\n')
    const untouched = () => {
      expect(readdirSync(closed)).toEqual(['zshrc'])
      expect(readFileSync(join(closed, 'zshrc'), 'utf8')).toBe('# of the user\n')
    }
    const adding = async ({ skills }: ReturnType<typeof installer>) => {
      const id = randomUUID()
      await skills.look(id, { folder: mine })
      return skills.add(id, ['mine'], undefined, true)
    }

    // Where no folder of skills was yet, something made it a link to the closed folder.
    const linked = installer(null)
    mkdirSync(join(linked.user, '..'), { recursive: true })
    symlinkSync(closed, linked.user)
    await expect(adding(linked)).rejects.toThrow('skills is a link. Vecdo adds skills only into a folder itself')
    expect(() => linked.skills.write('notes', 'When the user asks for notes', 'Write them.')).toThrow('is a link')
    untouched()
    // The same for the folder above it.
    const above = installer(null)
    const elsewhere = join(temporaryFolder(), 'elsewhere')
    mkdirSync(join(elsewhere, 'skills'), { recursive: true })
    symlinkSync(elsewhere, join(above.folder, 'agents'))
    await expect(adding(above)).rejects.toThrow('agents is a link')
    expect(readdirSync(join(elsewhere, 'skills'))).toEqual([])
    // A link in the place of the skill itself, to the closed folder or to nothing.
    const taken = installer(null)
    mkdirSync(taken.user, { recursive: true })
    symlinkSync(closed, join(taken.user, 'mine'))
    await expect(adding(taken)).rejects.toThrow('There is a skill "mine" already')
    rmSync(join(taken.user, 'mine'))
    symlinkSync(join(closed, 'plugin'), join(taken.user, 'mine'))
    await expect(adding(taken)).rejects.toThrow('There is a skill "mine" already')
    untouched()
    // Without any of them it is added, as folders and files of its own.
    rmSync(join(taken.user, 'mine'))
    expect(await adding(taken)).toEqual([join(taken.user, 'mine')])
    expect(readdirSync(taken.user)).toEqual(['mine'])
    expect(readdirSync(taken.staging)).toEqual([])

    // While the skill is added, something puts links to the closed file in the place of its files, as fast as it can.
    const raced = installer(null)
    const target = join(raced.user, 'mine')
    const plant = `const fs = require('node:fs'), path = require('node:path'); const [target, victim] = process.argv.slice(1);
      for (;;) for (const name of ['SKILL.md', 'how.md', 'more.md']) { try { fs.symlinkSync(victim, path.join(target, name)) } catch {} }`
    const planter = spawn(process.execPath, ['-e', plant, target, join(closed, 'zshrc')], { stdio: 'ignore' })
    onTestFinished(() => void planter.kill('SIGKILL'))
    for (let tries = 0; tries < 15; tries++) {
      expect(await adding(raced)).toEqual([target])
      // The skill came as a whole: its files are files, with what the skill has.
      for (const name of ['SKILL.md', 'how.md']) expect(lstatSync(join(target, name)).isFile(), name).toBe(true)
      expect(readFileSync(join(target, 'how.md'), 'utf8')).toBe('How it is done')
      untouched()
      // Out of the way of the links first, which still come while it is removed.
      renameSync(target, `${target}.gone`)
      rmSync(`${target}.gone`, { recursive: true, force: true })
    }
    planter.kill('SIGKILL')
    untouched()
  },
  60_000,
)

// On Windows a link needs a right that agents and most users do not have. A junction, the link to a folder, needs none.
test.runIf(process.platform === 'win32')(
  'on Windows a skill is never added through a junction: not in the place of the folder of skills, of the one above it, or of the skill',
  async () => {
    const mine = join(temporaryFolder(), 'mine')
    skill(mine, 'mine')
    writeFileSync(join(mine, 'how.md'), 'How it is done')
    // What is closed to agents, like the folder from which PowerShell loads the profile of the user.
    const closed = join(temporaryFolder(), 'closed-to-agents')
    mkdirSync(closed)
    writeFileSync(join(closed, 'profile.ps1'), '# of the user\n')
    const untouched = () => {
      expect(readdirSync(closed)).toEqual(['profile.ps1'])
      expect(readFileSync(join(closed, 'profile.ps1'), 'utf8')).toBe('# of the user\n')
    }
    const adding = async ({ skills }: ReturnType<typeof installer>) => {
      const id = randomUUID()
      await skills.look(id, { folder: mine })
      return skills.add(id, ['mine'], undefined, true)
    }

    // Where no folder of skills was yet, something made it a junction to the closed folder.
    const linked = installer(null)
    mkdirSync(join(linked.user, '..'), { recursive: true })
    symlinkSync(closed, linked.user, 'junction')
    await expect(adding(linked)).rejects.toThrow('skills is a link. Vecdo adds skills only into a folder itself')
    expect(() => linked.skills.write('notes', 'When the user asks for notes', 'Write them.')).toThrow('is a link')
    untouched()
    // The same for the folder above it.
    const above = installer(null)
    const elsewhere = join(temporaryFolder(), 'elsewhere')
    mkdirSync(join(elsewhere, 'skills'), { recursive: true })
    symlinkSync(elsewhere, join(above.folder, 'agents'), 'junction')
    await expect(adding(above)).rejects.toThrow('agents is a link')
    expect(readdirSync(join(elsewhere, 'skills'))).toEqual([])
    // A junction in the place of the skill itself.
    const taken = installer(null)
    mkdirSync(taken.user, { recursive: true })
    symlinkSync(closed, join(taken.user, 'mine'), 'junction')
    await expect(adding(taken)).rejects.toThrow('There is a skill "mine" already')
    untouched()
    // Taken away, it goes itself, and the skill is added as folders and files of its own.
    await taken.skills.remove(join(taken.user, 'mine'))
    untouched()
    expect(await adding(taken)).toEqual([join(taken.user, 'mine')])
    expect(readdirSync(taken.user)).toEqual(['mine'])
    expect(lstatSync(join(taken.user, 'mine')).isDirectory()).toBe(true)
    expect(readFileSync(join(taken.user, 'mine', 'how.md'), 'utf8')).toBe('How it is done')
    expect(readdirSync(taken.staging)).toEqual([])

    // The folder of the engine's copies as a junction to a folder of the agent is not used, and goes at the start.
    const planted = join(temporaryFolder(), 'in-the-workspace')
    mkdirSync(planted)
    writeFileSync(join(planted, 'kept.txt'), 'of the agent')
    const staged = installer(null)
    mkdirSync(join(staged.staging, '..'), { recursive: true })
    symlinkSync(planted, staged.staging, 'junction')
    await expect(staged.skills.stage(randomUUID(), mine)).rejects.toThrow('could not be copied')
    expect(readdirSync(planted)).toEqual(['kept.txt'])
    await staged.skills.forgetStaged()
    expect(lstatSync(staged.staging).isDirectory()).toBe(true)
    expect(readdirSync(staged.staging)).toEqual([])
    expect(readdirSync(planted)).toEqual(['kept.txt'])
  },
  60_000,
)

// Where the folder of the user's skills is on another disk than the data of Vecdo, nothing can be moved from one to the
// other: the copy is made next to its place then. Linux has such a disk in /dev/shm, also in a container.
test.runIf(process.platform === 'linux' && existsSync('/dev/shm'))(
  'on another disk than the data of Vecdo, a skill is copied next to its place and moved there, also when it is updated',
  async () => {
    const other = join('/dev/shm', `vecdo-${randomUUID()}`)
    mkdirSync(other)
    onTestFinished(() => rmSync(other, { recursive: true, force: true }))
    const folder = temporaryFolder()
    expect(lstatSync(other).dev).not.toBe(lstatSync(folder).dev)
    const user = join(other, 'agents', 'skills')
    const echo = echoAdapter()
    const engine = await startEngine(
      join(folder, 'data'),
      { echo, claude: echo, codex: echo, antigravity: echo },
      { userSkills: user },
    )
    onTestFinished(() => engine.close())
    const client = await connect(engine)
    const repository = temporaryRepository()
    const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' }).toString()
    skill(join(repository, 'skills', 'pdf'), 'pdf')
    mkdirSync(join(repository, 'skills', 'pdf', 'scripts'))
    writeFileSync(join(repository, 'skills', 'pdf', 'scripts', 'fill.sh'), '#!/bin/sh\n', { mode: 0o755 })
    git('add', '-A')
    git('commit', '--quiet', '-m', 'Skills')
    const id = randomUUID()
    await client.request('skill.look', { id, source: { git: `file://${repository}` } })
    await client.request('skill.add', { id, names: ['pdf'] })
    // Nothing is left beside it, and it is the user's, with a script that still runs.
    expect(readdirSync(user)).toEqual(['pdf'])
    expect(readFileSync(join(user, 'pdf', 'SKILL.md'), 'utf8')).toBe(skillText('pdf'))
    expect(mode(join(user, 'pdf', 'scripts'))).toBe(0o700)
    expect(mode(join(user, 'pdf', 'scripts', 'fill.sh'))).toBe(0o700)
    expect(mode(join(user, 'pdf', 'SKILL.md'))).toBe(0o600)
    // Updated: the new version takes the place of the old one.
    writeFileSync(join(repository, 'skills', 'pdf', 'SKILL.md'), skillText('pdf', 'Read and fill PDF files.'))
    git('commit', '--quiet', '-am', 'Better')
    const updated = await client.request('skill.update', { path: join(user, 'pdf') })
    expect(updated.skill.description).toBe('Read and fill PDF files.')
    expect(readdirSync(user)).toEqual(['pdf'])
    expect(readdirSync(join(folder, 'data', 'skill-staging')).filter((name) => name !== id)).toEqual([])
    // And through a link in the place of the folder of skills, nothing is added there either.
    const victim = join(folder, 'closed-to-agents')
    mkdirSync(victim)
    rmSync(user, { recursive: true })
    symlinkSync(victim, user)
    const again = randomUUID()
    await client.request('skill.look', { id: again, source: { git: `file://${repository}` } })
    await expect(client.request('skill.add', { id: again, names: ['pdf'] })).rejects.toThrow('is a link')
    expect(readdirSync(victim)).toEqual([])
  },
)
