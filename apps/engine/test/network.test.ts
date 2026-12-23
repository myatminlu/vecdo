import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { type AddressInfo, createServer, type Server, type Socket, connect as tcp } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { networkEnvironment } from '../src/guard.ts'
import { bypasses, isThisComputer, Network, type NetworkOptions, type Reached } from '../src/network.ts'
import { connect, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

/** A server on 127.0.0.1 that answers each line with `echo:` and the line, and keeps what it was sent. */
async function echoServer(): Promise<{ port: number; heard: string[] }> {
  const heard: string[] = []
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.on('data', (chunk: Buffer) => {
      heard.push(chunk.toString('latin1'))
      socket.write(`echo:${chunk.toString('latin1')}`)
    })
  })
  return { port: await listen(server), heard }
}

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(() => void server.close())
  return (server.address() as AddressInfo).port
}

/** A Network whose kept rows the test reads, closed when the test ends. */
function network(options: NetworkOptions = {}): { net: Network; kept: Map<string, Reached[]> } {
  const kept = new Map<string, Reached[]>()
  const net = new Network({
    keep: (workspaceId, rows) =>
      kept.set(workspaceId, [...(kept.get(workspaceId) ?? []), ...rows.map((row) => ({ ...row }))]),
    ...options,
  })
  onTestFinished(() => net.closeAll())
  return { net, kept }
}

/** Connects to the proxy at `address` and sends `head`; resolves with the socket and all it has said so far. */
async function ask(address: string, head: string): Promise<{ socket: Socket; said: () => string }> {
  const [host = '', port = ''] = address.split(':')
  const socket = tcp({ host, port: Number(port) })
  onTestFinished(() => void socket.destroy())
  let said = ''
  socket.on('data', (chunk: Buffer) => {
    said += chunk.toString('latin1')
  })
  await once(socket, 'connect')
  socket.write(head)
  return { socket, said: () => said }
}

const open = { refuses: () => false }

test('a program of the guard reaches a host through CONNECT, and the task keeps the host with what went through', async () => {
  const echo = await echoServer()
  const { net, kept } = network(open)
  const address = await net.open('task-1')
  expect(address).toMatch(/^127\.0\.0\.1:\d+$/)

  const { socket, said } = await ask(address, `CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\nHost: x\r\n\r\nhi`)
  await vi.waitFor(() => expect(said()).toBe('HTTP/1.1 200 Connection Established\r\n\r\necho:hi'))
  // Kept while the connection is still open, as a program in the guard can end without closing it.
  const total = () => {
    const rows = kept.get('task-1') ?? []
    const sum = (field: 'connections' | 'sent' | 'received' | 'refused') =>
      rows.reduce((all, row) => all + row[field], 0)
    return { connections: sum('connections'), sent: sum('sent'), received: sum('received'), refused: sum('refused') }
  }
  await vi.waitFor(() => expect(total()).toEqual({ connections: 1, sent: 2, received: 'echo:hi'.length, refused: 0 }), {
    timeout: 5_000,
  })
  expect(new Set(kept.get('task-1')?.map(({ host, port }) => `${host}:${port}`))).toEqual(
    new Set([`127.0.0.1:${echo.port}`]),
  )
  socket.end()
  // What went to the server was only what the program sent after its question.
  expect(echo.heard).toEqual(['hi'])
})

test('each task has a proxy of its own, and asking again gives the same one', async () => {
  const { net } = network()
  const first = await net.open('task-1')
  expect(await net.open('task-1')).toBe(first)
  expect(await net.open('task-2')).not.toBe(first)
  // Of the engine, for what runs for no task.
  expect(await net.open(null)).not.toBe(first)
})

test('Vecdo does not connect a program of the guard to this computer itself, also by a name, and counts it', async () => {
  const echo = await echoServer()
  const { net, kept } = network()
  const address = await net.open('task-1')
  for (const target of [
    `127.0.0.1:${echo.port}`,
    `localhost:${echo.port}`,
    `[::1]:${echo.port}`,
    '169.254.169.254:80',
  ]) {
    const { said } = await ask(address, `CONNECT ${target} HTTP/1.1\r\n\r\n`)
    await vi.waitFor(() => expect(said()).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/))
    expect(said()).toContain('which is this computer itself')
  }
  expect(echo.heard).toEqual([])
  await vi.waitFor(() => expect(kept.get('task-1')?.reduce((sum, row) => sum + row.refused, 0)).toBe(4), {
    timeout: 5_000,
  })
})

test('a plain http request goes to the host as a request of its own, without what was meant for the proxy', async () => {
  const echo = await echoServer()
  const { net } = network(open)
  const head = [
    `GET http://127.0.0.1:${echo.port}/path?q=1 HTTP/1.1`,
    `Host: 127.0.0.1:${echo.port}`,
    'Proxy-Connection: keep-alive',
    'Proxy-Authorization: Basic c2VjcmV0',
    'Accept: */*',
    '',
    '',
  ].join('\r\n')
  await ask(await net.open('task-1'), head)
  await vi.waitFor(() => expect(echo.heard.join('')).toContain('\r\n\r\n'))
  const sent = echo.heard.join('')
  expect(sent.startsWith('GET /path?q=1 HTTP/1.1\r\n')).toBe(true)
  expect(sent).toContain('Accept: */*\r\n')
  expect(sent).toContain('Connection: close\r\n')
  expect(sent).not.toMatch(/proxy-/i)
})

test('what the proxy cannot do it says, like a host that has no address', async () => {
  const { net } = network()
  const address = await net.open('task-1')
  const unknown = await ask(address, 'CONNECT no-such-host.invalid:443 HTTP/1.1\r\n\r\n')
  // It says so once the resolver of the computer has answered, which took more than a second on a Mac of GitHub.
  await vi.waitFor(
    () =>
      expect(unknown.said()).toMatch(/^HTTP\/1\.1 502 Bad Gateway[\s\S]*Could not resolve host no-such-host\.invalid/),
    { timeout: 30_000 },
  )
  const https = await ask(address, 'GET https://example.com/ HTTP/1.1\r\n\r\n')
  await vi.waitFor(() => expect(https.said()).toMatch(/^HTTP\/1\.1 400 Bad Request/))
})

test('through the proxy of the user, with its sign-in, but not for the hosts of NO_PROXY', async () => {
  const echo = await echoServer()
  // The user's proxy: another Network, which keeps what it was asked for.
  const asked: string[] = []
  const upstream = createServer((socket) => {
    socket.once('data', (chunk: Buffer) => {
      asked.push(chunk.toString('latin1'))
      const target = /^CONNECT (\S+)/.exec(chunk.toString('latin1'))?.[1] ?? ''
      const [host = '', port = ''] = target.split(':')
      const onward = tcp({ host, port: Number(port) }, () => {
        socket.write('HTTP/1.1 200 OK\r\n\r\n')
        socket.pipe(onward)
        onward.pipe(socket)
      })
      onward.on('error', () => socket.destroy())
    })
    socket.on('error', () => {})
  })
  const upstreamPort = await listen(upstream)
  const { net } = network({
    ...open,
    upstream: `http://me%40corp:p%3Ass@127.0.0.1:${upstreamPort}`,
    noProxy: 'internal.corp',
  })
  const { said } = await ask(await net.open('task-1'), `CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\n\r\nhi`)
  await vi.waitFor(() => expect(said()).toBe('HTTP/1.1 200 Connection Established\r\n\r\necho:hi'))
  expect(asked[0]).toContain(`CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\n`)
  expect(asked[0]).toContain(`Proxy-Authorization: Basic ${Buffer.from('me@corp:p:ss').toString('base64')}\r\n`)
  expect(bypasses('db.internal.corp', 'internal.corp')).toBe(true)
})

test('a sign-in of the proxy of the user with a % that starts no code goes as it is, and never takes the engine down', async () => {
  // The user's proxy: answers each question, and keeps it.
  const asked: string[] = []
  const upstream = createServer((socket) => {
    socket.once('data', (chunk: Buffer) => {
      asked.push(chunk.toString('latin1'))
      socket.end(
        chunk.toString('latin1').startsWith('CONNECT ') ? 'HTTP/1.1 200 OK\r\n\r\n' : 'HTTP/1.1 200 OK\r\n\r\nok',
      )
    })
    socket.on('error', () => {})
  })
  const upstreamPort = await listen(upstream)
  const { net } = network({ ...open, upstream: `http://me:50%off@127.0.0.1:${upstreamPort}` })
  const address = await net.open('task-1')
  const plain = await ask(address, 'GET http://example.test/a HTTP/1.1\r\nHost: example.test\r\n\r\n')
  await vi.waitFor(() => expect(plain.said()).toContain('ok'))
  const tunnel = await ask(address, 'CONNECT example.test:443 HTTP/1.1\r\n\r\n')
  await vi.waitFor(() => expect(tunnel.said()).toBe('HTTP/1.1 200 Connection Established\r\n\r\n'))
  const sign = `Proxy-Authorization: Basic ${Buffer.from('me:50%off').toString('base64')}\r\n`
  expect(asked).toHaveLength(2)
  for (const question of asked) expect(question).toContain(sign)
})

test('git runs the ssh of the guard without sh, also for the ssh of Windows in core.sshCommand, and never for plink', () => {
  const home = temporaryFolder()
  const settings = join(home, 'gitconfig')
  writeFileSync(settings, '[core]\n\tsshCommand = C:/Windows/System32/OpenSSH/ssh.exe\n')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...{ HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: settings, GIT_CONFIG_NOSYSTEM: '1' },
  }
  delete env.GIT_SSH_COMMAND
  delete env.GIT_SSH
  const network = { proxy: '127.0.0.1:4100', bin: 'C:\\Users\\friend\\vecdo\\bin' }
  const windows = networkEnvironment(network, 'C:\\vecdo.exe', env)
  // Nothing in it for which git would take sh: no space and no quote.
  expect(windows.GIT_SSH_COMMAND).toBe('C:/Users/friend/vecdo/bin/ssh.exe')
  expect(windows.VECDO_SSH).toBe('C:/Windows/System32/OpenSSH/ssh.exe')
  // Where the folder of Vecdo has a space, GIT_SSH, which git starts without sh as well, and not the user's command.
  const spaced = networkEnvironment({ ...network, bin: 'C:\\Users\\John Smith\\vecdo\\bin' }, 'C:\\vecdo.exe', env)
  expect(spaced).toMatchObject({ GIT_SSH_COMMAND: '', VECDO_SSH: 'C:/Windows/System32/OpenSSH/ssh.exe' })
  expect(spaced.GIT_SSH).toMatch(/John Smith/)
  // plink knows no ProxyCommand: the user's own setting stays as it is.
  const plink = networkEnvironment(network, 'C:\\vecdo.exe', { ...env, GIT_SSH: 'C:\\PuTTY\\plink.exe' })
  const none = join(home, 'empty-gitconfig')
  writeFileSync(none, '')
  const plinkOnly = networkEnvironment(network, 'C:\\vecdo.exe', {
    ...env,
    GIT_CONFIG_GLOBAL: none,
    GIT_SSH: 'C:\\PuTTY\\plink.exe',
  })
  expect(plinkOnly.GIT_SSH_COMMAND).toBeUndefined()
  expect(plinkOnly.GIT_SSH).toBeUndefined()
  expect(plinkOnly.VECDO_SSH).toBeUndefined()
  // core.sshCommand goes before GIT_SSH, as in git.
  expect(plink.VECDO_SSH).toBe('C:/Windows/System32/OpenSSH/ssh.exe')
})

test('a forwarded port leads to its host and counts for the task, but never to this computer', async () => {
  const echo = await echoServer()
  const { net, kept } = network(open)
  const port = await net.forward('task-1', '127.0.0.1', echo.port)
  const socket = tcp({ host: '127.0.0.1', port })
  let said = ''
  socket.on('data', (chunk: Buffer) => {
    said += chunk.toString('latin1')
  })
  await once(socket, 'connect')
  socket.write('select 1')
  await vi.waitFor(() => expect(said).toBe('echo:select 1'))
  socket.end()
  await vi.waitFor(() => expect(kept.get('task-1')?.[0]).toMatchObject({ host: '127.0.0.1', connections: 1 }), {
    timeout: 5_000,
  })

  const { net: guarded } = network()
  await expect(guarded.forward('task-1', '127.0.0.1', echo.port)).rejects.toThrow('which is this computer itself')
  await expect(guarded.forward('task-1', 'localhost', echo.port)).rejects.toThrow('which is this computer itself')
  await expect(guarded.forward('task-1', 'db.example.com', 0)).rejects.toThrow('is no host and port')
})

test('the addresses of this computer itself', () => {
  for (const address of [
    '127.0.0.1',
    '127.8.0.1',
    '0.0.0.0',
    '::1',
    '[::1]',
    '::',
    '::ffff:127.0.0.1',
    '169.254.169.254',
    'fe80::1%12',
    '224.0.0.1',
    '255.255.255.255',
  ]) {
    expect(isThisComputer(address), address).toBe(true)
  }
  for (const address of ['8.8.8.8', '140.82.113.3', '10.0.0.5', '192.168.1.20', '2606:4700::1111', 'github.com']) {
    const own = Object.values(networkInterfaces())
      .flat()
      .some((found) => found?.address === address)
    expect(isThisComputer(address), address).toBe(own)
  }
  const mine = Object.values(networkInterfaces())
    .flat()
    .find((found) => found && !found.internal)
  if (mine) expect(isThisComputer(mine.address)).toBe(true)
})

test('NO_PROXY names hosts and the ends of names', () => {
  expect(bypasses('github.com', '*')).toBe(true)
  expect(bypasses('api.github.com', 'github.com')).toBe(true)
  expect(bypasses('api.github.com', '.github.com')).toBe(true)
  expect(bypasses('github.com', 'localhost, .github.com:443')).toBe(true)
  expect(bypasses('notgithub.com', 'github.com')).toBe(false)
  expect(bypasses('github.com', '')).toBe(false)
})

test('the engine keeps the hosts of each task, which the app reads, and forgets them with the task', async () => {
  const echo = await echoServer()
  const network = new Network(open)
  const engine = await startEngine(
    temporaryFolder(),
    { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
    { guard: (command) => command, secrets: memorySecrets(), network },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const { workspace } = await newChat(client)
  expect(await client.request('workspace.network', { id: workspace.id })).toEqual([])

  for (const text of ['one', 'two']) {
    const { socket, said } = await ask(
      await network.open(workspace.id),
      `CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\n\r\n${text}`,
    )
    await vi.waitFor(() => expect(said()).toContain(`echo:${text}`))
    socket.end()
  }
  await vi.waitFor(
    async () => {
      const got = await client.request('workspace.network', { id: workspace.id })
      expect(got).toEqual([
        expect.objectContaining({
          host: '127.0.0.1',
          port: echo.port,
          connections: 2,
          sent: 6,
          received: 16,
          refused: 0,
        }),
      ])
    },
    { timeout: 5_000 },
  )

  await client.request('workspace.delete', { id: workspace.id })
  await expect(client.request('workspace.network', { id: workspace.id })).rejects.toThrow()
}, 30_000)

test('programs in the guard of Windows get the proxy of their task, the ssh of the guard and its settings of curl', () => {
  const home = temporaryFolder()
  const env = { USERPROFILE: home, GIT_SSH_COMMAND: 'ssh -i key' }
  const variables = networkEnvironment({ proxy: '127.0.0.1:4100', bin: 'C:\\data\\bin' }, 'C:\\vecdo.exe', env)
  expect(variables).toMatchObject({
    HTTPS_PROXY: 'http://127.0.0.1:4100',
    https_proxy: 'http://127.0.0.1:4100',
    NO_PROXY: 'localhost,127.0.0.1,::1',
    NODE_USE_ENV_PROXY: '1',
    VECDO_PROXY: '127.0.0.1:4100',
    CURL_HOME: 'C:\\data\\bin',
  })
  // git runs the ssh of the guard by itself, without sh, which runs the user's own ssh command for git through Vecdo.
  expect(variables).toMatchObject({ GIT_SSH_COMMAND: 'C:/data/bin/ssh.exe', VECDO_SSH: 'ssh -i key' })
  expect(variables.GIT_SSH).toBeUndefined()
  // Where the user has settings of their own for curl, curl reads them as before.
  writeFileSync(join(home, '_curlrc'), 'user = me\n')
  expect(
    networkEnvironment({ proxy: '127.0.0.1:4100', bin: 'C:\\data\\bin' }, 'C:\\vecdo.exe', env).CURL_HOME,
  ).toBeUndefined()
  // Without the ssh of the guard, only the proxy.
  const bare = networkEnvironment({ proxy: '127.0.0.1:4100', bin: null }, 'C:\\vecdo.exe', { GIT_SSH_COMMAND: 'ssh' })
  expect(bare.CURL_HOME).toBeUndefined()
  expect(bare.GIT_SSH_COMMAND).toBeUndefined()
})
