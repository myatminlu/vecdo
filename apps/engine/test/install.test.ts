import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { findGit, type Installing, install } from '../src/install.ts'
import type { Adapters } from '../src/runner.ts'
import { temporaryFolder } from './helpers.ts'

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
  const shell = (file: string) => {
    const text = readFileSync(file, 'utf8')
    ran.push({ file, text })
    return [process.execPath, '-e', text]
  }
  const options: Installing = { adapters, dataDir, shell, get, ...more }
  return { options, asked, ran, scripts: join(dataDir, 'installers') }
}

/** What the user is told to run themselves. */
const yourself = (name: string, address: string) =>
  `You can install ${name} yourself: run  irm ${address} | iex  in PowerShell.`
const ANTIVIRUS = 'The antivirus of this computer may have stopped it.'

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
      { shell: (file) => [process.execPath, '-e', `console.error(${JSON.stringify(refusal(file))}); process.exit(1)`] },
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
  const cases: [Page, RegExp][] = [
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
    [silent, /took longer than 0\.3 seconds/],
    [
      (response) => {
        response.writeHead(200)
        response.write("console.log('half")
      },
      /took longer than 0\.3 seconds/,
    ],
    [script(''), /was empty/],
    [script('\n  <!DOCTYPE html><title>Sign in to the network</title>'), /web page, not a script/],
  ]
  for (const [page, why] of cases) {
    const { options, ran, scripts } = await installing({ [SCRIPTS.claude.address]: page }, { fetchMs: 300 })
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
    const { shell: _, ...windows } = options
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

test.skipIf(process.platform === 'win32')(
  'git is installed by Vecdo only on Windows, which has none of its own',
  async () => {
    const { options } = await installing({})
    await expect(install({ what: 'git' }, options)).rejects.toThrow(/cannot install git/)
  },
)

test('git is found where it is', () => {
  expect(findGit().path).toMatch(/git(\.exe)?$/i)
})
