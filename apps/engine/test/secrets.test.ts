import { execFile, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { keepUnreadable, macGuard } from '../src/guard.ts'
import { sealed, sealKey, sealKeyFile, testKeychain } from '../src/secrets.ts'
import { temporaryFolder } from './helpers.ts'

/** A store like the keychain, in memory, which shows what it keeps. `broken`: it takes nothing new. */
function memoryStore() {
  const kept = new Map<string, string>()
  const store = {
    kept,
    broken: false,
    read: async (id: string) => kept.get(id) ?? null,
    save: async (id: string, secret: string) => {
      if (store.broken) throw new Error('The keychain did not take the key')
      kept.set(id, secret)
    },
    remove: async (id: string) => void kept.delete(id),
  }
  return store
}

const KEY = 'sk-ant-api03-a_real-looking-key-000'
const PIECE = 2_400

test('a secret is sealed in the keychain, and only the key in the folder of the engine opens it', async () => {
  const folder = temporaryFolder()
  const store = memoryStore()
  const secrets = sealed(store, sealKeyFile(folder), PIECE)
  await secrets.save('account-1', KEY)
  // Under a name of its own, which no secret had before.
  expect([...store.kept.keys()]).toEqual(['sealed.account-1'])
  const kept = store.kept.get('sealed.account-1') ?? ''
  expect(kept).toMatch(/^v1\.[\w-]+$/) // still only letters a command line takes
  expect(kept).not.toContain(KEY)
  expect(kept).not.toContain('sk-ant')
  expect(await secrets.read('account-1')).toBe(KEY)
  // Sealed again each time, so that the same key never looks the same.
  await secrets.save('account-1', KEY)
  expect(store.kept.get('sealed.account-1')).not.toBe(kept)

  // Readable only by this user, and made only once.
  const file = sealKeyFile(folder)
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(Buffer.from(readFileSync(file, 'utf8').trim(), 'base64')).toHaveLength(32)
  const again = sealed(store, file, PIECE)
  expect(await again.read('account-1')).toBe(KEY)

  // With another key, like that of another data folder, it cannot be opened.
  const other = sealed(store, sealKeyFile(temporaryFolder()), PIECE)
  expect(await other.read('account-1')).toBeNull()
  // Nor under another name: a sealed key cannot stand in for another.
  store.kept.set('sealed.account-2', store.kept.get('sealed.account-1') ?? '')
  expect(await secrets.read('account-2')).toBeNull()
  await expect(secrets.save('x', 'not "a" key')).rejects.toThrow('This is not a key')
  await secrets.remove('account-1')
  expect(store.kept.has('sealed.account-1')).toBe(false)
})

test('secrets kept before are sealed under their new names, checked, and only then removed', async () => {
  const store = memoryStore()
  // A key, and a login of an MCP server in pieces of 3,000 letters, as they were kept before.
  store.kept.set('account-1', KEY)
  const login = JSON.stringify({ access_token: 'a'.repeat(5_000), refresh: 'မြန်မာ' })
  const old = Buffer.from(login).toString('base64url')
  const pieces = old.match(/.{1,3000}/g) ?? []
  for (const [n, piece] of pieces.entries()) store.kept.set(`mcp.s1.login.${n + 1}`, piece)
  store.kept.set('mcp.s1.login', `pieces-${pieces.length}`)
  const secrets = sealed(store, sealKeyFile(temporaryFolder()), PIECE)

  // When the keychain takes nothing new, nothing is lost, and it says so.
  store.broken = true
  expect(await secrets.migrate({ keys: ['account-1'], texts: ['mcp.s1.login'] })).toBe(false)
  expect(store.kept.get('account-1')).toBe(KEY)
  expect(await secrets.readText('mcp.s1.login')).toBe(login)
  expect(store.kept.get('mcp.s1.login')).toBe(`pieces-${pieces.length}`)

  store.broken = false
  expect(await secrets.migrate({ keys: ['account-1', 'gone'], texts: ['mcp.s1.login', 'mcp.gone.env'] })).toBe(true)
  expect([...store.kept.keys()].filter((name) => !name.startsWith('sealed.'))).toEqual([])
  expect(await secrets.read('account-1')).toBe(KEY)
  expect(await secrets.readText('mcp.s1.login')).toBe(login)
  // In pieces of the new size, each sealed, which still fit a line of `security -i`.
  expect(store.kept.has('sealed.mcp.s1.login')).toBe(true)
  for (const [name, value] of store.kept) {
    expect(value, name).toMatch(/^v1\./)
    expect(value.length, name).toBeLessThan(3_300)
  }
})

test('a secret kept before is also sealed when it is read first, and a new one leaves no old one behind', async () => {
  const store = memoryStore()
  store.kept.set('account-1', KEY)
  store.kept.set('mcp.s1.headers', 'pieces-1')
  store.kept.set('mcp.s1.headers.1', Buffer.from('{"Authorization":"Bearer x"}').toString('base64url'))
  const secrets = sealed(store, sealKeyFile(temporaryFolder()), PIECE)
  expect(await secrets.read('account-1')).toBe(KEY)
  expect(store.kept.has('account-1')).toBe(false)
  expect(await secrets.readText('mcp.s1.headers')).toBe('{"Authorization":"Bearer x"}')
  expect(store.kept.has('mcp.s1.headers.1')).toBe(false)
  store.kept.set('account-2', 'sk-ant-old')
  await secrets.save('account-2', 'sk-ant-new')
  expect(store.kept.has('account-2')).toBe(false)
  expect(await secrets.read('account-2')).toBe('sk-ant-new')
})

test('once every secret of before is sealed, a secret under an old name counts no more', async () => {
  const store = memoryStore()
  let before = true
  const secrets = sealed(store, sealKeyFile(temporaryFolder()), PIECE, () => before)
  store.kept.set('account-1', KEY)
  expect(await secrets.migrate({ keys: ['account-1'], texts: [] })).toBe(true)
  before = false
  // Something that could write the keychain puts a key of its own under the old name of another account.
  store.kept.set('account-2', 'sk-ant-api03-planted')
  store.kept.set('mcp.s2.headers', 'pieces-1')
  store.kept.set('mcp.s2.headers.1', Buffer.from('{"Authorization":"Bearer planted"}').toString('base64url'))
  expect(await secrets.read('account-2')).toBeNull()
  expect(await secrets.readText('mcp.s2.headers')).toBeNull()
  expect(await secrets.read('account-1')).toBe(KEY)
})

test('two engines of the same folder that start together make one key', async () => {
  const file = sealKeyFile(temporaryFolder())
  const store = memoryStore()
  const [one, two] = [sealed(store, file, PIECE), sealed(store, file, PIECE)]
  await Promise.all([one.save('a', 'first'), two.save('b', 'second')])
  expect(await two.read('a')).toBe('first')
  expect(await one.read('b')).toBe('second')
})

test.runIf(process.platform !== 'win32')('the key of the secrets is never one that something else put there', () => {
  // A link, a folder or a pipe at its place: refused, and never waited for.
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'chosen'), `${Buffer.alloc(32, 7).toString('base64')}\n`)
  symlinkSync(join(folder, 'chosen'), sealKeyFile(folder))
  expect(() => sealKey(sealKeyFile(folder))).toThrow(/cannot be read/)
  const other = temporaryFolder()
  mkdirSync(sealKeyFile(other))
  expect(() => sealKey(sealKeyFile(other))).toThrow(/not a file/)
  const piped = temporaryFolder()
  if (spawnSync('mkfifo', [sealKeyFile(piped)]).status === 0) expect(() => sealKey(sealKeyFile(piped))).toThrow()
  // Half a key, like after a full disk, is no key.
  const half = temporaryFolder()
  writeFileSync(sealKeyFile(half), 'abc\n')
  expect(() => sealKey(sealKeyFile(half))).toThrow(/does not hold a key/)
})

/** Runs a command in the data guard, with what it printed and whether it worked. */
const inGuard = (command: string[]): Promise<{ ok: boolean; out: string }> => {
  const [file = '', ...args] = macGuard(command, [])
  return new Promise((resolve) =>
    execFile(file, args, { timeout: 20_000 }, (error, out) => resolve({ ok: error === null, out: String(out) })),
  )
}

test.runIf(process.platform === 'darwin')(
  'nothing in the data guard can put a key of the secrets or a link to the address of the engine in place first',
  async () => {
    const folder = temporaryFolder()
    const key = sealKeyFile(folder)
    const address = join(folder, 'engine.json.new')
    keepUnreadable(key, address) // as the engine does when it starts
    expect((await inGuard(['/bin/sh', '-c', `printf x > ${JSON.stringify(key)}`])).ok).toBe(false)
    expect((await inGuard(['/bin/ln', '-s', '/tmp/somewhere', address])).ok).toBe(false)
    expect(existsSync(key)).toBe(false)
    expect(existsSync(address)).toBe(false)
    // Next to them, the guard leaves the folder as it was.
    expect((await inGuard(['/bin/sh', '-c', `printf x > ${JSON.stringify(join(folder, 'other'))}`])).ok).toBe(true)
  },
)

// The keychain of the user, with a service of the test's own: only where it is open without asking, like on GitHub.
const keychainHere =
  process.platform === 'darwin' &&
  process.env.CI === '1' &&
  spawnSync('/usr/bin/security', ['show-keychain-info'], { timeout: 20_000 }).status === 0

test.runIf(keychainHere)(
  'in the data guard, security only gets the sealed secret, and the key file not at all',
  async () => {
    const folder = temporaryFolder()
    const file = sealKeyFile(folder)
    keepUnreadable(file) // as the engine does when it starts
    const service = `VecdoTest-${randomUUID().slice(0, 8)}`
    const secrets = testKeychain(service, file)
    onTestFinished(async () => {
      await secrets.remove('key')
      await secrets.saveText('login', null)
    })
    await secrets.save('key', KEY)
    const text = JSON.stringify({ token: 'x'.repeat(7_000), name: 'မြန်မာ' })
    await secrets.saveText('login', text)
    expect(await secrets.read('key')).toBe(KEY)
    expect(await secrets.readText('login')).toBe(text)

    // What a script in a task could do: the keychain answers in the guard, but only with what cannot be used.
    const found = await inGuard(['/usr/bin/security', 'find-generic-password', '-s', service, '-a', 'sealed.key', '-w'])
    expect(found.ok).toBe(true)
    expect(found.out.trim()).toMatch(/^v1\./)
    expect(found.out).not.toContain(KEY)
    const piece = await inGuard([
      ...['/usr/bin/security', 'find-generic-password', '-s', service, '-a', 'sealed.login.1', '-w'],
    ])
    expect(piece.out.trim()).toMatch(/^v1\./)
    expect(piece.out).not.toContain(Buffer.from(text).toString('base64url').slice(0, 40))
    // And the key that opens them stays closed, also through its folder.
    expect((await inGuard(['/bin/cat', file])).ok).toBe(false)
    expect((await inGuard(['/bin/sh', '-c', `cd ${JSON.stringify(folder)} && cat seal.key`])).ok).toBe(false)
    expect((await inGuard(['/bin/cat', join(folder, '.', 'seal.key')])).ok).toBe(false)
  },
)
