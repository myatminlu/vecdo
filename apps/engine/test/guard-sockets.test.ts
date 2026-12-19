import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { macGuard, ownTemporary } from '../src/guard.ts'

// The path of a socket has at most 104 bytes on macOS, so everything is in short folders. The home folder may be in tmp
// here: what counts for a socket is whether it is in a place of the command's own, not whether the folder is open.
const mac = test.runIf(process.platform === 'darwin')

/** A short folder of this test in `root`, removed afterwards. */
function short(root: string, prefix: string): string {
  const folder = realpathSync(mkdtempSync(join(root, prefix)))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

/** A server on a socket that answers "hello", as the app of the user that keeps it there. */
async function listening(path: string): Promise<void> {
  // A client that has what it wanted goes before the server has finished.
  const server: Server = createServer((socket) => socket.on('error', () => {}).end('hello'))
  await new Promise<void>((resolve) => server.listen(path, resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
}

/** What a script of node says in the guard, with `writable` open; `null` when it failed. */
function inGuard(script: string, writable: string[]): Promise<string | null> {
  const [file = '', ...args] = macGuard([process.execPath, '-e', script], writable)
  return new Promise((resolve) =>
    execFile(file, args, { timeout: 20_000 }, (error, stdout) => resolve(error === null ? stdout.trim() : null)),
  )
}

const connects = (path: string, writable: string[]) =>
  inGuard(
    `const s = require('node:net').connect(${JSON.stringify(path)}); s.on('data', (d) => { console.log(String(d)); process.exit(0) }); s.on('error', () => process.exit(3))`,
    writable,
  ).then((said) => said === 'hello')
const listens = (path: string, writable: string[]) =>
  inGuard(
    `require('node:net').createServer().on('error', () => process.exit(3)).listen(${JSON.stringify(path)}, () => { console.log('listening'); process.exit(0) })`,
    writable,
  ).then((said) => said === 'listening')
const removes = (path: string, writable: string[]) =>
  inGuard(`require('node:fs').unlinkSync(${JSON.stringify(path)})`, writable).then((said) => said !== null)

/** A home folder and the folder of a task, with the environment of the engine set back afterwards. */
function place() {
  const home = short('/tmp', 'vh-')
  const task = short('/tmp', 'vt-')
  const saved = Object.fromEntries(
    ['HOME', 'SSH_AUTH_SOCK', 'TMPDIR', 'GNUPGHOME', 'CONTAINER_HOST'].map((name) => [name, process.env[name]]),
  )
  onTestFinished(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  process.env.HOME = home
  return { home, task }
}

mac(
  'a command reaches no socket of another app, but its own, the databases, the agents of keys and the system',
  async () => {
    const { home, task } = place()
    // The apps of the user: in the shared temporary folders and in the home folder.
    const apps = [
      join(short('/tmp', 'vo-'), 'app.sock'),
      join(short(tmpdir(), 'vo-'), 'app.sock'),
      join(home, 'app.sock'),
    ]
    for (const path of apps) await listening(path)
    // Another task, in its own temporary folder.
    const other = short('/tmp', 'vx-')
    const theirs = ownTemporary([other])
    expect(theirs).not.toBeNull()
    await listening(join(theirs ?? '', 'dev.sock'))
    onTestFinished(() => rmSync(theirs ?? '', { recursive: true, force: true }))
    // A database in /tmp under the name of its server, and the agent of ssh where SSH_AUTH_SOCK says.
    let database = ''
    for (let port = 61_000 + Math.floor(Math.random() * 4000); database === ''; port++)
      if (!existsSync(`/tmp/.s.PGSQL.${port}`)) database = `/tmp/.s.PGSQL.${port}`
    await listening(database)
    onTestFinished(() => rmSync(database, { force: true }))
    // Also one of MySQL under another name, like DBngin gives it.
    const mysql = `/tmp/mysql_${process.pid}${Date.now() % 100_000}.sock`
    await listening(mysql)
    onTestFinished(() => rmSync(mysql, { force: true }))
    const agent = join(short('/tmp', 'va-'), 'agent')
    await listening(agent)
    process.env.SSH_AUTH_SOCK = agent
    await listening(join(task, 'own.sock'))

    for (const path of apps) expect(await connects(path, [task])).toBe(false)
    expect(await connects(join(theirs ?? '', 'dev.sock'), [task])).toBe(false)
    expect(await connects(join(task, 'own.sock'), [task])).toBe(true)
    expect(await connects(database, [task])).toBe(true)
    expect(await connects(mysql, [task])).toBe(true)
    expect(await connects(agent, [task])).toBe(true)
    // The resolver of the system, in /private/var/run.
    const resolved = await inGuard(
      `require('node:dns').lookup('localhost', (error) => { console.log(error ? 'no' : 'resolved'); process.exit(0) })`,
      [task],
    )
    expect(resolved).toBe('resolved')
    // Without the rules, as the control: every one of them answers.
    for (const path of apps) {
      const said = await new Promise<string | null>((resolve) =>
        execFile(
          process.execPath,
          [
            '-e',
            `require('node:net').connect(${JSON.stringify(path)}).on('data', (d) => { console.log(String(d)); process.exit(0) })`,
          ],
          { timeout: 20_000 },
          (error, stdout) => resolve(error === null ? stdout.trim() : null),
        ),
      )
      expect(said).toBe('hello')
    }
  },
)

mac(
  'a command listens and takes a socket away only in its own places, and plain temporary files stay free',
  async () => {
    const { task } = place()
    const shared = short('/tmp', 'vo-')
    const app = join(shared, 'app.sock')
    await listening(app)

    // Nor in the place of the app's socket, nor beside it.
    expect(await removes(app, [task])).toBe(false)
    expect(statSync(app).isSocket()).toBe(true)
    expect(await listens(join(shared, 'mine.sock'), [task])).toBe(false)
    expect(
      await inGuard(
        `const f = ${JSON.stringify(join(shared, 'notes'))}; require('node:fs').writeFileSync(f, 'x'); require('node:fs').unlinkSync(f)`,
        [task],
      ),
    ).not.toBeNull()
    // In its folder, and in its own temporary folder, which it gets as TMPDIR.
    expect(await listens(join(task, 'mine.sock'), [task])).toBe(true)
    const own = ownTemporary([task])
    expect(own).not.toBeNull()
    onTestFinished(() => rmSync(own ?? '', { recursive: true, force: true }))
    expect(await inGuard('console.log(process.env.TMPDIR)', [task])).toBe(`${own}/`)
    expect(await inGuard(`console.log(require('node:os').tmpdir())`, [task])).toBe(own)
    const server = await inGuard(
      `const p = require('node:path').join(require('node:os').tmpdir(), 's.sock'); require('node:net').createServer((c) => c.end('hello')).listen(p, () => require('node:net').connect(p).on('data', (d) => { console.log(String(d)); process.exit(0) }))`,
      [task],
    )
    expect(server).toBe('hello')
    expect(await removes(join(own ?? '', 's.sock'), [task])).toBe(true)
    // A database that the task starts itself, in the place of a socket that a stopped one left.
    let database = ''
    for (let port = 61_000 + Math.floor(Math.random() * 4000); database === ''; port++)
      if (!existsSync(`/tmp/.s.PGSQL.${port}`)) database = `/tmp/.s.PGSQL.${port}`
    onTestFinished(() => rmSync(database, { force: true }))
    expect(await listens(database, [task])).toBe(true)
    expect(await removes(database, [task])).toBe(true)
  },
)

mac('the browser of a test listens for its singleton, but nothing connects to that of the user', async () => {
  const { task } = place()
  const system = realpathSync(tmpdir())
  if (!system.startsWith('/private/var/folders/')) return
  // Where Chrome puts it, whatever TMPDIR says: a folder of its own in the temporary folder of the system.
  const users = join(short(tmpdir(), 'com.google.Chrome.'), 'SingletonSocket')
  await listening(users)
  expect(await connects(users, [task])).toBe(false)
  const folder = short(tmpdir(), 'org.chromium.Chromium.')
  expect(await listens(join(folder, 'SingletonSocket'), [task])).toBe(true)
  expect(await listens(join(folder, 'other.sock'), [task])).toBe(false)
})

mac('a command with no open folder keeps the temporary folder of the system and listens in no folder', async () => {
  const { task } = place()
  expect(ownTemporary([])).toBeNull()
  expect(await inGuard('console.log(process.env.TMPDIR ?? "")', [])).toBe(process.env.TMPDIR ?? '')
  expect(await listens(join(task, 'mine.sock'), [])).toBe(false)
  mkdirSync(join(task, 'sub'))
  expect(await listens(join(tmpdir(), 'vecdo-review.sock'), [])).toBe(false)
})

/** What a script of sh says in the guard, with `writable` open; `null` when it failed. */
function shell(script: string, writable: string[]): Promise<string | null> {
  const [file = '', ...args] = macGuard(['/bin/sh', '-c', script], writable)
  return new Promise((resolve) =>
    execFile(file, args, { timeout: 20_000 }, (error, stdout) => resolve(error === null ? stdout.trim() : null)),
  )
}

/**
 * Whether a command moves `folder` to `to`, a place of its own, and then reaches the socket `name` in it: "kept" when the
 * folder stays where it is. A folder that moved goes back, so that the app keeps it.
 */
const movesAndReaches = (folder: string, to: string, name: string, writable: string[]) =>
  inGuard(
    `const fs = require('node:fs'); const to = ${JSON.stringify(to)}.replace('$TMPDIR', require('node:os').tmpdir())
    try { fs.renameSync(${JSON.stringify(folder)}, to) } catch { console.log('kept'); process.exit(0) }
    const back = (said) => { fs.renameSync(to, ${JSON.stringify(folder)}); console.log(said); process.exit(0) }
    require('node:net').connect(require('node:path').join(to, ${JSON.stringify(name)})).on('data', () => back('reached')).on('error', () => back('moved'))`,
    writable,
  )

mac('a command moves no folder of an app in the temporary folders into a place of its own', async () => {
  const { task } = place()
  // The temporary folder of the system, here one of the test, where Podman keeps the sockets of its machines.
  const system = short('/tmp', 'vT-')
  process.env.TMPDIR = system
  const sockets = {
    tmux: join(short('/tmp', 'tmux-vecdo-'), 'default'),
    chrome: join(short(system, 'com.google.Chrome.'), 'SingletonSocket'),
    chromium: join(short(system, '.org.chromium.Chromium.'), 'SingletonSocket'),
    podman: join(system, 'podman', 'podman-machine-default-api.sock'),
    // An engine that CONTAINER_HOST names, in a folder without the name of an app.
    engine: join(system, 'engine', 'docker.sock'),
    // Editors and terminals that run commands as the user, like tmux.
    nvim: join(short(system, 'nvim.vecdo'), 's'),
    emacs: join(system, `emacs${process.pid}`, 'server'),
    zellij: join(short(system, 'zellij-vecdo'), 's'),
    screen: join(system, '.screen', 's'),
  }
  for (const name of ['podman', 'engine', `emacs${process.pid}`, '.screen']) mkdirSync(join(system, name))
  process.env.CONTAINER_HOST = `unix://${sockets.engine}`
  // Another task, with an agent of ssh in a folder of its own in its temporary folder, as ssh-agent makes it.
  const other = short('/tmp', 'vx-')
  const theirs = ownTemporary([other]) ?? ''
  expect(theirs.startsWith(system)).toBe(true)
  mkdirSync(join(theirs, 'ssh-x'))
  for (const path of [...Object.values(sockets), join(theirs, 'b.sock'), join(theirs, 'ssh-x', 'agent.1')])
    await listening(path)

  for (const [kind, path] of Object.entries(sockets)) {
    const folder = join(path, '..')
    expect(await movesAndReaches(folder, join(task, kind), basename(path), [task]), kind).toBe('kept')
    expect(await movesAndReaches(folder, `$TMPDIR/${kind}`, basename(path), [task]), kind).toBe('kept')
  }
  expect(await movesAndReaches(theirs, join(task, 'theirs'), 'b.sock', [task])).toBe('kept')
  expect(await movesAndReaches(join(theirs, 'ssh-x'), join(task, 'ssh'), 'agent.1', [task])).toBe('kept')
  // Its own temporary folder and what is in it, it may move.
  const own = ownTemporary([task]) ?? ''
  expect(own.startsWith(system)).toBe(true)
  expect(
    await inGuard(
      `const fs = require('node:fs'); fs.mkdirSync(${JSON.stringify(join(own, 'a'))}); fs.renameSync(${JSON.stringify(join(own, 'a'))}, ${JSON.stringify(join(own, 'b'))}); fs.rmdirSync(${JSON.stringify(join(own, 'b'))}); console.log('ok')`,
      [task],
    ),
  ).toBe('ok')
})

mac('a command still removes its folders in the temporary folders, also those of mktemp -d', async () => {
  const { task } = place()
  const plain = `/tmp/vecdo-plain-${process.pid}-${Date.now()}`
  // What a task unpacks there, like a release of Node or Python, with points in its name.
  const node = `/tmp/node-v20.11.0-darwin-arm64-${process.pid}`
  const python = `/tmp/Python-3.12.1-${process.pid}`
  for (const path of [plain, node, `${node}-moved`, python, `${python}-moved`])
    onTestFinished(() => rmSync(path, { recursive: true, force: true }))
  const said = await shell(
    `d=$(mktemp -d) && mkdir "$d/sub" && touch "$d/sub/f" && rm -rf "$d" && test ! -e "$d" &&
     mkdir -p ${plain}/a && rm -rf ${plain} && test ! -e ${plain} &&
     mkdir -p "$TMPDIR/x/a" && rm -rf "$TMPDIR/x" && test ! -e "$TMPDIR/x" && echo removed`,
    [task],
  )
  expect(said).toBe('removed')
  for (const release of [node, python]) {
    const unpacked = await shell(
      `mkdir -p ${release}/bin && touch ${release}/bin/x && mv ${release} ${release}-moved && rm -rf ${release}-moved && test ! -e ${release}-moved && echo removed`,
      [task],
    )
    expect(unpacked, release).toBe('removed')
  }
})

mac('a command reaches the agents of keys of gpg and of apps where they keep their socket', async () => {
  const { home, task } = place()
  const gnupg = short('/tmp', 'vg-')
  process.env.GNUPGHOME = gnupg
  const agents = [
    join(gnupg, 'S.keyboxd'),
    join(gnupg, 'S.gpg-agent'),
    join(home, '.gnupg', 'S.keyboxd'),
    join(home, 'Library/Containers/com.maxgoedjen.Secretive.SecretAgent/Data/socket.ssh'),
    join(home, '.bitwarden-ssh-agent.sock'),
    join(home, 'Library/Containers/com.bitwarden.desktop/Data/.bitwarden-ssh-agent.sock'),
    join(home, 'Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock'),
  ]
  const others = [join(gnupg, 'S.other'), join(home, 'Library/Containers/com.example.App/Data/socket.ssh')]
  for (const path of [...agents, ...others]) {
    mkdirSync(join(path, '..'), { recursive: true })
    await listening(path)
  }
  for (const path of agents) expect(await connects(path, [task]), path).toBe(true)
  for (const path of others) expect(await connects(path, [task]), path).toBe(false)
})

mac('the temporary folder of a command is never a link that something put in its place', async () => {
  const { task } = place()
  const system = short('/tmp', 'vT-')
  process.env.TMPDIR = system
  const name = `vecdo-${createHash('sha256').update(task).digest('hex').slice(0, 8)}`
  symlinkSync(short('/tmp', 'vl-'), join(system, name))
  expect(ownTemporary([task])).toBeNull()
  expect(await inGuard('console.log(process.env.TMPDIR)', [task])).toBe(system)
})
