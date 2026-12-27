import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { detectCli } from '../src/agent-process.ts'
import { startEngine } from '../src/engine.ts'
import { findGit, type Installing, install } from '../src/install.ts'
import {
  DECIDER_INSTRUCTIONS,
  DECIDER_NEXT_INSTRUCTIONS,
  REVIEW_INSTRUCTIONS,
  TITLE_INSTRUCTIONS,
} from '../src/instructions.ts'
import type { Adapters } from '../src/runner.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  isEnd,
  memorySecrets,
  newChat,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

/** The scripts of the makers, as the adapters give them on Windows. */
const SCRIPTS = {
  claude: { address: 'https://claude.ai/install.ps1', hosts: ['claude.ai', 'downloads.claude.ai'] },
  codex: { address: 'https://chatgpt.com/codex/install.ps1', hosts: ['chatgpt.com', 'releases.openai.com'] },
  antigravity: null,
}
const DOWNLOADS = 'https://downloads.claude.ai/claude-code-releases/bootstrap.ps1'

/** What the fake server answers for an address. */
type Page = (response: ServerResponse) => void
const movedTo =
  (location: string): Page =>
  (response) =>
    response.writeHead(302, { location }).end()
const script =
  (text: string | Buffer, status = 200): Page =>
  (response) =>
    response.writeHead(status, { 'content-type': 'application/octet-stream' }).end(text)
/** Never answers, like a server that hangs. */
const silent: Page = () => {}

/**
 * A server on this computer in place of those of the makers: each https address is asked of it by plain http, so that no
 * test downloads anything. `asked` has the addresses that were asked, in order.
 */
async function makers(pages: Record<string, Page>) {
  const server = createServer((request, response) => {
    const page = pages[`https:/${request.url}`]
    if (page) page(response)
    else response.writeHead(404).end('Not found')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as AddressInfo
  const asked: string[] = []
  const get = ((url: URL | string, init?: RequestInit) => {
    const address = new URL(String(url))
    asked.push(address.href)
    // Vecdo follows where an address leads itself, so that it sees each one.
    expect(init?.redirect).toBe('manual')
    return fetch(`http://127.0.0.1:${port}/${address.host}${address.pathname}${address.search}`, init)
  }) as typeof fetch
  return { get, asked }
}

/**
 * What an install needs: adapters with the scripts above, the fake server with `pages`, and a Node.js program in place
 * of Windows PowerShell, which runs what Vecdo wrote in the file. `ran` gets each file that ran, with what was in it.
 */
async function installing(pages: Record<string, Page>, more: Partial<Installing> = {}) {
  const dataDir = temporaryFolder()
  const { get, asked } = await makers(pages)
  const ran: { file: string; text: string }[] = []
  const adapters = Object.fromEntries(
    Object.entries(SCRIPTS).map(([family, found]) => [family, { installScript: () => found }]),
  ) as unknown as Adapters
  const scriptCommand = (file: string) => {
    const text = readFileSync(file, 'utf8')
    ran.push({ file, text })
    return [process.execPath, '-e', text]
  }
  const options: Installing = { adapters, dataDir, scriptCommand, get, ...more }
  return { options, asked, ran, scripts: join(dataDir, 'installers') }
}

/** What the user is told to run themselves. */
const yourself = (name: string, address: string) =>
  `You can install ${name} yourself: run  irm ${address} | iex  in PowerShell.`
const ANTIVIRUS = 'The antivirus of this computer may have stopped it.'
/** Windows CI runners under heavy load can need several seconds for git/worktree setup and spawned Node helpers. */
const WAIT = { timeout: 20_000, interval: 25 } as const

test("a CLI is installed with its maker's script, which Vecdo gets itself and runs as a file, once when asked twice", async () => {
  const runs = join(temporaryFolder(), 'runs')
  const code = `require('node:fs').appendFileSync(${JSON.stringify(runs)}, 'run\\n'); setTimeout(() => console.log('Claude Code installed'), 300)`
  const { options, asked, ran, scripts } = await installing({
    [SCRIPTS.claude.address]: movedTo(DOWNLOADS),
    [DOWNLOADS]: script(code),
  })

  // A second click while it runs waits for the same installer.
  const [first, second] = await Promise.all([
    install({ what: 'claude' }, options),
    install({ what: 'claude' }, options),
  ])
  expect(first).toEqual({ ok: true, output: 'Claude Code installed' })
  expect(second).toEqual(first)
  expect(readFileSync(runs, 'utf8')).toBe('run\n')
  // The address of the maker, and where it led, on its own server.
  expect(asked).toEqual([SCRIPTS.claude.address, DOWNLOADS])
  // The script as it came, in a file of Vecdo's data folder while it ran.
  expect(ran).toEqual([{ file: expect.stringMatching(/claude-[0-9a-f-]{36}\.ps1$/), text: code }])
  expect(ran[0]?.file.startsWith(join(scripts, 'claude-'))).toBe(true)
  expect(readdirSync(scripts)).toEqual([])
})

test('(c) each run writes a file of its own, and never runs one that is there already', async () => {
  const { options, ran, scripts } = await installing({ [SCRIPTS.claude.address]: script("console.log('new')") })
  mkdirSync(scripts, { recursive: true })
  // A file that something else put there, with the name that a run had before.
  writeFileSync(join(scripts, 'claude.ps1'), "console.log('planted')")
  expect(await install({ what: 'claude' }, options)).toEqual({ ok: true, output: 'new' })
  expect(await install({ what: 'claude' }, options)).toEqual({ ok: true, output: 'new' })
  const [one, two] = ran
  expect(one?.file).not.toBe(two?.file)
  expect(ran.map(({ text }) => text)).toEqual(["console.log('new')", "console.log('new')"])
  expect(readdirSync(scripts)).toEqual(['claude.ps1'])
  expect(readFileSync(join(scripts, 'claude.ps1'), 'utf8')).toBe("console.log('planted')")
})

test("an installer that fails says why, that the antivirus may have stopped it, and the maker's command", async () => {
  const { options } = await installing({
    [SCRIPTS.codex.address]: script("console.error('The network is not there'); process.exit(3)"),
  })
  expect(await install({ what: 'codex' }, options)).toEqual({
    ok: false,
    output: 'The network is not there',
    help: `${ANTIVIRUS} ${yourself('Codex', SCRIPTS.codex.address)}`,
  })
})

test('(d) where a policy of Windows lets PowerShell run no script, despite Bypass, the user gets irm | iex to run', async () => {
  // What Windows PowerShell says then, for "Restricted" and for "AllSigned".
  const refusals = [
    (file: string) =>
      `File ${file} cannot be loaded because running scripts is disabled on this system. For more information, see about_Execution_Policies at https:/go.microsoft.com/fwlink/?LinkID=135170.\n    + CategoryInfo          : SecurityError: (:) [], ParentContainsErrorRecordException\n    + FullyQualifiedErrorId : UnauthorizedAccess`,
    (file: string) =>
      `File ${file} cannot be loaded. The file ${file} is not digitally signed. You cannot run this script on the current system. For more information about running scripts and setting execution policy, see about_Execution_Policies at https:/go.microsoft.com/fwlink/?LinkID=135170.`,
  ]
  for (const refusal of refusals) {
    const { options } = await installing(
      { [SCRIPTS.claude.address]: script("console.log('never runs')") },
      {
        scriptCommand: (file) => [
          process.execPath,
          '-e',
          `console.error(${JSON.stringify(refusal(file))}); process.exit(1)`,
        ],
      },
    )
    const result = await install({ what: 'claude' }, options)
    expect(result).toMatchObject({
      ok: false,
      help: `A policy of this computer lets PowerShell run no installer as a file. ${yourself('Claude Code', SCRIPTS.claude.address)}`,
    })
    expect(result.output).toContain('about_Execution_Policies')
  }
})

test("(a) the script comes over https only and only from the maker's own servers, and nothing runs otherwise", async () => {
  const cases: [string, RegExp][] = [
    [
      'https://evil.example/install.ps1',
      /led to https:\/\/evil\.example\/install\.ps1, which is not claude\.ai or downloads\.claude\.ai over https/,
    ],
    ['https://claude.ai.evil.example/install.ps1', /led to https:\/\/claude\.ai\.evil\.example\//],
    ['http://downloads.claude.ai/claude-code-releases/bootstrap.ps1', /led to http:\/\/downloads\.claude\.ai\//],
    ['https://downloads.claude.ai:8443/bootstrap.ps1', /led to https:\/\/downloads\.claude\.ai:8443\//],
    ['https://me@downloads.claude.ai/bootstrap.ps1', /led to https:\/\/me@downloads\.claude\.ai\//],
  ]
  for (const [elsewhere, why] of cases) {
    const { options, asked, ran, scripts } = await installing({
      [SCRIPTS.claude.address]: movedTo(elsewhere),
      [elsewhere]: script("console.log('should not run')"),
    })
    const result = await install({ what: 'claude' }, options)
    expect(result).toMatchObject({ ok: false, help: yourself('Claude Code', SCRIPTS.claude.address) })
    expect(result.output).toMatch(
      /^Vecdo could not get the installer of Claude Code from https:\/\/claude\.ai\/install\.ps1: /,
    )
    expect(result.output).toMatch(why)
    // Not even asked.
    expect(asked).toEqual([SCRIPTS.claude.address])
    expect(ran).toEqual([])
    expect(existsSync(scripts)).toBe(false)
  }

  // Back and forth between its own servers, without end.
  const { options, ran } = await installing({
    [SCRIPTS.claude.address]: movedTo(DOWNLOADS),
    [DOWNLOADS]: movedTo(SCRIPTS.claude.address),
  })
  expect((await install({ what: 'claude' }, options)).output).toMatch(/led elsewhere too often/)
  expect(ran).toEqual([])
})

test('(b) only an answer of 200, not too large and in time, is run', async () => {
  const large = Buffer.alloc(1024 * 1024 + 1, 0x20)
  // Only what never ends gets so little time. A busy Mac needed more than 0.3 seconds for the large ones, and then the
  // answer was about the time and not about the size.
  const short = { fetchMs: 300 }
  const cases: [Page, RegExp, Partial<Installing>?][] = [
    [script('Busy', 503), /answered 503/],
    [script('Not here', 404), /answered 404/],
    [script("console.log('part')", 206), /answered 206/],
    [(response) => response.writeHead(204).end(), /answered 204/],
    [(response) => response.writeHead(304).end(), /answered 304/],
    [script(large), /larger than 1 MB/],
    // Without a length: it is counted while it comes.
    [
      (response) => {
        response.writeHead(200)
        response.write(large.subarray(0, 600_000))
        response.end(large.subarray(600_000))
      },
      /larger than 1 MB/,
    ],
    // Nothing at all, and a script that stops halfway.
    [silent, /took longer than 0\.3 seconds/, short],
    [
      (response) => {
        response.writeHead(200)
        response.write("console.log('half")
      },
      /took longer than 0\.3 seconds/,
      short,
    ],
    [script(''), /was empty/],
    [script('\n  <!DOCTYPE html><title>Sign in to the network</title>'), /web page, not a script/],
  ]
  for (const [page, why, time] of cases) {
    const { options, ran, scripts } = await installing({ [SCRIPTS.claude.address]: page }, time)
    const result = await install({ what: 'claude' }, options)
    expect(result).toMatchObject({ ok: false, help: yourself('Claude Code', SCRIPTS.claude.address) })
    expect(result.output).toMatch(why)
    expect(ran).toEqual([])
    expect(existsSync(scripts)).toBe(false)
  }
})

test('a script with letters beyond ASCII gets the mark of UTF-8 that Windows PowerShell needs to read them', async () => {
  const code = "console.log('Grüße')"
  const { options, ran } = await installing({ [SCRIPTS.claude.address]: script(code) })
  expect(await install({ what: 'claude' }, options)).toEqual({ ok: true, output: 'Grüße' })
  // The mark as the letter U+FEFF, which JavaScript reads as a space.
  expect(ran[0]?.text).toBe(`﻿${code}`)
})

test('an installer runs without the PSModulePath of a PowerShell 7 that Vecdo was started from', async () => {
  // Its modules first, as a terminal of PowerShell 7 leaves them: Windows PowerShell cannot load them.
  vi.stubEnv('PSModulePath', 'C:\\Program Files\\PowerShell\\7\\Modules')
  onTestFinished(() => void vi.unstubAllEnvs())
  const { options } = await installing({
    [SCRIPTS.claude.address]: script("console.log('PSModulePath=' + (process.env.PSModulePath ?? 'none'))"),
  })
  expect(await install({ what: 'claude' }, options)).toEqual({ ok: true, output: 'PSModulePath=none' })
  expect(process.env.PSModulePath).toBe('C:\\Program Files\\PowerShell\\7\\Modules')
})

test('where its maker has no installer that runs by itself, its own page says how', async () => {
  const { options } = await installing({})
  await expect(install({ what: 'antigravity' }, options)).rejects.toThrow(/cannot install antigravity/)
})

test('a native shell installer uses the maker’s allowed redirect and a .sh file', async () => {
  const address = 'https://chatgpt.com/codex/install.sh'
  const destination = 'https://releases.openai.com/codex/install.sh'
  const { options, asked, ran } = await installing({
    [address]: movedTo(destination),
    [destination]: script('console.log("Installed");'),
  })
  options.adapters.codex.installScript = () => ({
    address,
    hosts: ['chatgpt.com', 'releases.openai.com'],
    interpreter: 'sh',
  })
  expect(await install({ what: 'codex' }, options)).toEqual({ ok: true, output: 'Installed' })
  expect(asked).toEqual([address, destination])
  expect(ran[0]?.file).toMatch(/codex-.*\.sh$/)
})

test('a program that an installer left broken does not stand in the way of the next one', async () => {
  const { options } = await installing({ [SCRIPTS.claude.address]: script("console.log('Installed')") })
  // As a restart of Vecdo leaves it when it ends the installer: there, but no whole program.
  const half = join(options.dataDir, process.platform === 'win32' ? 'claude.exe' : 'claude')
  writeFileSync(half, Buffer.alloc(100, 'M'), { mode: 0o755 })
  options.adapters.claude.detect = () => detectCli('claude', half)
  // The system refuses it at once, or as on Linux starts it as a script, which ends with an error.
  await expect(options.adapters.claude.detect()).rejects.toThrow(/^(spawn |it ended with )/)
  expect(await install({ what: 'claude' }, options)).toEqual({ ok: true, output: 'Installed' })
  // Its own updater does not run either: the user hears what helps.
  await expect(install({ what: 'claude', update: true }, options)).rejects.toThrow(
    /does not start Claude Code \((spawn |it ended with ).*\)\. Install it again\.$/,
  )
})

test('an agent that works, or is only slow to say its version, is not installed over', async () => {
  const { options, asked } = await installing({})
  for (const version of ['1.0.0', null]) {
    options.adapters.claude.detect = async () => ({ path: join(options.dataDir, 'claude'), version })
    const already = { ok: true, output: 'Claude Code is already installed.' }
    expect(await install({ what: 'claude' }, options)).toEqual(already)
  }
  expect(asked).toEqual([])
})

test('updating reuses the native updater, while an external binary is left to its installer', async () => {
  const { options, asked } = await installing({})
  const program = join(options.dataDir, 'claude')
  options.adapters.claude.detect = async () => ({ path: program, version: '1.0.0' })
  options.adapters.claude.canUpdateCli = (path) => path === program
  options.adapters.claude.updateCli = () => [process.execPath, '-e', 'console.log("Updated")']
  expect(await install({ what: 'claude', update: true }, options)).toEqual({ ok: true, output: 'Updated' })
  options.adapters.claude.canUpdateCli = () => false
  await expect(install({ what: 'claude', update: true }, options)).rejects.toThrow('package manager')
  expect(asked).toEqual([])
})

test('an updater is done when it ends, also when a program that it left holds its output', async () => {
  const { options } = await installing({})
  const file = join(options.dataDir, 'left')
  options.adapters.claude.detect = async () => ({ path: join(options.dataDir, 'claude'), version: '1.0.0' })
  options.adapters.claude.canUpdateCli = () => true
  const leaves = `
    const left = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: ['ignore', 'inherit', 'inherit'],
      detached: true,
    })
    left.unref()
    require('node:fs').writeFileSync(process.argv[1], String(left.pid))
    console.log('Updated')`
  options.adapters.claude.updateCli = () => [process.execPath, '-e', leaves, file]
  onTestFinished(() => {
    if (existsSync(file)) process.kill(Number(readFileSync(file, 'utf8')), 'SIGKILL')
  })
  expect(await install({ what: 'claude', update: true }, options)).toEqual({ ok: true, output: 'Updated' })
}, 30_000)

test('a CLI that does not start any more after its update is not told as one that is missing', async () => {
  const folder = temporaryFolder()
  const marker = join(folder, 'updated')
  const echo = echoAdapter()
  const codex = {
    ...echo,
    installScript: () => SCRIPTS.codex,
    detect: async () => {
      if (existsSync(marker)) throw new Error('spawn UNKNOWN')
      return { path: join(folder, 'codex'), version: '1.0.0' }
    },
    canUpdateCli: () => true,
    updateCli: () => [process.execPath, '-e', `require('node:fs').writeFileSync(process.argv[1], '')`, marker],
  } satisfies Adapters['codex']
  const adapters = { echo, claude: echo, antigravity: echo, codex }
  const engine = await startEngine(join(folder, 'engine'), adapters, { secrets: memorySecrets() })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  expect(await client.request('agent.install', { what: 'codex', update: true })).toEqual({
    ok: false,
    output: expect.stringMatching(/^Codex is installed, but this computer does not start it \(spawn UNKNOWN\)/),
  })
})

test('an installer that leaves a program that does not run has not installed it', async () => {
  const folder = temporaryFolder()
  const program = join(folder, process.platform === 'win32' ? 'codex.exe' : 'codex')
  const echo = echoAdapter()
  const codex = {
    ...echo,
    installScript: () => SCRIPTS.codex,
    // As an update that ended in the middle leaves it: there, but no whole program.
    detect: async () => (existsSync(program) ? detectCli('codex', program) : { path: program, version: '1.0.0' }),
    canUpdateCli: () => true,
    updateCli: () => [
      process.execPath,
      ...['-e', `require('node:fs').writeFileSync(process.argv[1], 'M'.repeat(100), { mode: 0o755 })`, program],
    ],
  } satisfies Adapters['codex']
  const adapters = { echo, claude: echo, antigravity: echo, codex }
  const engine = await startEngine(join(folder, 'engine'), adapters, { secrets: memorySecrets() })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  expect(await client.request('agent.install', { what: 'codex', update: true })).toEqual({
    ok: false,
    output: expect.stringMatching(
      /^Codex is installed, but this computer does not start it \((spawn |it ended with ).*its file is damaged\.$/,
    ),
  })
  // The app offers to install it again, and does not say that it is there.
  const agents = await client.request('agent.list', { programsOnly: true })
  expect(agents.find(({ family }) => family === 'codex')).toMatchObject({ path: null, installable: true })
})

test('the idle updater honors the setting and publishes the models from the updated CLI', async () => {
  const folder = temporaryFolder()
  const marker = join(folder, 'updated')
  const updating = join(folder, 'updating')
  const finishUpdate = join(folder, 'finish-update')
  const refreshing = Promise.withResolvers<void>()
  const finishRefresh = Promise.withResolvers<void>()
  const echo = echoAdapter()
  const codex = {
    ...echo,
    installScript: () => SCRIPTS.codex,
    detect: async () => ({ path: join(folder, 'codex'), version: existsSync(marker) ? '2.0.0' : '1.0.0' }),
    canUpdateCli: () => true,
    updateCli: () => [
      process.execPath,
      '-e',
      `const fs = require('node:fs')
      const [updating, finishUpdate, updated] = process.argv.slice(1)
      fs.writeFileSync(updating, '')
      const timer = setInterval(() => {
        if (!fs.existsSync(finishUpdate)) return
        fs.writeFileSync(updated, '')
        clearInterval(timer)
      }, 10)`,
      updating,
      finishUpdate,
      marker,
    ],
    check: async () => {
      if (existsSync(marker)) {
        refreshing.resolve()
        await finishRefresh.promise
      }
      return {
        signedIn: true,
        email: null,
        plan: 'Free',
        limits: [],
        models: [
          {
            id: existsSync(marker) ? 'new-model' : 'old-model',
            name: 'Test model',
            isDefault: true,
            defaultEffort: null,
            efforts: [],
          },
        ],
      }
    },
  } satisfies Adapters['codex']
  const engine = await startEngine(
    join(folder, 'engine'),
    { echo, claude: echo, antigravity: echo, codex },
    { secrets: memorySecrets(), maintainClis: { idleCheckMs: 20 } },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { cliAutoUpdate: false })
  const id = await addAccount(client, 'codex')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const turn = { id: crypto.randomUUID(), chatId: chat.id, accountId: id, text: 'Hello', model: 'new-model' }
  await client.request('account.check', { id })
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(existsSync(marker)).toBe(false)
  try {
    await client.request('settings.set', { cliAutoUpdate: true })
    await vi.waitFor(() => expect(existsSync(updating)).toBe(true), WAIT)
    // A turn that starts while its CLI is updated is not refused: it waits, says so, and runs nothing of the CLI.
    expect(await client.request('turn.start', turn)).toMatchObject({ id: turn.id })
    const said = () => events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : [])).join('\n')
    await vi.waitFor(() => expect(said()).toContain('Vecdo is updating Codex'), WAIT)
    expect(said()).toContain('on the new version, without a restart')
    writeFileSync(finishUpdate, '')
    // Also while the accounts are asked again with the new version.
    await refreshing.promise
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(textOf(events)).toBe('')
  } finally {
    writeFileSync(finishUpdate, '')
    finishRefresh.resolve()
  }
  await vi.waitFor(async () => {
    const [account] = await client.request('account.list', {})
    expect(account?.info?.models[0]?.id).toBe('new-model')
  }, WAIT)
  // Then it starts by itself, on the new version.
  await ended(events)
  expect(events.find(isEnd)?.event.type).toBe('turn.finished')
  expect(textOf(events)).toBe('Hello')
  const programs = await client.request('agent.list', { programsOnly: true })
  expect(programs.find((program) => program.family === 'codex')).toMatchObject({
    ...{ version: '2.0.0', updateable: true },
    update: { state: 'done' },
  })
})

test.runIf(process.platform === 'win32')(
  'on Windows the script runs as a file in Windows PowerShell, not as a command made of its text',
  async () => {
    // Started from a terminal of PowerShell 7, whose modules Windows PowerShell cannot load, like the probe of 2026-12-12:
    // Claude Code's installer checks what it downloaded with Get-FileHash.
    const sevens = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'Modules')
    vi.stubEnv('PSModulePath', [sevens, process.env.PSModulePath].filter(Boolean).join(';'))
    onTestFinished(() => void vi.unstubAllEnvs())
    const { options, scripts } = await installing({
      // Stopping at the first error, as Claude Code's installer does: else a missing Get-FileHash still ends with 0.
      [SCRIPTS.claude.address]: script(
        [
          "$ErrorActionPreference = 'Stop'",
          'Get-FileHash -Algorithm SHA256 -Path $PSCommandPath | Out-Null',
          'Write-Output ([Environment]::CommandLine)',
          'exit 0',
        ].join('\n'),
      ),
      [SCRIPTS.codex.address]: script("Write-Error 'Checksum verification failed'\nexit 3\n"),
    })
    const { scriptCommand: _, ...windows } = options
    const done = await install({ what: 'claude' }, windows)
    expect(done.ok).toBe(true)
    const line = done.output.toLowerCase()
    expect(line).toContain('\\windowspowershell\\v1.0\\powershell.exe')
    expect(line).toContain('-executionpolicy bypass -file ')
    expect(line).toContain(join(scripts, 'claude-').toLowerCase())
    expect(line).not.toContain('-encodedcommand')
    expect(line).not.toMatch(/\| *iex|invoke-expression/)

    const failed = await install({ what: 'codex' }, windows)
    expect(failed).toMatchObject({ ok: false, help: expect.stringContaining(ANTIVIRUS) })
    expect(failed.output).toContain('Checksum verification failed')
    expect(readdirSync(scripts)).toEqual([])
  },
)

test('git is found where it is', () => {
  expect(findGit().path).toMatch(/git(\.exe)?$/i)
})

test('CLI updates wait for active checks, separations, titling, Decider runs and reviews, and those wait for an update that runs', async () => {
  const folder = temporaryFolder()
  const program = join(folder, 'codex')
  const updating = join(folder, 'updating')
  const finishUpdate = join(folder, 'finish-update')
  const checkStarted = Promise.withResolvers<void>()
  const releaseCheck = Promise.withResolvers<void>()
  const separateLoginStarted = Promise.withResolvers<void>()
  const releaseSeparate = Promise.withResolvers<void>()
  const titleStarted = Promise.withResolvers<void>()
  const releaseTitle = Promise.withResolvers<void>()
  const deciderStarted = Promise.withResolvers<void>()
  const releaseDecider = Promise.withResolvers<void>()
  const reviewStarted = Promise.withResolvers<void>()
  const releaseReview = Promise.withResolvers<void>()

  let holdCheck = false
  let holdSeparate = false
  let deciderCalls = 0
  let reviewCalls = 0
  let nextDeciderResponse = 'merge' as 'merge' | 'none'

  const echo = echoAdapter({ delayMs: 0 })
  const baseCheck = () => ({
    signedIn: true,
    email: null,
    plan: 'Free',
    limits: [],
    models: [{ id: 'echo', name: 'Echo', isDefault: true, defaultEffort: null, efforts: [] }],
  })
  const codex: Adapters['codex'] = {
    ...echo,
    installScript: () => SCRIPTS.codex,
    detect: async () => ({ path: program, version: '1.0.0' }),
    canUpdateCli: () => true,
    updateCli: () => [
      process.execPath,
      '-e',
      `const fs = require('node:fs')
      const [updating, finish] = process.argv.slice(1)
      fs.writeFileSync(updating, '')
      const t = setInterval(() => { if (fs.existsSync(finish)) clearInterval(t) }, 10)`,
      updating,
      finishUpdate,
    ],
    check: async () => {
      if (holdCheck) {
        checkStarted.resolve()
        await releaseCheck.promise
      }
      return baseCheck()
    },
    login: async () => {
      if (holdSeparate) {
        separateLoginStarted.resolve()
        await releaseSeparate.promise
      }
    },
    run(input) {
      if (input.instructions === TITLE_INSTRUCTIONS) {
        return {
          stop() {},
          events: (async function* () {
            titleStarted.resolve()
            await releaseTitle.promise
            yield { type: 'text.delta' as const, text: '"Short title"' }
            yield { type: 'turn.finished' as const }
          })(),
        }
      }
      if (input.instructions === DECIDER_INSTRUCTIONS) {
        deciderCalls++
        return {
          stop() {},
          events: (async function* () {
            deciderStarted.resolve()
            await releaseDecider.promise
            yield {
              type: 'text.delta' as const,
              text: JSON.stringify({
                problem: 'p',
                topic: 'approach',
                options: [],
                evidence: [],
                assumptions: [],
                questions: [],
                answer: 'A',
                confidence: 95,
                reason: 'ok',
                tripwire: '',
              }),
            }
            yield { type: 'turn.finished' as const }
          })(),
        }
      }
      if (input.instructions === REVIEW_INSTRUCTIONS) {
        reviewCalls++
        return {
          stop() {},
          events: (async function* () {
            reviewStarted.resolve()
            await releaseReview.promise
            yield { type: 'text.delta' as const, text: 'VERDICT: OK' }
            yield { type: 'turn.finished' as const }
          })(),
        }
      }
      return echo.run(input)
    },
  }

  const claude: Adapters['claude'] = {
    ...echo,
    run(input) {
      if (input.instructions === DECIDER_NEXT_INSTRUCTIONS) {
        const items =
          nextDeciderResponse === 'merge'
            ? [
                {
                  ask: 'Merge PR #12 into main',
                  topic: 'merge',
                  answer: 'yes',
                  confidence: 95,
                  reason: 'Ready',
                  evidence: [{ claim: 'README exists', source: 'README.md:1' }],
                  leave: null,
                  merges: true,
                },
              ]
            : []
        return {
          stop() {},
          events: (async function* () {
            yield { type: 'text.delta' as const, text: JSON.stringify({ items }) }
            yield { type: 'turn.finished' as const }
          })(),
        }
      }
      if (input.instructions === REVIEW_INSTRUCTIONS) {
        return {
          stop() {},
          events: (async function* () {
            yield { type: 'text.delta' as const, text: 'VERDICT: OK' }
            yield { type: 'turn.finished' as const }
          })(),
        }
      }
      return echo.run(input)
    },
  }

  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
  const repository = temporaryRepository()
  git(repository, 'remote', 'add', 'origin', 'https://127.0.0.1:9/me/shop.git')
  git(repository, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  const ghFake = join(import.meta.dirname, 'fakes', 'gh.mjs')
  const planFile = join(folder, 'gh-plan.json')
  writeFileSync(planFile, JSON.stringify({ pr: null }))

  const engine = await startEngine(
    join(folder, 'engine'),
    { echo, claude, antigravity: echo, codex },
    {
      secrets: memorySecrets(),
      titles: true,
      guard: (command: string[]) => command,
      githubCommand: [process.execPath, ghFake, planFile],
      merging: { pollMs: 20, waitMs: 2_000, noChecksMs: 300 },
      cliWaitMs: 20,
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'codex', 'Main', null)
  const claudeId = await addAccount(client, 'claude', 'Claude', temporaryFolder())

  // The update is not refused while something runs the CLI: it waits, does not begin, and is taken back here before the
  // next step, so that each step is about one thing.
  const waitsAndIsTakenBack = async () => {
    expect(await client.request('agent.install', { what: 'codex', update: true })).toMatchObject({ waiting: true })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(existsSync(updating)).toBe(false)
    const listed = await client.request('agent.list', { programsOnly: true })
    expect(listed.find(({ family }) => family === 'codex')?.update).toMatchObject({ state: 'waiting' })
    await client.request('agent.cancelUpdate', { what: 'codex' })
  }

  // 1. An update waits for an account.check that runs.
  holdCheck = true
  const checking = client.request('account.check', { id: accountId })
  await checkStarted.promise
  await waitsAndIsTakenBack()
  releaseCheck.resolve()
  holdCheck = false
  await checking

  // 2. An update waits for an account.separate that runs.
  holdSeparate = true
  const separating = client.request('account.separate', { id: accountId })
  await separateLoginStarted.promise
  await waitsAndIsTakenBack()
  releaseSeparate.resolve()
  holdSeparate = false
  await separating

  // 3. An update waits for a title that is written.
  const { chat: titleChat } = await newChat(client)
  const titleEvents = await collect(client, titleChat.id)
  const separateOther = await addAccount(client, 'codex', 'Second', temporaryFolder())
  await client.request('turn.start', {
    id: crypto.randomUUID(),
    chatId: titleChat.id,
    accountId: separateOther,
    text: 'Hello there',
    model: 'echo',
  })
  await titleStarted.promise
  await waitsAndIsTakenBack()
  releaseTitle.resolve()
  await ended(titleEvents)
  await vi.waitFor(async () => {
    const found = (await client.request('chat.list', {})).find((c) => c.id === titleChat.id)
    expect(found?.title).toBe('Short title')
  }, WAIT)

  // 4. An update waits for the Decider.
  const thirdId = await addAccount(client, 'codex', 'Third', null)
  await client.request('settings.set', {
    decider: {
      mode: 'learn',
      depth: 'quick',
      sure: 80,
      second: null,
      thinker: { accountId: thirdId, model: 'echo' },
      otherAgents: false,
      merge: false,
      dailyMax: null,
    },
  })
  const { chat: decideChat } = await newChat(client)
  const decideEvents = await collect(client, decideChat.id)
  await client.request('turn.start', {
    id: crypto.randomUUID(),
    chatId: decideChat.id,
    accountId: thirdId,
    text: 'ask Which one? | A | B',
    model: 'echo',
  })
  await deciderStarted.promise
  await waitsAndIsTakenBack()
  const waitingDecision = (await client.request('decision.list', { status: 'waiting' })).find(
    (d) => d.chatId === decideChat.id,
  )
  if (waitingDecision) await client.request('decision.answer', { id: waitingDecision.id, answer: 'A' })
  releaseDecider.resolve()
  await ended(decideEvents)
  await vi.waitFor(async () => {
    const runs = await client.request('decider.list', { chatId: decideChat.id })
    expect(runs.every((r) => r.status !== 'thinking')).toBe(true)
  }, WAIT)

  // 5. An update waits for a review before a merge (greenForMerge).
  const mergeProject = await client.request('project.add', { id: crypto.randomUUID(), path: repository })
  await client.request('checks.set', { projectId: mergeProject.id, checks: [{ name: 'test', command: 'true' }] })
  await client.request('settings.set', {
    review: true,
    reviewer: { accountId: thirdId, model: 'echo' },
    decider: {
      mode: 'on',
      depth: 'quick',
      sure: 80,
      second: null,
      thinker: { accountId: claudeId, model: 'echo' },
      otherAgents: false,
      merge: true,
      dailyMax: 100,
    },
  })
  const mergeWorkspace = await client.request('workspace.create', {
    id: crypto.randomUUID(),
    projectId: mergeProject.id,
    name: 'Merge Check',
  })
  writeFileSync(join(mergeWorkspace.path, 'change.ts'), 'export const x = 1\n')
  git(mergeWorkspace.path, 'add', '-A')
  git(mergeWorkspace.path, 'commit', '--quiet', '-m', 'Change')
  const sha = git(mergeWorkspace.path, 'rev-parse', 'HEAD')
  writeFileSync(
    planFile,
    JSON.stringify({
      login: 'me',
      defaultBranch: 'main',
      pr: {
        number: 12,
        title: 'Merge Check',
        url: 'https://github.com/me/shop/pull/12',
        state: 'OPEN',
        isDraft: false,
        author: { login: 'me' },
        isCrossRepository: false,
        baseRefName: 'main',
        headRefName: mergeWorkspace.branch,
        headRefOid: sha,
        mergeable: 'MERGEABLE',
        mergeStateStatus: 'CLEAN',
      },
      checkRuns: [
        { id: 1, name: 'check', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } },
      ],
    }),
  )
  const mergeChat = await client.request('chat.create', {
    id: crypto.randomUUID(),
    workspaceId: mergeWorkspace.id,
    title: 'Merge Check',
  })
  const mergeEvents = await collect(client, mergeChat.id)
  await client.request('turn.start', {
    id: crypto.randomUUID(),
    chatId: mergeChat.id,
    accountId: claudeId,
    text: '1. Merge PR #12 into main?',
    model: 'echo',
  })
  await ended(mergeEvents)
  await reviewStarted.promise
  await waitsAndIsTakenBack()
  releaseReview.resolve()
  await ended(mergeEvents, 2)
  await vi.waitFor(async () => {
    const runs = await client.request('decider.list', { chatId: mergeChat.id })
    expect(runs.length).toBeGreaterThan(0)
    expect(runs.every((r) => r.status !== 'thinking')).toBe(true)
    const chats = await client.request('chat.list', {})
    expect(chats.every((c) => c.status !== 'running')).toBe(true)
  }, WAIT)
  // 6. While Codex is updated, a check and a separation that the user asks for are refused, and the Decider and the
  // review of a merge, which start by themselves, wait for it and run after it, instead of failing because of it.
  rmSync(updating, { force: true })
  rmSync(finishUpdate, { force: true })
  await client.request('settings.set', {
    decider: {
      mode: 'learn',
      depth: 'quick',
      sure: 80,
      second: null,
      thinker: { accountId: thirdId, model: 'echo' },
      otherAgents: false,
      merge: false,
      dailyMax: null,
    },
  })

  // What still ends after the turns, like the notes of a task, may hold the CLI for a moment: then the update waits for
  // it and begins by itself.
  const maint = client.request('agent.install', { what: 'codex', update: true })
  let passed = false
  try {
    await vi.waitFor(() => expect(existsSync(updating)).toBe(true), { timeout: 25_000, interval: 25 })

    await expect(client.request('account.check', { id: thirdId })).rejects.toThrow('Vecdo is updating Codex')
    await expect(client.request('account.separate', { id: thirdId })).rejects.toThrow('Vecdo is updating Codex')

    const deciderBefore = deciderCalls
    const reviewBefore = reviewCalls
    // Claude turn asks a question -> the Decider thinks with codex (thinker): it waits, without calling codex.run.
    const { chat: claudeChat } = await newChat(client)
    const claudeEvents = await collect(client, claudeChat.id)
    nextDeciderResponse = 'none'
    await client.request('turn.start', {
      id: crypto.randomUUID(),
      chatId: claudeChat.id,
      accountId: claudeId,
      text: 'ask Which one? | A | B',
      model: 'echo',
    })
    await vi.waitFor(async () => {
      const runs = await client.request('decider.list', { chatId: claudeChat.id })
      expect(runs[0]?.status).toBe('thinking')
    }, WAIT)

    // Merge review with reviewer = codex waits too, without calling codex.run while Codex updates.
    await client.request('settings.set', {
      decider: {
        mode: 'on',
        depth: 'quick',
        sure: 80,
        second: null,
        thinker: { accountId: claudeId, model: 'echo' },
        otherAgents: false,
        merge: true,
        dailyMax: 100,
      },
    })
    const mergeChat2 = await client.request('chat.create', {
      id: crypto.randomUUID(),
      workspaceId: mergeWorkspace.id,
      title: 'Merge Blocked',
    })
    const mergeEvents2 = await collect(client, mergeChat2.id)
    writeFileSync(join(mergeWorkspace.path, 'change2.ts'), 'export const y = 2\n')
    git(mergeWorkspace.path, 'add', '-A')
    git(mergeWorkspace.path, 'commit', '--quiet', '-m', 'Change 2')
    const sha2 = git(mergeWorkspace.path, 'rev-parse', 'HEAD')
    writeFileSync(
      planFile,
      JSON.stringify({
        login: 'me',
        defaultBranch: 'main',
        pr: {
          number: 13,
          title: 'Merge Blocked',
          url: 'https://github.com/me/shop/pull/13',
          state: 'OPEN',
          isDraft: false,
          author: { login: 'me' },
          isCrossRepository: false,
          baseRefName: 'main',
          headRefName: mergeWorkspace.branch,
          headRefOid: sha2,
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN',
        },
        checkRuns: [
          { id: 1, name: 'check', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } },
        ],
      }),
    )
    nextDeciderResponse = 'merge'
    await client.request('turn.start', {
      id: crypto.randomUUID(),
      chatId: mergeChat2.id,
      accountId: claudeId,
      text: '1. Merge PR #13 into main?',
      model: 'echo',
    })
    await ended(mergeEvents2)
    // Its checks are green and its review is next: that one waits.
    await vi.waitFor(async () => {
      const [run] = await client.request('decider.list', { chatId: mergeChat2.id })
      expect(run?.merge?.steps.some(({ kind, state }) => kind === 'checks' && state === 'ok')).toBe(true)
    }, WAIT)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(deciderCalls).toBe(deciderBefore)
    expect(reviewCalls).toBe(reviewBefore)
    const [waitingRun] = await client.request('decider.list', { chatId: mergeChat2.id })
    expect(JSON.stringify(waitingRun)).not.toContain('Vecdo is updating Codex')

    // The update ends: both run now, on the new version, and nothing was left to the user because of the update.
    writeFileSync(finishUpdate, '')
    await maint
    await vi.waitFor(() => {
      expect(deciderCalls).toBe(deciderBefore + 1)
      expect(reviewCalls).toBe(reviewBefore + 1)
    }, WAIT)
    const claudeWaiting = (await client.request('decision.list', { status: 'waiting' })).find(
      (d) => d.chatId === claudeChat.id,
    )
    if (claudeWaiting) await client.request('decision.answer', { id: claudeWaiting.id, answer: 'A' })
    await ended(claudeEvents)
    await vi.waitFor(async () => {
      const runs = [
        ...(await client.request('decider.list', { chatId: claudeChat.id })),
        ...(await client.request('decider.list', { chatId: mergeChat2.id })),
      ]
      expect(runs.every((r) => r.status !== 'thinking')).toBe(true)
      expect(JSON.stringify(runs)).not.toContain('Vecdo is updating Codex')
      const chats = await client.request('chat.list', {})
      expect(chats.every((c) => c.status !== 'running')).toBe(true)
    }, WAIT)
    passed = true
  } finally {
    writeFileSync(finishUpdate, '')
    if (passed) await maint
    else await maint.catch(() => {})
  }
  // Whether it began at once or after waiting: it has ended, and its row says so.
  await vi.waitFor(async () => {
    const listed = await client.request('agent.list', { programsOnly: true })
    expect(listed.find(({ family }) => family === 'codex')?.update).toMatchObject({ state: 'done' })
  }, WAIT)
})

test('an update waits for agent.list while it asks the CLIs, which reuses the cached version without spawning the CLI while maintenance runs', async () => {
  const folder = temporaryFolder()
  const program = join(folder, 'codex')
  const updating = join(folder, 'updating')
  const finishUpdate = join(folder, 'finish-update')
  let holdDetect = false
  const detectStarted = Promise.withResolvers<void>()
  const releaseDetect = Promise.withResolvers<void>()
  let detects = 0
  let checks = 0

  const echo = echoAdapter({ delayMs: 0 })
  const codex: Adapters['codex'] = {
    ...echo,
    installScript: () => SCRIPTS.codex,
    detect: async () => {
      detects++
      if (holdDetect) {
        detectStarted.resolve()
        await releaseDetect.promise
      }
      return { path: program, version: '1.0.0' }
    },
    canUpdateCli: () => true,
    updateCli: () => [
      process.execPath,
      '-e',
      `const fs = require('node:fs')
      const [updating, finish] = process.argv.slice(1)
      fs.writeFileSync(updating, '')
      const t = setInterval(() => { if (fs.existsSync(finish)) clearInterval(t) }, 10)`,
      updating,
      finishUpdate,
    ],
    check: async () => {
      checks++
      return {
        signedIn: true,
        email: null,
        plan: 'Free',
        limits: [],
        models: [{ id: 'echo', name: 'Echo', isDefault: true, defaultEffort: null, efforts: [] }],
      }
    },
  }
  const engine = await startEngine(
    join(folder, 'engine'),
    { echo, claude: echo, antigravity: echo, codex },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)

  // Initial scan caches detected CLI info.
  const initial = await client.request('agent.list', { programsOnly: true })
  expect(initial.find((a) => a.family === 'codex')).toMatchObject({ path: program, version: '1.0.0' })

  // While detect() is running inside agent.list, the CLI may run: an update waits for it instead of beginning.
  holdDetect = true
  const slowList = client.request('agent.list', { programsOnly: true })
  await detectStarted.promise
  expect(await client.request('agent.install', { what: 'codex', update: true })).toMatchObject({ waiting: true })
  expect(existsSync(updating)).toBe(false)
  await client.request('agent.cancelUpdate', { what: 'codex' })
  releaseDetect.resolve()
  holdDetect = false
  await slowList

  // While maintenance is active, agent.list must not call detect() or check(), and returns cached info + maintenance.
  const detectsBefore = detects
  const checksBefore = checks
  const maint = client.request('agent.install', { what: 'codex', update: true })
  let finished = false
  try {
    await vi.waitFor(() => expect(existsSync(updating)).toBe(true), WAIT)
    const detectsAfterStart = detects

    const duringPrograms = await client.request('agent.list', { programsOnly: true })
    const duringFull = await client.request('agent.list', {})
    expect(detects).toBe(detectsAfterStart)
    expect(detectsAfterStart).toBeGreaterThanOrEqual(detectsBefore)
    expect(checks).toBe(checksBefore)
    expect(duringPrograms.find((a) => a.family === 'codex')).toMatchObject({
      path: program,
      version: '1.0.0',
      maintenance: 'update',
    })
    expect(duringFull.find((a) => a.family === 'codex')).toMatchObject({
      path: program,
      version: '1.0.0',
      maintenance: 'update',
    })
    finished = true
  } finally {
    writeFileSync(finishUpdate, '')
    if (finished) await maint
    else await maint.catch(() => {})
  }
})

/**
 * A CLI that pretends: `updateCli` writes a file, after which it says that it is version 2. `fails`: its installer
 * fails. `beside`: its update leaves a program of it that runs as it is, like those of the real ones on macOS.
 */
function pretendCli(folder: string, name: string, { fails = false, beside = false } = {}): Adapters['codex'] {
  const updated = join(folder, `${name}-updated`)
  const text = fails
    ? "console.log('Downloading'); console.error('No space left on device'); process.exit(1)"
    : "require('node:fs').writeFileSync(process.argv[1], ''); console.log('Updated')"
  return {
    ...echoAdapter({ delayMs: 0 }),
    installScript: () => SCRIPTS.codex,
    detect: async () => ({ path: join(folder, name), version: existsSync(updated) ? '2.0.0' : '1.0.0' }),
    canUpdateCli: () => true,
    updateCli: () => [process.execPath, '-e', text, updated],
    updatesBesideRunning: () => beside,
  }
}

/**
 * An engine with Claude Code and Codex that pretend. `works` starts a turn of an agent of Claude Code in a chat of its
 * own, which waits for the user, and gives what lets it finish. `cliWaitMs`: how often an update that waits looks again.
 */
async function withWorkingAgent(options: { fails?: boolean; beside?: boolean; cliWaitMs?: number } = {}) {
  const folder = temporaryFolder()
  const echo = echoAdapter({ delayMs: 0 })
  const adapters = {
    echo,
    antigravity: echo,
    claude: pretendCli(folder, 'claude', options),
    codex: pretendCli(folder, 'codex'),
  }
  const engine = await startEngine(join(folder, 'engine'), adapters, {
    secrets: memorySecrets(),
    cliWaitMs: options.cliWaitMs ?? 20,
  })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const claudeId = await addAccount(client, 'claude', 'Claude', temporaryFolder())
  const works = async () => {
    const { chat } = await newChat(client)
    const events = await collect(client, chat.id)
    const turn = { id: crypto.randomUUID(), chatId: chat.id, accountId: claudeId, model: 'echo' }
    await client.request('turn.start', { ...turn, text: 'ask Go on? | Yes | No' })
    const waiting = async () =>
      (await client.request('decision.list', { status: 'waiting' })).find(({ chatId }) => chatId === chat.id)
    await vi.waitFor(async () => expect(await waiting()).toBeDefined(), WAIT)
    const decision = await waiting()
    return async () => {
      await client.request('decision.answer', { id: decision?.id ?? '', answer: 'Yes' })
      await ended(events)
    }
  }
  const row = async (family: 'claude' | 'codex') =>
    (await client.request('agent.list', { programsOnly: true })).find((agent) => agent.family === family)
  return { folder, client, works, row, adapters }
}

test('an update waits only for the agents of its own CLI, says what it waits for, and then runs by itself', async () => {
  const { folder, client, works, row } = await withWorkingAgent()
  const finish = await works()
  // Codex has nothing to wait for, though an agent of Claude Code works: its update runs at once.
  expect(await client.request('agent.install', { what: 'codex', update: true })).toEqual({
    ok: true,
    output: 'Updated',
  })
  expect(await row('codex')).toMatchObject({ version: '2.0.0', update: { state: 'done' } })
  // That of Claude Code is not refused and has not failed: it waits for its one agent, and its row says so.
  const asked = await client.request('agent.install', { what: 'claude', update: true })
  expect(asked).toEqual({ ok: true, output: '', waiting: true })
  expect(await row('claude')).toMatchObject({ version: '1.0.0', update: { state: 'waiting', turns: 1, other: false } })
  expect((await row('claude'))?.maintenance).toBeUndefined()
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(existsSync(join(folder, 'claude-updated'))).toBe(false)
  // When its agent has finished its turn, it runs by itself.
  await finish()
  await vi.waitFor(
    async () => expect(await row('claude')).toMatchObject({ version: '2.0.0', update: { state: 'done' } }),
    WAIT,
  )
})

test('an update begins the moment the last turn of its CLI ends, not only when it looks again', async () => {
  // It would look again in a minute: only the end of the turn can begin it in time.
  const { client, works, row } = await withWorkingAgent({ cliWaitMs: 60_000 })
  const finish = await works()
  expect(await client.request('agent.install', { what: 'claude', update: true })).toMatchObject({ waiting: true })
  await finish()
  await vi.waitFor(
    async () => expect(await row('claude')).toMatchObject({ version: '2.0.0', update: { state: 'done' } }),
    { timeout: 5_000, interval: 25 },
  )
})

test('where an update leaves a running program as it is, it waits for the turns of when it was asked for, not for later ones', async () => {
  const { folder, client, works, row } = await withWorkingAgent({ beside: true })
  const finishFirst = await works()
  expect(await client.request('agent.install', { what: 'claude', update: true })).toMatchObject({ waiting: true })
  expect(await row('claude')).toMatchObject({ update: { state: 'waiting', turns: 1 } })
  // Another agent of Claude Code begins meanwhile, as they do all day: the update still waits for the one agent only.
  const finishLater = await works()
  expect(await row('claude')).toMatchObject({ version: '1.0.0', update: { state: 'waiting', turns: 1 } })
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(existsSync(join(folder, 'claude-updated'))).toBe(false)
  // The first has finished its turn: the update runs, though the later one still works, and that one goes on.
  await finishFirst()
  await vi.waitFor(
    async () => expect(await row('claude')).toMatchObject({ version: '2.0.0', update: { state: 'done' } }),
    WAIT,
  )
  await finishLater()
})

test('where that is not known, an update waits until no turn of its CLI works at all, also those that began later', async () => {
  const { folder, client, works, row } = await withWorkingAgent()
  const finishFirst = await works()
  expect(await client.request('agent.install', { what: 'claude', update: true })).toMatchObject({ waiting: true })
  const finishLater = await works()
  expect(await row('claude')).toMatchObject({ update: { state: 'waiting', turns: 2 } })
  await finishFirst()
  // Once the engine has seen the first end, which on a busy runner of CI takes a while, one turn still works, and the
  // update still waits for it.
  await vi.waitFor(async () => expect((await row('claude'))?.update).toMatchObject({ turns: 1 }), WAIT)
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(existsSync(join(folder, 'claude-updated'))).toBe(false)
  // The engine counts a turn until all its work after the end is done, which a busy computer needs a moment for.
  await vi.waitFor(
    async () => expect(await row('claude')).toMatchObject({ version: '1.0.0', update: { state: 'waiting', turns: 1 } }),
    WAIT,
  )
  // With one turn left, it still waits.
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(existsSync(join(folder, 'claude-updated'))).toBe(false)
  expect(await row('claude')).toMatchObject({ version: '1.0.0', update: { state: 'waiting', turns: 1 } })
  await finishLater()
  await vi.waitFor(
    async () => expect(await row('claude')).toMatchObject({ version: '2.0.0', update: { state: 'done' } }),
    WAIT,
  )
})

test('what runs another CLI holds no update up: a sign-in that is open, also for hours, only that of its own CLI', async () => {
  const { client, row, adapters } = await withWorkingAgent()
  const opened = Promise.withResolvers<void>()
  const closeIt = Promise.withResolvers<void>()
  // The sign-in of Codex stays open in the browser until the user is done with it.
  adapters.codex.login = async () => {
    opened.resolve()
    await closeIt.promise
  }
  const codexId = await addAccount(client, 'codex', 'Codex', temporaryFolder())
  const signingIn = client.request('account.login', { id: codexId })
  await opened.promise
  // Claude Code is updated at once, beside it.
  expect(await client.request('agent.install', { what: 'claude', update: true })).toEqual({
    ok: true,
    output: 'Updated',
  })
  expect(await row('claude')).toMatchObject({ version: '2.0.0', update: { state: 'done' } })
  // That of Codex waits for it, and says that no agent but something short holds it.
  expect(await client.request('agent.install', { what: 'codex', update: true })).toMatchObject({ waiting: true })
  expect(await row('codex')).toMatchObject({ version: '1.0.0', update: { state: 'waiting', turns: 0, other: true } })
  closeIt.resolve()
  await signingIn
  await vi.waitFor(
    async () => expect(await row('codex')).toMatchObject({ version: '2.0.0', update: { state: 'done' } }),
    WAIT,
  )
})

test('an update that waits can be taken back', async () => {
  const { folder, client, works, row } = await withWorkingAgent()
  const finish = await works()
  expect(await client.request('agent.install', { what: 'claude', update: true })).toMatchObject({ waiting: true })
  await client.request('agent.cancelUpdate', { what: 'claude' })
  expect((await row('claude'))?.update).toBeUndefined()
  await finish()
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(existsSync(join(folder, 'claude-updated'))).toBe(false)
})

test('the daily update of Vecdo itself waits for the agents of each CLI by itself', async () => {
  const folder = temporaryFolder()
  const echo = echoAdapter({ delayMs: 0 })
  const adapters = { echo, antigravity: echo, claude: pretendCli(folder, 'claude'), codex: pretendCli(folder, 'codex') }
  const engine = await startEngine(join(folder, 'engine'), adapters, {
    ...{ secrets: memorySecrets(), cliWaitMs: 20 },
    maintainClis: { idleCheckMs: 20 },
  })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { cliAutoUpdate: false })
  const claudeId = await addAccount(client, 'claude', 'Claude', temporaryFolder())
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const turn = { id: crypto.randomUUID(), chatId: chat.id, accountId: claudeId, model: 'echo' }
  await client.request('turn.start', { ...turn, text: 'ask Go on? | Yes | No' })
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), WAIT)
  const row = async (family: 'claude' | 'codex') =>
    (await client.request('agent.list', { programsOnly: true })).find((agent) => agent.family === family)

  await client.request('settings.set', { cliAutoUpdate: true })
  // Codex is updated though an agent of Claude Code works, which held every update up before.
  await vi.waitFor(async () => expect(await row('codex')).toMatchObject({ version: '2.0.0' }), WAIT)
  expect(await row('claude')).toMatchObject({ version: '1.0.0', update: { state: 'waiting', turns: 1 } })
  const [decision] = await waiting()
  await client.request('decision.answer', { id: decision?.id ?? '', answer: 'Yes' })
  await ended(events)
  await vi.waitFor(async () => expect(await row('claude')).toMatchObject({ version: '2.0.0' }), WAIT)
})

test('an installer that really fails says failed with its last line, also when the update had waited', async () => {
  const { client, works, row } = await withWorkingAgent({ fails: true })
  const failed = await client.request('agent.install', { what: 'claude', update: true })
  expect(failed).toMatchObject({ ok: false, output: expect.stringContaining('No space left on device') })
  expect(await row('claude')).toMatchObject({ update: { state: 'failed', said: 'No space left on device' } })

  const finish = await works()
  expect(await client.request('agent.install', { what: 'claude', update: true })).toMatchObject({ waiting: true })
  // While it waits, nothing has failed.
  expect(await row('claude')).toMatchObject({ update: { state: 'waiting', said: null } })
  await finish()
  await vi.waitFor(
    async () =>
      expect(await row('claude')).toMatchObject({ update: { state: 'failed', said: 'No space left on device' } }),
    WAIT,
  )
})

test('a turn that waits for the update of its CLI can be stopped, and holds the update up no longer than it', async () => {
  const folder = temporaryFolder()
  const updating = join(folder, 'updating')
  const finishUpdate = join(folder, 'finish-update')
  const echo = echoAdapter({ delayMs: 0 })
  const codex: Adapters['codex'] = {
    ...pretendCli(folder, 'codex'),
    updateCli: () => [
      process.execPath,
      '-e',
      `const fs = require('node:fs')
      const [updating, finish] = process.argv.slice(1)
      fs.writeFileSync(updating, '')
      const t = setInterval(() => { if (fs.existsSync(finish)) clearInterval(t) }, 10)`,
      updating,
      finishUpdate,
    ],
  }
  const adapters = { echo, claude: echo, antigravity: echo, codex }
  const engine = await startEngine(join(folder, 'engine'), adapters, { secrets: memorySecrets(), cliWaitMs: 20 })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const id = await addAccount(client, 'codex', 'Codex', temporaryFolder())
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const update = client.request('agent.install', { what: 'codex', update: true })
  try {
    await vi.waitFor(() => expect(existsSync(updating)).toBe(true), WAIT)
    const turn = { id: crypto.randomUUID(), chatId: chat.id, accountId: id, model: 'echo', text: 'Hello' }
    await client.request('turn.start', turn)
    const notices = () => events.filter(({ event }) => event.type === 'notice').length
    await vi.waitFor(() => expect(notices()).toBe(1), WAIT)
    // It waits, and is no agent of Codex that the update would have to wait for: the row says that it updates.
    const [row] = (await client.request('agent.list', { programsOnly: true })).filter((a) => a.family === 'codex')
    expect(row).toMatchObject({ maintenance: 'update' })
    const stopped = Date.now()
    await client.request('turn.stop', { id: turn.id })
    await ended(events)
    expect(Date.now() - stopped).toBeLessThan(3_000)
    expect(events.find(isEnd)?.event.type).toBe('turn.stopped')
    expect(textOf(events)).toBe('')
  } finally {
    writeFileSync(finishUpdate, '')
  }
  expect(await update).toMatchObject({ ok: true })
})
