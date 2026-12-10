import { execFile, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { keepUnreadable, macGuard } from '../src/guard.ts'
import { sealed, sealKeyFile, testKeychain } from '../src/secrets.ts'
import { temporaryFolder } from './helpers.ts'

/** A store like the keychain, in memory, which shows what it keeps. */
function memoryStore() {
  const kept = new Map<string, string>()
  return {
    kept,
    read: async (id: string) => kept.get(id) ?? null,
    save: async (id: string, secret: string) => void kept.set(id, secret),
    remove: async (id: string) => void kept.delete(id),
  }
}

const KEY = 'sk-ant-api03-a_real-looking-key-000'

test('a secret is sealed in the keychain, and only the key in the folder of the engine opens it', async () => {
  const folder = temporaryFolder()
  const store = memoryStore()
  const secrets = sealed(store, sealKeyFile(folder))
  await secrets.save('account-1', KEY)
  const kept = store.kept.get('account-1') ?? ''
  expect(kept).toMatch(/^v1\.[\w-]+$/) // still only letters a command line takes
  expect(kept).not.toContain(KEY)
  expect(kept).not.toContain('sk-ant')
  expect(await secrets.read('account-1')).toBe(KEY)
  // Sealed again each time, so that the same key never looks the same.
  await secrets.save('account-1', KEY)
  expect(store.kept.get('account-1')).not.toBe(kept)

  // Readable only by this user, and made only once.
  const file = sealKeyFile(folder)
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(Buffer.from(readFileSync(file, 'utf8').trim(), 'base64')).toHaveLength(32)
  const again = sealed(store, file)
  expect(await again.read('account-1')).toBe(KEY)

  // With another key, like that of another data folder, it cannot be opened.
  const other = sealed(store, sealKeyFile(temporaryFolder()))
  expect(await other.read('account-1')).toBeNull()
  // Nor under another name: a sealed key cannot stand in for another.
  store.kept.set('account-2', store.kept.get('account-1') ?? '')
  expect(await secrets.read('account-2')).toBeNull()
  await expect(secrets.save('x', 'not "a" key')).rejects.toThrow('This is not a key')
})

test('a secret that was kept before is sealed when the engine reads it', async () => {
  const store = memoryStore()
  store.kept.set('account-1', KEY)
  const secrets = sealed(store, sealKeyFile(temporaryFolder()))
  expect(await secrets.read('account-1')).toBe(KEY)
  expect(store.kept.get('account-1')).toMatch(/^v1\./)
  expect(await secrets.read('account-1')).toBe(KEY)
  expect(await secrets.read('nothing')).toBeNull()
})

test('two engines of the same folder that start together make one key', async () => {
  const file = sealKeyFile(temporaryFolder())
  const store = memoryStore()
  const [one, two] = [sealed(store, file), sealed(store, file)]
  await Promise.all([one.save('a', 'first'), two.save('b', 'second')])
  expect(await two.read('a')).toBe('first')
  expect(await one.read('b')).toBe('second')
})

/** Runs a command in the data guard, with what it printed and whether it worked. */
const inGuard = (command: string[]): Promise<{ ok: boolean; out: string }> => {
  const [file = '', ...args] = macGuard(command, [])
  return new Promise((resolve) =>
    execFile(file, args, { timeout: 20_000 }, (error, out) => resolve({ ok: error === null, out: String(out) })),
  )
}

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
    const found = await inGuard(['/usr/bin/security', 'find-generic-password', '-s', service, '-a', 'key', '-w'])
    expect(found.ok).toBe(true)
    expect(found.out.trim()).toMatch(/^v1\./)
    expect(found.out).not.toContain(KEY)
    const piece = await inGuard(['/usr/bin/security', 'find-generic-password', '-s', service, '-a', 'login.1', '-w'])
    expect(piece.out.trim()).toMatch(/^v1\./)
    expect(piece.out).not.toContain(Buffer.from(text).toString('base64url').slice(0, 40))
    // And the key that opens them stays closed, also through its folder.
    expect((await inGuard(['/bin/cat', file])).ok).toBe(false)
    expect((await inGuard(['/bin/sh', '-c', `cd ${JSON.stringify(folder)} && cat seal.key`])).ok).toBe(false)
    expect((await inGuard(['/bin/cat', join(folder, '.', 'seal.key')])).ok).toBe(false)
  },
)
