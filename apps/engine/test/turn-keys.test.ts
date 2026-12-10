import { execFile } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { keepClosed, keepData, keepPrivate, keepUnreadable, macGuard } from '../src/guard.ts'
import { fingerprintOf, sealKeyFile } from '../src/secrets.ts'
import { memorySecrets, temporaryFolder } from './helpers.ts'

/** Runs a shell command in the data guard, which may read `readable`, with whether it worked and what it printed. */
const inGuard = (script: string, readable: string[] = []): Promise<{ ok: boolean; out: string }> => {
  const [file = '', ...args] = macGuard(['/bin/sh', '-c', script], [], [], readable)
  return new Promise((resolve) =>
    execFile(file, args, { timeout: 20_000 }, (error, out) => resolve({ ok: error === null, out: String(out) })),
  )
}

test.runIf(process.platform === 'darwin')(
  'in the guard a turn reads only the file with its own key, and nothing there can be changed, made or moved',
  async () => {
    const folder = join(temporaryFolder(), 'turn-keys')
    mkdirSync(folder, { mode: 0o700 })
    keepPrivate(folder) // as the engine does when it starts
    keepClosed(folder)
    const own = join(folder, 'own')
    const other = join(folder, 'other')
    writeFileSync(own, 'vecdo-turn-own', { mode: 0o600 })
    writeFileSync(other, 'vecdo-turn-other', { mode: 0o600 })

    expect(await inGuard(`cat '${own}'`, [own])).toEqual({ ok: true, out: 'vecdo-turn-own' })
    expect((await inGuard(`cat '${other}'`, [own])).ok).toBe(false)
    expect((await inGuard(`cat '${folder}'/*`, [own])).out).not.toContain('vecdo-turn-other')
    // Nothing may plant a file or a link there, change or remove a key, or move the folder away.
    for (const script of [
      `echo x > '${join(folder, 'planted')}'`,
      `ln -s /tmp '${join(folder, 'link')}'`,
      `mkdir '${join(folder, 'sub')}'`,
      `echo x > '${own}'`,
      `rm -f '${own}'`,
      `mv '${folder}' '${folder}-moved'`,
    ]) {
      expect((await inGuard(script, [own])).ok, script).toBe(false)
    }
    expect(readdirSync(folder).sort()).toEqual(['other', 'own'])
    expect(readFileSync(own, 'utf8')).toBe('vecdo-turn-own')
  },
)

test.runIf(process.platform === 'darwin')(
  'in the guard a file that nothing may read stays closed in an open folder too, and in the own folder of a private one',
  async () => {
    // The temporary folder is open in the guard, like a data folder in /tmp (review round 4, F1).
    const open = join(temporaryFolder(), 'open')
    const own = join(open, 'private', 'own')
    mkdirSync(own, { recursive: true, mode: 0o700 })
    keepPrivate(join(open, 'private'))
    const key = join(open, 'seal.key')
    const inOwn = join(own, 'engine.json')
    writeFileSync(key, 'vecdo-seal', { mode: 0o600 })
    writeFileSync(inOwn, 'vecdo-engine', { mode: 0o600 })
    keepUnreadable(key, inOwn)
    const run = (script: string) => {
      const [file = '', ...args] = macGuard(['/bin/sh', '-c', script], [own])
      return new Promise<boolean>((resolve) => execFile(file, args, { timeout: 20_000 }, (error) => resolve(!error)))
    }
    for (const script of [
      `cat '${key}'`,
      `cat '${inOwn}'`,
      `echo x > '${key}'`,
      `echo x > '${inOwn}'`,
      `mv '${key}' '${join(own, 'moved')}'`,
      `mv '${inOwn}' '${join(own, 'moved')}'`,
      `rm -f '${key}'`,
      `chmod 644 '${key}'`,
    ]) {
      expect(await run(script), script).toBe(false)
    }
    expect(readFileSync(key, 'utf8')).toBe('vecdo-seal')
    expect(readFileSync(inOwn, 'utf8')).toBe('vecdo-engine')
    expect(lstatSync(key).mode & 0o777).toBe(0o600)
    // The rest of its own folder stays open.
    expect(await run(`echo x > '${join(own, 'note')}' && cat '${join(own, 'note')}'`)).toBe(true)
  },
)

test.runIf(process.platform === 'darwin')(
  'the guard never lets a turn read its key through a link in the place of the folder of the turn keys',
  async () => {
    const data = join(temporaryFolder(), 'data')
    const other = join(data, 'accounts', 'other')
    mkdirSync(other, { recursive: true, mode: 0o700 })
    writeFileSync(join(other, 'key'), 'vecdo-login-other', { mode: 0o600 })
    keepData(data) // as the engine does when it starts
    keepPrivate(join(data, 'accounts'), join(data, 'turn-keys'))
    // Something in an older guard put a link there, to the folder of another account.
    symlinkSync(other, join(data, 'turn-keys'))
    const key = join(data, 'turn-keys', 'key')
    const read = await inGuard(`cat '${key}'`, [key])
    expect(read.ok).toBe(false)
    expect(read.out).not.toContain('vecdo-login-other')
  },
)

test('the engine uses only the key of the secrets that it made itself, and sets any other aside', async () => {
  const dataDir = join(temporaryFolder(), 'data')
  mkdirSync(dataDir, { recursive: true })
  const file = sealKeyFile(dataDir)
  // A key that something put there before the engine made its own, like a task under an older version.
  const planted = `${Buffer.alloc(32, 7).toString('base64')}\n`
  writeFileSync(file, planted, { mode: 0o600 })
  const echo = echoAdapter()
  const adapters = { claude: echo, echo, codex: echo, antigravity: echo }
  const start = () => startEngine(dataDir, adapters, { secrets: memorySecrets(), guard: (command) => command })
  const aside = () => readdirSync(dataDir).filter((name) => name.startsWith('seal.key.unknown-'))

  const first = await start()
  const made = readFileSync(file, 'utf8')
  expect(made).not.toBe(planted)
  expect(aside()).toHaveLength(1)
  expect(readFileSync(join(dataDir, aside()[0] ?? ''), 'utf8')).toBe(planted) // kept, never removed
  await first.close()

  // Its own key stays.
  const second = await start()
  expect(readFileSync(file, 'utf8')).toBe(made)
  expect(aside()).toHaveLength(1)
  await second.close()

  // A key put in its place later, or a link, is set aside again.
  writeFileSync(file, planted)
  const third = await start()
  expect(readFileSync(file, 'utf8')).not.toBe(planted)
  expect(aside()).toHaveLength(2)
  await third.close()
  const elsewhere = join(dataDir, 'elsewhere.key')
  writeFileSync(elsewhere, planted)
  rmSync(file)
  symlinkSync(elsewhere, file)
  const fourth = await start()
  expect(lstatSync(file).isSymbolicLink()).toBe(false)
  expect(fingerprintOf(Buffer.from(readFileSync(file, 'utf8').trim(), 'base64'))).toHaveLength(22)
  await fourth.close()

  // And the folder of the keys of the turns is made empty at the start.
  writeFileSync(join(dataDir, 'turn-keys', 'left-over'), 'vecdo-turn-old')
  const fifth = await start()
  expect(existsSync(join(dataDir, 'turn-keys'))).toBe(true)
  expect(readdirSync(join(dataDir, 'turn-keys'))).toEqual([])

  // A second engine that starts while this one runs, like one of the session next to one of the app, gives up before it
  // touches anything: the keys of the turns that run and the key of the secrets stay.
  const turnKey = join(dataDir, 'turn-keys', 'a-turn')
  writeFileSync(turnKey, 'vecdo-turn-running', { mode: 0o600 })
  const sealed = readFileSync(file, 'utf8')
  await expect(start()).rejects.toThrow(/Another engine is already using/)
  expect(readFileSync(turnKey, 'utf8')).toBe('vecdo-turn-running')
  expect(readFileSync(file, 'utf8')).toBe(sealed)
  await fifth.close()

  // A link in the place of the folder of the turn keys, which an older guard let a task make, is removed, never followed.
  const elsewhereFolder = join(temporaryFolder(), 'caught')
  mkdirSync(elsewhereFolder)
  writeFileSync(join(elsewhereFolder, 'kept'), 'of the user')
  rmSync(join(dataDir, 'turn-keys'), { recursive: true })
  symlinkSync(elsewhereFolder, join(dataDir, 'turn-keys'))
  const sixth = await start()
  onTestFinished(() => sixth.close())
  expect(lstatSync(join(dataDir, 'turn-keys')).isDirectory()).toBe(true)
  expect(readdirSync(elsewhereFolder)).toEqual(['kept'])
})
