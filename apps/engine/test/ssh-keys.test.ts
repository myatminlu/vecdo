import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { macGuard, sshAgent } from '../src/guard.ts'
import { closable, SshKeys, sshSettings } from '../src/ssh-keys.ts'
import { temporaryFolder } from './helpers.ts'

// Every key here is made for its test, in a home folder of its own, and every program gets its files by their whole
// paths: ssh-add and ssh take the home folder from the system, not from HOME, so without a path they would look at the
// keys of whoever runs the tests.

const unix = test.skipIf(process.platform === 'win32')
const mac = test.runIf(process.platform === 'darwin')

/** A home folder with the keys `names`, and `more` files in it by their paths. A name with `+` has a passphrase. */
function home(names: string[], more: Record<string, string> = {}): { folder: string; key: (name: string) => string } {
  const folder = temporaryFolder()
  const key = (name: string) => join(folder, '.ssh', name)
  mkdirSync(join(folder, '.ssh'), { mode: 0o700 })
  for (const name of names) make(key(name.replace('+', '')), name.includes('+') ? 'made up' : '')
  for (const [path, text] of Object.entries(more)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text, { mode: 0o600 })
  }
  return { folder, key }
}

const make = (file: string, passphrase = '') =>
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-C', 'a test', '-f', file], { stdio: 'pipe' })

/** The keys of that home folder in an agent of Vecdo. */
async function held(folder: string, user: string | null = null): Promise<SshKeys> {
  const keys = new SshKeys({ folder: join(temporaryFolder(), 's'), home: folder, user: () => user, system: '/none' })
  onTestFinished(() => keys.close())
  await keys.start()
  return keys
}

/**
 * What a program that gets the text says, and how it ends. Never with spawnSync: the socket is served by this process,
 * which would wait for the program while the program waits for it.
 */
function run(command: string[], more: Record<string, string> = {}): Promise<{ code: number | null; said: string }> {
  const [file = '', ...args] = command
  return new Promise((done) => {
    const child = spawn(file, args, { env: { ...process.env, SSH_ASKPASS_REQUIRE: 'never', ...more }, timeout: 30_000 })
    let said = ''
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (chunk: Buffer) => {
        said += chunk.toString('utf8')
      })
    child.on('close', (code) => done({ code, said }))
    child.stdin.on('error', () => {})
    child.stdin.end('a text to sign')
  })
}
const ask = (socket: string, ...command: string[]) => run(command, { SSH_AUTH_SOCK: socket })
const listed = async (socket: string) => (await ask(socket, 'ssh-add', '-L')).said.trim().split('\n')

/**
 * Whether the text can be signed with the key. By its public half, which is copied away from it, because ssh-keygen would
 * else read the key beside it where the agent does not have it; or by the name of a key that is closed.
 */
async function signs(socket: string, file: string): Promise<boolean> {
  const folder = temporaryFolder()
  const alone = join(folder, 'alone.pub')
  if (file.endsWith('.pub')) copyFileSync(file, alone)
  const by = file.endsWith('.pub') ? alone : file
  const signed = await ask(socket, 'ssh-keygen', '-Y', 'sign', '-f', by, '-n', 'test')
  if (signed.code !== 0) return false
  const signature = join(folder, 'signature')
  writeFileSync(signature, signed.said.slice(signed.said.indexOf('-----BEGIN')))
  return (await run(['ssh-keygen', '-Y', 'check-novalidate', '-n', 'test', '-s', signature])).code === 0
}

unix(
  'a key without a passphrase signs through the agent of Vecdo once nothing can read its file any more',
  async () => {
    const { folder, key } = home(['id_ed25519', 'locked+'], { '.ssh/notes': 'no key', '.ssh/config': 'Host *\n' })
    const now = (await held(folder)).now()
    // Not the one with a passphrase, which ssh may have from the keychain, nor what is no key.
    expect(now?.files).toEqual([key('id_ed25519')])
    const socket = now?.socket ?? ''
    expect(statSync(socket).mode & 0o777).toBe(0o600)
    expect(statSync(dirname(socket)).mode & 0o777).toBe(0o700)

    chmodSync(key('id_ed25519'), 0o000) // as the guard closes it
    expect(await signs(socket, key('id_ed25519.pub'))).toBe(true)
    // Also by the name of the closed file itself, as the settings of ssh and git have it.
    expect(await signs(socket, key('id_ed25519'))).toBe(true)
    // The controls: without the agent there is nothing to sign with, and it has only what it was given.
    expect(await signs('/none', key('id_ed25519.pub'))).toBe(false)
    expect(await signs(socket, key('locked.pub'))).toBe(false)
  },
)

unix('through the socket keys are listed and sign, and nothing else, also not in the agent of the user', async () => {
  const { folder, key } = home(['id_ed25519'])
  const [theirs, other] = [home(['user']), home(['other'])]
  // Two agents of the user, one behind the other, with a key that is in no file of this ~/.ssh, as with a password
  // manager.
  const users = (await held(theirs.folder)).now()?.socket ?? ''
  const socket = (await held(folder, users)).now()?.socket ?? ''
  const both = await listed(socket)
  expect(both).toHaveLength(2)
  // First that of the user, which ssh offered before there was another one.
  expect(both[0]).toBe((await listed(users))[0])
  expect(await signs(socket, theirs.key('user.pub'))).toBe(true)
  expect(await signs(socket, key('id_ed25519.pub'))).toBe(true)

  const others = [['-q', other.key('other')], ['-D'], ['-d', key('id_ed25519.pub')], ['-d', theirs.key('user.pub')]]
  for (const args of others) expect((await ask(socket, 'ssh-add', ...args)).code, args.join(' ')).not.toBe(0)
  expect(await listed(socket)).toEqual(both)
})

unix('what is no message of an agent ends only its own connection', async () => {
  const { folder, key } = home(['id_ed25519'])
  const socket = (await held(folder)).now()?.socket ?? ''
  const answers = (bytes: number[]) =>
    new Promise<string>((done) => {
      const client = connect(socket, () => client.write(Buffer.from(bytes)))
      client.on('data', (data) => {
        done(data.toString('hex'))
        client.destroy()
      })
      client.on('close', () => done('closed'))
      client.on('error', () => done('closed'))
    })
  const failure = '0000000105'
  expect(await answers([255, 255, 255, 255, 11])).toBe('closed') // longer than any message
  expect(await answers([0, 0, 0, 0])).toBe('closed')
  expect(await answers([0, 0, 0, 5, 13, 255, 255, 255, 255])).toBe(failure) // a key longer than its message
  expect(await answers([0, 0, 0, 1, 19])).toBe(failure) // take all keys away
  expect(await answers([0, 0, 0, 1, 200])).toBe(failure) // what nobody knows
  expect(await signs(socket, key('id_ed25519.pub'))).toBe(true)
})

unix('where ssh would ask another agent, no file is closed', async () => {
  const open = async (more: Record<string, string>) => (await held(home(['id_ed25519'], more).folder)).now() === null
  expect(await open({ '.ssh/config': 'Host *\n  IdentityAgent "~/Library/some app/agent.sock"\n' })).toBe(true)
  expect(await open({ '.ssh/config': 'Include more/*\n', '.ssh/more/one': 'identityagent=none\n' })).toBe(true)
  expect(await open({ '.ssh/config': 'Include %d/more\n' })).toBe(true) // which file, only ssh knows
  expect(await open({ '.zshrc': 'export SSH_AUTH_SOCK=~/.agent.sock\n' })).toBe(true)
  // The controls: the same agent, an include that is not there, and one with something else.
  expect(await open({ '.ssh/config': 'IdentityAgent SSH_AUTH_SOCK\n' })).toBe(false)
  expect(await open({ '.ssh/config': 'Include ~/.orbstack/ssh/config\n', '.zshrc': 'export EDITOR=vim\n' })).toBe(false)
  expect(await open({ '.ssh/config': 'Include more/*\n', '.ssh/more/one': 'Host a\n  User b\n' })).toBe(false)
})

test('the settings of ssh are read with all that they include, once, whatever host they are for', () => {
  const folder = temporaryFolder()
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  write(
    '.ssh/config',
    '# IdentityAgent no\nHost a\n\tIdentitiesOnly=Yes\r\nInclude "more/one two" more/x*\nInclude config\n',
  )
  write('.ssh/more/one two', 'IDENTITYAGENT "a b"\n')
  write('.ssh/more/x1', 'User one\n')
  write('system', 'User = two\n')
  const settings = sshSettings(folder, join(folder, 'system'))
  expect(settings?.get('identitiesonly')).toEqual(['yes'])
  expect(settings?.get('identityagent')).toEqual(['a b'])
  expect(settings?.get('user')).toEqual(['one', 'two'])
  write('system', 'Include ~somebody/config\n')
  expect(sshSettings(folder, join(folder, 'system'))).toBeNull()
})

test('a file is closed only when ssh finds its key in an agent without it', () => {
  const isElsewhere = (file: string) => /locked|stick/.test(file)
  const has = (halves: Record<string, string | null>, more: object = {}) =>
    closable({
      loaded: Object.keys(halves).filter((file) => !isElsewhere(file)),
      halves: new Map(Object.entries(halves)),
      held: new Set(Object.entries(halves).flatMap(([file, half]) => (isElsewhere(file) ? [] : [half ?? file]))),
      ...{ users: new Set<string>(), identitiesOnly: false, ...more },
    })
  expect(has({ a: 'A', pem: null, locked: 'L' })).toEqual(['a', 'pem'])
  // With IdentitiesOnly ssh asks the agent only for a key whose public half it knows.
  expect(has({ a: 'A', pem: null }, { identitiesOnly: true })).toEqual(['a'])
  // Two that ssh could not tell apart, like one for each account on GitHub.
  expect(has({ a: 'A', work: null, home: null })).toEqual(['a'])
  // The public half of another key beside it.
  expect(has({ a: 'A', wrong: 'W' }, { held: new Set(['A', 'X']) })).toEqual(['a'])
  // More keys than a server lets ssh try: all of them it finds by their halves, and else none is closed.
  const many = { a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', f: 'F' }
  expect(has(many)).toHaveLength(6)
  expect(has({ ...many, pem: null })).toEqual([])
  expect(has({ ...many, stick: 'sk-S' })).toEqual([])
  expect(has({ ...many, locked: 'L' })).toEqual([])
  // But one with a passphrase that the agent of the user has.
  expect(has({ ...many, locked: 'L' }, { users: new Set(['L']) })).toHaveLength(6)
})

unix('a key that is made later is held at the next look, and one that is gone is not any more', async () => {
  const { folder, key } = home(['one'])
  const keys = await held(folder)
  expect(keys.now()?.files).toEqual([key('one')])
  make(key('two'))
  rmSync(key('one'))
  rmSync(key('one.pub'))
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 })
  onTestFinished(() => void vi.useRealTimers())
  keys.now()
  await vi.waitFor(() => expect(keys.now()?.files).toEqual([key('two')]), { timeout: 10_000 })
  const socket = keys.now()?.socket ?? ''
  expect(await signs(socket, key('two.pub'))).toBe(true)
  expect(await listed(socket)).toHaveLength(1)
})

unix(
  'when the agent of Vecdo is not there any more, the next question brings it back, also for commands that run',
  async () => {
    const { folder, key } = home(['one'])
    const keys = await held(folder)
    const socket = keys.now()?.socket ?? ''
    const own = () => readdirSync(dirname(socket)).filter((name) => name.startsWith('own-'))
    const [first = ''] = own()
    rmSync(join(dirname(socket), first)) // nothing can ask it any more, as when it was ended
    expect(await signs(socket, key('one.pub'))).toBe(false)
    await vi.waitFor(async () => expect(await signs(socket, key('one.pub'))).toBe(true), { timeout: 10_000 })
    expect(own()).toHaveLength(1)
    expect(own()).not.toContain(first)
  },
)

unix('at its end the keys are gone with the agent, and what another engine left is cleaned up', async () => {
  const { folder } = home(['id_ed25519'])
  const at = join(temporaryFolder(), 's')
  mkdirSync(at)
  // Of an engine that was killed: no process has a number this big.
  for (const name of ['agent-99999999', 'own-99999999-0']) writeFileSync(join(at, name), '')
  const keys = new SshKeys({ folder: at, home: folder, user: () => null, system: '/none' })
  onTestFinished(() => keys.close())
  await keys.start()
  expect(readdirSync(at).sort()).toEqual([`agent-${process.pid}`, `own-${process.pid}-0`])
  const socket = keys.now()?.socket ?? ''
  expect((await ask(socket, 'ssh-add', '-l')).code).toBe(0)
  await keys.close()
  expect(readdirSync(at)).toEqual([])
  expect((await ask(socket, 'ssh-add', '-l')).code).toBe(2) // no agent
})

unix('where the agent cannot be, all goes on without it', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => said.mockRestore())
  const { folder } = home(['id_ed25519'])
  const keys = new SshKeys({ folder: join(temporaryFolder(), 'x'.repeat(100)), home: folder, user: () => null })
  await keys.start()
  expect(keys.now()).toBeNull()
  expect(said).toHaveBeenCalledOnce()
  await keys.close()
})

/** A command in the guard of a Mac, in that home folder. `open`: the folders that it may change. */
function guarded(folder: string, keys: SshKeys, command: string[], open: string[] = []): string[] {
  const [before, own] = [process.env.HOME, sshAgent.own]
  process.env.HOME = folder
  sshAgent.own = () => keys.now()
  try {
    return macGuard(command, open)
  } finally {
    process.env.HOME = before
    sshAgent.own = own
  }
}

mac('the guard closes the file of a key that the agent of Vecdo holds, and gives its commands that agent', async () => {
  const { folder, key } = home(['github', 'locked+'])
  const keys = await held(folder)
  // What is in it, also where the system keeps that beside the file. That it is there ssh has to see.
  const closes = (profile: string, file: string) =>
    profile
      .split('\n')
      .some(
        (rule) =>
          rule.startsWith('(deny file-read-data file-read-xattr ') &&
          rule.includes(`(literal ${JSON.stringify(file)})`),
      )
  const [, , profile = '', ...rest] = guarded(folder, keys, ['/usr/bin/true'])
  expect(closes(profile, key('github'))).toBe(true)
  expect(closes(profile, key('github.pub'))).toBe(false)
  expect(closes(profile, key('locked'))).toBe(false)
  expect(rest).toContain(`SSH_AUTH_SOCK=${keys.now()?.socket}`)
  // The control: without that agent the file is open, as git and ssh have to read it then.
  await keys.close()
  const [, , without = '', ...plain] = guarded(folder, keys, ['/usr/bin/true'])
  expect(closes(without, key('github'))).toBe(false)
  expect(plain.join(' ')).not.toContain('SSH_AUTH_SOCK=')
})

// What the kernel makes of it. No sandbox starts in another one, so this one fails in a task of Vecdo.
mac('in the guard a key without a passphrase cannot be read, and still signs', async () => {
  const { folder, key } = home(['github'])
  const keys = await held(folder)
  const inGuard = (...command: string[]) => run(guarded(folder, keys, command))
  expect((await inGuard('/bin/cat', key('github.pub'))).code).toBe(0)
  const task = temporaryFolder()
  const inTask = (line: string) =>
    run(guarded(folder, keys, ['/bin/sh', '-c', `cd "$1" && ${line}`, 'sh', task, key('github')], [task]))
  // Itself, as a copy, as a clone, and by another name.
  for (const line of [
    'cat "$2"',
    'cp "$2" copy && cat copy',
    'cp -c "$2" clone && cat clone',
    'ln "$2" hard && cat hard',
    'ln -s "$2" soft && cat soft',
    'mv "$2" moved && cat moved',
  ]) {
    const read = await inTask(line)
    expect(read.code, line).not.toBe(0)
    expect(read.said, line).not.toContain('PRIVATE KEY')
  }
  // The control: its public half is copied, cloned and linked there, and that the key is there can be seen, as ssh has to.
  expect(
    (await inTask('cp "$2.pub" copy && cp -c "$2.pub" clone && ln -s "$2.pub" link && cat copy clone link')).code,
  ).toBe(0)
  expect((await inTask('stat "$2"')).code).toBe(0)
  const signed = await inGuard('/usr/bin/ssh-keygen', '-Y', 'sign', '-f', key('github.pub'), '-n', 'test')
  expect(signed.said).toContain('-----BEGIN SSH SIGNATURE-----')
  // The agent itself, behind the socket of the guard, is not reached: there a key could be added or taken away.
  const at = dirname(keys.now()?.socket ?? '')
  const own = join(at, readdirSync(at).find((name) => name.startsWith('own-')) ?? '')
  expect(existsSync(own)).toBe(true)
  const there = await inGuard('/usr/bin/env', `SSH_AUTH_SOCK=${own}`, '/usr/bin/ssh-add', '-l')
  expect(there.code).toBe(2)
})

/** A server of ssh of this test alone, for the user who runs it, who signs in with `half`. Its port, `null` without one. */
async function serverFor(half: string): Promise<number | null> {
  const folder = temporaryFolder()
  const host = join(folder, 'host')
  make(host)
  copyFileSync(half, join(folder, 'authorized'))
  const port = await new Promise<number>((done) => {
    const free = createServer().listen(0, '127.0.0.1', () => {
      const address = free.address()
      free.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
  const settings = [
    ...[
      `Port ${port}`,
      'ListenAddress 127.0.0.1',
      `HostKey ${host}`,
      `AuthorizedKeysFile ${join(folder, 'authorized')}`,
    ],
    ...['PidFile none', 'UsePAM no', 'StrictModes no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no'],
  ]
  writeFileSync(join(folder, 'config'), settings.join('\n'))
  const server = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', join(folder, 'config')], { stdio: 'ignore' })
  server.on('error', () => {})
  onTestFinished(() => void server.kill())
  for (const ends = Date.now() + 10_000; Date.now() < ends; await new Promise((again) => setTimeout(again, 100))) {
    const there = await new Promise<boolean>((done) => {
      const trial = connect(port, '127.0.0.1', () => done(trial.destroy().destroyed))
      trial.once('error', () => done(false))
    })
    if (there) return port
  }
  return null
}

// The whole way, as git goes it. Only in the CI, because it starts a server of ssh, which no test does on a computer of
// somebody.
test.runIf(process.platform === 'darwin' && process.env.CI === 'true')(
  'in the guard git pushes over ssh with a key whose file it cannot read',
  async (context) => {
    const { folder, key } = home(['id_ed25519'])
    const port = await serverFor(key('id_ed25519.pub'))
    const [work, bare] = [join(temporaryFolder(), 'work'), join(temporaryFolder(), 'bare.git')]
    const git = (...args: string[]) => execFileSync('git', args, { stdio: 'pipe' }).toString().trim()
    git('init', '-q', '--bare', bare)
    git('init', '-q', '-b', 'main', work)
    const person = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']
    git('-C', work, ...person, 'commit', '-q', '--allow-empty', '-m', 'one')
    // By the key alone that is named, with nothing of the computer that runs the test.
    const ssh = ['/usr/bin/ssh', '-F', '/dev/null', '-i', key('id_ed25519'), '-o', 'IdentitiesOnly=yes']
    for (const option of ['BatchMode=yes', 'StrictHostKeyChecking=no', 'UserKnownHostsFile=/dev/null'])
      ssh.push('-o', option)
    const pushes = (branch: string) => [
      ...['/usr/bin/env', `GIT_SSH_COMMAND=${ssh.join(' ')}`, 'git', '-C', work, 'push', '-q'],
      ...[`ssh://${userInfo().username}@127.0.0.1:${port}${bare}`, `main:${branch}`],
    ]
    // The control: this computer lets a server be tried, and the key opens it where its file can be read.
    const free = port === null ? { code: 1, said: 'no server' } : await run(pushes('free'))
    if (free.code !== 0) return context.skip(`No server of ssh could be tried here: ${free.said}`)

    const keys = await held(folder)
    const pushed = await run(guarded(folder, keys, pushes('guarded'), [work]))
    expect(pushed.code, pushed.said).toBe(0)
    expect(git('-C', bare, 'rev-parse', 'guarded')).toBe(git('-C', work, 'rev-parse', 'main'))
    // Without the agent the file stays closed for a command that began before, and nothing signs in: it was the agent.
    const command = guarded(folder, keys, pushes('without'), [work])
    await keys.close()
    expect((await run(command)).code).not.toBe(0)
  },
  60_000,
)
