// The engine runs outside the data guard. Links that something in the guard put where the engine reads or writes, like
// an agent in the notes of its task, must never lead the engine to another file of the computer; and the guard keeps
// the data folder closed to new links. The cases are those of the reviews of 2026-12-10.
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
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
import { guardFor } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { keepData, keepUnreadable, macGuard, unguardedGit } from '../src/guard.ts'
import { copyOwn, isOwnFolder, makeOwnFolder, readOwn, writeOwn } from '../src/own-files.ts'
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
  symlinkSync(target, join(data, 'engine.json'))
  // Its logs neither, in a folder of the user.
  rmSync(join(data, 'logs'), { recursive: true, force: true })
  symlinkSync(dirname(target), join(data, 'logs'))
  const second = await start()
  onTestFinished(() => second.close())
  expect(readFileSync(target, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(readdirSync(dirname(target))).toEqual(['zshrc'])
  expect(lstatSync(join(data, 'engine.json')).isFile()).toBe(true)
  expect(lstatSync(join(data, 'engine.json')).mode & 0o777).toBe(0o600)
  expect(readFileSync(join(data, 'engine.json'), 'utf8')).toContain(second.token)
  expect(existsSync(join(data, 'engine.json.new'))).toBe(false)
  expect(lstatSync(join(data, 'logs')).isDirectory()).toBe(true)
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
  const pipe = join(here.taskNotes, 'learned.md')
  if (spawnSync('mkfifo', [pipe]).status !== 0) return
  // A read that waited would keep the only thread of this test waiting too, where no timer fires: so first in a
  // process of its own, which is stopped after a while.
  const helpers = new URL('../src/own-files.ts', import.meta.url).href
  const script = `import(${JSON.stringify(helpers)}).then(({ readOwn }) => console.log(readOwn(process.argv[1]) || 'none'))`
  const alone = spawnSync(process.execPath, ['-e', script, pipe], { timeout: 10_000, encoding: 'utf8' })
  expect([alone.signal, alone.stdout.trim()]).toEqual([null, 'none'])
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
const inGuard = (line: string, writable: string[], env: Record<string, string>, cwd?: string): Promise<boolean> => {
  const [program = '', ...args] = macGuard(['/bin/sh', '-c', line], writable, [])
  const options = { env: { ...process.env, ...env }, timeout: 20_000, cwd }
  return new Promise((resolve) => execFile(program, args, options, (error) => resolve(error === null)))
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
    writeFileSync(join(data, 'data.db'), 'DATABASE')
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
    // Nor what the open temporary folder allows elsewhere: changing a file in place, moving it into its own folders,
    // where it could read it, or deleting it.
    expect(await inGuard('echo x > "$D/engine.json"', writable, env)).toBe(false)
    expect(await inGuard('echo x >> "$D/data.db"', writable, env)).toBe(false)
    expect(await inGuard('mv "$D/engine.json" "$W/taken.json"', writable, env)).toBe(false)
    expect(await inGuard('mv "$D/data.db" "$N/taken.db"', writable, env)).toBe(false)
    expect(await inGuard('rm "$D/data.db"', writable, env)).toBe(false)
    expect(await inGuard('chmod 666 "$D/data.db"', writable, env)).toBe(false)
    // Its own folders, and other temporary files, stay open.
    expect(await inGuard('echo hi > "$N/learned.md" && echo more >> "$N/learned.md"', writable, env)).toBe(true)
    expect(
      await inGuard('echo hi > "$W/made.txt" && mkdir "$W/sub" && ln -s made.txt "$W/sub/link"', writable, env),
    ).toBe(true)
    expect(
      await inGuard(
        'echo again > "$W/made.txt" && mv "$W/made.txt" "$W/sub/moved.txt" && rm "$W/sub/link"',
        writable,
        env,
      ),
    ).toBe(true)
    expect(await inGuard(`echo hi > "${join(base, 'next-to-the-data.txt')}"`, writable, env)).toBe(true)
    expect(existsSync(join(data, 'context', 'rules.md'))).toBe(false)
    expect(readFileSync(join(data, 'engine.json'), 'utf8')).toBe('{"token":"ENGINE-KEY"}')
    expect(readFileSync(join(data, 'data.db'), 'utf8')).toBe('DATABASE')
    expect(readFileSync(join(workspace, 'sub', 'moved.txt'), 'utf8')).toBe('again\n')
  },
)

/** A git project with a worktree for task t-1 in a data folder, as the engine makes them, all where links are known. */
function taskFolders() {
  const base = realpathSync(temporaryFolder())
  const data = join(base, 'vecdo')
  const repository = join(base, 'code', 'shop')
  const workspace = join(data, 'workspaces', 'shop', 't-1')
  const notes = join(data, 'context', 'shop-1', 'tasks', 't-1')
  const history = join(data, 'history', 'claude', 'x-t-1')
  for (const folder of [repository, notes, history, dirname(workspace)]) mkdirSync(folder, { recursive: true })
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
  writeFileSync(join(repository, 'README.md'), '# Shop\n')
  git(repository, 'init', '--quiet', '--initial-branch=main')
  git(repository, 'add', '-A')
  git(repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', 'First')
  git(repository, 'worktree', 'add', '--quiet', '-b', 't-1', workspace)
  writeFileSync(join(data, 'engine.json'), '{"token":"ENGINE-KEY"}')
  keepUnreadable(join(data, 'engine.json'))
  keepData(data)
  const gitFolder = join(repository, '.git')
  const env = { D: data, W: workspace, G: gitFolder, T: notes, H: history }
  const identity = {
    GIT_AUTHOR_NAME: 'T',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 'T',
    GIT_COMMITTER_EMAIL: 't@t',
  }
  return {
    base,
    data,
    workspace,
    notes,
    history,
    gitFolder,
    writable: [workspace, gitFolder, notes, history],
    env,
    identity,
  }
}

onMac('in the guard the folders it opens stay where they are, and what is in them stays open', async () => {
  const { base, workspace, writable: folders, env: named, identity } = taskFolders()
  // And one that is not there yet, like the cache of a tool that runs the first time: it can still make it.
  const writable = [...folders, join(base, 'cache')]
  const env = { ...named, M: join(base, 'cache') }
  // Moving one away, to put a link in its place, which the next guard and the git of the engine would follow, as the
  // reviews of 2026-12-10 showed: the history, the admin folder of the worktree and the worktrees, the workspace, the
  // notes and the git folder of the project.
  for (const line of [
    'mv "$H" "$T/h-old"',
    'mv "$G/worktrees/t-1" "$T/a-old"',
    'mv "$G/worktrees" "$T/w-old"',
    'mv "$W" "$T/w-old"',
    'mv "$T" "$W/n-old"',
    'mv "$G" "$T/g-old"',
    'rm -rf "$H" && ln -s "$D" "$H"',
  ]) {
    expect(await inGuard(line, writable, env), line).toBe(false)
  }
  const work = [
    'echo x > a.txt && mkdir -p s/t && ln -s ../a.txt s/l && rm -rf s && mv a.txt b.txt',
    'git add -A && git commit -qm c && git checkout -qb f && echo z > d.txt && git stash -q -u && git stash pop -q',
    'echo "- fact" > "$T/learned.md" && mkdir -p "$T/sub" && rm -rf "$T/sub" && echo s > "$H/s.jsonl"',
    'mkdir -p "$M/sub" && echo x > "$M/sub/f" && echo y > "$M/sub/f"',
  ]
  for (const line of work) expect(await inGuard(line, writable, { ...env, ...identity }, workspace), line).toBe(true)
})

onMac('a folder that something put a link in the place of before is never opened by the next guard', async () => {
  const { base, data, history, gitFolder, writable, env } = taskFolders()
  // A folder of the user that is a link to another place, like the settings of a CLI kept with the user's other
  // settings, still opens.
  mkdirSync(join(base, 'dotfiles', 'claude'), { recursive: true })
  symlinkSync(join(base, 'dotfiles', 'claude'), join(base, 'dot-claude'))
  const settings = { ...env, C: join(base, 'dot-claude') }
  expect(await inGuard('echo x > "$C/settings.json"', [...writable, join(base, 'dot-claude')], settings)).toBe(true)
  // As a process of an older guard could have done: the history in the data folder, and the git folder of the
  // project elsewhere, are links to the data folder now.
  renameSync(history, `${history}-old`)
  symlinkSync(data, history)
  expect(await inGuard('echo x > "$H/planted"', writable, env)).toBe(false)
  expect(await inGuard('mv "$D/engine.json" "$H/stolen.json"', writable, env)).toBe(false)
  renameSync(gitFolder, `${gitFolder}-old`)
  symlinkSync(data, gitFolder)
  expect(await inGuard('echo x > "$G/planted"', writable, env)).toBe(false)
  expect(await inGuard('mv "$D/engine.json" "$G/stolen.json"', writable, env)).toBe(false)
  expect(readdirSync(data).sort()).toEqual(['context', 'engine.json', 'history', 'workspaces'])
})

onMac('the engine closes its data folder in the guard as soon as it starts, also in a temporary folder', async () => {
  // A data folder that no other test named: only the engine itself can have closed it.
  const data = join(realpathSync(temporaryFolder()), 'started')
  const echo = echoAdapter({ delayMs: 0 })
  const adapters = { echo, claude: echo, codex: echo, antigravity: echo }
  const engine = await startEngine(data, adapters, { secrets: memorySecrets(), guard: macGuard })
  onTestFinished(() => engine.close())
  const env = { D: data }
  expect(await inGuard('ln -s "$D/engine.json" "$D/planted"', [], env)).toBe(false)
  expect(await inGuard('echo x > "$D/engine.json"', [], env)).toBe(false)
  expect(await inGuard('mv "$D/data.db" "$D/../stolen.db"', [], env)).toBe(false)
  expect(await inGuard('cat "$D/engine.json"', [], env)).toBe(false)
})

withLinks(
  'deleting a task whose folder was swapped for a link removes the link, never the folder it leads to',
  async () => {
    const { client, task } = await setup()
    const { workspace } = await task('swap')
    // What an agent could do before the guard kept its folder in place: its .git file in a folder of the user, and its
    // workspace swapped for a link to that folder, so that git took that folder for the worktree and emptied it.
    const users = realpathSync(temporaryFolder())
    writeFileSync(join(users, 'thesis.md'), 'THE WORK OF A YEAR\n')
    copyFileSync(join(workspace.path, '.git'), join(users, '.git'))
    renameSync(workspace.path, `${workspace.path}-moved`)
    symlinkSync(users, workspace.path)
    await client.request('workspace.delete', { id: workspace.id })
    expect(readFileSync(join(users, 'thesis.md'), 'utf8')).toBe('THE WORK OF A YEAR\n')
    expect(lstatSync(workspace.path, { throwIfNoEntry: false })).toBeUndefined()
  },
)

withLinks('the engine runs git outside the guard never through a link in its data folder', () => {
  const base = realpathSync(temporaryFolder())
  const data = join(base, 'vecdo')
  mkdirSync(join(data, 'workspaces', 'own'), { recursive: true })
  keepData(data)
  const elsewhere = temporaryRepository()
  symlinkSync(elsewhere, join(data, 'workspaces', 'swapped'))
  expect(() => unguardedGit(join(data, 'workspaces', 'swapped'))).toThrow(/not where it should be/)
  // A worktree whose admin folder is a link, to a git folder with settings of the agent.
  symlinkSync(join(elsewhere, '.git'), join(base, 'admin'))
  writeFileSync(join(data, 'workspaces', 'own', '.git'), `gitdir: ${join(base, 'admin')}\n`)
  expect(() => unguardedGit(join(data, 'workspaces', 'own'))).toThrow(/not where it should be/)
  expect(unguardedGit(elsewhere)).toEqual([
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'core.fsmonitor=false',
    '-C',
    elsewhere,
  ])
})

withLinks('a copy is made only from a file itself and only as a new file, never through a link or from a pipe', () => {
  const folder = temporaryFolder()
  const key = victim('ENGINE-KEY\n')
  symlinkSync(key, join(folder, 'session.jsonl'))
  expect(copyOwn(join(folder, 'session.jsonl'), join(folder, 'copy.jsonl'))).toBe(false)
  expect(existsSync(join(folder, 'copy.jsonl'))).toBe(false)
  expect(spawnSync('mkfifo', [join(folder, 'index')]).status).toBe(0)
  expect(copyOwn(join(folder, 'index'), join(folder, 'copy.index'))).toBe(false)
  // Into a link in the place of the copy: the link is replaced, what it leads to stays as it was.
  writeFileSync(join(folder, 'real.jsonl'), 'A CONVERSATION\n')
  const target = victim()
  symlinkSync(target, join(folder, 'linked.jsonl'))
  expect(copyOwn(join(folder, 'real.jsonl'), join(folder, 'linked.jsonl'))).toBe(true)
  expect(readFileSync(target, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(readFileSync(join(folder, 'linked.jsonl'), 'utf8')).toBe('A CONVERSATION\n')
})

onMac('the tools of an agent that only looks keep their caches in the temporary folder', () => {
  const seen: string[][] = []
  const given: unknown[][] = []
  const guard = (command: string[], ...rest: unknown[]) => {
    seen.push(command)
    given.push(rest)
    return command
  }
  guardFor(guard, { readOnly: true, unguarded: false })(['claude', '-p'], ['/w'], ['/c'], ['/key'])
  guardFor(guard, { readOnly: false, unguarded: false })(['claude', '-p'], [])
  expect(seen[0]?.slice(0, 2)).toEqual(['/usr/bin/env', expect.stringMatching(/^PYTHONPYCACHEPREFIX=/)])
  expect(seen[0]).toContain('PYTEST_ADDOPTS=-p no:cacheprovider')
  expect(seen[0]?.slice(-2)).toEqual(['claude', '-p'])
  expect(seen[1]).toEqual(['claude', '-p'])
  // The rest reaches the guard as it was given, like the file with the key of its turn, which it may read.
  expect(given[0]).toEqual([['/w'], ['/c'], ['/key']])
})
