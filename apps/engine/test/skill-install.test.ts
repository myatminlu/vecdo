import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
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
  expect(readlinkSync(link)).toBe(join(design, 'figma-rules'))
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
  const { client, user, lock, mine } = await setup()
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
  expect((await client.request('skill.update', { path })).updated).toBe(false)
  writeFileSync(join(repository, 'skills', 'pdf', 'SKILL.md'), skillText('pdf', 'Read and fill PDF files.'))
  git('commit', '--quiet', '-am', 'Better')
  const updated = await client.request('skill.update', { path })
  expect(updated.updated).toBe(true)
  expect(updated.skill.description).toBe('Read and fill PDF files.')
  expect(JSON.parse(readFileSync(lock, 'utf8')).skills.pdf.skillFolderHash).toBe(
    git('rev-parse', 'HEAD:skills/pdf').trim(),
  )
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
  const store = { skillOrigins: () => ({}), noteSkillOrigin: () => {} } as unknown as Store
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
    const to = command.at(-2) ?? ''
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
  skills.unstage(id)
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
  mkdirSync(join(staging, '..'), { recursive: true })
  symlinkSync(planted, staging)
  await expect(skills.stage(randomUUID(), mine)).rejects.toThrow('could not be copied')
  expect(readdirSync(planted)).toEqual([])
  // The start of the engine removes the link, and the copy of a question that still waited when it ended.
  skills.forgetStaged()
  expect(existsSync(staging)).toBe(false)
  const id = randomUUID()
  await skills.stage(id, mine)
  expect(readdirSync(staging)).toEqual([id])
  skills.forgetStaged()
  expect(existsSync(staging)).toBe(false)
  expect(readdirSync(planted)).toEqual([])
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
      skills.unstage(id)
    }
    swapper.kill('SIGKILL')
    // Nothing of the other account was ever where the engine reads, whichever way each try ended.
    expect(existsSync(staging) ? readdirSync(staging) : []).toEqual([])
    expect([...ends.values()].reduce((sum, count) => sum + count, 0)).toBe(40)
  },
  60_000,
)
