import { spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { cancelInstall, cliMaintenance, type Installing, install, installsNow } from '../src/install.ts'
import type { Adapters } from '../src/runner.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  isAlive,
  memorySecrets,
  newChat,
  temporaryFolder,
  textOf,
  timeLeft,
} from './helpers.ts'

// The user cancels an installer or an updater of a CLI: it ends with all that it started, the CLI is as it was before,
// and the next try begins at once. No test downloads anything or runs an installer of a maker.

const left = timeLeft()
const WAIT = () => ({ timeout: left(), interval: 25 })

const SCRIPT = { address: 'https://chatgpt.com/codex/install.sh', hosts: ['chatgpt.com'] }

/** A program of a test that only runs, until something ends it. */
const FOREVER = 'setInterval(() => {}, 1000)'

/** As long as this file is there, what `works` starts runs on, unless something ends it. */
const runsIn = (folder: string) => join(folder, 'runs-on')

/** In place of an installer: it starts a program of its own, does `first`, says in a file that both run, and never ends. */
const works = (folder: string, first = '') => `
  const fs = require('node:fs')
  fs.writeFileSync(${JSON.stringify(runsIn(folder))}, '')
  const runsOn = ${JSON.stringify([fileURLToPath(new URL('fakes/runs-on.mjs', import.meta.url)), runsIn(folder)])}
  const own = require('node:child_process').spawn(process.execPath, runsOn, { stdio: 'inherit' })
  ${first}
  fs.writeFileSync(${JSON.stringify(join(folder, 'begins'))}, JSON.stringify([process.pid, own.pid]))
  fs.renameSync(${JSON.stringify(join(folder, 'begins'))}, ${JSON.stringify(join(folder, 'pids'))})
  setInterval(() => fs.existsSync(${JSON.stringify(runsIn(folder))}) || process.exit(), 100)`

/** The numbers of what `works` runs, once it does. */
async function started(folder: string): Promise<number[]> {
  const file = join(folder, 'pids')
  await vi.waitFor(() => expect(existsSync(file)).toBe(true), WAIT())
  const pids: number[] = JSON.parse(readFileSync(file, 'utf8'))
  rmSync(file)
  onTestFinished(() => rmSync(runsIn(folder), { force: true })) // where the test failed, they end then
  return pids
}

/** A CLI of a test is a file that says its version, and starts only when it is whole. */
const detects = (program: string) => async () => {
  if (!existsSync(program)) return null
  const version = /^whole (\S+)$/.exec(readFileSync(program, 'utf8'))?.[1]
  if (!version) throw new Error('spawn UNKNOWN')
  return { path: program, version }
}

/** What installs Codex in a test: `code.now` in place of the script of its maker, which Node.js runs. */
function installing(folder: string) {
  const program = join(folder, 'bin', 'codex')
  mkdirSync(dirname(program), { recursive: true })
  const code = { now: '' }
  const codex = {
    ...echoAdapter(),
    installScript: () => SCRIPT,
    detect: detects(program),
    canUpdateCli: () => true,
    updateCli: () => [process.execPath, '-e', code.now],
  } satisfies Adapters['codex']
  const options: Installing = {
    adapters: { echo: codex, claude: codex, antigravity: codex, codex },
    dataDir: folder,
    get: (async () => new Response(code.now)) as unknown as typeof fetch,
    scriptCommand: (file) => [process.execPath, '-e', readFileSync(file, 'utf8')],
    // As the engine looks at what an installer left that says it worked.
    afterChange: () =>
      codex.detect().then(
        () => undefined,
        () => ({ ok: false, output: 'It does not start here.' }),
      ),
  }
  const scripts = () => (existsSync(join(folder, 'installers')) ? readdirSync(join(folder, 'installers')) : [])
  return { options, code, program, codex, scripts }
}

test('Cancel ends an installer with all that it started and nothing else, and the next try begins at once', async () => {
  const folder = temporaryFolder()
  const { options, code, program, scripts } = installing(folder)
  code.now = works(folder)
  const first = install({ what: 'codex' }, options)
  const pids = await started(folder)
  expect(pids.map(isAlive)).toEqual([true, true])
  expect(cliMaintenance(folder, 'codex')).toBe('install')
  // The same program, which the user started themselves.
  const own = spawn(process.execPath, ['-e', FOREVER], { stdio: 'ignore' })
  onTestFinished(() => void own.kill('SIGKILL'))

  // Twice at once, like from two windows, and of another CLI, of which nothing runs.
  await Promise.all([
    cancelInstall(folder, 'codex'),
    cancelInstall(folder, 'codex'),
    cancelInstall(folder, 'antigravity'),
  ])
  // It has ended when Cancel answers, not some time later.
  expect(pids.map(isAlive)).toEqual([false, false])
  expect(cliMaintenance(folder, 'codex')).toBeUndefined()
  expect(isAlive(own.pid ?? 0)).toBe(true)
  expect(await first).toEqual({ ok: false, cancelled: true, output: 'The installation of Codex was cancelled.' })
  expect(scripts()).toEqual([])

  code.now = `require('node:fs').writeFileSync(${JSON.stringify(program)}, 'whole 1.0.0'); console.log('Installed')`
  expect(await install({ what: 'codex' }, options)).toEqual({ ok: true, output: 'Installed' })
  // Nothing runs any more: a late Cancel changes nothing.
  await cancelInstall(folder, 'codex')
  expect(readFileSync(program, 'utf8')).toBe('whole 1.0.0')
})

test('an installer that does not listen is ended for sure', async () => {
  const folder = temporaryFolder()
  const { options, code } = installing(folder)
  code.now = works(folder, "process.on('SIGTERM', () => {})")
  const first = install({ what: 'codex' }, options)
  const pids = await started(folder)
  await cancelInstall(folder, 'codex')
  expect(pids.map(isAlive)).toEqual([false, false])
  expect(await first).toMatchObject({ ok: false, cancelled: true })
})

test('Cancel counts also before the installer runs: while its script comes, and while the CLI is looked for', async () => {
  const folder = temporaryFolder()
  const { options, code, codex } = installing(folder)
  code.now = `require('node:fs').writeFileSync(${JSON.stringify(join(folder, 'ran'))}, '')`
  const cancelled = { ok: false, cancelled: true, output: 'The installation of Codex was cancelled.' }

  // A server that does not answer, like without internet.
  const asked = Promise.withResolvers<void>()
  const silent: Installing = {
    ...options,
    get: ((_: unknown, { signal }: RequestInit) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason))
        asked.resolve()
      })) as unknown as typeof fetch,
  }
  const first = install({ what: 'codex' }, silent)
  await asked.promise
  await cancelInstall(folder, 'codex')
  expect(await first).toEqual(cancelled)

  const looked = Promise.withResolvers<void>()
  const found = Promise.withResolvers<null>()
  const detect = () => {
    looked.resolve()
    return found.promise
  }
  const looks = { ...codex, detect }
  const second = install({ what: 'codex' }, { ...options, adapters: { ...options.adapters, codex: looks } })
  await looked.promise
  const cancelling = cancelInstall(folder, 'codex')
  found.resolve(null)
  await cancelling
  expect(await second).toEqual(cancelled)
  expect(existsSync(join(folder, 'ran'))).toBe(false)
})

test('what counts is what is there: a Cancel in the moment in which it is done takes nothing away', async () => {
  const folder = temporaryFolder()
  const { options, code, program } = installing(folder)
  const puts = (version: string) => `fs.writeFileSync(${JSON.stringify(program)}, 'whole ${version}')`
  // The CLI is there, and only the last words of the installer are missing.
  code.now = works(folder, puts('1.0.0'))
  const first = install({ what: 'codex' }, options)
  await started(folder)
  await cancelInstall(folder, 'codex')
  expect(await first).toEqual({ ok: true, output: 'Codex is installed.' })
  expect(readFileSync(program, 'utf8')).toBe('whole 1.0.0')

  code.now = works(folder, puts('2.0.0'))
  const second = install({ what: 'codex', update: true }, options)
  await started(folder)
  await cancelInstall(folder, 'codex')
  expect(await second).toEqual({ ok: true, output: 'Codex is updated.' })
  expect(readFileSync(program, 'utf8')).toBe('whole 2.0.0')
})

test('an update that is cancelled, fails or leaves a CLI that does not start gives back the one of before', async () => {
  const folder = temporaryFolder()
  const { options, code, program, codex, scripts } = installing(folder)
  const file = JSON.stringify(program)
  const breaks = `fs.writeFileSync(${file}, 'half')`
  const before = () => {
    rmSync(program, { force: true })
    writeFileSync(program, 'whole 1.0.0', { mode: 0o755 })
  }
  const isBack = async () => {
    expect(await codex.detect()).toEqual({ path: program, version: '1.0.0' })
    if (process.platform !== 'win32') expect(lstatSync(program).mode & 0o777).toBe(0o755)
    // Nothing of it stays beside it, nor in the folder of Vecdo.
    expect(readdirSync(dirname(program))).toEqual(['codex'])
    expect(scripts()).toEqual([])
  }
  const update = () => install({ what: 'codex', update: true }, options)
  const cancelled = { ok: false, cancelled: true, output: 'The update of Codex was cancelled.' }

  // It had begun to write over it, had taken it away for the new one, or had not touched it yet.
  for (const first of [breaks, `fs.rmSync(${file})`, '']) {
    before()
    code.now = works(folder, first)
    const updating = update()
    await started(folder)
    await cancelInstall(folder, 'codex')
    expect(await updating).toEqual(cancelled)
    await isBack()
  }

  // It failed, like on a full disk, with the reason that the updater gave.
  before()
  code.now = `const fs = require('node:fs'); ${breaks}; console.error('No space left on device'); process.exitCode = 1`
  expect(await update()).toEqual({
    ok: false,
    output: 'No space left on device. Vecdo put the earlier version back.',
  })
  await isBack()

  // It said that it worked, and the new one does not start here.
  before()
  code.now = `const fs = require('node:fs'); ${breaks}; console.log('Updated')`
  expect(await update()).toEqual({
    ok: false,
    output: 'It does not start here. Vecdo put the earlier version back.',
  })
  await isBack()
})

test.skipIf(process.platform === 'win32')(
  'a CLI that is a link to its version is given back as that link, also when the updater changed what it leads to',
  async () => {
    const folder = temporaryFolder()
    const { options, code, program, codex } = installing(folder)
    const versions = join(folder, 'versions')
    mkdirSync(join(versions, '1'), { recursive: true })
    mkdirSync(join(versions, '2'))
    writeFileSync(join(versions, '1', 'codex'), 'whole 1.0.0')
    writeFileSync(join(versions, '2', 'codex'), 'half')
    const link = (target: string, path: string) =>
      `fs.rmSync(${JSON.stringify(path)}, { force: true }); fs.symlinkSync(${JSON.stringify(target)}, ${JSON.stringify(path)})`
    const update = async (changes: string) => {
      code.now = `const fs = require('node:fs'); ${changes}`
      expect(await install({ what: 'codex', update: true }, options)).toMatchObject({
        ok: false,
        output: 'It does not start here. Vecdo put the earlier version back.',
      })
      expect(await codex.detect()).toEqual({ path: program, version: '1.0.0' })
    }

    // Like Claude Code, whose link leads to the file of its version.
    symlinkSync('../versions/1/codex', program)
    await update(link('../versions/2/codex', program))
    expect(readlinkSync(program)).toBe('../versions/1/codex')

    // Like Codex, whose link leads through another one, which is what an update changes.
    symlinkSync('1', join(versions, 'current'))
    rmSync(program)
    symlinkSync('../versions/current/codex', program)
    await update(link('2', join(versions, 'current')))
    expect(readlinkSync(program)).toBe(join(versions, '1', 'codex'))
    expect(readFileSync(join(versions, '2', 'codex'), 'utf8')).toBe('half')

    // Where nobody can put it back, like when its folder is gone, that is no error of the system for the user.
    const folderGoes = `fs.rmSync(${JSON.stringify(dirname(program))}, { recursive: true })`
    code.now = `const fs = require('node:fs'); ${folderGoes}; console.error('It broke off'); process.exitCode = 1`
    expect(await install({ what: 'codex', update: true }, options)).toEqual({ ok: false, output: 'It broke off' })
    mkdirSync(dirname(program))
    symlinkSync('../versions/1/codex', program)
    code.now = works(folder, folderGoes)
    const updating = install({ what: 'codex', update: true }, options)
    await started(folder)
    await cancelInstall(folder, 'codex')
    expect(await updating).toEqual({
      ok: false,
      output: 'The update was cancelled, but Codex is gone. Install it again.',
    })
  },
)

/** An engine that updates its Codex by itself, with an updater that writes a half of it and never ends. */
async function updating() {
  const folder = temporaryFolder()
  const { code, program, codex } = installing(folder)
  writeFileSync(program, 'whole 1.0.0')
  code.now = works(folder, `fs.writeFileSync(${JSON.stringify(program)}, 'half')`)
  const echo = echoAdapter()
  const engine = await startEngine(
    join(folder, 'engine'),
    { echo, claude: echo, antigravity: echo, codex },
    { secrets: memorySecrets(), maintainClis: { idleCheckMs: 20 }, cliWaitMs: 20 },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'codex')
  const pids = await started(folder)
  const agent = async () =>
    (await client.request('agent.list', { programsOnly: true })).find(({ family }) => family === 'codex')
  return { folder, code, program, engine, client, accountId, pids, agent }
}

test('a running update is cancelled from every window, is no failure, and what waited for it goes on', async () => {
  const { folder, code, program, engine, client, accountId, pids, agent } = await updating()
  const other = await connect(engine)
  // The user asks for the one that Vecdo began itself.
  const update = client.request('agent.install', { what: 'codex', update: true })
  // A turn that starts meanwhile waits for it.
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const turn = { id: crypto.randomUUID(), chatId: chat.id, accountId, text: 'Hello', model: 'echo' }
  await client.request('turn.start', turn)
  expect(await agent()).toMatchObject({ maintenance: 'update' })

  await other.request('agent.cancelUpdate', { what: 'codex' })
  expect(pids.map(isAlive)).toEqual([false, false])
  expect(await update).toEqual({ ok: false, cancelled: true, output: 'The update of Codex was cancelled.' })
  const now = await agent()
  expect(now).toMatchObject({ version: '1.0.0', updateable: true })
  expect(now).not.toHaveProperty('maintenance')
  expect(now).not.toHaveProperty('update')
  await ended(events)
  expect(textOf(events)).toBe('Hello')

  // Vecdo does not begin it anew by itself, and the user can at once.
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(existsSync(join(folder, 'pids'))).toBe(false)
  code.now = `require('node:fs').writeFileSync(${JSON.stringify(program)}, 'whole 2.0.0')`
  // It may wait a moment for the rest of that turn.
  expect(await client.request('agent.install', { what: 'codex', update: true })).toMatchObject({ ok: true })
  const done = { version: '2.0.0', update: { state: 'done' } }
  await vi.waitFor(async () => expect(await agent()).toMatchObject(done), WAIT())
})

test('who begins anew in the moment of the Cancel gets a new one, and not the one that ends', async () => {
  const { code, program, client, pids, agent } = await updating()
  code.now = `require('node:fs').writeFileSync(${JSON.stringify(program)}, 'whole 2.0.0')`
  const cancelled = client.request('agent.cancelUpdate', { what: 'codex' })
  const [first, second] = await Promise.all([
    client.request('agent.install', { what: 'codex', update: true }),
    client.request('agent.install', { what: 'codex', update: true }),
  ])
  expect(first).toMatchObject({ ok: true })
  expect(second).toEqual(first)
  await cancelled
  expect(pids.map(isAlive)).toEqual([false, false])
  expect(await agent()).toMatchObject({ version: '2.0.0', update: { state: 'done' } })
})

test('one that waits for the end of a cancelled one is cancelled too, and never begins', async () => {
  const { folder, client, pids, agent } = await updating()
  const cancelled = client.request('agent.cancelUpdate', { what: 'codex' })
  const next = client.request('agent.install', { what: 'codex', update: true })
  await client.request('agent.cancelUpdate', { what: 'codex' })
  expect(await next).toEqual({ ok: false, cancelled: true, output: 'The update of Codex was cancelled.' })
  await cancelled
  expect(pids.map(isAlive)).toEqual([false, false])
  expect(existsSync(join(folder, 'pids'))).toBe(false)
  expect(await agent()).not.toHaveProperty('maintenance')
})

test('the engine says what a restart would cut off, also what it began itself, and only while it runs', async () => {
  const { folder, engine, client, pids } = await updating()
  // A window that knows nothing of it.
  const other = await connect(engine)
  const status = () => other.request('engine.status', {})
  expect(await status()).toEqual({ running: 0, installing: [{ what: 'codex', update: true }] })
  await client.request('agent.cancelUpdate', { what: 'codex' })
  expect(pids.map(isAlive)).toEqual([false, false])
  expect(await status()).toEqual({ running: 0 })

  // An installation, and one that the user has just cancelled counts no more.
  const { options, code } = installing(join(folder, 'other'))
  code.now = works(options.dataDir)
  const first = install({ what: 'codex' }, options)
  await started(options.dataDir)
  expect(installsNow(options.dataDir)).toEqual([{ what: 'codex', update: false }])
  const cancelling = cancelInstall(options.dataDir, 'codex')
  expect(installsNow(options.dataDir)).toEqual([])
  await cancelling
  await first
})

test('an engine that ends in the middle of an update leaves the CLI of before', async () => {
  const { folder, program, engine, pids } = await updating()
  await engine.close()
  expect(pids.map(isAlive)).toEqual([false, false])
  expect(readFileSync(program, 'utf8')).toBe('whole 1.0.0')
  expect(readdirSync(join(folder, 'engine', 'installers'))).toEqual([])
})

test.skipIf(process.platform === 'win32')(
  'Antigravity: the half of a file that its installer left does not count as installed, and a whole one stays',
  async () => {
    const home = temporaryFolder()
    vi.stubEnv('HOME', home)
    vi.stubEnv('PATH', '/usr/bin:/bin')
    onTestFinished(() => void vi.unstubAllEnvs())
    const adapter = new AntigravityAdapter({ guard: (command) => command, rootDir: join(home, 'agy') })
    const place = join(home, '.local', 'bin', 'agy')
    const whole = '#!/bin/sh\necho 1.5.30\n'
    // As the script of Google does it on 2026-12-30: nothing where a file is, and else a copy straight to the place.
    const script = { now: '' }
    const installer = (copies: string) => `
      if [ -f "${place}" ]; then echo "Notice: 'agy' is already installed at ${place}."; exit 0; fi
      mkdir -p "${dirname(place)}"
      ${copies}
      chmod +x "${place}"
      echo "Installed"`
    const options: Installing = {
      adapters: { antigravity: adapter } as unknown as Adapters,
      dataDir: temporaryFolder(),
      get: (async () => new Response(script.now)) as unknown as typeof fetch,
    }
    const run = () => install({ what: 'antigravity' }, options)
    const copiesWhole = `printf '${whole.replaceAll('\n', '\\n')}' > "${place}"`

    // Cancelled in the middle of the copy: nothing of it stays, and the next one installs.
    script.now = installer(`printf 'half' > "${place}"; echo "[$$]" > "${home}/pids"; sleep 1000`)
    const first = run()
    await started(home)
    await cancelInstall(options.dataDir, 'antigravity')
    expect(await first).toMatchObject({ ok: false, cancelled: true })
    expect(existsSync(place)).toBe(false)
    script.now = installer(copiesWhole)
    expect(await run()).toEqual({ ok: true, output: 'Installed' })
    expect(await adapter.detect()).toEqual({ path: place, version: '1.5.30' })

    // One that a power cut left, which may run or not even that, is no reason either to do nothing.
    for (const mode of [0o755, 0o644]) {
      writeFileSync(place, 'half')
      chmodSync(place, mode)
      expect(await run()).toEqual({ ok: true, output: 'Installed' })
      expect(readFileSync(place, 'utf8')).toBe(whole)
    }

    // A copy that breaks off, like on a full disk.
    rmSync(place)
    script.now = installer(`printf 'half' > "${place}"; echo 'Write Error' >&2; exit 1`)
    expect(await run()).toMatchObject({ ok: false, output: 'Write Error' })
    expect(existsSync(place)).toBe(false)

    // What an installer says is whole stays, also when this computer does not start it, like where a virus scanner holds
    // it until the user allows it. Who installs it once more gets a new one.
    script.now = installer(`printf 'blocked' > "${place}"`)
    const blocked = { ok: false, output: 'This computer does not start it.' }
    expect(await install({ what: 'antigravity' }, { ...options, afterChange: async () => blocked })).toEqual(blocked)
    expect(readFileSync(place, 'utf8')).toBe('blocked')
    script.now = installer(copiesWhole)
    await run()
    expect(readFileSync(place, 'utf8')).toBe(whole)

    // A script is never of that installer: somebody wrote it, so it stays, whatever becomes of the installer.
    const own = '#!/bin/sh\nexit 3\n'
    writeFileSync(place, own)
    for (const next of [installer(copiesWhole), 'exit 1']) {
      script.now = next
      await run()
      expect(readFileSync(place, 'utf8')).toBe(own)
    }
    rmSync(place)

    // One that starts is never taken away, also when another one that does not start comes first.
    const first1 = join(home, 'first')
    mkdirSync(first1)
    writeFileSync(join(first1, 'agy'), 'half', { mode: 0o755 })
    writeFileSync(place, whole, { mode: 0o755 })
    vi.stubEnv('PATH', `${first1}:/usr/bin:/bin`)
    await expect(adapter.detect()).rejects.toThrow()
    script.now = installer(copiesWhole)
    await run()
    expect(readFileSync(place, 'utf8')).toBe(whole)
    // Nor what is no file of it, like a link of the user.
    vi.stubEnv('PATH', '/usr/bin:/bin')
    renameSync(place, join(home, 'kept'))
    writeFileSync(join(home, 'kept'), 'half')
    symlinkSync(join(home, 'kept'), place)
    await run()
    expect(readlinkSync(place)).toBe(join(home, 'kept'))
    expect(readFileSync(join(home, 'kept'), 'utf8')).toBe('half')
  },
)
