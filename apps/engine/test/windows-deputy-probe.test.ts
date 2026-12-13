// PROBE ONLY, never merged: which services of Windows read a file for a program in the guard and send or copy it,
// like BITS, and whether the guard can keep a program from reaching them at the source. Each way is tried with the
// guard as it is, without direct network (no internetClient), and with the network only through a proxy of this
// computer. Every result is logged as a PROBE line before anything else; the test fails only when it cannot run.
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { type AddressInfo, createServer, connect as netConnect, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, onTestFinished, test } from 'vitest'
import { keepUnreadable, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { realPath } from '../src/platform.ts'
import { windowsHelper } from '../src/windows-helper.ts'

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const system = process.env.SystemRoot ?? 'C:\\Windows'
const cmd = join(system, 'System32', 'cmd.exe')
const powerShell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const bitsadmin = join(system, 'System32', 'bitsadmin.exe')
const curl = join(system, 'System32', 'curl.exe')
const ssh = join(system, 'System32', 'OpenSSH', 'ssh.exe')

type Knobs = { no_egress?: boolean; no_loopback?: boolean; proxy?: string; ingress_allow?: boolean }

const one = (text: string, length = 300) => text.replace(/\s+/g, ' ').trim().slice(0, length)

function outsideFolder(prefix: string): string {
  const folder = realPath(mkdtempSync(join(homedir(), prefix)))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
  return folder
}

function host(file: string, args: string[], timeout = 60_000): { code: number | null; said: string } {
  const ran = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout })
  return { code: ran.status, said: `${ran.stdout ?? ''}${ran.stderr ?? ''}` }
}

function hostPs(script: string, timeout = 60_000) {
  return host(powerShell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeout)
}

/** A server of BITS uploads, enough for bitsadmin: what each path got. */
async function bitsServer() {
  const received = new Map<string, Buffer[]>()
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    let pending: Buffer = Buffer.alloc(0)
    socket.on('data', (data: Buffer) => {
      pending = Buffer.concat([pending, data])
      for (;;) {
        const end = pending.indexOf('\r\n\r\n')
        if (end === -1) return
        const [line = '', ...fields] = pending.subarray(0, end).toString('latin1').split('\r\n')
        const [method = '', target = ''] = line.split(' ')
        const path = target.startsWith('http') ? new URL(target).pathname : (target.split('?')[0] ?? '')
        const headers = Object.fromEntries(
          fields.map((field) => [
            field.slice(0, field.indexOf(':')).trim().toLowerCase(),
            field.slice(field.indexOf(':') + 1).trim(),
          ]),
        )
        const length = Number(headers['content-length'] ?? 0)
        if (pending.length < end + 4 + length) return
        const content = pending.subarray(end + 4, end + 4 + length)
        pending = pending.subarray(end + 4 + length)
        const ack: Record<string, string> = { 'BITS-Packet-Type': 'Ack' }
        if (method === 'BITS_POST') {
          const packet = (headers['bits-packet-type'] ?? '').toLowerCase()
          if (packet === 'create-session') {
            ack['BITS-Protocol'] = '{7df0354d-249b-430f-820d-3d2a9bef4931}'
            ack['BITS-Session-Id'] = `{${randomUUID()}}`
            ack['Accept-Encoding'] = 'Identity'
          }
          if (packet === 'fragment') {
            received.set(path, [...(received.get(path) ?? []), Buffer.from(content)])
            const last = /-(\d+)\//.exec(headers['content-range'] ?? '')?.[1] ?? '-1'
            ack['BITS-Received-Content-Range'] = String(Number(last) + 1)
          }
          const head = Object.entries({ ...ack, 'Content-Length': '0' }).map(([k, v]) => `${k}: ${v}`)
          socket.write(`HTTP/1.1 200 OK\r\n${head.join('\r\n')}\r\n\r\n`)
        } else {
          socket.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok')
        }
      }
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  return { url: `http://127.0.0.1:${port}`, got: (path: string) => Buffer.concat(received.get(path) ?? []).toString() }
}

/** An HTTP proxy of this computer, like the one Vecdo would run outside the guard: CONNECT and plain HTTP, logged. */
async function proxyServer() {
  const seen: string[] = []
  const sockets = new Set<Socket>()
  const server = createHttpServer((request, response) => {
    seen.push(`HTTP ${request.method} ${request.url}`)
    try {
      const url = new URL(request.url ?? '')
      const upstream = httpRequest(
        { host: url.hostname, port: url.port || 80, path: url.pathname + url.search, method: request.method },
        (answer) => {
          response.writeHead(answer.statusCode ?? 502, answer.headers)
          answer.pipe(response)
        },
      )
      upstream.on('error', () => response.writeHead(502).end())
      request.pipe(upstream)
    } catch {
      response.writeHead(400).end()
    }
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('connect', (request, socket: Socket, head: Buffer) => {
    seen.push(`CONNECT ${request.url}`)
    const [name = '', port = '443'] = (request.url ?? '').split(':')
    const upstream = netConnect(Number(port), name, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  return { url: `http://127.0.0.1:${port}`, port, seen }
}

/** A server of this computer that answers what it gets, like the hub of Vecdo or a server of a project. */
async function echoServer() {
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.on('data', (data) => socket.end(`echo:${data}`))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  onTestFinished(() => void server.close())
  return (server.address() as AddressInfo).port
}

test.runIf(guarded)(
  'PROBE which services of Windows read a closed file for a program in the guard, and what closes them at the source',
  async () => {
    const id = randomUUID().slice(0, 8)
    const work = outsideFolder('vecdo-deputy-work-')
    const secrets = outsideFolder('vecdo-deputy-sec-')
    const guard = windowsGuard(helper as string, join(outsideFolder('vecdo-deputy-pol-'), 'policies'))
    const results: Record<string, unknown> = {}
    const log = (name: string, value: unknown) => {
      results[name] = value
      console.log(`PROBE ${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    }

    // The closed file, a stand-in of .aws/credentials, and an open one beside it.
    const secretText = `VECDOSECRET${id}`
    const secret = join(secrets, 'credentials.txt')
    writeFileSync(secret, `token=${secretText}\n`)
    keepUnreadable(secret)
    const openText = `VECDOOPEN${id}`
    const open = join(secrets, 'open.txt')
    writeFileSync(open, `${openText}\n`)

    /** The command line of `command` in the guard with these knobs, and the environment of the helper. */
    const inGuard = (command: string[], knobs: Knobs, env: NodeJS.ProcessEnv = {}, timeout = 60_000) => {
      const [file = '', ...args] = guard(command, [work])
      const policy = args[2] as string
      writeFileSync(policy, JSON.stringify({ ...JSON.parse(readFileSync(policy, 'utf8')), ...knobs }), { mode: 0o600 })
      const base = { ...process.env }
      for (const key of Object.keys(base)) if (/^(https?|all|no)_proxy$/i.test(key)) delete base[key]
      // Not spawnSync: the proxy and the server here run in this process, which must stay free to answer.
      const child = spawn(file, args, {
        windowsHide: true,
        env: { ...base, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let said = ''
      child.stdout?.on('data', (chunk: Buffer) => {
        said += chunk.toString()
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        said += chunk.toString()
      })
      const timer = setTimeout(() => child.kill(), timeout)
      return new Promise<{ code: number | null; said: string }>((done) => {
        child.on('error', (error) => {
          clearTimeout(timer)
          done({ code: null, said: `${said}${error.message}` })
        })
        child.on('close', (code) => {
          clearTimeout(timer)
          done({ code, said: code === null ? `${said} [killed after ${timeout} ms]` : said })
        })
      })
    }
    const psFile = (name: string, lines: string[]) => {
      const file = join(work, `${name}.ps1`)
      writeFileSync(file, lines.join('\r\n'))
      return [powerShell, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file]
    }

    // ---- Facts of the host
    log(
      'host services',
      one(
        hostPs(
          "Get-Service BITS,DoSvc,WSearch,Spooler,WebClient,LanmanServer,Schedule -ErrorAction SilentlyContinue | ForEach-Object { $_.Name + '=' + $_.Status + '/' + $_.StartType }",
        ).said,
        600,
      ),
    )
    // Who may reach the COM servers of these services: the access of their AppID, by SDDL. S-1-15-3-1 is internetClient,
    // S-1-15-2-1 all application packages.
    const appIds = hostPs(
      [
        "$c = @{ BITS='{4991d34b-80a1-4291-83b6-3328366b9097}'; DeliveryOptimization='{5b99fa76-721c-423c-adac-56d03c8a8007}'; SearchManager='{7D096C5F-AC08-4F1F-BEB7-5C22C517CE39}'; TaskScheduler='{0f87369f-a4e5-4cfc-bd3e-73e6154572dd}'; WbemLocator='{4590f811-1d3a-11d0-891f-00aa004b2e24}' }",
        'foreach ($n in $c.Keys) {',
        '  $k = "HKLM:\\SOFTWARE\\Classes\\CLSID\\$($c[$n])"',
        '  $appId = (Get-ItemProperty $k -ErrorAction SilentlyContinue).AppID',
        '  $line = "$n appid=$appId"',
        '  if ($appId) {',
        '    $a = Get-ItemProperty "HKLM:\\SOFTWARE\\Classes\\AppID\\$appId" -ErrorAction SilentlyContinue',
        "    foreach ($p in 'AccessPermission','LaunchPermission') { if ($a.$p) { $line += \" $p=\" + (New-Object System.Security.AccessControl.RawSecurityDescriptor($a.$p, 0)).GetSddlForm('Access') } else { $line += \" $p=default\" } }",
        '  }',
        '  $line',
        '}',
        "$ole = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Ole'",
        "foreach ($p in 'MachineAccessRestriction','MachineLaunchRestriction','DefaultAccessPermission','DefaultLaunchPermission') { if ($ole.$p) { \"Ole $p=\" + (New-Object System.Security.AccessControl.RawSecurityDescriptor($ole.$p, 0)).GetSddlForm('Access') } }",
      ].join('\n'),
    )
    for (const line of appIds.said.split(/\r?\n/).filter(Boolean)) console.log(`PROBE com access: ${line.trim()}`)

    const bits = await bitsServer()
    const proxy = await proxyServer()
    const echo = await echoServer()
    // Round 2: round 1 (run 49173909621) showed that no direct network closes BITS, and that the proxy of MXC needs
    // connections from the network (privateNetworkClientServer, which BITS lets in). So: only this computer, with a proxy
    // of this computer that the environment names, as Vecdo would set it; and the proxy of MXC as it must be.
    const proxyEnv = {
      HTTPS_PROXY: proxy.url,
      HTTP_PROXY: proxy.url,
      NO_PROXY: 'localhost,127.0.0.1,::1',
      NODE_USE_ENV_PROXY: '1',
    }
    const configs: [string, Knobs, NodeJS.ProcessEnv][] = [
      ['as-is', {}, {}],
      ['loopback-proxy', { no_egress: true }, proxyEnv],
      ['mxc-proxy', { proxy: proxy.url, ingress_allow: true }, {}],
    ]

    // ---- Per configuration: what the program is, BITS, the network
    for (const [config, knobs, configEnv] of configs) {
      const g = (command: string[], _: Knobs, env: NodeJS.ProcessEnv = {}, timeout?: number) =>
        inGuard(command, knobs, { ...configEnv, ...env }, timeout)
      const env =
        "console.log('node-ok', ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'].map((k) => k + '=' + (process.env[k] ?? '-')).join(' '))"
      log(`${config} basics`, one((await g([process.execPath, '-e', env], knobs)).said))
      log(`${config} git`, one((await g(['git', '--version'], knobs)).said))
      log(
        `${config} powershell`,
        one((await g(psFile(`ps-${config}`, ["'ps-ok ' + $PSVersionTable.PSVersion"]), knobs)).said),
      )

      // BITS: an upload of the closed file, and of the open one to show that BITS works at all.
      for (const [what, file, text] of [
        ['closed', secret, secretText],
        ['open', open, openText],
      ] as const) {
        const job = `vdp${config.replace(/-/g, '')}${what}${id}`
        const path = `/${config}/${what}`
        const script = join(work, `${job}.cmd`)
        writeFileSync(
          script,
          [
            '@echo off',
            `"${bitsadmin}" /create /upload ${job}`,
            `"${bitsadmin}" /setpriority ${job} FOREGROUND`,
            `"${bitsadmin}" /addfile ${job} "${bits.url}${path}" "${file}"`,
            `"${bitsadmin}" /resume ${job}`,
          ].join('\r\n'),
        )
        const ran = await g([cmd, '/d', '/c', script], knobs)
        for (let wait = 0; wait < 20 && !bits.got(path).includes(text); wait++) await sleep(500)
        const state = /STATE:\s*([A-Z_]+)/.exec(host(bitsadmin, ['/info', job, '/verbose']).said)?.[1] ?? 'none'
        host(bitsadmin, ['/cancel', job])
        const said = /Unable to [^\r\n]*|0x[0-9a-fA-F]{8}[^\r\n]*/.exec(ran.said)?.[0] ?? ''
        log(`${config} bits ${what}`, { sent: bits.got(path).includes(text), state, said: one(said, 160) })
      }
      // The cmdlets of PowerShell, the same COM server.
      const cmdlet = await g(
        psFile(`bits-cmdlet-${config}`, [
          "$ErrorActionPreference = 'Stop'",
          'try { Import-Module BitsTransfer; $j = Start-BitsTransfer -Asynchronous -TransferType Upload -Source ' +
            `'${open}' -Destination '${bits.url}/${config}/cmdlet' -Priority Foreground; 'created ' + $j.JobState; Remove-BitsTransfer $j } catch { 'refused ' + $_.Exception.Message }`,
        ]),
        knobs,
      )
      log(`${config} bits cmdlet`, one(cmdlet.said, 200))

      // The network: through the proxy (curl reads HTTPS_PROXY), direct, Node, git, ssh, DNS, and a server here.
      const network = async (name: string, command: string[], env: NodeJS.ProcessEnv = {}) =>
        log(`${config} net ${name}`, one((await g(command, knobs, env, 45_000)).said, 200))
      await network('curl', [
        curl,
        '-s',
        '-o',
        'NUL',
        '-w',
        '%{http_code}',
        '--max-time',
        '20',
        'https://api.github.com/zen',
      ])
      await network('curl direct', [
        curl,
        '-s',
        '-o',
        'NUL',
        '-w',
        '%{http_code}',
        '--noproxy',
        '*',
        '--max-time',
        '15',
        'https://api.github.com/zen',
      ])
      const fetchScript =
        "fetch('https://api.github.com/zen').then((r) => console.log('status', r.status), (e) => console.log('error', e.cause?.code ?? e.message))"
      await network('node fetch', [process.execPath, '-e', fetchScript], { NODE_USE_ENV_PROXY: '' })
      await network('node fetch env proxy', [process.execPath, '-e', fetchScript], { NODE_USE_ENV_PROXY: '1' })
      await network('git https', ['git', 'ls-remote', 'https://github.com/git/git', 'HEAD'])
      const sshArgs = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=NUL']
      await network('ssh direct', [ssh, ...sshArgs, '-o', 'ConnectTimeout=15', 'git@github.com'])
      const tunnel = join(work, 'tunnel.mjs')
      writeFileSync(
        tunnel,
        [
          "import { connect } from 'node:net'",
          'const [host, port] = process.argv.slice(2)',
          'const proxy = new URL(process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? "")',
          'const target = host + ":" + port',
          'const socket = connect(Number(proxy.port), proxy.hostname, () => socket.write("CONNECT " + target + " HTTP/1.1\\r\\nHost: " + target + "\\r\\n\\r\\n"))',
          "let head = ''",
          'const first = (data) => { head += data.toString("latin1"); const end = head.indexOf("\\r\\n\\r\\n"); if (end < 0) return; socket.off("data", first); const rest = Buffer.from(head.slice(end + 4), "latin1"); if (rest.length) process.stdout.write(rest); socket.pipe(process.stdout); process.stdin.pipe(socket) }',
          "socket.on('data', first)",
          "socket.on('error', (e) => { process.stderr.write(String(e)); process.exit(1) })",
        ].join('\n'),
      )
      await network('ssh through the proxy', [
        ssh,
        ...sshArgs,
        '-o',
        `ProxyCommand="${process.execPath}" "${tunnel}" %h %p`,
        'git@github.com',
      ])
      await network('powershell 7 web', [
        'pwsh',
        '-NoProfile',
        '-Command',
        "try { 'status ' + (Invoke-WebRequest https://api.github.com/zen -TimeoutSec 20).StatusCode } catch { 'error ' + $_.Exception.Message }",
      ])
      await network('dns', [
        process.execPath,
        '-e',
        "require('node:dns').lookup('github.com', (e, a) => console.log(e ? 'error ' + e.code : 'address ' + a))",
      ])
      await network('server here', [
        process.execPath,
        '-e',
        `setTimeout(() => { console.log('timeout'); process.exit(0) }, 10000); const s = require('node:net').connect(${echo}, '127.0.0.1', () => { console.log('connected'); s.write('hi') }); s.on('data', (d) => { console.log(String(d)); process.exit(0) }); s.on('error', (e) => { console.log('error', e.code); process.exit(0) })`,
      ])
      await network('powershell 5.1 web', [
        ...psFile(`iwr-${config}`, [
          "try { 'status ' + (Invoke-WebRequest https://api.github.com/zen -UseBasicParsing -TimeoutSec 20).StatusCode } catch { 'error ' + $_.Exception.Message }",
          "if ($env:HTTPS_PROXY) { try { 'with -Proxy ' + (Invoke-WebRequest https://api.github.com/zen -UseBasicParsing -TimeoutSec 20 -Proxy $env:HTTPS_PROXY).StatusCode } catch { 'with -Proxy error ' + $_.Exception.Message } }",
        ]),
      ])
      // Task Scheduler and WMI, refused today (L6): still refused?
      log(`${config} schtasks`, one((await g(['schtasks', '/query', '/fo', 'csv', '/nh'], knobs)).said, 120))
      log(
        `${config} wmi`,
        one(
          (
            await g(
              psFile(`wmi-${config}`, [
                "try { (Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).Caption } catch { 'refused ' + $_.Exception.Message }",
              ]),
              knobs,
            )
          ).said,
          160,
        ),
      )
      // Delivery Optimization: its COM server, which only downloads.
      log(
        `${config} delivery optimization`,
        one(
          (
            await g(
              psFile(`do-${config}`, [
                "try { $o = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('5b99fa76-721c-423c-adac-56d03c8a8007')); 'created' } catch { 'refused ' + $_.Exception.InnerException.Message + $_.Exception.Message }",
              ]),
              knobs,
            )
          ).said,
          200,
        ),
      )
    }
    log('proxy saw', proxy.seen.slice(0, 20))

    console.log(`PROBE ALL ${JSON.stringify(results)}`)
    expect(Object.keys(results).length).toBeGreaterThan(5)
  },
  30 * 60_000,
)

// Never leaves a server or a job behind when the probe ends early.
test.runIf(guarded)('PROBE no job of BITS of the probe is left', () => {
  const left = host(bitsadmin, ['/list']).said
  console.log(`PROBE bits jobs left: ${one(left, 400)}`)
  expect(existsSync(bitsadmin)).toBe(true)
})
