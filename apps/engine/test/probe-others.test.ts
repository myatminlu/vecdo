import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync } from 'node:fs'
import { type AddressInfo, connect, createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { beforeAll, test } from 'vitest'
import { windowsGuard } from '../src/guard.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, never merged: the sign-ins of Codex and Claude Code, which Vecdo starts outside the guard, without an account.
const helper = windowsHelper() as string
const out = join(process.env.RUNNER_TEMP ?? '.', 'others.txt')
const say = (line: string) => appendFileSync(out, `${line}\n`)
/** Never the values of a query, a code or an id: this log is public. */
const clean = (text: string) =>
  text
    .replace(/\u001b\[[0-9;?]*[a-zA-Z]/g, '')
    .replace(/[?#][^\s"'<|]*/g, '?_')
    .replace(/\b[A-Z0-9]{4,}-[A-Z0-9]{4,}\b/g, '<code>')
    .replace(/\b(req|cs|org|user|acct)_[\w-]+/g, '<id>')
    .replace(/[\w-]{24,}/g, '<long>')
    .replace(/\s*\r?\n\s*/g, ' | ')
    .slice(-900)
const ps = (line: string) => {
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-Command', line], { encoding: 'utf8' }).trim()
  } catch (error) {
    return `failed: ${String((error as { stderr?: string }).stderr ?? error).slice(0, 200)}`
  }
}
function tcp(port: number, host = '127.0.0.1'): Promise<string> {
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
const portsOf = (child: ChildProcess) =>
  ps(
    `$all = Get-CimInstance Win32_Process; $ids = @(${child.pid}); for ($i = 0; $i -lt 7; $i++) { $ids += ($all | ? { $ids -contains $_.ParentProcessId } | % { $_.ProcessId }) }; ($ids | select -Unique | % { Get-NetTCPConnection -State Listen -OwningProcess $_ -ErrorAction SilentlyContinue } | % { $_.LocalAddress + ' ' + $_.LocalPort }) -join ','`,
  )
const end = (child: ChildProcess) =>
  execFileSync('cmd', ['/c', `taskkill /f /t /pid ${child.pid} & exit 0`], { stdio: 'ignore' })

let root = ''
beforeAll(() => {
  root = execFileSync('cmd', ['/c', 'npm root -g'], { encoding: 'utf8' }).trim()
})
const codex = (...args: string[]) => [process.execPath, join(root, '@openai', 'codex', 'bin', 'codex.js'), ...args]
const claude = () => ['cmd', '/c', join(root, '..', 'claude.cmd'), 'auth', 'login']

/** As `AgentProcess` starts it: every output and the input are pipes, and nothing is written into the input. */
function start([file = '', ...args]: string[], home: string, more: Record<string, string> = {}) {
  const env = { ...process.env, CODEX_HOME: home, CLAUDE_CONFIG_DIR: home, ...more }
  const child = spawn(file, args, { cwd: homedir(), env, stdio: 'pipe', windowsHide: true })
  const all = { said: '', ended: null as string | null }
  child.stdout.on('data', (chunk) => (all.said += chunk))
  child.stderr.on('data', (chunk) => (all.said += chunk))
  child.stdin.on('error', () => {})
  child.on('close', (code) => (all.ended = `ended with ${code}`))
  const until = async (done: () => boolean, ms: number) => {
    for (const late = Date.now() + ms; Date.now() < late && !done() && !all.ended; ) await sleep(100)
  }
  return { child, all, until }
}
const pageIn = (said: string) => /https:\/\/\S*(?:authorize)\S*/.exec(said)?.[0] ?? ''
const backOf = (page: string) => {
  try {
    const { origin, pathname } = new URL(new URL(page).searchParams.get('redirect_uri') ?? '')
    return origin + pathname
  } catch {
    return 'none'
  }
}

test.concurrent('claude: a code in the input that Vecdo has', { timeout: 150_000 }, async () => {
  for (const how of ['nothing for 45 seconds', 'a made-up code', 'a made-up code with the state of the page']) {
    const { child, all, until } = start(claude(), temporaryFolder())
    await until(() => /authorize\S*\s/.test(all.said), 40_000)
    await sleep(1500)
    const page = pageIn(all.said)
    const before = all.said.length
    if (how.startsWith('nothing')) await sleep(45_000)
    else {
      const state = new URL(page).searchParams.get('state')
      child.stdin.write(`made-up-code${how.endsWith('page') ? `#${state}` : ''}\n`)
      await until(() => false, 15_000)
    }
    say(
      `[claude, ${how}] the page that it prints comes back to ${backOf(page)}; then says: ${clean(all.said.slice(before)) || 'nothing'}; ${all.ended ?? 'still runs'}`,
    )
    end(child)
  }
})

test.concurrent('codex: nobody comes back, and with a device code', { timeout: 150_000 }, async () => {
  const waiting = start(codex('login'), temporaryFolder())
  await waiting.until(() => /authorize\S*\s/.test(waiting.all.said), 40_000)
  const before = waiting.all.said.length
  say(`[codex login] comes back to ${backOf(pageIn(waiting.all.said))}`)
  await sleep(45_000)
  say(
    `[codex login, nothing for 45 seconds] says: ${clean(waiting.all.said.slice(before)) || 'nothing'}; ${waiting.all.ended ?? 'still runs'}`,
  )
  end(waiting.child)
  const device = start(codex('login', '--device-auth'), temporaryFolder())
  await device.until(() => false, 15_000)
  say(
    `[codex login --device-auth] says: ${clean(device.all.said)}; listens: ${portsOf(device.child) || 'nothing'}; ${device.all.ended ?? 'still runs'}`,
  )
  end(device.child)
})

test('the same programs where nobody outside gets in', { timeout: 200_000 }, async () => {
  const folder = temporaryFolder()
  const guard = windowsGuard(helper, join(folder, 'policies'))
  for (const [name, command] of [
    ['codex', codex('login', '-c', 'cli_auth_credentials_store="file"')],
    ['claude', claude()],
  ] as [string, string[]][]) {
    const home = temporaryFolder()
    const { child, all, until } = start(guard(command, [home]), home, { PROBE_NET: 'no loopback' })
    await until(() => /authorize\S*\s/.test(all.said), 40_000)
    await sleep(2000)
    const before = all.said.length
    const listens = portsOf(child)
    const port = Number(/ (\d+)/.exec(listens)?.[1] ?? 0)
    say(`[closed, ${name}] listens: ${listens || 'nothing'}; from outside: ${port ? await tcp(port) : '-'}`)
    await sleep(15_000)
    say(
      `  then says: ${clean(all.said.slice(before)) || 'nothing'}; ${all.ended ?? 'still runs'}${port ? '' : `; before: ${clean(all.said)}`}`,
    )
    end(child)
  }
})

test('whether a rule of the firewall of Windows closes the port of a program without a guard', {
  timeout: 200_000,
}, async () => {
  const server = createServer((socket) => socket.end()).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const node = process.execPath
  say(`[firewall] no rule: ${await tcp(port)}`)
  for (const [name, rule] of [
    ['in, blocks the program', `-Direction Inbound -Program '${node}'`],
    ['in, blocks the port', `-Direction Inbound -Protocol TCP -LocalPort ${port}`],
    ['out, blocks the program', `-Direction Outbound -Program '${node}'`],
    ['out, blocks the port', `-Direction Outbound -Protocol TCP -RemotePort ${port}`],
  ]) {
    const made = ps(
      `Set-NetFirewallProfile -All -Enabled True; (New-NetFirewallRule -DisplayName vecdo-probe -Action Block -Profile Any ${rule}).Enabled`,
    )
    await sleep(1000)
    say(`[firewall] ${name} (${made}): ${await tcp(port)}`)
    ps('Remove-NetFirewallRule -DisplayName vecdo-probe')
  }
  server.close()
})
