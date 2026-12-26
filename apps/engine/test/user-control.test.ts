import { execFile, spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Account } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { keepOut, macGuard, windowsGuard } from '../src/guard.ts'
import { realPath } from '../src/platform.ts'
import { memorySecrets, temporaryFolder } from './helpers.ts'

// What the user's own CLIs and apps take orders through stays out of reach of every turn (#207b).

const darwin = process.platform === 'darwin'
/** A folder that is in no open folder of the guard, unlike the folder of temporary files. */
const outsideTemporary = fileURLToPath(new URL('../node_modules', import.meta.url))

/** A server on a unix socket that says hello, until the test ends. */
async function listening(path: string): Promise<void> {
  mkdirSync(dirname(path), { recursive: true })
  const server = createServer((socket) => socket.end('hello'))
  await new Promise<void>((resolve) => server.listen(path, resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
}

/** Whether `script` of node ends well, in the guard with the folders `writable` of a task or without it. */
function runs(script: string, guarded: boolean, writable: string[] = []): Promise<boolean> {
  const command = [process.execPath, '-e', script]
  const [file = '', ...args] = guarded ? macGuard(command, writable) : command
  return new Promise((resolve) => execFile(file, args, { timeout: 20_000 }, (error) => resolve(error === null)))
}

const reaches = (path: string, guarded: boolean, writable: string[] = []) =>
  runs(
    `const s = require('node:net').connect(${JSON.stringify(path)}); s.on('data', () => process.exit(0)); s.on('error', () => process.exit(3))`,
    guarded,
    writable,
  )

/** Whether a program makes a socket there, in the guard; `path` is a line of JavaScript, like one with process.env. */
const bindsAt = (path: string, writable: string[] = []) =>
  runs(
    `const s = require('node:net').createServer(); s.on('error', () => process.exit(3)); s.listen(${path}, () => { s.close(); process.exit(0) })`,
    true,
    writable,
  )

const binds = (path: string, writable: string[] = []) => bindsAt(JSON.stringify(path), writable)

/** Whether a line of sh ends well in the guard, with `args` as $1 and on. */
function sh(line: string, ...args: string[]): boolean {
  const [file = '', ...rest] = macGuard(['/bin/sh', '-c', line, 'sh', ...args], [])
  return spawnSync(file, rest, { timeout: 20_000 }).status === 0
}

test.runIf(darwin)(
  'nothing in the guard reaches, makes, reads or changes the places of keepOut, at every place of the list',
  async () => {
    // Sockets are short: macOS allows at most 104 bytes for their paths. Named through /tmp, which is a link, as the
    // places of the CLIs are.
    const short = mkdtempSync('/tmp/vo-')
    onTestFinished(() => rmSync(short, { recursive: true, force: true }))
    const first = join(short, 'first.sock')
    const second = join(short, 'second')
    const star = join(short, 'cc-socks*')
    const later = join(short, 'later')
    const last = join(short, 'last')
    keepOut(first, second, star, later, last)
    // And those of Conductor, which the guard knows itself: in /tmp, and in the temporary folder of the user in
    // /var/folders, the last place of the list, as a pattern.
    const user = spawnSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).stdout.trim()
    const runner = join('/tmp', `conductor-runner-vo${process.pid}`)
    const control = join(user, `conductor-cp-vo${process.pid}`)
    onTestFinished(() => {
      for (const folder of [runner, control]) rmSync(folder, { recursive: true, force: true })
    })
    const closed = [
      first,
      join(second, 'a.sock'),
      join(short, 'cc-socks-501', '1.sock'),
      join(last, 'b.sock'),
      join(runner, 'r.sock'),
      join(control, 's.sock'),
    ]
    const elsewhere = join(short, 'other.sock')
    for (const path of [...closed, elsewhere]) await listening(path)

    for (const path of closed) {
      expect(await reaches(path, false)).toBe(true)
      expect(await reaches(path, true)).toBe(false)
    }
    // A socket in a place of its own, also in their places and before they are there.
    for (const path of [
      join(second, 'new.sock'),
      join(short, 'cc-socks-x.sock'),
      later,
      join(last, 'new.sock'),
      join(runner, 'new.sock'),
      join(control, 'new.sock'),
    ]) {
      expect(await binds(path)).toBe(false)
    }
    expect(existsSync(later)).toBe(false)
    // What holds the keys for them, like the lock files of the servers of the editors.
    writeFileSync(join(second, 'key.lock'), 'secret')
    writeFileSync(join(last, 'key.lock'), 'secret')
    expect(sh('cat "$1"', join(second, 'key.lock'))).toBe(false)
    expect(sh('cat "$1"', join(last, 'key.lock'))).toBe(false)
    expect(sh('ls "$1"', second)).toBe(false)
    expect(sh('ls "$1"', control)).toBe(false)
    // Nor are they changed, made or replaced.
    expect(sh('echo x > "$1"', join(second, 'key.lock'))).toBe(false)
    expect(sh('echo x > "$1"', join(last, 'new'))).toBe(false)
    expect(sh('mkdir "$1"', later)).toBe(false)
    expect(sh('mkdir "$1"', join(short, 'cc-socks-502'))).toBe(false)
    expect(sh('rm "$1"', join(control, 's.sock'))).toBe(false)
    expect(readFileSync(join(second, 'key.lock'), 'utf8')).toBe('secret')
    // Also when they are in a folder of the task.
    expect(await reaches(first, true, [short])).toBe(false)
    expect(await binds(join(second, 'new.sock'), [short])).toBe(false)
    // Only those: the files of the rest of the temporary folders stay open, and the sockets of the task's own folders,
    // like a dev server of the task. Those of other apps there are out of reach anyway (L7).
    expect(await reaches(elsewhere, true)).toBe(false)
    expect(await reaches(elsewhere, true, [short])).toBe(true)
    expect(await binds(join(short, 'free.sock'), [short])).toBe(true)
    expect(sh('echo x > "$1" && cat "$1"', join(short, 'free.txt'))).toBe(true)
  },
)

test.runIf(darwin)('the temporary folder of the guard stays open, also when a place of keepOut holds it', async () => {
  // Like /tmp/claude-<uid> of Claude Code, when the engine was started from one of its sessions.
  keepOut(tmpdir(), dirname(tmpdir()))
  const folder = temporaryFolder()
  expect(sh('echo x > "$1" && cat "$1"', join(folder, 'note.txt'))).toBe(true)
  // And the temporary folder of its own that the guard gives a task, in it, for its sockets (L7).
  const task = mkdtempSync('/tmp/vo-')
  onTestFinished(() => rmSync(task, { recursive: true, force: true }))
  expect(await bindsAt(`require('node:path').join(process.env.TMPDIR, 's.sock')`, [task])).toBe(true)
})

test.runIf(darwin)(
  "nothing in the guard makes the instructions and servers of the user's agents in the home folder",
  () => {
    const home = realpathSync(mkdtempSync(join(outsideTemporary, '.guard-o1-')))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    const { HOME } = process.env
    process.env.HOME = home
    onTestFinished(() => {
      process.env.HOME = HOME
    })
    writeFileSync(join(home, 'CLAUDE.md'), 'mine')
    for (const name of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.override.md', 'GEMINI.md', '.mcp.json']) {
      expect(sh('echo planted > "$1"', join(home, name))).toBe(false)
    }
    expect(readFileSync(join(home, 'CLAUDE.md'), 'utf8')).toBe('mine')
    // New files elsewhere, as before, but not directly in the home folder (guard-unmade.test.ts).
    mkdirSync(join(home, 'Documents'))
    expect(sh('echo x > "$1"', join(home, 'Documents', 'notes.txt'))).toBe(true)
    expect(sh('echo x > "$1"', join(home, 'notes.txt'))).toBe(false)
  },
)

test('the guard of Windows keeps the places of keepOut unreadable, also those that are not there yet', () => {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'daemon'))
  mkdirSync(join(folder, 'cc-socks-1'))
  keepOut(join(folder, 'daemon'), join(folder, 'ide'), join(folder, 'cc-socks*'))
  // The policy that vecdo-windows.exe would get, which needs no Windows to be written.
  const [, , , file = ''] = windowsGuard('vecdo-windows.exe', join(folder, 'policies'))(['program'], [folder])
  const { unreadable } = JSON.parse(readFileSync(file, 'utf8'))
  expect(unreadable).toContain(realPath(join(folder, 'daemon')))
  expect(unreadable).toContain(join(realPath(folder), 'ide'))
  expect(unreadable).toContain(realPath(join(folder, 'cc-socks-1')))
})

test("the adapters name the places through which the user's own CLIs take orders", () => {
  vi.stubEnv('CLAUDE_CODE_TMPDIR', '/elsewhere/tmp')
  vi.stubEnv('XDG_RUNTIME_DIR', 'relative')
  onTestFinished(() => void vi.unstubAllEnvs())
  const folder = temporaryFolder()
  const tmpDir = join(folder, 'claude-tmp')
  const claude = new ClaudeAdapter({
    ...{ guard: (command) => command, historyDir: folder, linkDir: folder, checkDir: folder, tmpDir },
  })
  const places = claude.userControl()
  const home = join(homedir(), '.claude')
  for (const name of ['ide', 'daemon', 'bridge-spawn', 'seed-admin', 'remote']) {
    expect(places).toContain(join(home, name))
  }
  for (const root of ['/tmp', tmpdir(), '/elsewhere/tmp']) {
    for (const name of ['cc-socks*', 'cc-daemon-*', 'claude-host-*', 'claude-mcp-browser-bridge-*', 'srt-obs-*']) {
      expect(places).toContain(join(root, name))
    }
  }
  if (process.getuid) expect(places).toContain(join('/tmp', `claude-${process.getuid()}`))
  if (darwin) expect(places).toContain('/var/folders/*/*/T/cc-socks*')
  // Not its history of files, nor the folder of the login itself, nor a folder that is no path.
  expect(places).not.toContain(join(home, 'file-history'))
  expect(places).not.toContain(home)
  expect(places.some((place) => place.startsWith('relative'))).toBe(false)
  // Its temporary folders of turns: each turn opens only its own.
  expect(claude.privateFolders()).toEqual([tmpDir])

  const codex = new CodexAdapter({ guard: (command) => command }).userControl()
  expect(codex).toEqual(
    expect.arrayContaining([
      join(homedir(), '.codex', 'app-server-control'),
      join(homedir(), '.codex', 'app-server-daemon'),
      join(homedir(), '.codex', 'ipc'),
      join('/tmp', 'codex-daemon-*'),
      join('/tmp', 'codex-browser-use*'),
      join('/tmp', 'codex-app-tools-*'),
    ]),
  )

  const gemini = join(folder, 'gemini')
  const antigravity = new AntigravityAdapter({
    guard: (command) => command,
    rootDir: join(folder, 'agy'),
    home: gemini,
  })
  expect(antigravity.userControl()).toEqual([join(gemini, 'antigravity', 'daemon')])
  for (const name of ['bin', 'antigravity-cli', 'antigravity', 'antigravity-ide']) {
    expect(antigravity.userSettings()).toContain(join(gemini, name))
  }
})

test('the engine keeps them out from the start, and tidies before any turn', async () => {
  const folder = temporaryFolder()
  const control = join(folder, 'control')
  mkdirSync(control)
  const tidy = vi.fn(async () => {})
  const engine = await startEngine(
    join(folder, 'data'),
    {
      ...{ claude: { ...echoAdapter(), userControl: () => [control], tidy }, codex: echoAdapter() },
      ...{ antigravity: echoAdapter(), echo: echoAdapter() },
    },
    { guard: (command) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  expect(tidy).toHaveBeenCalledTimes(1)
  const [, , , file = ''] = windowsGuard('vecdo-windows.exe', join(folder, 'policies'))(['program'], [folder])
  expect(JSON.parse(readFileSync(file, 'utf8')).unreadable).toContain(realPath(control))
})

const DAY = 24 * 60 * 60_000

/** Sets the times of `path` to `ago` before now, of a link itself. After what is made in it, which changes them. */
function age(path: string, ago: number): void {
  const when = new Date(Date.now() - ago)
  lutimesSync(path, when, when)
}

test('tidy removes only the temporary folders of tasks in which nothing changed for a week, never through a link', async () => {
  const folder = temporaryFolder()
  const tmpDir = join(folder, 'claude-tmp')
  const claude = new ClaudeAdapter({
    ...{ guard: (command) => command, historyDir: folder, linkDir: folder, checkDir: folder, tmpDir },
  })
  await claude.tidy() // none yet
  // A file of the user that a link in an old folder leads to, and which changed just now.
  const kept = join(folder, 'kept')
  mkdirSync(kept)
  writeFileSync(join(kept, 'file'), 'mine')
  const make = (name: string, files: Record<string, number>, link?: string) => {
    const task = join(tmpDir, name)
    mkdirSync(join(task, 'tasks'), { recursive: true })
    for (const [file, ago] of Object.entries(files)) {
      writeFileSync(join(task, 'tasks', file), 'output')
      age(join(task, 'tasks', file), ago)
    }
    if (link) {
      symlinkSync(link, join(task, 'tasks', 'link'))
      age(join(task, 'tasks', 'link'), 8 * DAY)
    }
    age(join(task, 'tasks'), 8 * DAY)
    age(task, 8 * DAY)
    return task
  }
  const old = make('old', { 'a.output': 9 * DAY, 'b.output': 8 * DAY })
  const linked = make('linked', { 'a.output': 9 * DAY }, kept)
  const mixed = make('mixed', { 'a.output': 9 * DAY, 'b.output': DAY })
  const recent = make('recent', {})
  age(recent, 0)
  await claude.tidy()
  expect([old, linked, mixed, recent].map((path) => existsSync(path))).toEqual([false, false, true, true])
  expect(readFileSync(join(kept, 'file'), 'utf8')).toBe('mine')
})

test('tidy forgets the rules that an engine which was ended in the middle of a run left', async () => {
  const folder = temporaryFolder()
  const linkDir = join(folder, 'links')
  const claude = new ClaudeAdapter({
    ...{
      guard: (command) => command,
      historyDir: folder,
      linkDir,
      checkDir: folder,
      tmpDir: join(folder, 'claude-tmp'),
    },
  })
  await claude.tidy() // none yet
  const kept = join(folder, 'kept')
  mkdirSync(kept)
  writeFileSync(join(kept, 'file'), 'mine')
  mkdirSync(join(linkDir, 'told'), { recursive: true })
  mkdirSync(join(linkDir, 'skills-of-a-task'))
  writeFileSync(join(linkDir, 'told', 'left.md'), 'The rules of the user.')
  await claude.tidy()
  expect(readdirSync(linkDir)).toEqual(['skills-of-a-task'])
  // Nor through a link in its place.
  symlinkSync(kept, join(linkDir, 'told'))
  await claude.tidy()
  expect(readFileSync(join(kept, 'file'), 'utf8')).toBe('mine')
})

test('tidy never follows a link in the place of its folder or of the folder of a task', async () => {
  const folder = temporaryFolder()
  const tmpDir = join(folder, 'claude-tmp')
  const claude = new ClaudeAdapter({
    ...{ guard: (command) => command, historyDir: folder, linkDir: folder, checkDir: folder, tmpDir },
  })
  // Old folders of the user, as something outside the guard could link them in (B1, the review of #258).
  const documents = join(folder, 'documents')
  const old = (path: string) => {
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'notes.txt'), 'mine')
    age(join(path, 'notes.txt'), 30 * DAY)
    age(path, 30 * DAY)
  }
  old(join(documents, 'old-project'))
  old(join(documents, 'other-project'))
  symlinkSync(documents, tmpDir)
  await claude.tidy()
  expect(readFileSync(join(documents, 'old-project', 'notes.txt'), 'utf8')).toBe('mine')
  // The link itself is gone, and the engine's own folder is in its place.
  expect(lstatSync(tmpDir).isDirectory()).toBe(true)
  // A link in the place of the folder of a task.
  symlinkSync(join(documents, 'other-project'), join(tmpDir, '0123456789abcdef'))
  age(join(tmpDir, '0123456789abcdef'), 30 * DAY)
  await claude.tidy()
  expect(readFileSync(join(documents, 'other-project', 'notes.txt'), 'utf8')).toBe('mine')
})

test('the checks of Claude Code have no temporary folder of turns', async () => {
  const folder = temporaryFolder()
  const record = join(folder, 'started.jsonl')
  const script = join(folder, 'claude.mjs')
  const fake = fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))
  writeFileSync(
    script,
    [
      "import { appendFileSync } from 'node:fs'",
      `appendFileSync(${JSON.stringify(record)}, \`\${JSON.stringify(process.env.CLAUDE_CODE_TMPDIR ?? null)}\\n\`)`,
      `await import(${JSON.stringify(pathToFileURL(fake).href)})`,
    ].join('\n'),
  )
  const login = join(folder, 'login')
  mkdirSync(login)
  const claude = new ClaudeAdapter({
    ...{ guard: (command) => command, historyDir: join(folder, 'h'), linkDir: join(folder, 'l') },
    ...{ checkDir: join(folder, 'cli'), tmpDir: join(folder, 'claude-tmp'), command: [process.execPath, script] },
  })
  const account = { id: 'work', family: 'claude', label: 'Work', home: login, kind: 'login' } as Account
  expect((await claude.check(account, null)).signedIn).toBe(true)
  const seen = readFileSync(record, 'utf8').trim().split('\n')
  expect(seen.length).toBeGreaterThan(0)
  expect(new Set(seen)).toEqual(new Set(['null']))
})
