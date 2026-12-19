import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  const saved = { HOME: process.env.HOME, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK }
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
    const agent = join(short('/tmp', 'va-'), 'agent')
    await listening(agent)
    process.env.SSH_AUTH_SOCK = agent
    await listening(join(task, 'own.sock'))

    for (const path of apps) expect(await connects(path, [task])).toBe(false)
    expect(await connects(join(theirs ?? '', 'dev.sock'), [task])).toBe(false)
    expect(await connects(join(task, 'own.sock'), [task])).toBe(true)
    expect(await connects(database, [task])).toBe(true)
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

mac('one that only looks, like a reviewer, keeps the temporary folder and listens nowhere', async () => {
  const { task } = place()
  expect(ownTemporary([])).toBeNull()
  expect(await inGuard('console.log(process.env.TMPDIR ?? "")', [])).toBe(process.env.TMPDIR ?? '')
  expect(await listens(join(task, 'mine.sock'), [])).toBe(false)
  mkdirSync(join(task, 'sub'))
  expect(await listens(join(tmpdir(), 'vecdo-review.sock'), [])).toBe(false)
})
