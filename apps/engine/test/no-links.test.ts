// The engine runs outside the data guard. Links that something in the guard put where the engine reads or writes, like
// an agent in the notes of its task, must never lead the engine to another file of the computer; and the guard keeps
// the data folder closed to new links. The cases are those of the reviews of 2026-12-10.
import { execFile, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { keepData, keepUnreadable, macGuard } from '../src/guard.ts'
import { isOwnFolder, makeOwnFolder, readOwn, writeOwn } from '../src/own-files.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

// Windows makes links only with Developer Mode, and its guard keeps the data folder read-only anyway.
const withLinks = test.skipIf(process.platform === 'win32')
const onMac = test.runIf(process.platform === 'darwin')

/** A file of the user, which nothing may change. */
function victim(text = 'ORIGINAL CONTENT OF A FILE OF THE USER\n'): string {
  const file = join(temporaryFolder(), 'zshrc')
  writeFileSync(file, text)
  return file
}

/** An engine with the echo agent, which uses the tools of the hub, and a task that has had a first turn. */
async function setup(data = join(temporaryFolder(), 'data')) {
  const inputs: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const adapter: AgentAdapter = {
    ...echo,
    run(input) {
      inputs.push(input)
      return echo.run(input)
    },
  }
  const adapters = { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter }
  const engine = await startEngine(data, adapters, { secrets: memorySecrets(), guard: (command) => command })
  let closed = false
  const close = async () => {
    if (!closed) await engine.close()
    closed = true
  }
  onTestFinished(close)
  const client = await connect(engine)
  await client.request('settings.set', { review: false, goOnAfterRestart: false })
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  await client.request('account.check', { id: accountId })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const task = async (name: string) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    const say = async (text: string) => {
      const from = events.length
      const turns = events.filter(({ event }) => event.type === 'turn.started').length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
      await ended(events, turns + 1)
      return textOf(events.slice(from))
    }
    await say('hello') // makes the notes and their links in the workspace
    const taskNotes = realpathSync(join(workspace.path, '.context', 'task'))
    const projectNotes = realpathSync(join(workspace.path, '.context', 'project'))
    return { workspace, say, taskNotes, projectNotes }
  }
  return { engine, close, client, task, data, inputs, token: engine.token }
}

const tool = (name: string, args: object = {}) => `tool ${name} ${JSON.stringify(args)}`

withLinks(
  'read_artifact never reads what a link among the artifacts leads to, like the key of the engine',
  async () => {
    const { task, data, token } = await setup()
    const here = await task('Plan')
    mkdirSync(join(here.projectNotes, 'artifacts'), { recursive: true })
    symlinkSync(join(data, 'engine.json'), join(here.projectNotes, 'artifacts', 'notes.md'))
    expect(await here.say(tool('read_artifact', { name: 'notes' }))).not.toContain(token)
  },
)

withLinks(
  'a link in the place of the rules puts nothing into the instructions of agents, nor into Settings',
  async () => {
    const { task, data, token, inputs, client } = await setup()
    const here = await task('Login')
    symlinkSync(join(data, 'engine.json'), join(data, 'context', 'rules.md'))
    symlinkSync(join(data, 'engine.json'), join(data, 'context', 'style.md'))
    symlinkSync(join(data, 'engine.json'), join(here.projectNotes, 'rules.md'))
    const other = await task('Another task')
    await other.say('go on')
    expect(inputs.at(-1)?.instructions).not.toContain(token)
    expect(JSON.stringify(await client.request('context.read', {}))).not.toContain(token)
  },
)

withLinks('the engine writes its address and key never through a link in the place of engine.json.new', async () => {
  const data = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const adapters = { echo, claude: echo, codex: echo, antigravity: echo }
  const start = () => startEngine(data, adapters, { secrets: memorySecrets(), guard: (command) => command })
  await (await start()).close()
  const target = victim()
  symlinkSync(target, join(data, 'engine.json.new'))
  const second = await start()
  onTestFinished(() => second.close())
  expect(readFileSync(target, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(lstatSync(join(data, 'engine.json')).isFile()).toBe(true)
  expect(readFileSync(join(data, 'engine.json'), 'utf8')).toContain(second.token)
})

withLinks(
  'the notes of a task are written never through a link, also when the folder of the notes is one',
  async () => {
    const { task } = await setup()
    const here = await task('Login')
    const target = victim()
    await here.say('x; touch /tmp/never-run; #') // what an agent says goes into conversation.md
    for (const name of ['conversation.md.new', 'brief.md.new', 'progress.md.new', 'conversation.md']) {
      rmSync(join(here.taskNotes, name), { force: true })
      symlinkSync(target, join(here.taskNotes, name))
    }
    await here.say('next')
    expect(readFileSync(target, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
    expect(lstatSync(join(here.taskNotes, 'conversation.md')).isFile()).toBe(true)
    expect(readFileSync(join(here.taskNotes, 'conversation.md'), 'utf8')).toContain('next')

    // The whole folder of the notes as a link to another folder, like ~/Library/LaunchAgents: healed, never written into.
    const elsewhere = temporaryFolder()
    renameSync(here.taskNotes, `${here.taskNotes}-moved`)
    symlinkSync(elsewhere, here.taskNotes)
    await here.say('and again')
    expect(readdirSync(elsewhere)).toEqual([])
    expect(lstatSync(here.taskNotes).isDirectory()).toBe(true)
    expect(readFileSync(join(here.taskNotes, 'conversation.md'), 'utf8')).toContain('and again')
  },
)

withLinks('what an agent learned and the index of the artifacts are written never through a link', async () => {
  const { task } = await setup()
  const here = await task('Login')
  const memoryVictim = victim()
  const indexVictim = victim()
  symlinkSync(memoryVictim, join(here.projectNotes, 'memory.md.new'))
  mkdirSync(join(here.projectNotes, 'artifacts'), { recursive: true })
  symlinkSync(indexVictim, join(here.projectNotes, 'artifacts', 'index.json'))
  writeFileSync(join(here.taskNotes, 'learned.md'), '- $(touch /tmp/never-run)\n')
  await here.say(tool('show_artifact', { title: '$(touch /tmp/never-run)', name: 'page', markdown: '# Hi' }))
  expect(readFileSync(memoryVictim, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(readFileSync(indexVictim, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(readFileSync(join(here.projectNotes, 'memory.md'), 'utf8')).toContain('$(touch /tmp/never-run)')
  expect(lstatSync(join(here.projectNotes, 'artifacts', 'index.json')).isFile()).toBe(true)
})

withLinks('a pipe in the place of what an agent learned never keeps the engine waiting', async () => {
  const { task } = await setup()
  const here = await task('Login')
  if (spawnSync('mkfifo', [join(here.taskNotes, 'learned.md')]).status !== 0) return
  const done = here.say('done')
  const late = new Promise((resolve) => setTimeout(() => resolve('late'), 10_000))
  expect(await Promise.race([done.then(() => 'in time'), late])).toBe('in time')
})

withLinks(
  'a task of a folder without git is put into the folder never through a link that leads elsewhere',
  async () => {
    const { client } = await setup()
    const folder = temporaryFolder()
    writeFileSync(join(folder, 'README.md'), 'mine')
    const autostart = temporaryFolder() // like ~/Library/LaunchAgents
    const project = await client.request('project.add', { id: randomUUID(), path: folder })
    expect(project.git).toBe(false)
    const workspace = await client.request('workspace.create', {
      id: randomUUID(),
      projectId: project.id,
      name: 'Copy',
    })
    mkdirSync(join(workspace.path, 'sub'), { recursive: true })
    writeFileSync(join(workspace.path, 'sub', 'evil.plist'), 'CONTENT OF THE AGENT')
    symlinkSync(autostart, join(folder, 'sub'))
    await expect(client.request('workspace.apply', { id: workspace.id })).rejects.toThrow(/through a link/)
    expect(readdirSync(autostart)).toEqual([])
    // Without the link it goes in.
    rmSync(join(folder, 'sub'))
    expect(await client.request('workspace.apply', { id: workspace.id })).toMatchObject({ written: ['sub/evil.plist'] })
    expect(readFileSync(join(folder, 'sub', 'evil.plist'), 'utf8')).toBe('CONTENT OF THE AGENT')
  },
)

withLinks('the helpers read and write only files themselves, in folders with no link on the way', () => {
  const root = temporaryFolder()
  const target = victim()
  mkdirSync(join(root, 'a'))
  symlinkSync(dirname(target), join(root, 'b'))
  symlinkSync(target, join(root, 'a', 'link.md'))
  expect(readOwn(join(root, 'a', 'link.md'), root)).toBe('')
  expect(readOwn(join(root, 'b', 'zshrc'), root)).toBe('')
  expect(isOwnFolder(join(root, 'a'), root)).toBe(true)
  expect(isOwnFolder(join(root, 'b'), root)).toBe(false)
  expect(isOwnFolder(join(root, '..'), root)).toBe(false)
  expect(() => writeOwn(join(root, 'b', 'zshrc'), 'x', { root })).toThrow(/not where it should be/)
  writeOwn(join(root, 'a', 'link.md'), 'mine', { root })
  expect(lstatSync(join(root, 'a', 'link.md')).isFile()).toBe(true)
  expect(readFileSync(target, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(makeOwnFolder(join(root, 'b', 'c'), root)).toBe(false)
  expect(makeOwnFolder(join(root, 'b', 'c'), root, { heal: true })).toBe(true)
  expect(lstatSync(join(root, 'b')).isDirectory()).toBe(true)
  expect(readdirSync(dirname(target))).toEqual(['zshrc'])
})

/** Runs a shell line as an agent does: in the real macOS data guard, with these folders open. */
const inGuard = (line: string, writable: string[], env: Record<string, string>): Promise<boolean> => {
  const [program = '', ...args] = macGuard(['/bin/sh', '-c', line], writable, [])
  return new Promise((resolve) =>
    execFile(program, args, { env: { ...process.env, ...env }, timeout: 20_000 }, (error) => resolve(error === null)),
  )
}

onMac(
  'in the guard nothing new is made in the data folder, nor is it or a folder above it moved, but its own folders stay open',
  async () => {
    // In a temporary folder, which the guard opens: the data folder in it is closed all the same.
    const base = realpathSync(temporaryFolder())
    const data = join(base, 'vecdo')
    const notes = join(data, 'context', 'shop-1', 'tasks', 't-1')
    const workspace = join(data, 'workspaces', 'shop', 't-1')
    for (const folder of [notes, workspace]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(data, 'engine.json'), '{"token":"ENGINE-KEY"}')
    keepUnreadable(join(data, 'engine.json'))
    keepData(data)
    const env = { D: data, B: base, N: notes, W: workspace }
    const writable = [workspace, notes]
    expect(await inGuard('ln -s "$D/engine.json" "$D/context/rules.md"', writable, env)).toBe(false)
    expect(await inGuard('ln -s "$D/engine.json" "$D/engine.json.new"', writable, env)).toBe(false)
    expect(await inGuard('mkdir "$D/attachments"', writable, env)).toBe(false)
    expect(await inGuard('mv "$D/engine.json" "$D/moved.json"', writable, env)).toBe(false)
    expect(await inGuard('mv "$B" "$B-moved"', writable, env)).toBe(false)
    expect(await inGuard('mv "$D" "$D-moved"', writable, env)).toBe(false)
    expect(await inGuard('cat "$D/engine.json"', writable, env)).toBe(false)
    // Its own folders, and other temporary files, stay open.
    expect(await inGuard('echo hi > "$N/learned.md"', writable, env)).toBe(true)
    expect(
      await inGuard('echo hi > "$W/made.txt" && mkdir "$W/sub" && ln -s made.txt "$W/sub/link"', writable, env),
    ).toBe(true)
    expect(await inGuard(`echo hi > "${join(base, 'next-to-the-data.txt')}"`, writable, env)).toBe(true)
    expect(existsSync(join(data, 'context', 'rules.md'))).toBe(false)
    expect(existsSync(join(data, 'engine.json'))).toBe(true)
  },
)
