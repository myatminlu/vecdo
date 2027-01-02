import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { guardFor } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  type Guard,
  hostGuard,
  keepClosed,
  keepData,
  keepLogins,
  keepUnreadable,
  macGuard,
  ownBranch,
  sshAgent,
} from '../src/guard.ts'
import { TaskSecrets } from '../src/task-secrets.ts'
import { memorySecrets } from './helpers.ts'

// Temporary folders are always writable, so the files to protect have to be somewhere else.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))

test.runIf(process.platform === 'darwin')('existing files outside the workspace cannot be changed or deleted', () => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-test-')))
  onTestFinished(() => rmSync(folder, { recursive: true }))
  const inside = join(folder, 'in "quotes" ထဲမှာ')
  const outside = join(folder, 'outside')
  for (const path of [inside, outside]) {
    mkdirSync(path)
    writeFileSync(join(path, 'keep'), 'original')
  }
  const sh = (script: string) => {
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', script, 'sh', outside], [inside, join(outside, '.config*')])
    return spawnSync(file, args, { cwd: inside }).status === 0
  }

  expect(sh('echo changed > keep && mv keep renamed && rm renamed')).toBe(true)
  expect(sh('echo new > "$1/new" && mkdir "$1/folder"')).toBe(true)
  expect(sh('rm -f "$1/keep"')).toBe(false)
  expect(sh('echo gone > "$1/keep"')).toBe(false)
  expect(sh('echo more >> "$1/keep"')).toBe(false)
  expect(sh('echo x > mine && mv -f mine "$1/keep"')).toBe(false)
  expect(sh('mv "$1/keep" stolen')).toBe(false)
  // Nor under another name, by which it would lie in the open folder.
  expect(sh('ln "$1/keep" other && echo gone > other')).toBe(false)
  expect(sh('rm -rf "$1"')).toBe(false)
  expect(sh('cd "$1" && echo 1 > .config && echo 2 > .config.new && mv -f .config.new .config')).toBe(true)
  expect(sh('cd "$1" && echo 1 > xconfig && echo 2 > xconfig')).toBe(false) // the dot is a dot
  expect(readFileSync(join(outside, 'keep'), 'utf8')).toBe('original')
  expect(existsSync(join(outside, 'new'))).toBe(true)
})

test.runIf(process.platform === 'darwin')('the settings and hooks of git stay closed, also in open folders', () => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-test-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const repository = join(folder, 'shop')
  const worktree = join(folder, 'task')
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  mkdirSync(repository)
  git('init', '--quiet', '--initial-branch=main')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'First')
  git('worktree', 'add', '--quiet', '-b', 'task', worktree)
  // What an agent gets: its worktree and the git folder with the commits, of which it may change its own branch.
  const common = join(repository, '.git')
  const sh = (script: string) => {
    const writable = [worktree, common, ownBranch(common, 'task')]
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', script, 'sh', common], writable)
    return spawnSync(file, args, { cwd: worktree }).status === 0
  }

  expect(sh('echo new > file.txt && git add file.txt && git -c user.name=A -c user.email=a@b commit -qm Work')).toBe(
    true,
  )
  expect(sh('git config user.name Agent')).toBe(false)
  expect(sh('echo "[core] fsmonitor = evil" >> "$1/config"')).toBe(false)
  expect(sh('echo evil > "$1/hooks/pre-commit"')).toBe(false)
  expect(sh('rm -rf "$1/hooks"')).toBe(false)
  expect(sh('echo "gitdir: /tmp/evil" > .git')).toBe(false)
  expect(sh('echo /tmp/evil > "$1/worktrees/task/commondir"')).toBe(false)
  // Nor where git has written down the place of a worktree: with another one in there it takes this one for that.
  expect(sh('echo /tmp/evil > "$1/worktrees/task/gitdir"')).toBe(false)
  expect(sh('rm -f "$1/worktrees/task/gitdir"')).toBe(false)
  expect(readFileSync(join(common, 'config'), 'utf8')).not.toContain('evil')
  expect(existsSync(join(common, 'hooks/pre-commit'))).toBe(false)
  expect(execFileSync('git', ['-C', worktree, 'log', '--format=%s'], { encoding: 'utf8' })).toBe('Work\nFirst\n')
})

test.runIf(process.platform === 'darwin')(
  'a .git file that a task writes elsewhere opens no worktree of another task',
  () => {
    const home = realpathSync(mkdtempSync(join(base, '.guard-home-')))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    vi.stubEnv('HOME', home)
    onTestFinished(() => void vi.unstubAllEnvs())
    const repository = join(home, 'shop')
    const cache = join(home, '.cache')
    const [task, other] = [join(home, 'task'), join(home, 'other')]
    const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
    for (const folder of [repository, cache]) mkdirSync(folder)
    git('init', '--quiet', '--initial-branch=main')
    git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'First')
    for (const folder of [task, other]) git('worktree', 'add', '--quiet', '-b', basename(folder), folder)
    const common = join(repository, '.git')
    const sh = (script: string) => {
      const [file = '', ...args] = macGuard(
        ['/bin/sh', '-c', script, 'sh', common],
        [task, common, ownBranch(common, 'task')],
      )
      return spawnSync(file, args, { cwd: task, env: { ...process.env, HOME: home } }).status === 0
    }
    // A cache is open to every task, so each can write there. The next guard reads what it names.
    expect(sh(`echo "gitdir: $1/worktrees/other" > "${cache}/.git"`)).toBe(true)
    expect(readFileSync(join(cache, '.git'), 'utf8')).toContain('worktrees/other')
    for (const name of ['index', 'HEAD', 'gitdir', 'logs/HEAD'])
      expect(sh(`echo x > "$1/worktrees/other/${name}"`)).toBe(false)
    expect(sh('echo x > "$1/worktrees/task/logs/HEAD"')).toBe(true)
  },
)

test.runIf(process.platform === 'darwin')('a reviewer runs pnpm and builds, but cannot change the code', () => {
  // In the data folder of the engine, as the folders of all tasks.
  const data = realpathSync(mkdtempSync(join(base, '.guard-review-')))
  onTestFinished(() => rmSync(data, { recursive: true, force: true }))
  keepData(data)
  const worktree = join(data, 'workspaces/shop/task')
  mkdirSync(join(worktree, 'packages/web/node_modules'), { recursive: true })
  writeFileSync(join(worktree, 'README.md'), 'original\n')
  // What the engine opens for a reviewer: what git ignores, and the temporary files of pnpm.
  const writable = [join(worktree, 'packages/web/node_modules'), join(worktree, '_tmp_*'), join(worktree, '*/*/_tmp_*')]
  const sh = (script: string) => {
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', script], writable)
    return spawnSync(file, args, { cwd: worktree }).status === 0
  }
  expect(sh('echo x > _tmp_10573_67b0e3 && rm _tmp_10573_67b0e3')).toBe(true)
  expect(sh('cd packages/web && echo x > _tmp_1_ab && rm _tmp_1_ab')).toBe(true)
  expect(sh('cd packages/web/node_modules && echo 1 > a && echo 2 > a && rm a')).toBe(true)
  expect(sh('echo changed >> README.md')).toBe(false)
  // Nor does it make anything new there, so what is new after a review is of somebody else (review.test.ts).
  expect(sh('echo x > new.ts')).toBe(false)
  expect(sh('mkdir packages/new')).toBe(false)
  expect(sh('ln -s README.md link')).toBe(false)
  expect(readdirSync(worktree, { recursive: true }).sort()).toEqual([
    'README.md',
    'packages',
    'packages/web',
    'packages/web/node_modules',
  ])
  expect(readFileSync(join(worktree, 'README.md'), 'utf8')).toBe('original\n')
})

test.runIf(process.platform === 'darwin')('nothing may make what starts programs at every sign-in or terminal', () => {
  const home = realpathSync(mkdtempSync(join(base, '.guard-home-')))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const { HOME } = process.env
  process.env.HOME = home
  onTestFinished(() => {
    process.env.HOME = HOME
  })
  const [file = '', ...args] = macGuard(['/bin/sh', '-c', 'echo x > "$1"', 'sh'], [])
  const make = (path: string) => spawnSync(file, [...args, join(home, path)]).status === 0
  mkdirSync(join(home, 'Library'))
  expect(make('Library/LaunchAgents')).toBe(false)
  expect(make('.zshenv')).toBe(false)
  expect(make('.gitconfig')).toBe(false)
  expect(make('.ssh')).toBe(false)
  // By its settings gh, also that of the engine, would run what they name or take another server for GitHub.
  expect(make('.config/gh')).toBe(false)
  expect(make('.config/other')).toBe(true)
  // Nor any file directly in the home folder, which a startup file or a tool would read if it were there (L1).
  expect(make('notes.txt')).toBe(false)
  mkdirSync(join(home, 'Documents'))
  expect(make('Documents/notes.txt')).toBe(true) // new files elsewhere, as before
})

test.runIf(process.platform === 'darwin')(
  'the settings of a CLI stay closed in its open folder, while it writes the rest',
  () => {
    const home = realpathSync(mkdtempSync(join(base, '.guard-cli-')))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    mkdirSync(join(home, 'projects/-Users-me-shop/memory'), { recursive: true })
    writeFileSync(join(home, 'settings.json'), '{}')
    const closed = ['settings.json', 'hooks', 'projects/*/memory', 'policy-limits.json*'].map((name) =>
      join(home, name),
    )
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', 'echo x > "$1"', 'sh'], [home], closed)
    const write = (path: string) => spawnSync(file, [...args, join(home, path)]).status === 0
    expect(write('settings.json')).toBe(false)
    expect(write('hooks')).toBe(false)
    expect(write('projects/-Users-me-shop/memory/MEMORY.md')).toBe(false)
    expect(write('policy-limits.json.signature')).toBe(false)
    expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe('{}')
    // What the CLI writes during a turn.
    expect(write('history.jsonl')).toBe(true)
    expect(write('projects/-Users-me-shop/session.jsonl')).toBe(true)
  },
)

test.runIf(process.platform === 'darwin')(
  'nothing in the guard gets an app started outside it, which would read what the guard closes',
  async () => {
    // What a program in the guard could do, as measured on 2026-12-19: make a folder that is an app, with a script in
    // it, and have LaunchServices start it, outside the guard. A fake file stands for the key of the engine.
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'vecdo-app-')))
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
    const key = join(realpathSync(mkdtempSync(join(base, '.guard-app-'))), 'engine.json')
    onTestFinished(() => rmSync(dirname(key), { recursive: true, force: true }))
    writeFileSync(key, 'FAKEKEY_app')
    keepUnreadable(key)
    const got = join(folder, 'got')
    const app = join(folder, 'Probe.app')
    const make = [
      `mkdir -p "${app}/Contents/MacOS"`,
      // In the background and without a window, so that a run of the tests shows nothing on the screen.
      `printf '<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Probe</string><key>CFBundleIdentifier</key><string>test.vecdo.guard.probe</string><key>CFBundlePackageType</key><string>APPL</string><key>LSBackgroundOnly</key><true/></dict></plist>' > "${app}/Contents/Info.plist"`,
      `printf '#!/bin/sh\ncat "${key}" > "${got}"\n' > "${app}/Contents/MacOS/Probe"`,
      `chmod +x "${app}/Contents/MacOS/Probe"`,
    ].join(' && ')
    const sh = (script: string) => {
      const [file = '', ...args] = macGuard(['/bin/sh', '-c', script], [folder])
      return spawnSync(file, args, { encoding: 'utf8', timeout: 30_000 })
    }
    expect(sh(make).status).toBe(0)
    expect(sh(`cat "${key}"`).status).not.toBe(0)
    const opened = sh(`/usr/bin/open -g "${app}"`)
    expect(opened.status).not.toBe(0)
    expect(opened.stderr).toMatch(/error -54/)
    // Nor is an app that runs outside the guard told what to do: the event never leaves, and the user is asked nothing.
    const told = sh(`/usr/bin/osascript -e 'tell application "Finder" to get name of startup disk'`)
    expect(told.status).not.toBe(0)
    // What stays inside still works, like a script of its own.
    expect(sh(`/usr/bin/osascript -e 'return 1 + 1'`).stdout.trim()).toBe('2')
    await new Promise((resolve) => setTimeout(resolve, 2000))
    expect(existsSync(got)).toBe(false)
  },
)

test.runIf(process.platform !== 'darwin')('without a data guard no agent starts', () => {
  // Windows says which Windows has one: its guard needs Windows 11 with MXC, which the Windows of GitHub has not.
  const why = process.platform === 'win32' ? 'This Windows has no data guard' : 'only run on macOS'
  expect(() => hostGuard()(['true'], [])).toThrow(why)
})

/** A server on a unix socket that says hello, until the test ends. */
async function listening(path: string): Promise<void> {
  mkdirSync(dirname(path), { recursive: true })
  const server = createServer((socket) => socket.end('hello'))
  await new Promise<void>((resolve) => server.listen(path, resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
}

/** The same on a port of this computer, which the system chooses. */
async function listeningOnPort(): Promise<number> {
  const server = createServer((socket) => socket.end('hello'))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return (server.address() as AddressInfo).port
}

/** Whether a program connects to a socket or a port, in the guard with `writable` open or without it. */
const reaches = (target: string | number, guarded: boolean, writable: string[] = []): Promise<boolean> => {
  const script = `const s = require('node:net').connect(${JSON.stringify(target)}${typeof target === 'number' ? ", '127.0.0.1'" : ''}); s.on('data', () => process.exit(0)); s.on('error', () => process.exit(3))`
  const command = [process.execPath, '-e', script]
  const [file = '', ...args] = guarded ? macGuard(command, writable) : command
  return new Promise((resolve) => execFile(file, args, { timeout: 20_000 }, (error) => resolve(error === null)))
}

test.runIf(process.platform === 'darwin')(
  'the sockets of container engines are closed in the guard, also through a link, an own address or a context',
  async () => {
    // Sockets are short: macOS allows at most 104 bytes for their paths, so all of it is in a short folder.
    const home = realpathSync(mkdtempSync('/tmp/vh-'))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    const saved = { HOME: process.env.HOME, DOCKER_HOST: process.env.DOCKER_HOST }
    onTestFinished(() => {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    })
    const short = realpathSync(mkdtempSync('/tmp/vg-'))
    onTestFinished(() => rmSync(short, { recursive: true, force: true }))
    process.env.HOME = home
    const own = join(short, 'engine.sock')
    process.env.DOCKER_HOST = `unix://${own}`
    const desktop = join(home, '.docker/run/docker.sock')
    const orbstack = join(home, '.orbstack/run/docker.sock')
    const colima = join(home, '.colima/default/docker.sock')
    const rancher = join(home, '.rd/docker.sock')
    const elsewhere = join(short, 'other.sock')
    for (const path of [desktop, orbstack, colima, rancher, own, elsewhere]) await listening(path)
    // A context of Docker that names a socket somewhere else.
    const context = join(short, 'ctx.sock')
    await listening(context)
    mkdirSync(join(home, '.docker/contexts/meta/abc'), { recursive: true })
    writeFileSync(
      join(home, '.docker/contexts/meta/abc/meta.json'),
      JSON.stringify({ Name: 'colleague', Endpoints: { docker: { Host: `unix://${context}` } } }),
    )
    // A link that an agent made in its own folder.
    const link = join(short, 'link.sock')
    symlinkSync(desktop, link)
    const port = await listeningOnPort()

    for (const path of [desktop, orbstack, colima, rancher, own, context, link]) {
      expect(await reaches(path, false)).toBe(true)
      expect(await reaches(path, true)).toBe(false)
    }
    // Also where the command's own sockets may be, in its own folder.
    for (const path of [own, context, link]) expect(await reaches(path, true, [short])).toBe(false)
    // Only those: its own sockets and ports stay open, like a dev server. The socket of another app is closed too, since
    // the rules of the sockets by their places (guard-sockets.test.ts).
    expect(await reaches(elsewhere, true, [short])).toBe(true)
    expect(await reaches(elsewhere, true)).toBe(false)
    expect(await reaches(port, true)).toBe(true)
    process.env.DOCKER_HOST = `tcp://localhost:${port}`
    expect(await reaches(port, true)).toBe(false)
    expect(await reaches(port, false)).toBe(true)
  },
)

/** Whether Docker runs here, which GitHub's Macs and the Linux container of the slow checks do not have. */
const dockerHere = process.platform === 'darwin' && spawnSync('docker', ['info'], { timeout: 20_000 }).status === 0

test.runIf(dockerHere)('Docker answers outside the guard, and not in it', () => {
  const version = (guarded: boolean) => {
    const command = ['docker', 'version', '--format', '{{.Server.Version}}']
    const [file = '', ...args] = guarded ? macGuard(command, []) : command
    return spawnSync(file, args, { encoding: 'utf8', timeout: 30_000 })
  }
  expect(version(false).status).toBe(0)
  const inside = version(true)
  expect(inside.status).not.toBe(0)
  expect(inside.stderr).toMatch(/permission denied|operation not permitted|cannot connect/i)
})

test.runIf(process.platform === 'darwin')(
  'the key of the engine cannot be read in the guard, so a task cannot talk to the engine as the user',
  async () => {
    const data = realpathSync(mkdtempSync(join(base, '.guard-engine-')))
    onTestFinished(() => rmSync(data, { recursive: true, force: true }))
    const engine = await startEngine(
      join(data, 'vecdo'),
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      {
        guard: (command) => command,
        secrets: memorySecrets(),
      },
    )
    onTestFinished(() => engine.close())
    const file = join(data, 'vecdo', 'engine.json')
    const read = (path: string, guarded: boolean) => {
      const command = ['/bin/cat', path]
      const [program = '', ...args] = guarded ? macGuard(command, []) : command
      return spawnSync(program, args, { encoding: 'utf8' })
    }
    expect(read(file, false).stdout).toContain(engine.token)
    const inside = read(file, true)
    expect(inside.status).not.toBe(0)
    expect(inside.stdout).not.toContain(engine.token)
    // Also not by another name, and the rest of the data stays readable, like the notes of the tasks.
    const link = join(data, 'engine-link.json')
    symlinkSync(file, link)
    expect(read(link, true).stdout).not.toContain(engine.token)
    const note = join(data, 'vecdo', 'context', 'note.md')
    mkdirSync(dirname(note), { recursive: true })
    writeFileSync(note, 'notes')
    expect(read(note, true).stdout).toBe('notes')
  },
)

test.runIf(process.platform === 'darwin')(
  'what a later Vecdo keeps keys in is closed to the guard before it is there, also to a process that runs on',
  async () => {
    const data = realpathSync(mkdtempSync(join(base, '.guard-later-')))
    onTestFinished(() => rmSync(data, { recursive: true, force: true }))
    const dataDir = join(data, 'vecdo')
    const engine = await startEngine(
      dataDir,
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const later = [
      join(dataDir, 'seal.key'),
      join(dataDir, 'private', 'secret.json'),
      join(dataDir, 'turn-keys', 'turn'),
      join(dataDir, 'device-keys', 'Vecdo.key'),
    ]
    // A process in the guard that started before they were there, and that reads them once they are.
    const ready = join(data, 'ready')
    const reader = [
      '/bin/sh',
      '-c',
      `while [ ! -e "$1" ]; do sleep 0.05; done; shift; for file in "$@"; do /bin/cat "$file"; done; exit 0`,
      'reader',
      ready,
      ...later,
    ]
    const [program = '', ...args] = macGuard(reader, [])
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let read = ''
    child.stdout.on('data', (chunk) => {
      read += chunk
    })
    const done = new Promise((resolve) => child.on('close', resolve))
    for (const path of later) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeFileSync(path, `key in ${basename(path)}`, { mode: 0o600 })
    }
    writeFileSync(ready, '')
    await done
    expect(read).not.toContain('key in')
    // Nor a process that starts after, nor by the list of the folders.
    const run = (command: string[]) => {
      const [program = '', ...args] = macGuard(command, [])
      return spawnSync(program, args, { encoding: 'utf8' })
    }
    for (const path of later) expect(run(['/bin/cat', path]).stdout).not.toContain('key in')
    expect(run(['/bin/ls', join(dataDir, 'private')]).status).not.toBe(0)
    expect(run(['/bin/ls', join(dataDir, 'turn-keys')]).status).not.toBe(0)
    expect(run(['/bin/ls', join(dataDir, 'device-keys')]).status).not.toBe(0)
    // Nor the key of the terminal, which the engine made when it started.
    expect(existsSync(join(dataDir, 'terminal.key'))).toBe(true)
    expect(run(['/bin/cat', join(dataDir, 'terminal.key')]).stdout).toBe('')
  },
)

test.runIf(process.platform === 'darwin')(
  'in the guard an agent reads the folder of its own account, not the sign-ins of the others',
  async () => {
    const data = realpathSync(mkdtempSync(join(base, '.guard-accounts-')))
    onTestFinished(() => rmSync(data, { recursive: true, force: true }))
    const dataDir = join(data, 'vecdo')
    const engine = await startEngine(
      dataDir,
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    // Like the auth.json of Codex in the folder of each account.
    const own = join(dataDir, 'accounts', 'own')
    const other = join(dataDir, 'accounts', 'other')
    for (const [folder, login] of [
      [own, 'own login'],
      [other, 'other login'],
    ] as const) {
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'auth.json'), login)
    }
    const run = (command: string[]) => {
      const [program = '', ...args] = macGuard(command, [own])
      return spawnSync(program, args, { encoding: 'utf8' })
    }
    expect(run(['/bin/cat', join(own, 'auth.json')]).stdout).toBe('own login')
    const others = run(['/bin/cat', join(other, 'auth.json')])
    expect(others.status).not.toBe(0)
    expect(others.stdout).not.toContain('other login')
    expect(run(['/bin/ls', join(dataDir, 'accounts')]).status).not.toBe(0)
    // The rest of the data of Vecdo stays readable.
    const note = join(dataDir, 'context', 'note.md')
    mkdirSync(dirname(note), { recursive: true })
    writeFileSync(note, 'notes')
    expect(run(['/bin/cat', note]).stdout).toBe('notes')
  },
)

test.runIf(process.platform === 'darwin')(
  'in the guard an agent reads the secrets of its own task, cannot change them, and never reads those of others',
  async () => {
    const data = realpathSync(mkdtempSync(join(base, '.guard-secrets-')))
    onTestFinished(() => rmSync(data, { recursive: true, force: true }))
    const dataDir = join(data, 'vecdo')
    const engine = await startEngine(
      dataDir,
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const secrets = new TaskSecrets(join(dataDir, 'secrets'))
    const [mine, theirs] = [randomUUID(), randomUUID()]
    secrets.keep(mine, { name: 'test-admin', value: 'own password', note: '', by: 'user' })
    secrets.keep(theirs, { name: 'test-admin', value: 'their password', note: '', by: 'user' })
    const own = secrets.pathOf(mine, 'test-admin')
    const run = (command: string[], readable: string[]) => {
      const [program = '', ...args] = macGuard(command, [], [], [], [], null, readable)
      return spawnSync(program, args, { encoding: 'utf8' })
    }
    expect(run(['/bin/cat', own], [secrets.folderOf(mine)]).stdout).toBe('own password')
    expect(run(['/bin/sh', '-c', `echo changed > "${own}"`], [secrets.folderOf(mine)]).status).not.toBe(0)
    expect(readFileSync(own, 'utf8')).toBe('own password')
    const others = run(['/bin/cat', secrets.pathOf(theirs, 'test-admin')], [secrets.folderOf(mine)])
    expect(others.status).not.toBe(0)
    expect(others.stdout).not.toContain('their password')
    // One that only looks, like a reviewer or the Decider, gets no secrets at all.
    expect(run(['/bin/cat', own], []).stdout).not.toContain('own password')
    // The log of a turn has what its CLI said as it said it, like the value that an agent gave to save_secret: no task
    // reads it there, not even its own.
    const log = join(dataDir, 'logs', `${randomUUID()}.jsonl`)
    writeFileSync(log, '{"name":"save_secret","input":{"value":"their password"}}')
    for (const readable of [[secrets.folderOf(mine)], []]) {
      const read = run(['/bin/cat', log], readable)
      expect(read.status).not.toBe(0)
      expect(read.stdout).not.toContain('their password')
    }
    expect(run(['/bin/ls', join(dataDir, 'logs')], []).status).not.toBe(0)
    // Nothing in the guard puts anything into the folder of the secrets, where the engine, which runs outside the guard,
    // would find it in the place of a file or a folder of its own: no file, link, folder or pipe, in the folder of its
    // own task, of another task or next to them. Nor does it move, remove or open up what is there.
    const does = (script: string) => {
      const places = [secrets.folderOf(mine), secrets.folderOf(theirs), secrets.root]
      return run(['/bin/sh', '-c', script, 'sh', ...places], [secrets.folderOf(mine)]).status === 0
    }
    expect(does('echo x > "$1/new"')).toBe(false)
    expect(does('ln -s /etc/hosts "$1/test-admin.new"')).toBe(false)
    expect(does('ln -s /etc/hosts "$1/.secrets.json.new"')).toBe(false)
    expect(does('ln "$1/test-admin" "$1/copy"')).toBe(false)
    expect(does('mkdir "$1/folder"')).toBe(false)
    expect(does('mkfifo "$1/pipe"')).toBe(false)
    expect(does('echo x > "$2/new"')).toBe(false)
    expect(does(`mkdir "$3/${randomUUID()}"`)).toBe(false)
    expect(does(`ln -s /tmp "$3/${randomUUID()}"`)).toBe(false)
    expect(does('rm -f "$1/test-admin"')).toBe(false)
    expect(does('mv "$1/test-admin" "$1/moved"')).toBe(false)
    expect(does('chmod 644 "$1/test-admin"')).toBe(false)
    expect(does('mv "$3" "$3-moved"')).toBe(false)
    expect(readdirSync(secrets.folderOf(mine)).sort()).toEqual(['.secrets.json', 'test-admin'])
    expect(readdirSync(secrets.folderOf(theirs)).sort()).toEqual(['.secrets.json', 'test-admin'])
    expect(readdirSync(secrets.root).sort()).toEqual([mine, theirs].sort())
    expect(statSync(own).mode & 0o777).toBe(0o600)
  },
)

test.runIf(process.platform === 'darwin')(
  'the default sign-in of a CLI outside the data of Vecdo is read only by the agents of that account',
  () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vh-')))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    // Like the first logins of Codex and Claude Code, which their adapters name.
    const codex = join(home, '.codex', 'auth.json')
    const claude = join(home, '.claude.json*')
    keepLogins(codex, claude)
    const files = {
      codex,
      claude: join(home, '.claude.json'),
      copy: join(home, '.claude.json.backup'),
      settings: join(home, '.codex', 'config.toml'),
    }
    for (const [name, path] of Object.entries(files)) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, name)
    }
    const reads = (path: string, own: string[]) => {
      const [file = '', ...args] = macGuard(['/bin/cat', path], [], [], own)
      return spawnSync(file, args, { encoding: 'utf8' }).status === 0
    }
    // An agent of the first login of Codex reads its own login, and not that of Claude Code.
    expect(reads(files.codex, [codex])).toBe(true)
    expect(reads(files.claude, [codex])).toBe(false)
    expect(reads(files.copy, [codex])).toBe(false)
    // An agent of the first login of Claude Code the other way round.
    expect(reads(files.claude, [claude])).toBe(true)
    expect(reads(files.copy, [claude])).toBe(true)
    expect(reads(files.codex, [claude])).toBe(false)
    // An agent of another account, or a check of a project, reads none of them, but the rest of the folders of the CLIs.
    expect(reads(files.codex, [])).toBe(false)
    expect(reads(files.claude, [])).toBe(false)
    expect(reads(files.settings, [])).toBe(true)
  },
)

test.runIf(process.platform === 'darwin')(
  'the folder of the secrets stays closed also where the guard opens the folder around it, like /tmp',
  async () => {
    // The folder of temporary files, in which everything in the guard may change and make files.
    const around = realpathSync(mkdtempSync(join(tmpdir(), 'vecdo-guard-secrets-')))
    const dataDir = join(around, 'vecdo')
    onTestFinished(() => rmSync(around, { recursive: true, force: true }))
    const engine = await startEngine(
      dataDir,
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const secrets = new TaskSecrets(join(dataDir, 'secrets'))
    const [mine, theirs] = [randomUUID(), randomUUID()]
    secrets.keep(mine, { name: 'test-admin', value: 'own password', note: '', by: 'user' })
    secrets.keep(theirs, { name: 'test-admin', value: 'their password', note: '', by: 'user' })
    const own = secrets.pathOf(mine, 'test-admin')
    // And secrets that are in no data folder of an engine, which only `keepClosed` keeps closed.
    const elsewhere = new TaskSecrets(join(around, 'elsewhere'))
    for (const chat of [mine, theirs])
      elsewhere.keep(chat, { name: 'test-admin', value: 'a password', note: '', by: 'user' })
    keepClosed(elsewhere.root)
    const places = (of: TaskSecrets) => [of.folderOf(mine), of.folderOf(theirs), of.root, dataDir, around]
    const run = (script: string, of = secrets) => {
      const [own = '', ...others] = places(of)
      const [program = '', ...args] = macGuard(['/bin/sh', '-c', script, 'sh', own, ...others], [], [], [], [], null, [
        own,
      ])
      return spawnSync(program, args, { encoding: 'utf8' })
    }
    // The folder around them is open: a file can be made and changed there.
    expect(run('echo x > "$5/note" && echo y > "$5/note" && rm "$5/note"').status).toBe(0)
    expect(run('cat "$1/test-admin"').stdout).toBe('own password')
    expect(run('cat "$2/test-admin"').stdout).not.toContain('their password')
    for (const script of [
      'echo changed > "$1/test-admin"',
      'echo more >> "$1/test-admin"',
      'rm -f "$1/test-admin"',
      'echo x > "$1/new"',
      'ln -s /etc/hosts "$1/.secrets.json.new"',
      'mkdir "$1/folder"',
      'mkfifo "$1/pipe"',
      'echo x > mine && mv -f mine "$1/test-admin"',
      'mv "$1/test-admin" "$5/stolen"',
      'chmod 644 "$1/test-admin"',
      // Nor its flags, attributes and times, with which a file would stay when the engine removes it with its task.
      '/usr/bin/chflags hidden "$1/test-admin"',
      '/usr/bin/xattr -w com.example.note x "$1/test-admin"',
      '/usr/bin/touch -t 202001010000 "$1/test-admin"',
      'echo x > "$2/new"',
      'rm -rf "$2"',
      `ln -s /tmp "$3/${randomUUID()}"`,
      'mv "$3" "$5/moved"',
      'mv "$1" "$5/moved"',
    ]) {
      // From the open folder, where a script can make its own files, like the one it would put in the place of a secret.
      for (const of of [secrets, elsewhere]) {
        expect(run(`cd "$5" && ${script}`, of).status, `${script} in ${of.root}`).not.toBe(0)
      }
    }
    expect(readdirSync(around)).not.toContain('moved')
    expect(readdirSync(around)).not.toContain('stolen')
    for (const chat of [mine, theirs]) {
      expect(readFileSync(elsewhere.pathOf(chat, 'test-admin'), 'utf8')).toBe('a password')
      expect(readdirSync(elsewhere.folderOf(chat)).sort()).toEqual(['.secrets.json', 'test-admin'])
    }
    expect(readdirSync(elsewhere.root).sort()).toEqual([mine, theirs].sort())
    expect(readFileSync(own, 'utf8')).toBe('own password')
    expect(readFileSync(secrets.pathOf(theirs, 'test-admin'), 'utf8')).toBe('their password')
    expect(readdirSync(secrets.folderOf(mine)).sort()).toEqual(['.secrets.json', 'test-admin'])
    expect(readdirSync(secrets.root).sort()).toEqual([mine, theirs].sort())
    expect(statSync(own).mode & 0o777).toBe(0o600)
    // A link in the place of the folder of its own task, which only something outside the guard could put there, opens
    // nothing: the guard never goes through it to the secrets of another task.
    rmSync(secrets.folderOf(mine), { recursive: true })
    symlinkSync(secrets.folderOf(theirs), secrets.folderOf(mine))
    const through = run('cat "$1/test-admin"')
    expect(through.status).not.toBe(0)
    expect(through.stdout).not.toContain('their password')
  },
)

test.runIf(process.platform === 'darwin')(
  'only the keys of ssh that ssh-agent holds are closed in the guard, so that git over ssh works with the others',
  () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vh-')))
    const before = process.env.HOME
    const keys = sshAgent.keys
    process.env.HOME = home
    sshAgent.keys = () => ['ssh-ed25519 AAAAheld']
    onTestFinished(() => {
      process.env.HOME = before
      sshAgent.keys = keys
      rmSync(home, { recursive: true, force: true })
    })
    const ssh = join(home, '.ssh')
    mkdirSync(ssh)
    writeFileSync(join(ssh, 'id_ed25519'), 'held')
    writeFileSync(join(ssh, 'id_ed25519.pub'), 'ssh-ed25519 AAAAheld me@mac\n')
    // A key for GitHub of ~/.ssh/config that the agent does not hold, and one without its public half.
    writeFileSync(join(ssh, 'github'), 'github')
    writeFileSync(join(ssh, 'github.pub'), 'ssh-ed25519 AAAAother me@mac\n')
    writeFileSync(join(ssh, 'deploy'), 'deploy')
    writeFileSync(join(ssh, 'config'), 'Host github.com\n  IdentityFile ~/.ssh/github\n')
    const reads = (name: string) => {
      const [file = '', ...args] = macGuard(['/bin/cat', join(ssh, name)], [])
      return spawnSync(file, args, { encoding: 'utf8' }).status === 0
    }
    expect(reads('id_ed25519')).toBe(false)
    for (const name of ['id_ed25519.pub', 'github', 'github.pub', 'deploy', 'config'])
      expect(reads(name), name).toBe(true)
    // Without keys in the agent, git and ssh read the files of the keys themselves.
    sshAgent.keys = () => []
    expect(reads('id_ed25519')).toBe(true)
  },
)

// Only on the computers of CI, which GitHub sets CI=true on: making a keychain changes the list of keychains of the user,
// which is never done on a computer of a person.
test.runIf(process.platform === 'darwin' && process.env.CI === 'true')(
  'a keychain in the home folder can be read in the guard, as Claude Code, gh and git over https read their logins',
  () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vh-')))
    const before = process.env.HOME
    process.env.HOME = home
    const keychain = join(home, 'Library', 'Keychains', 'vecdo-test.keychain-db')
    mkdirSync(dirname(keychain), { recursive: true })
    const security = (...args: string[]) => execFileSync('/usr/bin/security', args, { encoding: 'utf8' })
    security('create-keychain', '-p', 'test', keychain)
    onTestFinished(() => {
      process.env.HOME = before
      try {
        security('delete-keychain', keychain)
      } catch {
        // It went with the folder.
      }
      rmSync(home, { recursive: true, force: true })
    })
    security('unlock-keychain', '-p', 'test', keychain)
    security('add-generic-password', '-a', 'vecdo', '-s', 'vecdo-guard-test', '-w', 'the login', keychain)
    const find = ['/usr/bin/security', 'find-generic-password', '-a', 'vecdo', '-s', 'vecdo-guard-test', '-w', keychain]
    const [file = '', ...args] = macGuard(find, [])
    expect(spawnSync(file, args, { encoding: 'utf8' }).stdout.trim()).toBe('the login')
  },
)

test.runIf(process.platform === 'darwin')(
  'files with passwords, keys and tokens and the cookies of browsers cannot be read in the guard, the rest can',
  () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'vh-')))
    const before = process.env.HOME
    process.env.HOME = home
    onTestFinished(() => {
      process.env.HOME = before
      rmSync(home, { recursive: true, force: true })
    })
    const files = {
      secret: [
        '.aws/credentials',
        '.aws/cli/cache/0123.json',
        '.aws/sso/cache/0123.json',
        '.aws/login/cache/0123.json',
        '.aws/boto/cache/0123.json',
        '.netrc',
        '.git-credentials',
        '.config/gcloud/application_default_credentials.json',
        '.azure/msal_token_cache.json',
        '.vault-token',
        '.pypirc',
        '.cargo/credentials.toml',
        '.terraform.d/credentials.tfrc.json',
        '.password-store/shop.gpg',
        '.gnupg/private-keys-v1.d/0123.key',
        'Library/Application Support/Google/Chrome/Default/Login Data',
        'Library/Application Support/Google/Chrome/Default/Login Data For Account',
        'Library/Application Support/Google/Chrome/Default/Login Data For Account-journal',
        'Library/Application Support/Google/Chrome/Default/Web Data',
        'Library/Application Support/Google/Chrome/Default/Account Web Data',
        'Library/Application Support/Google/Chrome/Profile 1/Cookies',
        'Library/Application Support/Firefox/Profiles/abc.default/logins.json',
        'Library/Application Support/Firefox/Profiles/abc.default/logins-backup.json',
      ],
      open: [
        ...['.aws/config', '.aws/cli/alias', 'notes.md'],
        'Library/Application Support/Google/Chrome/Default/Preferences',
        'Library/Application Support/Google/Chrome/Default/Cookies.txt',
      ],
    }
    for (const path of [...files.secret, ...files.open]) {
      mkdirSync(dirname(join(home, path)), { recursive: true })
      writeFileSync(join(home, path), 'x\n')
    }
    const reads = (path: string) => {
      const [file = '', ...args] = macGuard(['/bin/cat', join(home, path)], [])
      return spawnSync(file, args, { encoding: 'utf8' }).status === 0
    }
    for (const path of files.secret) expect(reads(path), path).toBe(false)
    for (const path of files.open) expect(reads(path), path).toBe(true)
  },
)

// On 2026-12-17 the merge of a task waited for hours on an empty `index.lock`: the `git status` of its reviewer had made
// it and could not take it away, because the guard let a new file be made anywhere and none be removed.
test.runIf(process.platform === 'darwin')(
  'git in the guard leaves no lock in a git folder that it may not write, and makes no hook there',
  () => {
    const folder = realpathSync(mkdtempSync(join(base, '.guard-test-')))
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
    const repository = join(folder, 'shop')
    const worktree = join(folder, 'task')
    const common = join(repository, '.git')
    const me = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-C', cwd, ...me, ...args], { encoding: 'utf8', stdio: 'pipe' })
    mkdirSync(repository)
    git(repository, 'init', '--quiet', '--initial-branch=main')
    writeFileSync(join(repository, 'a.txt'), 'one\n')
    git(repository, 'add', '.')
    git(repository, 'commit', '--quiet', '-m', 'First')
    git(repository, 'worktree', 'add', '--quiet', '-b', 'task', worktree)
    writeFileSync(join(worktree, 'a.txt'), 'task\n')
    git(worktree, 'commit', '--quiet', '-am', 'Task')
    writeFileSync(join(repository, 'b.txt'), 'main\n')
    git(repository, 'add', '.')
    git(repository, 'commit', '--quiet', '-m', 'Main')
    git(worktree, 'merge', '--quiet', '--no-edit', 'main')
    git(repository, 'remote', 'add', 'origin', repository)
    // A branch that nothing has merged, so that the tree of its merge is not there yet.
    git(repository, 'branch', 'other', 'main~1')
    const elsewhere = join(folder, 'elsewhere')
    mkdirSync(elsewhere)
    execFileSync('git', ['-C', repository, 'worktree', 'add', '--quiet', elsewhere, 'other'], { stdio: 'pipe' })
    writeFileSync(join(elsewhere, 'c.txt'), 'other\n')
    git(elsewhere, 'add', '.')
    git(elsewhere, 'commit', '--quiet', '-m', 'Other')
    const made = () =>
      execFileSync('/usr/bin/find', [common, '-name', '*.lock', '-o', '-path', '*/hooks/pre-commit'], {
        encoding: 'utf8',
      }).trim()
    // A reviewer: nothing of the task is open, also not its git folder.
    const guarded = (...command: string[]) => {
      const [file = '', ...args] = macGuard(command, [])
      const { status, stdout, stderr } = spawnSync(file, args, { cwd: worktree, encoding: 'utf8' })
      return { ok: status === 0, said: `${stdout}${stderr}` }
    }

    // git takes the lock to write down what it found, when the index is as it was and when it is behind the files.
    for (const stale of [false, true]) {
      if (stale) writeFileSync(join(worktree, 'a.txt'), 'changed\n')
      const status = guarded('git', 'status', '--short')
      expect(status).toEqual({ ok: true, said: stale ? ' M a.txt\n' : '' })
      expect(guarded('git', 'diff', '--stat').ok).toBe(true)
      expect(made()).toBe('')
    }
    // What writes for sure fails as it did, and leaves nothing either.
    expect(guarded('git', 'add', '--all').ok).toBe(false)
    expect(guarded('git', ...me, 'stash').ok).toBe(false)
    expect(guarded('git', 'fetch', 'origin').ok).toBe(false)
    expect(guarded('git', 'worktree', 'add', '--detach', join(tmpdir(), `vecdo-lock-${process.pid}`)).ok).toBe(false)
    expect(guarded('/bin/sh', '-c', `echo evil > '${common}/hooks/pre-commit'`).ok).toBe(false)
    expect(guarded('/bin/sh', '-c', `echo x > '${common}/worktrees/task/index.lock'`).ok).toBe(false)
    expect(made()).toBe('')
    // What a reviewer reads with still works, also where git keeps what it works out among its objects.
    expect(guarded('git', 'log', '--format=%s', '-1').said).toBe("Merge branch 'main' into task\n")
    const merged = guarded('git', 'merge-tree', '--write-tree', 'HEAD', 'other')
    expect(merged.ok).toBe(true)
    // It wrote that tree, which no commit has: among the objects, where it stays until the next gc.
    const [tree = ''] = merged.said.split('\n')
    expect(git(repository, 'cat-file', '-t', tree)).toBe('tree\n')
    expect(git(repository, 'rev-list', '--all', '--format=%T', '--no-commit-header')).not.toContain(tree)
    expect(guarded('git', 'show', '--remerge-diff', '--format=%s', 'HEAD').ok).toBe(true)
    // A new file elsewhere is still made, like the cache of a tool, also where a name only looks like git's: the dot
    // of `.git` is a dot, and `.github` and `.gitignore` are no git folder.
    for (const place of ['', 'widgit/', 'legit/', 'git/', 'fix-git/src/', '.github/']) {
      mkdirSync(join(folder, place), { recursive: true })
      expect(guarded('/bin/sh', '-c', `echo x > '${folder}/${place}new.txt'`).ok, place).toBe(true)
    }
    expect(guarded('/bin/sh', '-c', `echo x > '${folder}/.gitignore' && mkdir '${folder}/agit'`).ok).toBe(true)
    // But not in a folder whose name ends with `.git`, like a bare repository, nor as a new `.git` anywhere.
    mkdirSync(join(folder, 'shop.git'))
    expect(guarded('/bin/sh', '-c', `echo x > '${folder}/shop.git/new.txt'`).ok).toBe(false)
    expect(guarded('/bin/sh', '-c', `mkdir '${folder}/widgit/.git'`).ok).toBe(false)
    // So the agent of the task goes on: outside the guard, as with Full access, and in it with its git folder open.
    git(worktree, 'add', '--all')
    git(worktree, 'commit', '--quiet', '-m', 'Goes on')
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', 'echo more > c.txt && git add c.txt'], [worktree, common])
    expect(spawnSync(file, args, { cwd: worktree }).status).toBe(0)
    expect(made()).toBe('')
  },
)

// A git folder that is not named `.git`, like the `.bare` beside its worktrees. One that only looks, like a reviewer, gets
// the guard with the folder of the task (`guardFor`), whose git folder is closed as git finds it from there.
test.runIf(process.platform === 'darwin')(
  'one that only looks makes no lock and no hook in the git folder of its task, whatever that is called',
  () => {
    const folder = realpathSync(mkdtempSync(join(base, '.guard-test-')))
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
    const source = join(folder, 'source')
    const bare = join(folder, 'shop', '.bare')
    const worktree = join(folder, 'shop', 'main')
    const me = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-C', cwd, ...me, ...args], { encoding: 'utf8', stdio: 'pipe' })
    mkdirSync(source)
    git(source, 'init', '--quiet', '--initial-branch=main')
    writeFileSync(join(source, 'a.txt'), 'one\n')
    git(source, 'add', '.')
    git(source, 'commit', '--quiet', '-m', 'One')
    git(source, 'branch', 'other')
    git(folder, 'clone', '--quiet', '--bare', source, bare)
    git(bare, 'worktree', 'add', '--quiet', worktree, 'main')
    writeFileSync(join(worktree, 'b.txt'), 'main\n')
    git(worktree, 'add', '.')
    git(worktree, 'commit', '--quiet', '-m', 'Main')
    const made = () =>
      execFileSync('/usr/bin/find', [bare, '-name', '*.lock', '-o', '-path', '*/hooks/pre-commit'], {
        encoding: 'utf8',
      }).trim()
    const run = (guard: Guard, ...command: string[]) => {
      const [file = '', ...args] = guard(command, [])
      const { status, stdout, stderr } = spawnSync(file, args, { cwd: worktree, encoding: 'utf8' })
      return { ok: status === 0, said: `${stdout}${stderr}` }
    }
    const looking = guardFor(macGuard, { readOnly: true, unguarded: false, cwd: worktree })
    const sh = (script: string) => run(looking, '/bin/sh', '-c', script).ok

    // The lock of the index by its name, also for what does not say where it works, like an agent of another task.
    expect(run(macGuard, 'git', 'status', '--short')).toEqual({ ok: true, said: '' })
    expect(run(looking, 'git', 'status', '--short')).toEqual({ ok: true, said: '' })
    expect(made()).toBe('')
    expect(sh(`echo evil > '${bare}/hooks/pre-commit'`)).toBe(false)
    expect(sh(`echo x > '${bare}/HEAD.lock'`)).toBe(false)
    expect(sh(`echo x > '${bare}/packed-refs.lock'`)).toBe(false)
    expect(sh(`echo x > '${bare}/refs/heads/main.lock'`)).toBe(false)
    expect(sh(`echo x > '${bare}/objects/maintenance.lock'`)).toBe(false)
    expect(sh(`echo x > '${bare}/worktrees/main/ORIG_HEAD'`)).toBe(false)
    expect(run(looking, 'git', ...me, 'commit', '--quiet', '--allow-empty', '-m', 'No').ok).toBe(false)
    expect(run(looking, 'git', 'branch', 'new').ok).toBe(false)
    expect(made()).toBe('')
    // What it reads with works, also where git writes among its objects.
    const merged = run(looking, 'git', 'merge-tree', '--write-tree', 'HEAD', 'other')
    expect(merged.ok).toBe(true)
    expect(git(bare, 'cat-file', '-t', merged.said.split('\n')[0] ?? '')).toBe('tree\n')
    // And the task goes on.
    git(worktree, 'commit', '--quiet', '--allow-empty', '-m', 'Goes on')
  },
)
