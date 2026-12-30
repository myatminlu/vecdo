import { setTimeout as after } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { arePublic, isOwnServer, isPublic, publicHost } from '../src/public-address.ts'

// Which addresses are of the internet: a script that the user let run for the rest of a task runs with others than they
// saw only when these are, because one of their own network has what only they may see and do.

test('only a plain address of a page has a server that may be public', () => {
  for (const [address, host] of [
    ['https://example.com', 'example.com'],
    ['https://Docs.Example.com/a/b.html?q=1&b[]=2#top', 'docs.example.com'],
    ['http://a-b.example.co.uk/', 'a-b.example.co.uk'],
    ['https://example.com?q=1', 'example.com'],
    ['https://xn--7o8h.xn--7o8h', 'xn--7o8h.xn--7o8h'],
    ['https://example.com/မြန်မာ', 'example.com'],
  ])
    expect([address, publicHost(address as string)]).toEqual([address, host])
  for (const address of [
    '',
    'example.com',
    '//example.com/x',
    'ftp://example.com/x',
    'file:///etc/hosts',
    'javascript:alert(1)',
    'https://localhost',
    'https://localhost/x',
    'https://printer',
    'https://nas.local/x',
    'https://db.internal',
    'https://shop.test',
    'https://router.lan',
    'https://127.0.0.1/x',
    'https://10.0.0.1',
    'https://93.184.215.14',
    'https://0x7f.1/x',
    'https://2130706433',
    'https://127.1',
    'https://[::1]/x',
    'https://example.com:8443/x',
    'https://example.com:/x',
    'https://me@example.com/x',
    'https://me:word@example.com/x',
    'https://example.com@10.0.0.1/x',
    'https://example.com\\@10.0.0.1/x',
    'https://example.com./x',
    'https://.example.com/x',
    'https://a..example.com/x',
    'https://-a.example.com/x',
    'https://a_b.example.com/x',
    'https://exam\u200bple.com/x',
    'https://example.com/a\u202eb',
    'https://example.com/a b',
    'https://example.com/a\nb',
    'https://example.com/$HOME',
    'https://example.com/`id`',
    'https://example.com/../x',
    'https://example.com/a/..',
    'https://example.com/a/./b',
    'https://example.com/%2e%2e/x',
    'https://example.com/.%2E/x',
    `https://example.com/${'x'.repeat(2000)}`,
  ])
    expect([address, publicHost(address)]).toEqual([address, null])
})

test('no address of this computer, of a network of one\u2019s own or for tests is public', () => {
  for (const address of ['93.184.215.14', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:2800:21f:cb07::1', '2a00::1'])
    expect([address, isPublic(address)]).toEqual([address, true])
  for (const address of [
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '127.9.9.9',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.168.1.1',
    '198.18.0.1',
    '203.0.113.7',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:10.0.0.1',
    '::ffff:93.184.215.14',
    '64:ff9b::a00:1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%en0',
    'ff02::1',
    '2001:0:53aa:64c::1',
    '2001:db8::1',
    '2002:a00:1::1',
    'example.com',
    '',
  ])
    expect([address, isPublic(address)]).toEqual([address, false])
})

test('a word that programs take for a server of one\u2019s own is known also without http:// before it', () => {
  for (const word of [
    'http://192.168.1.1/',
    '192.168.1.1',
    '192.168.1.1/admin',
    '192.168.1.1:8080/admin',
    'me@10.0.0.1',
    'me:word@10.0.0.1:81',
    '8.8.8.8',
    '127.1',
    '127.1:80/x',
    '0x7f.1',
    '0x7f000001',
    '2130706433',
    '0177.0.0.1',
    '\u2460\u2461\u2466.\u24ea.\u24ea.\u2460',
    '::1',
    '[::1]',
    '[::1]:3000/x',
    'fe80::1%en0',
    'localhost',
    'LOCALHOST:3000',
    'localhost./x',
    'printer.local',
    'printer.local:631/x',
    'nas.home.arpa',
    'db.internal?x=1',
    'shop.test#x',
  ])
    expect([word, isOwnServer(word)]).toEqual([word, true])
  for (const word of [
    '',
    '30',
    '20261230',
    '--all',
    'a.example',
    'https://a.example/127.0.0.1',
    'a.example:8443/x',
    'data/one',
    'pages/localhost',
    'x@1',
    'v1.2',
  ])
    expect([word, isOwnServer(word)]).toEqual([word, false])
})

test('a name counts as public only when all that it leads to is, and only when the system says so in time', async () => {
  const names: Record<string, string[]> = {
    'a.example': ['93.184.215.14'],
    'b.example': ['93.184.215.15', '2606:2800:21f:cb07::1'],
    'home.example': ['192.168.1.1'],
    'mixed.example': ['93.184.215.14', '127.0.0.1'],
    'six.example': ['93.184.215.14', 'fd00::1'],
    'none.example': [],
  }
  const look = async (host: string) => names[host] ?? Promise.reject(new Error('not found'))
  expect(await arePublic([], look)).toBe(true)
  expect(await arePublic(['a.example', 'b.example', 'a.example'], look)).toBe(true)
  for (const host of ['home.example', 'mixed.example', 'six.example', 'none.example', 'gone.example'])
    expect([host, await arePublic(['a.example', host], look)]).toEqual([host, false])
  expect(
    await arePublic(
      Array.from({ length: 41 }, (_, n) => `${n}.example`),
      async () => ['93.184.215.14'],
    ),
  ).toBe(false)
  expect(await arePublic(['a.example'], () => after(200, ['93.184.215.14']), 20)).toBe(false)
})

test('of the whole engine only two names are looked for at once, and none whose time is over', async () => {
  await after(250)
  let most = 0
  let now = 0
  const looked: string[] = []
  const look = async (host: string) => {
    looked.push(host)
    most = Math.max(most, ++now)
    await after(20)
    now--
    return ['93.184.215.14']
  }
  const names = (from: string) => Array.from({ length: 5 }, (_, n) => `${n}.${from}.example`)
  expect(await Promise.all([arePublic(names('a'), look), arePublic(names('b'), look)])).toEqual([true, true])
  expect(most).toBe(2)
  // Ten more, of which the time is over before the third: the next one does not wait for those.
  looked.length = 0
  expect(await arePublic(names('c'), look, 10)).toBe(false)
  expect(await arePublic(['last.example'], look)).toBe(true)
  expect(looked).toEqual(['0.c.example', '1.c.example', 'last.example'])
})
