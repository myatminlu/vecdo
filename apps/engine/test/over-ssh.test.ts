import { createHmac } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { askedOfSsh, isGitServer, isHost } from '../src/over-ssh.ts'
import { knowsHost } from '../src/ssh-hosts.ts'
import { temporaryFolder } from './helpers.ts'

// What a call of ssh asks for, as ssh itself reads its words, and which computers the ssh of the user knows.

test('its options stand before the host and after it, and the rest is the line that runs there', () => {
  const plain = { host: 'shop-1', line: 'ls -la', closed: false, shows: false, opens: false, known: true, direct: true }
  for (const words of [
    ['shop-1', 'ls', '-la'],
    ['shop-1', 'ls -la'],
    ['-p', '22', 'shop-1', '-v', 'ls -la'],
    ['-vp22', '-i', 'key', 'shop-1', 'ls -la'],
    ['-o', 'BatchMode=yes', '-oConnectTimeout=8', '-o', 'StrictHostKeyChecking accept-new', 'shop-1', 'ls -la'],
    ['-tt', '--', 'shop-1', 'ls -la'],
    ['shop-1', '-o', 'RemoteCommand=ls -la'],
  ])
    expect(askedOfSsh(words), words.join(' ')).toMatchObject(plain)
  // After -- before the host, what follows the host is the line, also with a - in front.
  expect(askedOfSsh(['--', 'shop-1', '-v', 'ls'])).toMatchObject({ host: 'shop-1', line: '-v ls' })
  expect(askedOfSsh(['shop-1'])).toMatchObject({ host: 'shop-1', line: null })
  expect(askedOfSsh([])).toMatchObject({ host: null, line: null })
  expect(askedOfSsh(['-n', 'shop-1', 'cat'])).toMatchObject({ closed: true })
  expect(askedOfSsh(['-G', 'shop-1'])).toMatchObject({ shows: true })
})

test('what opens a tunnel, runs something here or goes elsewhere is told apart', () => {
  for (const words of [
    ['-L', '1:h:1', 'shop-1'],
    ['-ND1080', 'shop-1'],
    ['shop-1', '-R', '1:h:1', 'ls'],
    ['-W', 'h:1', 'shop-1'],
  ])
    expect(askedOfSsh(words), words.join(' ')).toMatchObject({ opens: true })
  for (const words of [
    ['-E', 'log', 'shop-1', 'ls'],
    ['-I', 'x.so', 'shop-1', 'ls'],
    ['-o', 'PKCS11Provider=x.so', 'shop-1', 'ls'],
    ['-o', 'SendEnv=X', 'shop-1', 'ls'],
    ['-o', 'SetEnv=LD_PRELOAD=x.so', 'shop-1', 'ls'],
    ['-Z', 'shop-1', 'ls'],
  ])
    expect(askedOfSsh(words), words.join(' ')).toMatchObject({ known: false })
  expect(askedOfSsh(['-o', 'ProxyCommand=nc h 22', 'shop-1', 'ls'])).toMatchObject({
    ...{ runsHere: ['nc h 22'], direct: false },
  })
  expect(askedOfSsh(['-F', 'x.conf', 'shop-1', 'ls'])).toMatchObject({ settings: 'x.conf', direct: false })
  for (const words of [
    ['-J', 'other', 'shop-1', 'ls'],
    // Through a connection that is there, to whatever computer that goes.
    ['-S', '/tmp/c', 'shop-1', 'ls'],
    ['-S/tmp/c', 'shop-1', 'ls'],
    ['-o', 'ControlPath=/tmp/c', 'shop-1', 'ls'],
    ['-o', 'HostName=other', 'shop-1', 'ls'],
    ['-oproxyjump=other', 'shop-1'],
  ])
    expect(askedOfSsh(words), words.join(' ')).toMatchObject({ direct: false })
})

test('a host is one that ssh takes for it', () => {
  for (const host of [
    'shop-1',
    'root@shop-1',
    'root@203.0.113.7',
    'ssh://root@shop-1:2222',
    '[2001:db8::1]',
    '2001:db8::1',
  ])
    expect(isHost(host), host).toBe(true)
  for (const host of ['', '-oProxyCommand=x', '$H', 'a b', '`x`', 'shop-1;ls', '*'])
    expect(isHost(host), host).toBe(false)
  expect(isGitServer('git@github.com')).toBe(true)
  for (const host of ['github.com', 'root@github.com', 'git@github.com.example.com'])
    expect(isGitServer(host)).toBe(false)
})

test('a computer is known by its own name in the settings of the user, or by its key', () => {
  const home = temporaryFolder()
  expect(knowsHost('shop-1', home)).toBe(false)
  const ssh = join(home, '.ssh')
  mkdirSync(join(ssh, 'config.d'), { recursive: true })
  const salt = Buffer.from('01234567890123456789')
  const hashed = (name: string) =>
    `|1|${salt.toString('base64')}|${createHmac('sha1', salt).update(name).digest('base64')}`
  writeFileSync(
    join(ssh, 'known_hosts'),
    [
      '# a note',
      'plain.example.com,203.0.113.7 ssh-ed25519 AAAA',
      '[port.example.com]:2222 ssh-ed25519 AAAA',
      `${hashed('hashed.example.com')} ssh-ed25519 AAAA`,
      `${hashed('[hashed.example.com]:2222')} ssh-ed25519 AAAA`,
      '@revoked bad.example.com ssh-ed25519 AAAA',
      '*.wild.example.com ssh-ed25519 AAAA',
    ].join('\n'),
  )
  writeFileSync(
    join(ssh, 'config'),
    'Host shop-1 "shop 2" shop-3\n  HostName 203.0.113.9\nHost *.example.org !no.example.org\nInclude config.d/*\nInclude /etc/ssh/more\nMatch host other\n',
  )
  writeFileSync(join(ssh, 'config.d/more'), 'host=included\nInclude deeper\n')
  for (const host of [
    ...['shop-1', 'root@shop-1', 'SHOP-1', 'shop-3', 'included', 'plain.example.com', 'deploy@203.0.113.7'],
    ...[
      'ssh://root@port.example.com:2222',
      '[port.example.com]:2222',
      'hashed.example.com',
      'ssh://hashed.example.com:2222',
    ],
  ])
    expect(knowsHost(host, home), host).toBe(true)
  // By no pattern, no other port, and no part of a name.
  for (const host of [
    ...['shop-2', 'shop', '*.example.org', 'any.example.org', 'any.wild.example.com', 'other', 'bad.example.com', ''],
    ...['port.example.com', 'ssh://plain.example.com:2222', '203.0.113.9', 'plain.example.com.evil.example'],
  ])
    expect(knowsHost(host, home), host).toBe(false)
})
