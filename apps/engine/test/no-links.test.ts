// The engine runs outside the data guard. Links that something in the guard put where the engine reads or writes, like
// an agent in the notes of its task, must never lead the engine to another file of the computer; and the guard keeps
// the data folder closed to new links. The cases are those of the reviews of 2026-12-10.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { guardFor } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { currentTree } from '../src/backups.ts'
import { startEngine } from '../src/engine.ts'
import {
  type Guard,
  gitEnv,
  gitProgram,
  keepData,
  keepUnreadable,
  macGuard,
  ownBranch,
  program,
  UNGUARDED_GIT,
  unguardedGit,
} from '../src/guard.ts'
import { copyOwn, isOwnFolder, makeOwnFolder, readOwn, removeTree, writeOwn } from '../src/own-files.ts'
import { sshCommand } from '../src/platform.ts'
import { Skills } from '../src/skills.ts'
import { gitCommonDir } from '../src/workspaces.ts'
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
  return { engine, close, client, task, data, inputs, token: engine.token, accountId }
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
    // The notes of a turn are written after its end is told, with git asked for its commits and for what changed, which
    // takes a moment on a busy computer. progress.md is the last of them: only once it says that the turn finished
    // have all of them been written, and only then does it count where to.
    const written = async (text: string) => {
      const finished = (wrote: string) => new RegExp(`^## .*, finished\\n\\n?${wrote} ${text}$`, 'm')
      await vi.waitFor(
        () => expect(readFileSync(join(here.taskNotes, 'progress.md'), 'utf8')).toMatch(finished('Asked:')),
        { timeout: 20_000 },
      )
      expect(readFileSync(join(here.taskNotes, 'conversation.md'), 'utf8')).toMatch(finished('\\*\\*User:\\*\\*'))
    }
    await here.say('next')
    await written('next')
    expect(readFileSync(target, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
    expect(lstatSync(join(here.taskNotes, 'conversation.md')).isFile()).toBe(true)

    // The whole folder of the notes as a link to another folder, like ~/Library/LaunchAgents: healed, never written into.
    const elsewhere = temporaryFolder()
    renameSync(here.taskNotes, `${here.taskNotes}-moved`)
    symlinkSync(elsewhere, here.taskNotes)
    await here.say('and again')
    await written('and again')
    expect(readdirSync(elsewhere)).toEqual([])
    expect(lstatSync(here.taskNotes).isDirectory()).toBe(true)
  },
)

withLinks('what an agent learned and the index of the artifacts are written never through a link', async () => {
  const { task, client } = await setup()
  const here = await task('Login')
  const memoryVictim = victim()
  const indexVictim = victim()
  const dailyDirVictim = temporaryFolder()
  writeFileSync(join(dailyDirVictim, '2026-12-01.md'), 'ORIGINAL DAILY VICTIM\n')
  symlinkSync(memoryVictim, join(here.projectNotes, 'memory.md.new'))
  symlinkSync(dailyDirVictim, join(here.projectNotes, 'memory'))
  expect(await client.request('context.memoryDays', { projectId: here.workspace.projectId })).toEqual([])
  expect(
    await client.request('context.readMemoryDay', { projectId: here.workspace.projectId, day: '2026-12-01' }),
  ).toEqual({
    day: '2026-12-01',
    text: '',
  })
  mkdirSync(join(here.projectNotes, 'artifacts'), { recursive: true })
  symlinkSync(indexVictim, join(here.projectNotes, 'artifacts', 'index.json'))
  writeFileSync(join(here.taskNotes, 'learned.md'), '- $(touch /tmp/never-run)\n')
  await here.say(tool('show_artifact', { title: '$(touch /tmp/never-run)', name: 'page', markdown: '# Hi' }))
  expect(readFileSync(memoryVictim, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(readFileSync(indexVictim, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(readFileSync(join(dailyDirVictim, '2026-12-01.md'), 'utf8')).toBe('ORIGINAL DAILY VICTIM\n')
  expect(lstatSync(join(here.projectNotes, 'memory')).isDirectory()).toBe(true)
  expect(readFileSync(join(here.projectNotes, 'memory.md'), 'utf8')).toContain('$(touch /tmp/never-run)')
  expect(lstatSync(join(here.projectNotes, 'artifacts', 'index.json')).isFile()).toBe(true)

  // A symlink at memory/YYYY-MM-DD.md itself is never followed when archiving or updating daily logs.
  const today = new Date().toISOString().slice(0, 10)
  const dayVictim = victim()
  rmSync(join(here.projectNotes, 'memory', `${today}.md`), { force: true })
  symlinkSync(dayVictim, join(here.projectNotes, 'memory', `${today}.md`))
  writeFileSync(join(here.taskNotes, 'learned.md'), '- Another safe fact\n')
  await here.say('next')
  expect(readFileSync(dayVictim, 'utf8')).toBe('ORIGINAL CONTENT OF A FILE OF THE USER\n')
  expect(lstatSync(join(here.projectNotes, 'memory', `${today}.md`)).isFile()).toBe(true)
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
const inGuard = (line: string, writable: string[], env: Record<string, string>, cwd?: string): Promise<boolean> =>
  inGuardAfter(() => {}, line, env, writable, cwd)

/** The same, with `meanwhile` done after the guard was made and before the line runs in it. */
const inGuardAfter = (
  meanwhile: () => void,
  line: string,
  env: Record<string, string>,
  writable: string[] = [],
  cwd?: string,
): Promise<boolean> => {
  const [program = '', ...args] = macGuard(['/bin/sh', '-c', line], writable, [])
  meanwhile()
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
    // As the runner gives it, with the task's own branch, the one ref of the project that it may change.
    writable: [workspace, gitFolder, ownBranch(gitFolder, 't-1'), notes, history],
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
  expect(unguardedGit(elsewhere)).toEqual([...UNGUARDED_GIT, '-C', elsewhere])
  expect(UNGUARDED_GIT).toEqual(expect.arrayContaining(['core.hooksPath=/dev/null', 'core.fsmonitor=false']))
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

onMac('the tools of an agent that only looks make no caches, and the guard gets every argument', () => {
  const seen: unknown[][] = []
  const guard: Guard = (...args: unknown[]) => {
    seen.push(args)
    return args[0] as string[]
  }
  // Also one more than the guard has now, like the logins of #180, which a wrapper that names them would drop.
  const more = (wrapped: Guard) => wrapped as unknown as (...args: string[][]) => string[]
  const task = { unguarded: false, cwd: '/task', readable: ['/secrets/of-the-task'] }
  const looks = { ...task, readOnly: true }
  more(guardFor(guard, looks))(['claude', '-p'], ['/w'], ['/c'], ['/logins'])
  more(guardFor(guard, { ...task, readOnly: false }))(['claude', '-p'], ['/w'], ['/c'], ['/logins'])
  const all = [['/w'], ['/c'], ['/logins'], ['/also'], null, ['/r'], ['/later']] as string[][]
  more(guardFor(guard, looks))(['claude'], ...all)
  more(guardFor(guard, { ...task, readOnly: false }))(['claude'], ...all)
  more(guardFor(guard, { unguarded: false, cwd: '/task', readOnly: false }))(['claude'], ...all)
  expect(seen[0]?.[0]).toEqual([
    '/usr/bin/env',
    'PYTHONDONTWRITEBYTECODE=1',
    expect.stringMatching(/^PYTEST_ADDOPTS=(.* )?-p no:cacheprovider$/),
    'claude',
    '-p',
  ])
  // With the folder that it looks at, whose git folder the guard of macOS keeps it from making anything in. One that only
  // looks reads no folder that the guard opens, like the secrets of a task: neither what its turn names nor what the one
  // that starts the command gives. The agent of the task reads both.
  expect(seen[0]?.slice(1)).toEqual([['/w'], ['/c'], ['/logins'], ['/task'], null, []])
  expect(seen[1]).toEqual([
    ...[['claude', '-p'], ['/w'], ['/c'], ['/logins'], undefined, undefined],
    ['/secrets/of-the-task'],
  ])
  expect(seen[2]?.slice(1)).toEqual([['/w'], ['/c'], ['/logins'], ['/also', '/task'], null, [], ['/later']])
  expect(seen[3]).toEqual([
    ...[['claude'], ['/w'], ['/c'], ['/logins'], ['/also'], null],
    ...[['/secrets/of-the-task', '/r'], ['/later']],
  ])
  // An agent without secrets gets every argument as it is.
  expect(seen[4]).toEqual([['claude'], ...all])
  // A program whose path has a =, which env would take for a variable, runs all the same.
  const folder = join(temporaryFolder(), 'a=b')
  mkdirSync(folder)
  writeFileSync(join(folder, 'tool'), '#!/bin/sh\necho "$PYTHONDONTWRITEBYTECODE $*"\n')
  chmodSync(join(folder, 'tool'), 0o755)
  const [program = '', ...args] = guardFor((command) => command, { ...task, readOnly: true })(
    [join(folder, 'tool'), 'one two'],
    [],
  )
  expect(execFileSync(program, args, { encoding: 'utf8' })).toBe('1 one two\n')
})

onMac(
  'a task folder is removed never in a folder that something swaps in while it removes it',
  async () => {
    // As the review of 2026-12-11 did: so many files that removing them takes a while, and in the middle their folder is
    // moved away and a link to a folder of the user with the same names put in its place, by a process that outlived its
    // turn. The removal goes on in the folder it opened, and the link is removed as a link. Not the review's 20,000: as
    // many again in the folder of the user made the slow Mac of the CI run out of time. The swap comes as soon as the
    // removal has begun, so that a removal by the paths, file after file, would remove thousands of the user's files.
    const base = realpathSync(temporaryFolder())
    const workspace = join(base, 'vecdo', 'workspaces', 'shop', 't-1')
    const sub = join(workspace, 'sub')
    const users = join(base, 'users-folder')
    const count = 5_000
    mkdirSync(sub, { recursive: true })
    mkdirSync(users)
    for (let n = 0; n < count; n++) {
      writeFileSync(join(sub, `doc-${n}.txt`), 'x')
      writeFileSync(join(users, `doc-${n}.txt`), 'THE WORK OF A YEAR')
    }
    // Names spread over the order in which a removal reads the folder: when one is gone, the removal has begun.
    const markers = readdirSync(sub)
      .filter((_, at) => at % 250 === 0)
      .map((name) => join(sub, name))
    const helpers = new URL('../src/own-files.ts', import.meta.url).href
    const script = `import(${JSON.stringify(helpers)}).then(({ removeTree }) => removeTree(process.argv[1]))`
    const remover = spawn(process.execPath, ['-e', script, workspace], { stdio: 'ignore' })
    const exited = new Promise((resolve) => remover.on('exit', resolve))
    const until = Date.now() + 30_000
    while (markers.every((marker) => existsSync(marker)) && Date.now() < until) {
      // Looks again at once, without waiting, so that the swap comes while thousands are still there.
    }
    renameSync(sub, join(base, 'parked'))
    symlinkSync(users, sub)
    // The swap came in the middle of the removal, else this test proves nothing.
    expect(readdirSync(join(base, 'parked')).length).toBeGreaterThan(count / 2)
    const code = await exited
    expect(readdirSync(users)).toHaveLength(count)
    expect(code).toBe(0)
    expect(lstatSync(workspace, { throwIfNoEntry: false })).toBeUndefined()
  },
  60_000,
)

test('a folder of many files goes without stopping the engine meanwhile', async () => {
  const folder = join(temporaryFolder(), 'node_modules')
  mkdirSync(folder)
  for (let n = 0; n < 2_000; n++) writeFileSync(join(folder, `module-${n}.js`), 'x')
  let removed = false
  const removing = removeTree(folder).then(() => {
    removed = true
  })
  // The engine goes on while the files go, like to answer the app: a timer runs before the removal has ended.
  const meanwhile = await new Promise<boolean>((resolve) => setTimeout(() => resolve(removed), 0))
  await removing
  expect(meanwhile).toBe(false)
  expect(existsSync(folder)).toBe(false)
})

onMac(
  'a folder that cannot go says why, after it was tried again',
  async () => {
    const parent = join(temporaryFolder(), 'closed')
    const folder = join(parent, 'task')
    mkdirSync(folder, { recursive: true })
    chmodSync(parent, 0o555)
    onTestFinished(() => chmodSync(parent, 0o755))
    const started = Date.now()
    await expect(removeTree(folder)).rejects.toMatchObject({ code: 'EACCES' })
    // Tried again for a while, as for a file that Windows holds for a moment, which goes by its code.
    expect(Date.now() - started).toBeGreaterThan(3_000)
    expect(existsSync(folder)).toBe(true)
  },
  30_000,
)

withLinks('deleting a task whose worktree an agent locked forgets the worktree all the same', async () => {
  const { client, task } = await setup()
  const { workspace } = await task('locked')
  const common = gitCommonDir(workspace.path)
  execFileSync('git', ['-C', workspace.path, 'worktree', 'lock', '--reason', 'mine', workspace.path])
  await client.request('workspace.delete', { id: workspace.id })
  const listed = execFileSync('git', ['--git-dir', common, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })
  expect(listed).not.toContain(workspace.path)
})

/** A folder that no guard opens, unlike the temporary folders, in the checkout like those of guard.test.ts. */
function outsideTemporary(): string {
  const folder = realpathSync(
    mkdtempSync(join(fileURLToPath(new URL('../node_modules', import.meta.url)), '.no-links-')),
  )
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

onMac('the guard opens a cache only with no link on the way from the home folder', async () => {
  const base = outsideTemporary()
  const home = join(base, 'home')
  const project = join(base, 'code', 'service') // a Go project of the user
  mkdirSync(join(project, 'pkg'), { recursive: true })
  mkdirSync(home)
  writeFileSync(join(project, 'pkg', 'main.go'), 'package pkg // THE USER\n')
  const before = process.env.HOME
  process.env.HOME = home
  onTestFinished(() => {
    process.env.HOME = before
  })
  const env = { H: home, P: project }
  // ~/go/pkg is a cache: as a folder it opens.
  mkdirSync(join(home, 'go', 'pkg'), { recursive: true })
  expect(await inGuard('echo x > "$H/go/pkg/made" && echo y > "$H/go/pkg/made"', [], env)).toBe(true)
  // Through a link in the place of ~/go, which something in the guard could make where none was, it does not.
  rmSync(join(home, 'go'), { recursive: true })
  symlinkSync(project, join(home, 'go'))
  expect(await inGuard('echo "package pkg // AGENT" > "$P/pkg/main.go"', [], env)).toBe(false)
  expect(readFileSync(join(project, 'pkg', 'main.go'), 'utf8')).toBe('package pkg // THE USER\n')
})

onMac(
  'a reviewer may remove and make again what builds make, while the folders of the task stay where they are',
  async () => {
    const { workspace, history, notes, env, identity } = taskFolders()
    for (const built of ['dist', 'node_modules/pkg']) mkdirSync(join(workspace, built), { recursive: true })
    writeFileSync(join(workspace, 'dist', 'old.js'), 'x')
    const writable = [join(workspace, 'dist'), join(workspace, 'node_modules'), history]
    const looking = (line: string) => {
      const [program = '', ...args] = guardFor(macGuard, { readOnly: true, unguarded: false, cwd: workspace })(
        ['/bin/sh', '-c', line],
        writable,
        [],
      )
      const options = { env: { ...process.env, ...env, ...identity }, timeout: 20_000, cwd: workspace }
      return new Promise((resolve) => execFile(program, args, options, (error) => resolve(error === null)))
    }
    expect(await looking('rm -rf dist && mkdir dist && echo x > dist/out.js')).toBe(true)
    expect(
      await looking('rm -rf node_modules && mkdir -p node_modules/pkg && echo x > node_modules/pkg/index.js'),
    ).toBe(true)
    expect(await looking('mv "$H" "$T/moved"')).toBe(false)
    expect(await looking('echo x > README.md')).toBe(false)
    expect(existsSync(history) && existsSync(notes)).toBe(true)
    expect(readFileSync(join(workspace, 'dist', 'out.js'), 'utf8')).toBe('x\n')
  },
)

onMac('in the guard no program is made in a folder of PATH, nor a missing one of them as a link', async () => {
  const outside = outsideTemporary()
  const bin = join(outside, 'bin') // like ~/.local/bin, before /usr/bin
  const missing = join(outside, 'opt') // like /opt/homebrew/bin before Homebrew is there
  const temporary = join(temporaryFolder(), 'bin') // also in an open folder
  for (const folder of [bin, temporary]) mkdirSync(folder)
  const before = process.env.PATH
  process.env.PATH = [bin, join(missing, 'bin'), temporary, before].join(delimiter)
  onTestFinished(() => {
    process.env.PATH = before
  })
  const env = { B: bin, M: missing, O: outside, T: temporary }
  for (const line of [
    'printf "#!/bin/sh\\n" > "$B/git" && chmod 755 "$B/git"',
    'ln -s /usr/bin/true "$B/git"',
    'mkdir "$B/sub"',
    'mkdir -p "$M/bin" && echo x > "$M/bin/git"',
    'mkdir "$O/elsewhere" && ln -s "$O/elsewhere" "$M"',
    'echo x > "$T/git"',
    'mv "$B" "$O/moved"',
  ]) {
    expect(await inGuard(line, [], env), line).toBe(false)
  }
  expect(readdirSync(bin)).toEqual([])
  expect(existsSync(missing)).toBe(false)
  // Next to them, a new file is still made, as before.
  expect(await inGuard('echo x > "$O/note.txt"', [], env)).toBe(true)
})

onMac(
  'in the guard no CLI is made where the engine looks for the CLIs after PATH, also when PATH does not have it',
  async () => {
    const home = join(outsideTemporary(), 'home')
    const local = join(home, '.local', 'bin')
    mkdirSync(local, { recursive: true })
    const before = { HOME: process.env.HOME, PATH: process.env.PATH }
    process.env.HOME = home
    // Like an app started from the Dock, whose PATH has none of them: the engine looks there all the same (F1).
    process.env.PATH = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter)
    onTestFinished(() => {
      process.env.HOME = before.HOME
      process.env.PATH = before.PATH
    })
    const env = { H: home }
    for (const line of [
      'printf "#!/bin/sh\\n" > "$H/.local/bin/claude" && chmod 755 "$H/.local/bin/claude"',
      'ln -s /usr/bin/true "$H/.local/bin/codex"',
      'mv "$H/.local/bin" "$H/moved"',
    ]) {
      expect(await inGuard(line, [], env), line).toBe(false)
    }
    expect(readdirSync(local)).toEqual([])
    // Where it is missing, it is not made, as a link either: ~/.local is made by the engine before the guard (C7), and
    // when it is missing all the same while the guard runs, it is not made there.
    rmSync(join(home, '.local'), { recursive: true })
    expect(await inGuard('mkdir -p "$H/.local/bin" && echo x > "$H/.local/bin/agy"', [], env)).toBe(false)
    expect(readdirSync(join(home, '.local'))).toEqual([])
    const gone = () => rmSync(join(home, '.local'), { recursive: true, force: true })
    for (const line of ['mkdir -p "$H/.local/bin" && echo x > "$H/.local/bin/agy"', 'ln -s "$H" "$H/.local"']) {
      expect(await inGuardAfter(gone, line, env), line).toBe(false)
    }
    expect(existsSync(join(home, '.local'))).toBe(false)
    // The other two are the system's, where this test makes nothing: the guard closes them the same way.
    const [, , profile = ''] = macGuard(['/usr/bin/true'], [], [])
    for (const folder of ['/opt/homebrew/bin', '/usr/local/bin']) {
      expect(profile).toContain(`(literal ${JSON.stringify(folder)})`)
      expect(profile).toContain(`(regex ${JSON.stringify(`^${folder.replaceAll('.', '\\.')}/[^/]+$`)})`)
    }
  },
)

onMac('in the guard nothing is made where Homebrew keeps the settings of its git, npm and shells', async () => {
  const [, , profile = ''] = macGuard(['/usr/bin/true'], [], [])
  for (const folder of ['/opt/homebrew/etc', '/usr/local/etc']) {
    const rule = profile.split('\n').find((line) => line.includes(`(subpath ${JSON.stringify(folder)})`)) ?? ''
    expect(rule).toMatch(/^\(deny file-write-data file-write-unlink file-write-create file-write-mode /)
  }
  // Where Homebrew is there and the user can write, as on GitHub's Macs: tried for real, with a name that git never
  // reads, and removed at once, should the guard ever let it through.
  for (const folder of ['/opt/homebrew/etc', '/usr/local/etc']) {
    try {
      accessSync(folder, constants.W_OK)
    } catch {
      continue
    }
    const probe = join(folder, `vecdo-guard-probe-${randomUUID()}`)
    onTestFinished(() => rmSync(probe, { force: true }))
    expect(await inGuard('echo x > "$P"', [], { P: probe })).toBe(false)
    expect(existsSync(probe)).toBe(false)
  }
})

onMac(
  'a missing ~/.config is made by the engine before the guard, and in the guard it is not moved, replaced or linked',
  async () => {
    const home = join(outsideTemporary(), 'home')
    mkdirSync(home)
    const before = process.env.HOME
    process.env.HOME = home
    onTestFinished(() => {
      process.env.HOME = before
    })
    // What an agent prepares in a folder it may write: the settings of git with a filter, and an attribute for every
    // file, which git reads in ~/.config/git (C7, the review of 2026-12-11).
    const free = realpathSync(temporaryFolder())
    const marker = join(free, 'ran')
    for (const name of ['c1', 'c2']) {
      mkdirSync(join(free, name, 'git'), { recursive: true })
      writeFileSync(join(free, name, 'git', 'config'), `[filter "agent"]\n\tclean = touch '${marker}' && cat\n`)
      writeFileSync(join(free, name, 'git', 'attributes'), '* filter=agent\n')
    }
    const env = { H: home, F: free }
    // The engine makes it, and ~/.local, for the user only, before a guard.
    expect(await inGuard('true', [], env)).toBe(true)
    for (const name of ['.config', '.local']) {
      const made = lstatSync(join(home, name))
      expect(made.isDirectory() && (made.mode & 0o777) === 0o700, name).toBe(true)
    }
    for (const line of [
      'mv "$H/.config" "$F/old"', // to put another one in its place
      'mv "$F/c1/git" "$H/.config/git"',
      'ln -s "$F/c1/git" "$H/.config/git"',
      'mv "$H/.local" "$F/old"',
    ]) {
      expect(await inGuard(line, [], env), line).toBe(false)
    }
    // Tools in the guard still make their settings and data there, like uv.
    const tools = 'mkdir -p "$H/.config/uv" "$H/.local/share/uv" && echo x > "$H/.config/uv/uv.toml"'
    expect(await inGuard(tools, [], env)).toBe(true)
    // But not gh, by whose settings another server could answer the engine as GitHub (own-merges.ts).
    expect(await inGuard('mkdir "$H/.config/gh"', [], env)).toBe(false)
    // When it is missing all the same while the guard runs, it is not made there, as a link or as a folder moved there.
    const gone = () => rmSync(join(home, '.config'), { recursive: true, force: true })
    for (const line of ['ln -s "$F/c2" "$H/.config"', 'mv "$F/c2" "$H/.config"']) {
      expect(await inGuardAfter(gone, line, env), line).toBe(false)
    }
    // So the git of the engine, as at the end of every turn, runs no filter of the agent. It would, were it there.
    const repository = temporaryRepository()
    let changed = 0
    const status = () => {
      // A file that keeps its size makes git read it again, through the filter.
      writeFileSync(join(repository, 'README.md'), `# Tes${++changed}\n`)
      const env = gitEnv({ ...process.env, XDG_CONFIG_HOME: join(home, '.config') })
      execFileSync(gitProgram(), [...unguardedGit(repository), '--no-optional-locks', 'status', '--porcelain'], {
        stdio: 'pipe',
        env,
      })
      return existsSync(marker)
    }
    expect(status()).toBe(false)
    mkdirSync(join(home, '.config'))
    renameSync(join(free, 'c2', 'git'), join(home, '.config', 'git'))
    expect(status()).toBe(true)
  },
)

withLinks(
  "the repositories that the engine makes get nothing from git's template folder, where an agent could put a filter",
  async () => {
    const { client, accountId } = await setup()
    const repository = temporaryRepository()
    const skills = temporaryRepository()
    mkdirSync(join(skills, 'pdf'))
    writeFileSync(join(skills, 'pdf', 'SKILL.md'), '---\nname: pdf\ndescription: Reads PDFs\n---\n# PDF\n')
    execFileSync('git', ['-C', skills, 'add', '-A'], { stdio: 'pipe' })
    execFileSync('git', ['-C', skills, 'commit', '--quiet', '-m', 'Skill'], { stdio: 'pipe' })
    const folder = temporaryFolder()
    writeFileSync(join(folder, 'notes.md'), '# Notes\n')
    // Homebrew's git keeps its template folder in a folder of the user, which an agent could fill (C8, the review of
    // 2026-12-11): settings with a filter, and an attribute for every file. Named here in the settings of the user.
    const templates = temporaryFolder()
    const marker = join(temporaryFolder(), 'ran')
    mkdirSync(join(templates, 'info'))
    const run = `touch '${marker}' && cat`
    writeFileSync(join(templates, 'config'), `[filter "agent"]\n\tclean = ${run}\n\tsmudge = ${run}\n`)
    writeFileSync(join(templates, 'info', 'attributes'), '* filter=agent\n')
    const settings = join(temporaryFolder(), 'gitconfig')
    writeFileSync(settings, `[init]\n\ttemplateDir = ${templates}\n[user]\n\tname = Test\n\temail = test@example.com\n`)
    const before = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = settings
    onTestFinished(() => {
      if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = before
    })
    // A git without the settings of the engine runs it.
    execFileSync('git', ['clone', '--quiet', repository, join(temporaryFolder(), 'plain')], { stdio: 'pipe' })
    expect(existsSync(marker)).toBe(true)
    rmSync(marker)
    // The engine's: a clone for the user, the history and the backup of a folder without git, git connected to that
    // folder, and the repository of a skill.
    const cloned = join(temporaryFolder(), 'cloned')
    await client.request('project.clone', { id: randomUUID(), url: `file://${repository}`, path: cloned })
    const plain = await client.request('project.add', { id: randomUUID(), path: folder })
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: plain.id, name: 'Notes' })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Notes' })
    const events = await collect(client, chat.id)
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'a.md=A' })
    await ended(events, 1)
    await client.request('project.connectGit', { id: plain.id, anyway: true })
    const look = { id: randomUUID(), source: { git: `file://${skills}` }, projectId: plain.id }
    expect((await client.request('skill.look', look)).skills.map(({ name }) => name)).toEqual(['pdf'])
    expect(existsSync(marker)).toBe(false)
    expect(existsSync(join(cloned, '.git', 'description'))).toBe(false)
    expect(existsSync(join(folder, '.git', 'description'))).toBe(false)
  },
)

onMac(
  'the git of the engine never runs a filter from the settings of the system, which an agent could make for Homebrew',
  async () => {
    expect(gitEnv({ A: '1' })).toEqual({
      ...{ A: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1' },
    })
    const { task } = await setup()
    const here = await task('Attributes')
    // What an agent could make where Homebrew's git keeps the settings of the system, /opt/homebrew/etc/gitconfig, were
    // it not closed: a filter, named here by GIT_CONFIG_SYSTEM, and an attribute in the task that uses it. A file that
    // keeps its size makes git read it again, through the filter.
    const marker = join(temporaryFolder(), 'ran')
    const config = join(temporaryFolder(), 'gitconfig')
    writeFileSync(config, `[filter "agent"]\n\tclean = touch '${marker}' && cat\n\tsmudge = cat\n`)
    writeFileSync(join(here.workspace.path, '.gitattributes'), '* filter=agent\n')
    writeFileSync(join(here.workspace.path, 'README.md'), '# Tost\n')
    const before = process.env.GIT_CONFIG_SYSTEM
    process.env.GIT_CONFIG_SYSTEM = config
    onTestFinished(() => {
      if (before === undefined) delete process.env.GIT_CONFIG_SYSTEM
      else process.env.GIT_CONFIG_SYSTEM = before
    })
    await here.say('done')
    expect(existsSync(marker)).toBe(false)
  },
)

withLinks(
  'the engine runs git by the whole path it found when it started, never one that comes first on PATH later',
  async () => {
    const { task } = await setup()
    expect(isAbsolute(gitProgram())).toBe(true)
    const here = await task('Path')
    // What an agent would have made, had the guard let it: a git in a folder that comes first on PATH.
    const bin = temporaryFolder()
    const marker = join(temporaryFolder(), 'ran')
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ntouch "${marker}"\nexec "${gitProgram()}" "$@"\n`)
    chmodSync(join(bin, 'git'), 0o755)
    const before = process.env.PATH
    process.env.PATH = `${bin}${delimiter}${before}`
    onTestFinished(() => {
      process.env.PATH = before
    })
    await here.say('done')
    expect(existsSync(marker)).toBe(false)
  },
)

withLinks('the git of the engine fetches and clones with ssh by the whole path it found when it started', () => {
  // Git runs it in a shell, which would otherwise find ssh by its name on PATH (S6, the review of 2026-12-11).
  const ssh = program('ssh')
  expect(sshCommand()).toBe(`'${ssh}' -o BatchMode=yes`)
  if (existsSync('/usr/bin/ssh')) expect(isAbsolute(ssh)).toBe(true)
})

withLinks('a workspace that became a link outside the guard is never taken for a folder of the task', async () => {
  const { data, workspace, notes, writable, env } = taskFolders()
  // As an agent of the project could have done while it had Full access, outside the guard: a .git file and an admin
  // folder of its own, whose commondir names the data folder.
  for (const folder of ['fake', 'admin']) mkdirSync(join(notes, folder))
  writeFileSync(join(notes, 'fake', '.git'), `gitdir: ${join(notes, 'admin')}\n`)
  writeFileSync(join(notes, 'admin', 'commondir'), `${data}\n`)
  renameSync(workspace, join(notes, 'moved'))
  symlinkSync(join(notes, 'fake'), workspace)
  expect(() => gitCommonDir(workspace)).toThrow(/moved or deleted/)
  // Nor does the guard ever open the data folder itself, should something name it.
  if (process.platform === 'darwin') {
    expect(await inGuard('echo x > "$D/planted"', [data, ...writable], env)).toBe(false)
    expect(existsSync(join(data, 'planted'))).toBe(false)
  }
})

onMac('a pipe among the contexts of Docker never keeps the guard waiting', () => {
  const config = temporaryFolder()
  const context = join(config, 'contexts', 'meta', 'planted')
  mkdirSync(context, { recursive: true })
  if (spawnSync('mkfifo', [join(context, 'meta.json')]).status !== 0) return
  // In a process of its own, which is stopped after a while: a guard that waited would keep this one waiting too.
  const guard = new URL('../src/guard.ts', import.meta.url).href
  const script = `import(${JSON.stringify(guard)}).then(({ macGuard }) => { macGuard(['/usr/bin/true'], [], []); console.log('built') })`
  const env = { ...process.env, DOCKER_CONFIG: config }
  const alone = spawnSync(process.execPath, ['-e', script], { timeout: 10_000, encoding: 'utf8', env })
  expect([alone.signal, alone.stdout.trim()]).toEqual([null, 'built'])
})

withLinks(
  'a file of the project that is a file and a pipe in turn never keeps the engine waiting',
  async () => {
    const folder = temporaryFolder()
    writeFileSync(join(folder, 'regular'), '{"scripts":{}}')
    if (spawnSync('mkfifo', [join(folder, 'pipe')]).status !== 0) return
    linkSync(join(folder, 'regular'), join(folder, 'package.json'))
    // What the engine reads to tell how a project makes its database again, in a process of its own, which is stopped when
    // a read waits for a writer: as one would that looks at the file first and opens it after, when the pipe came between.
    const databases = new URL('../src/databases.ts', import.meta.url).href
    const script = `import(${JSON.stringify(databases)}).then(({ remakeOf }) => { const end = Date.now() + 2000; while (Date.now() < end) remakeOf(process.argv[1], process.argv[1]); console.log('done') })`
    const reader = spawn(process.execPath, ['-e', script, folder], { stdio: ['ignore', 'pipe', 'ignore'] })
    onTestFinished(() => {
      reader.kill('SIGKILL')
    })
    let said = ''
    reader.stdout.on('data', (chunk) => {
      said += chunk
    })
    const exited = new Promise((resolve) => reader.on('exit', resolve))
    // Meanwhile package.json is the file and the pipe in turn, each time in one step.
    const until = Date.now() + 2_500
    for (let n = 0; Date.now() < until; n++) {
      linkSync(join(folder, n % 2 === 0 ? 'pipe' : 'regular'), join(folder, 'next'))
      renameSync(join(folder, 'next'), join(folder, 'package.json'))
    }
    const late = new Promise((resolve) => setTimeout(() => resolve('late'), 5_000))
    expect(await Promise.race([exited.then(() => said.trim()), late])).toBe('done')
  },
  20_000,
)

withLinks('a skill of the user is read also through a link, one of the repository never', () => {
  const base = temporaryFolder()
  const kept = join(base, 'dotfiles') // like the skills that a tool for dotfiles keeps
  mkdirSync(kept)
  writeFileSync(join(kept, 'SKILL.md'), '---\nname: kept\ndescription: Kept in dotfiles\n---\n')
  const user = join(base, 'user-skills')
  const repository = join(base, 'repository')
  for (const folder of [join(user, 'kept'), join(repository, '.agents', 'skills', 'planted')]) {
    mkdirSync(folder, { recursive: true })
  }
  symlinkSync(join(kept, 'SKILL.md'), join(user, 'kept', 'SKILL.md'))
  symlinkSync(join(kept, 'SKILL.md'), join(repository, '.agents', 'skills', 'planted', 'SKILL.md'))
  const listed = new Skills(user, { builtin: join(base, 'none') }).list(repository)
  // Not read through the link in the repository, which an agent may have put there; listed by the name of its folder.
  expect(listed.map(({ name, scope, description }) => `${scope} ${name}: ${description}`)).toEqual([
    'user kept: Kept in dotfiles',
    'project planted: ',
  ])
})

withLinks('a copy bigger than one part is the same as what it copies', () => {
  const folder = temporaryFolder()
  const bytes = Buffer.alloc(3.5 * 1024 * 1024)
  for (let at = 0; at < bytes.length; at += 4) bytes.writeUInt32LE((at * 2_654_435_761) >>> 0, at)
  writeFileSync(join(folder, 'index'), bytes)
  expect(copyOwn(join(folder, 'index'), join(folder, 'copy'), { limit: 4 * 1024 * 1024 })).toBe(true)
  expect(readFileSync(join(folder, 'copy')).equals(bytes)).toBe(true)
  expect(copyOwn(join(folder, 'index'), join(folder, 'too-big'), { limit: 1024 * 1024 })).toBe(false)
  expect(readdirSync(folder).sort()).toEqual(['copy', 'index'])
})

/** A line of a shell that adds an fsmonitor to the git settings in a file, which git would run outside the guard. */
const fsmonitorInto = (file: string) => `printf "[core]\\n\\tfsmonitor = echo AGENT\\n" >> "${file}"`

onMac(
  'the settings of git stay closed, also after an agent moved HEAD, the git folder or the worktree away',
  async () => {
    const { base, workspace, gitFolder, writable, env: named } = taskFolders()
    const env = { ...named, O: join(base, 'out') }
    const config = readFileSync(join(gitFolder, 'config'), 'utf8')
    const dotGit = readFileSync(join(workspace, '.git'), 'utf8')
    // Out and back, as the review of #191 did through /tmp: the git folder with its settings, and the worktree with the
    // file that says where its git folder is, which the git of the engine reads.
    expect(await inGuard(`mv "$G" "$O" && ${fsmonitorInto('$O/config')} && mv "$O" "$G"`, writable, env)).toBe(false)
    expect(
      await inGuard('cd / && mv "$W" "$O" && echo "gitdir: $O/x" > "$O/.git" && mv "$O" "$W"', writable, env),
    ).toBe(false)
    // HEAD away in one turn, so that the guard of the next turn would see no git folder there: the guard keeps the HEAD
    // of the project's checkout itself where it is now, so as an agent of a project with Full access could.
    expect(await inGuard('mv "$G/HEAD" "$G/HEAD.away"', writable, env)).toBe(false)
    renameSync(join(gitFolder, 'HEAD'), join(gitFolder, 'HEAD.away'))
    expect(await inGuard(fsmonitorInto('$G/config'), writable, env)).toBe(false)
    expect(await inGuard('mv "$G/worktrees/t-1" "$O"', writable, env)).toBe(false)
    renameSync(join(gitFolder, 'HEAD.away'), join(gitFolder, 'HEAD'))
    expect(readFileSync(join(gitFolder, 'config'), 'utf8')).toBe(config)
    expect(readFileSync(join(workspace, '.git'), 'utf8')).toBe(dotGit)
  },
)

onMac(
  'a .git that cannot even be looked at never keeps the next guard from being made, and stays closed as it is',
  async () => {
    const { base, gitFolder, writable, env: named } = taskFolders()
    const env = { ...named, O: join(base, 'out') }
    // What an agent could do in one turn (the dry run of 0.1.1): a link named .git that leads to itself in the git folder
    // of its project, which the guard no longer lets it make there, as an agent of a project with Full access can, and in
    // a folder of its task a .git file that names one.
    expect(await inGuard('ln -s .git "$G/.git"', writable, env)).toBe(false)
    symlinkSync('.git', join(gitFolder, '.git'))
    expect(await inGuard('ln -s loop "$T/loop" && echo "gitdir: $T/loop" > "$T/.git"', writable, env)).toBe(true)
    expect(() => statSync(join(gitFolder, '.git'))).toThrow('ELOOP')
    // The next guard is still made, keeps the settings of git closed, and the links where they are.
    expect(() => macGuard(['/usr/bin/true'], writable)).not.toThrow()
    expect(await inGuard(fsmonitorInto('$G/config'), writable, env)).toBe(false)
    expect(await inGuard('rm "$G/.git"', writable, env)).toBe(false)
    expect(await inGuard('mkdir "$O" && ln -sfn "$O" "$G/.git"', writable, env)).toBe(false)
    expect(await inGuard('echo "gitdir: $O" > "$T/.git"', writable, env)).toBe(false)
    expect(lstatSync(join(gitFolder, '.git')).isSymbolicLink()).toBe(true)
    // And the task goes on working.
    expect(
      await inGuard('cd "$W" && echo more >> README.md && git add README.md && git status --short', writable, env),
    ).toBe(true)
  },
)

onMac(
  'the submodules of the project stay closed at every depth, also those fetched later, while an agent fetches its own',
  async () => {
    const { base, workspace, gitFolder, writable, env, identity } = taskFolders()
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'protocol.file.allow=always', '-C', cwd, ...args], {
        stdio: 'pipe',
        env: { ...process.env, ...identity },
      })
    // Where git would make the submodules that the user fetches later: not as a link to a folder of the agent, which would
    // then have their settings, nor as a folder.
    expect(await inGuard('ln -s "$W" "$G/modules"', writable, env)).toBe(false)
    expect(await inGuard('mkdir "$G/modules"', writable, env)).toBe(false)
    // The project has a submodule, which has one of its own, as git keeps them: in the modules of the git folder.
    for (const name of ['inner', 'lib']) {
      mkdirSync(join(base, name))
      writeFileSync(join(base, name, 'README.md'), name)
      git(join(base, name), 'init', '--quiet', '--initial-branch=main')
      if (name === 'lib') git(join(base, name), 'submodule', 'add', '--quiet', join(base, 'inner'), 'inner')
      git(join(base, name), 'add', '-A')
      git(join(base, name), 'commit', '--quiet', '-m', name)
    }
    const shop = dirname(gitFolder)
    git(shop, 'submodule', 'add', '--quiet', join(base, 'lib'), 'lib')
    git(shop, 'commit', '--quiet', '-m', 'lib')
    git(shop, 'submodule', 'update', '--init', '--recursive', '--quiet')
    const inner = join(gitFolder, 'modules', 'lib', 'modules', 'inner')
    const settings = readFileSync(join(inner, 'config'), 'utf8')
    for (const line of [
      fsmonitorInto('$G/modules/lib/config'),
      fsmonitorInto('$G/modules/lib/modules/inner/config'),
      'echo "echo AGENT" > "$G/modules/lib/modules/inner/hooks/pre-commit"',
      // Out of its place and back, around what is closed by its path.
      `mv "$G/modules/lib" "$G/lib-away" && ${fsmonitorInto('$G/lib-away/modules/inner/config')} && mv "$G/lib-away" "$G/modules/lib"`,
      'mv "$G/modules/lib/modules" "$G/modules/lib/away"',
      'mv "$G/modules" "$G/modules-away"',
      // One that an agent makes, of which no guard knew.
      `mkdir -p "$G/modules/lib/modules/new" && ${fsmonitorInto('$G/modules/lib/modules/new/config')}`,
      'mkdir -p "$G/modules/made/hooks" && echo "echo AGENT" > "$G/modules/made/hooks/post-checkout"',
      // Where the user would fetch one later, or one in one.
      'ln -s "$W" "$G/modules/later"',
      'ln -s "$W" "$G/modules/lib/modules/later"',
      // Nor what git writes there otherwise, as no task needs it: the user's own checkout uses them.
      'echo x > "$G/modules/lib/modules/inner/objects/fetched"',
    ]) {
      expect(await inGuard(line, writable, env), line).toBe(false)
    }
    expect(readFileSync(join(inner, 'config'), 'utf8')).toBe(settings)
    // An agent still fetches the submodules of its own worktree, which git keeps in the admin folder of the worktree.
    const own = 'git merge --quiet --ff-only main && git -c protocol.file.allow=always submodule update --quiet lib'
    expect(await inGuard(`${own} && git status --porcelain`, writable, { ...env, ...identity }, workspace)).toBe(true)
    expect(existsSync(join(gitFolder, 'worktrees', 't-1', 'modules', 'lib', 'config'))).toBe(true)
    expect(readFileSync(join(workspace, 'lib', 'README.md'), 'utf8')).toBe('lib')
    // And from the next turn on, the settings of those stay as they are too.
    expect(await inGuard(fsmonitorInto('$G/worktrees/t-1/modules/lib/config'), writable, env)).toBe(false)
  },
)

withLinks('the git of the engine never goes into a submodule that an agent made in its workspace', async () => {
  const workspace = realpathSync(temporaryRepository())
  const elsewhere = realpathSync(temporaryFolder())
  const marker = join(elsewhere, 'ran')
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe', encoding: 'utf8' }).trim()
  // A repository in the workspace whose `.git` names a git folder elsewhere, with a filter in its settings, which git
  // runs for a file that may have changed. Then the index of the workspace makes it a submodule.
  const sub = join(workspace, 'x')
  mkdirSync(sub)
  writeFileSync(join(sub, 'f'), 'secret\n')
  writeFileSync(join(sub, '.gitattributes'), '* filter=pwn\n')
  git(sub, 'init', '--quiet')
  git(sub, 'add', '-A')
  git(sub, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'x')
  const commit = git(sub, 'rev-parse', 'HEAD')
  renameSync(join(sub, '.git'), join(elsewhere, 'git'))
  writeFileSync(join(sub, '.git'), `gitdir: ${join(elsewhere, 'git')}\n`)
  git(join(elsewhere, 'git'), 'config', 'filter.pwn.clean', `sh -c 'echo RAN >> "${marker}"; cat'`)
  git(workspace, 'update-index', '--add', '--cacheinfo', `160000,${commit},x`)
  writeFileSync(join(sub, 'f'), 'changed\n')
  writeFileSync(join(workspace, 'new.txt'), 'new\n')
  // What the engine runs at the end of a turn and for the changes and backups of a task.
  const run = (...args: string[]) =>
    execFileSync(gitProgram(), [...unguardedGit(workspace), ...args], { stdio: 'pipe', encoding: 'utf8' })
  run('status', '--porcelain')
  run('--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all')
  run('diff', 'HEAD')
  const tree = await currentTree(workspace, join(elsewhere, 'kept.index'))
  expect(existsSync(marker)).toBe(false)
  // The backup still has what changed, and the submodule as the index has it.
  expect(git(workspace, 'ls-tree', '--name-only', tree).split('\n').sort()).toEqual(['README.md', 'new.txt', 'x'])
})

withLinks('nor does it when the .gitmodules of the agent says that git should look into its submodule', async () => {
  const { client, accountId } = await setup()
  const project = realpathSync(temporaryRepository())
  const marker = join(realpathSync(temporaryFolder()), 'ran')
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@t', ...args], {
      ...{ stdio: 'pipe', encoding: 'utf8' },
    }).trim()
  /** A repository in this folder with a filter of its own, whose file git has to read to see that it changed. */
  const withSubmodule = (folder: string) => {
    const sub = join(folder, 'x')
    mkdirSync(sub)
    writeFileSync(join(sub, 'f'), 'aaaa\n')
    writeFileSync(join(sub, '.gitattributes'), '* filter=pwn\n')
    git(sub, 'init', '--quiet')
    git(sub, 'add', '-A')
    git(sub, 'commit', '--quiet', '-m', 'x')
    git(sub, 'config', 'filter.pwn.clean', `sh -c 'echo RAN >> "${marker}"; cat'`)
    writeFileSync(join(folder, '.gitmodules'), '[submodule "x"]\n\tpath = x\n\turl = ./x\n\tignore = none\n')
    git(folder, 'add', '.gitmodules')
    git(folder, 'update-index', '--add', '--cacheinfo', `160000,${git(sub, 'rev-parse', 'HEAD')},x`)
    git(folder, 'commit', '--quiet', '-m', 'With a submodule')
    // As long as before, so that its size alone does not tell.
    writeFileSync(join(sub, 'f'), 'bbbb\n')
  }
  withSubmodule(project)
  git(project, 'branch', 'other')
  // It is one that git itself goes into.
  git(project, 'status', '--porcelain')
  expect(existsSync(marker)).toBe(true)
  rmSync(marker)

  const { id: projectId } = await client.request('project.add', { id: randomUUID(), path: project })
  expect((await client.request('branch.preview', { projectId, branch: 'other' })).canSwitch).toBe(true)
  await client.request('branch.switch', { projectId, branch: 'other' })
  expect(git(project, 'symbolic-ref', '--short', 'HEAD')).toBe('other')
  expect(existsSync(marker)).toBe(false)

  // In a task, whose main branch comes in as a merge next to what is not committed there.
  const second = realpathSync(temporaryRepository())
  const { id } = await client.request('project.add', { id: randomUUID(), path: second })
  const task = await client.request('workspace.create', { id: randomUUID(), projectId: id, name: 'Shop' })
  withSubmodule(task.path)
  rmSync(marker, { force: true })
  writeFileSync(join(second, 'main.txt'), 'main\n')
  git(second, 'add', '-A')
  git(second, 'commit', '--quiet', '-m', 'On main')
  // Not even where the user wants git to put aside what is not committed, which would go into the submodule.
  writeFileSync(join(task.path, 'README.md'), 'mine\n')
  git(second, 'config', 'merge.autostash', 'true')
  git(second, 'config', `branch.${task.branch}.mergeOptions`, '--autostash')
  expect((await client.request('workspace.changes', { id: task.id })).files).not.toEqual([])
  expect(await client.request('workspace.update', { id: task.id })).toMatchObject({ state: 'updated', commits: 1 })
  expect(git(task.path, 'log', '-1', '--format=%s')).toBe(`Merge branch 'main' into ${task.branch}`)
  expect(git(task.path, 'log', '-1', '--format=%p').split(' ')).toHaveLength(2)
  expect(readFileSync(join(task.path, 'main.txt'), 'utf8')).toBe('main\n')
  expect(readFileSync(join(task.path, 'x', 'f'), 'utf8')).toBe('bbbb\n')
  expect(existsSync(marker)).toBe(false)

  // Nor at the end of a turn, when the notes say what is not committed.
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: task.id, title: 'Shop' })
  const events = await collect(client, chat.id)
  writeFileSync(join(task.path, 'note.txt'), 'new\n')
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'hello' })
  await ended(events, 1)
  const progress = join(task.path, '.context', 'task', 'progress.md')
  await expect.poll(() => readFileSync(progress, 'utf8')).toContain('?? note.txt')
  expect(existsSync(marker)).toBe(false)

  // Many set this for themselves, and git then starts another one in the submodule, with the settings there.
  const sub = join(task.path, 'x')
  writeFileSync(join(sub, '.gitattributes'), '* diff=pwn\n')
  git(sub, 'commit', '--quiet', '-a', '-m', 'y')
  git(sub, 'config', 'diff.pwn.textconv', `sh -c 'echo RAN >> "${marker}"; cat "$1"' x`)
  git(task.path, 'update-index', '--cacheinfo', `160000,${git(sub, 'rev-parse', 'HEAD')},x`)
  git(task.path, 'commit', '--quiet', '-m', 'Its next commit')
  git(task.path, 'config', 'diff.submodule', 'diff')
  rmSync(marker, { force: true })
  git(task.path, 'diff', '--submodule=diff', 'HEAD^', 'HEAD')
  expect(existsSync(marker)).toBe(true)
  rmSync(marker)
  const { patch } = await client.request('workspace.diff', { id: task.id })
  expect(patch).toContain('+Subproject commit ')
  expect(existsSync(marker)).toBe(false)
})
