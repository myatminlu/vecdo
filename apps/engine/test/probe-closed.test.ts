import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Account } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { AntigravityAdapter, LOGIN_FILE } from '../src/adapters/antigravity.ts'
import { keepPrivate, windowsGuard } from '../src/guard.ts'
import { Network } from '../src/network.ts'
import { guardBin, sealPrivate, windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, never merged: the whole sign-in with the real agy, as the engine starts it, where the way in is closed.
const helper = windowsHelper() as string
const agy = join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')

async function signIn(reachedWithinMs?: number) {
  const folder = temporaryFolder()
  const accounts = join(folder, 'accounts')
  keepPrivate(accounts)
  mkdirSync(join(accounts, 'one'), { recursive: true })
  sealPrivate([accounts, join(accounts, 'one')])
  const hosts = new Set<string>()
  const network = new Network({ keep: (_, rows) => rows.forEach((row) => hosts.add(JSON.stringify(row))) })
  onTestFinished(() => network.closeAll())
  const guard = windowsGuard(helper, join(folder, 'policies'), undefined, {
    proxy: await network.open(null),
    bin: guardBin(helper, join(folder, 'bin')),
  })
  const pages: { at: number; to: string }[] = []
  const adapter = new AntigravityAdapter({
    ...{ guard, rootDir: join(folder, 'antigravity'), command: [agy], platform: 'win32' as const },
    ...(reachedWithinMs === undefined ? {} : { reachedWithinMs }),
    open: async (url) => {
      const { origin, pathname } = new URL(new URL(url).searchParams.get('redirect_uri') ?? '')
      pages.push({ at: Date.now() - began, to: origin.replace(/\d+$/, '_') + pathname })
    },
  })
  keepPrivate(...adapter.privateFolders())
  const one = { id: 'one', family: 'antigravity', label: 'one', home: join(accounts, 'one'), kind: 'login' } as Account
  const began = Date.now()
  const failed = adapter.login(one).catch((error: Error) => error)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 60_000 })
  const state = adapter.signInState(one)
  console.log(JSON.stringify({ reachedWithinMs, pages, state }))
  expect(state).toEqual({ by: 'code', why: 'unreachable' })
  adapter.giveSignInCode(one, 'made-up-code-of-the-test')
  const said = String(await failed)
  console.log(`after ${Date.now() - began}ms: ${said}`)
  console.log(adapter.diagnose(one).filter((line) => /sign-in|logged/.test(line)).join('\n'))
  expect(said).not.toContain('made-up-code')
  expect(existsSync(join(accounts, 'one', 'agy', LOGIN_FILE))).toBe(false)
  // And the next one works the same.
  const stop = new AbortController()
  const again = adapter.login(one, stop.signal).catch((error: Error) => error)
  await vi.waitFor(() => expect(pages).toHaveLength(2), { timeout: 60_000 })
  expect(adapter.signInState(one)?.by).toBe('code')
  stop.abort()
  console.log(`again: ${await again}`)
  return said
}

test('nobody outside gets in: Vecdo finds it by itself, and the code reaches agy', { timeout: 200_000 }, async () => {
  vi.stubEnv('VECDO_PROBE_NET', 'no loopback')
  onTestFinished(() => void vi.unstubAllEnvs())
  expect(await signIn()).toMatch(/token exchange failed/)
})

test('with the network of the engine, Google itself says no to a code that nobody has', { timeout: 200_000 }, async () => {
  expect(await signIn(0)).toMatch(/token exchange failed/)
})
