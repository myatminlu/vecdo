import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'vitest'
import { windowsGuard } from '../src/guard.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, never merged: who reaches a server of a program in the guard of Windows, and what agy says.
const helper = windowsHelper() as string
const agy = join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const out = join(process.env.RUNNER_TEMP ?? '.', 'callback.txt')
const say = (line: string) => appendFileSync(out, `${line}\n`)
const ps = (line: string) => {
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-Command', line], { encoding: 'utf8' }).trim()
  } catch (error) {
    return `failed: ${String(error).slice(0, 300)}`
  }
}
/** Without the values of a query, which are never written down. */
const clean = (text: string) =>
  text
    .replace(/([?&])([\w.-]+)=[^&\s"'<]*/g, '$1$2=_')
    .replace(/\s*\r?\n\s*/g, ' | ')
    .slice(-700)

function tcp(host: string, port: number): Promise<string> {
  const began = Date.now()
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const end = (what: string) => {
      socket.destroy()
      resolve(`${what} ${Date.now() - began}ms`)
    }
    socket.setTimeout(6000, () => end('NO ANSWER in 6s'))
    socket.on('connect', () => end('connected'))
    socket.on('error', (error: NodeJS.ErrnoException) => end(error.code ?? 'error'))
  })
}
async function http(url: string): Promise<string> {
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(6000), redirect: 'manual' })
    return `HTTP ${answer.status} ${clean(await answer.text()).slice(0, 80)}`
  } catch (error) {
    const { cause, name } = error as Error & { cause?: { code?: string } }
    return cause?.code ?? name
  }
}
async function inEdge(url: string): Promise<string> {
  const args = ['--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${temporaryFolder()}`]
  const child = spawn(edge, [...args, '--virtual-time-budget=30000', '--dump-dom', url])
  let said = ''
  child.stdout.on('data', (chunk) => (said += chunk))
  const ended = new Promise((resolve) => child.on('close', resolve))
  await Promise.race([ended, sleep(40_000)])
  child.kill()
  return /ERR_[A-Z_]+/.exec(said)?.[0] ?? clean(said.replace(/<[^>]*>/g, ' ')).slice(0, 100)
}

const SERVER = `
const http = require('http'), net = require('net')
const at = (host) => new Promise((r) => { const s = http.createServer((q, a) => a.end('hello')); s.on('error', (e) => r(e.code)); s.listen(0, host, () => r(s.address().port)) })
const to = (host, port) => new Promise((r) => { const s = net.connect({ host, port }); s.setTimeout(5000, () => { s.destroy(); r('NO ANSWER in 5s') }); s.on('connect', () => { s.destroy(); r('connected') }); s.on('error', (e) => r(e.code)) })
;(async () => {
  const four = await at('127.0.0.1'), six = await at('::1'), all = await at('0.0.0.0')
  console.log('ports ' + JSON.stringify({ four, six, all }))
  console.log('self ' + JSON.stringify({ four: await to('127.0.0.1', four), six: await to('::1', six), out: await to('127.0.0.1', +process.argv[1]) }))
})()
`
/** Reads what a program says until \`wanted\` is in it. */
async function until(child: ChildProcess, wanted: RegExp, ms: number): Promise<string> {
  let said = ''
  child.stdout?.on('data', (chunk) => (said += chunk))
  child.stderr?.on('data', (chunk) => (said += chunk))
  for (const end = Date.now() + ms; Date.now() < end && !wanted.test(said); ) await sleep(100)
  return said
}

const FIREWALLS: [string, string][] = [
  ['as found', ''],
  [
    'on, inbound blocked',
    'Set-NetFirewallProfile -All -Enabled True -DefaultInboundAction Block -AllowInboundRules True',
  ],
  [
    'on, no inbound at all',
    'Set-NetFirewallProfile -All -Enabled True -DefaultInboundAction Block -AllowInboundRules False',
  ],
  ['off', 'Set-NetFirewallProfile -All -Enabled False'],
]

test('who reaches a server in the guard', { timeout: 900_000 }, async () => {
  say(
    ps(
      "cmd /c ver; Get-NetFirewallProfile | % { $_.Name + ' ' + $_.Enabled + ' in=' + $_.DefaultInboundAction }; (Get-Service mpssvc,BFE | % { $_.Name + ' ' + $_.Status }) -join ', '",
    ),
  )
  const folder = temporaryFolder()
  const guard = windowsGuard(helper, join(folder, 'policies'))
  const outside = spawn(process.execPath, ['-e', SERVER, '1'])
  const mine = JSON.parse(/ports (\{.*\})/.exec(await until(outside, /self /, 15_000))?.[1] ?? '{}')
  const start = (net: string, extra: string[] = []) => {
    const [file = '', ...args] =
      net === 'no guard'
        ? [process.execPath, '-e', SERVER, String(mine.four)]
        : guard([process.execPath, '-e', SERVER, String(mine.four), ...extra], [])
    return spawn(file, args, { env: { ...process.env, VECDO_PROBE_NET: net } })
  }
  for (const [name, set] of FIREWALLS) {
    if (set) say(`set: ${ps(set) || 'ok'}`)
    for (const net of ['no guard', 'as now', 'no loopback']) {
      const child = start(net)
      const said = await until(child, /self .*\n/, 25_000)
      const ports = JSON.parse(/ports (\{.*\})/.exec(said)?.[1] ?? '{}')
      say(`\n[firewall ${name}] [${net}] inside: ${/self (.*)/.exec(said)?.[1] ?? clean(said)}`)
      const [four, six, all, own] = await Promise.all([
        tcp('127.0.0.1', ports.four),
        tcp('::1', ports.six),
        tcp('127.0.0.1', ports.all),
        http(`http://localhost:${ports.four}/x`),
      ])
      say(`  from outside: 127.0.0.1 ${four}; ::1 ${six}; 0.0.0.0 ${all}; fetch localhost ${own}`)
      if (name === 'as found' || net === 'as now') say(`  Edge: ${await inEdge(`http://localhost:${ports.four}/x`)}`)
      child.kill()
      execFileSync('taskkill', ['/f', '/t', '/pid', String(child.pid)], { stdio: 'ignore' })
      await sleep(500)
      say(`  after its end: ${await tcp('127.0.0.1', ports.four)}`)
    }
  }
  say(`Edge at a port of nobody: ${await inEdge(`http://localhost:${mine.four + 7}/x`)}`)
  ps(FIREWALLS[1]?.[1] ?? '')
  outside.kill()
})

function agyIn(net: string, words: string[]) {
  const folder = temporaryFolder()
  const home = join(folder, 'account')
  const appData = join(home, 'data')
  mkdirSync(appData, { recursive: true })
  const command = [agy, `--gemini_dir=${home}`, '--app_data_dir=data', 'login', ...words]
  const [file = '', ...args] =
    net === 'no guard' ? command : windowsGuard(helper, join(folder, 'policies'))(command, [appData])
  return spawn(file, args, {
    cwd: home,
    env: { ...process.env, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', VECDO_PROBE_NET: net },
  })
}
const pageIn = (said: string) => /https:\/\/\S+/.exec(said)?.[0] ?? ''

test('agy', { timeout: 900_000 }, async () => {
  for (const net of ['no guard', 'as now', 'no loopback']) {
    const child = agyIn(net, [])
    const said = await until(child, /https:\/\/\S+\s/, 60_000)
    const page = pageIn(said)
    say(`\n[agy login] [${net}] says: ${clean(said)}`)
    if (!page) continue
    const back = new URL(new URL(page).searchParams.get('redirect_uri') ?? '')
    const port = Number(back.port)
    say(
      `  back to ${back.origin}${back.pathname}; listens: ${ps(`(Get-NetTCPConnection -State Listen -LocalPort ${port} | % { $_.LocalAddress }) -join ' '`)}`,
    )
    const query = '?state=made-up&code=made-up'
    for (const host of ['127.0.0.1', '[::1]', 'localhost'])
      say(`  ${host}: ${await http(`http://${host}:${port}${back.pathname}${query}`)}`)
    say(`  Edge: ${await inEdge(`${back.href}${query}`)}`)
    // Whether it takes the address of the browser from its input as well.
    const later = until(child, /never/, 6000)
    child.stdin.write(`${back.href}${query}\n`)
    say(`  after the address with a wrong state on its input: ${clean(await later)}; ended with ${child.exitCode}`)
    execFileSync('cmd', ['/c', `taskkill /f /t /pid ${child.pid} & exit 0`], { stdio: 'ignore' })
  }
  for (const [name, words] of [
    ['a wrong code', () => 'made-up-code'],
    ['an address with a wrong state', (back: URL) => `${back.href}?state=made-up&code=made-up`],
    [
      'the state of the page and a refusal',
      (back: URL, state: string) => `${back.href}?state=${state}&error=access_denied`,
    ],
    ['nothing', () => null],
  ] as [string, (back: URL, state: string) => string | null][]) {
    const child = agyIn('no loopback', ['--no-browser'])
    const said = await until(child, /https:\/\/\S+\s/, 60_000)
    await sleep(1500)
    const page = pageIn(said)
    const url = page ? new URL(page) : null
    const back = new URL(url?.searchParams.get('redirect_uri') ?? 'http://none')
    say(`\n[agy login --no-browser] ${name}; says: ${clean(said)}`)
    say(
      `  names of its page: ${url ? [...url.searchParams.keys()].join(' ') : 'none'}; back to ${back.href}; listens: ${ps("(Get-Process agy -ErrorAction SilentlyContinue | % { Get-NetTCPConnection -State Listen -OwningProcess $_.Id -ErrorAction SilentlyContinue } | % { $_.LocalAddress + ':' + $_.LocalPort }) -join ' '")}`,
    )
    const later = until(child, /never/, 8000)
    const line = words(back, url?.searchParams.get('state') ?? '')
    if (line === null) child.stdin.end()
    else child.stdin.write(`${line}\n`)
    say(`  then: ${clean(await later)}; ended with ${child.exitCode}`)
    execFileSync('cmd', ['/c', `taskkill /f /t /pid ${child.pid} & exit 0`], { stdio: 'ignore' })
  }
})

test('the sign-ins of Codex and Claude Code, which run outside the guard', { timeout: 300_000 }, async () => {
  const root = execFileSync('cmd', ['/c', 'npm root -g'], { encoding: 'utf8' }).trim()
  for (const [name, command] of [
    ['codex', ['node', join(root, '@openai', 'codex', 'bin', 'codex.js'), 'login']],
    ['claude', ['cmd', '/c', join(root, '..', 'claude.cmd'), 'auth', 'login']],
  ] as [string, string[]][]) {
    const home = temporaryFolder()
    const [file = '', ...args] = command
    const child = spawn(file, args, { env: { ...process.env, CODEX_HOME: home, CLAUDE_CONFIG_DIR: home } })
    const said = await until(child, /https:\/\/\S+\s/, 40_000)
    await sleep(2000)
    say(`\n[${name}] says: ${clean(said).slice(0, 400)}`)
    const listening = ps(
      `$all = Get-CimInstance Win32_Process; $ids = @(${child.pid}); for ($i = 0; $i -lt 6; $i++) { $ids += ($all | ? { $ids -contains $_.ParentProcessId } | % { $_.ProcessId }) }; ($ids | select -Unique | % { Get-NetTCPConnection -State Listen -OwningProcess $_ -ErrorAction SilentlyContinue } | % { $_.LocalAddress + ' ' + $_.LocalPort }) -join ','`,
    )
    say(`  listens: ${listening}`)
    for (const at of new Set(
      listening
        .split(',')
        .map((each) => each.split(' ')[1])
        .filter(Boolean),
    ))
      for (const host of ['127.0.0.1', '[::1]', 'localhost'])
        for (const path of ['/auth/callback', '/callback'])
          say(`  ${host}:${at}${path}: ${await http(`http://${host}:${at}${path}?state=made-up&code=made-up`)}`)
    execFileSync('cmd', ['/c', `taskkill /f /t /pid ${child.pid} & exit 0`], { stdio: 'ignore' })
  }
})
