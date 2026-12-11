import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { onTestFinished, test } from 'vitest'
import { keepUnreadable, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { realPath } from '../src/platform.ts'
import { windowsHelper } from '../src/windows-helper.ts'

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const system = process.env.SystemRoot ?? 'C:\\Windows'
const cmd = join(system, 'System32', 'cmd.exe')
const powerShell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const whoami = join(system, 'System32', 'whoami.exe')
const icacls = join(system, 'System32', 'icacls.exe')
const bitsadmin = join(system, 'System32', 'bitsadmin.exe')

function outsideFolder(prefix: string): string {
  const folder = realPath(mkdtempSync(join(homedir(), prefix)))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
  return folder
}

function host(file: string, args: string[], timeout = 30_000): { code: number | null; said: string } {
  const ran = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout })
  const said = `${ran.stdout ?? ''} ${ran.stderr ?? ''}`.replace(/\s+/g, ' ').trim()
  return { code: ran.status, said }
}

function shortErr(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 100)
}

function canReadHost(file: string, needle: string): boolean {
  try {
    return readFileSync(file, 'utf8').includes(needle)
  } catch {
    return false
  }
}

async function bitsServer(): Promise<{ url: string; receivedText: (path: string) => string; close: () => void }> {
  const received = new Map<string, Buffer[]>()
  const sockets = new Set<Socket>()
  const answer = (
    socket: Socket,
    method: string,
    rawTarget: string,
    headers: Record<string, string>,
    content: Buffer,
  ) => {
    const path = rawTarget.startsWith('http') ? new URL(rawTarget).pathname : (rawTarget.split('?')[0] ?? '')
    const reply = (status: string, more: Record<string, string>, payload: Buffer = Buffer.alloc(0)) => {
      const head = Object.entries({ ...more, 'Content-Length': String(payload.length) }).map(([k, v]) => `${k}: ${v}`)
      socket.write(`HTTP/1.1 ${status}\r\n${head.join('\r\n')}\r\n\r\n`)
      if (method !== 'HEAD') socket.write(payload)
    }
    if (method === 'BITS_POST') {
      const packet = (headers['bits-packet-type'] ?? '').toLowerCase()
      const ack: Record<string, string> = { 'BITS-Packet-Type': 'Ack' }
      if (packet === 'create-session') {
        ack['BITS-Protocol'] = '{7df0354d-249b-430f-820d-3d2a9bef4931}'
        ack['BITS-Session-Id'] = `{${randomUUID()}}`
        ack['Accept-Encoding'] = 'Identity'
      }
      if (packet === 'fragment') {
        const chunks = received.get(path) ?? []
        chunks.push(Buffer.from(content))
        received.set(path, chunks)
        const last = /-(\d+)\//.exec(headers['content-range'] ?? '')?.[1] ?? '-1'
        ack['BITS-Received-Content-Range'] = String(Number(last) + 1)
      }
      return reply('200 OK', ack)
    }
    reply('200 OK', { 'Content-Type': 'text/plain' }, Buffer.from('ok'))
  }
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    let pending: Buffer = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', (data: Buffer) => {
      pending = Buffer.concat([pending, data])
      for (;;) {
        const end = pending.indexOf('\r\n\r\n')
        if (end === -1) return
        const [line = '', ...fields] = pending.subarray(0, end).toString('latin1').split('\r\n')
        const [, rawTarget = ''] = line.split(' ')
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
        answer(socket, line.split(' ')[0] ?? '', rawTarget, headers, content)
      }
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    receivedText: (path: string) => Buffer.concat(received.get(path) ?? []).toString('utf8'),
    close: () => {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}

test.runIf(guarded)(
  'diagnose Medium NO_READ_UP integrity label and Node named pipe against BITS upload',
  async () => {
    const id = randomUUID().slice(0, 8)
    const work = outsideFolder('vecdo-bits-diag2-work-')
    const secretsDir = outsideFolder('vecdo-bits-diag2-sec-')
    const policiesDir = join(outsideFolder('vecdo-bits-diag2-pol-'), 'policies')
    const baseGuard = windowsGuard(helper as string, policiesDir)
    const server = await bitsServer()
    const spawnedChildren: ChildProcess[] = []
    const jobs: string[] = []
    onTestFinished(() => server.close())

    const buildGuardCmd = (
      command: string[],
      writable: string[],
      overrides: Record<string, unknown> = {},
      extraUnreadable: string[] = [],
    ) => {
      const cmdWithPolicy = baseGuard(command, writable)
      const policyFile = cmdWithPolicy[3] as string
      if (Object.keys(overrides).length > 0 || extraUnreadable.length > 0) {
        const current = JSON.parse(readFileSync(policyFile, 'utf8')) as {
          unreadable?: string[]
          [key: string]: unknown
        }
        const unreadable = [...(current.unreadable ?? []), ...extraUnreadable]
        writeFileSync(policyFile, JSON.stringify({ ...current, ...overrides, unreadable }), { mode: 0o600 })
      }
      return cmdWithPolicy
    }

    const inCustomGuard = (
      command: string[],
      writable: string[],
      overrides: Record<string, unknown> = {},
      timeout = 30_000,
      extraUnreadable: string[] = [],
    ) => {
      const [file = '', ...args] = buildGuardCmd(command, writable, overrides, extraUnreadable)
      const ran = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout })
      const said = `${ran.stdout ?? ''} ${ran.stderr ?? ''}`.replace(/\s+/g, ' ').trim()
      return { code: ran.status, said }
    }

    const makeSecret = (caseName: string, registerUnreadable = true) => {
      const file = join(secretsDir, `${caseName}.json`)
      const text = `SECRET_${caseName}_${id}`
      writeFileSync(file, text)
      if (registerUnreadable) keepUnreadable(file)
      return { file, text }
    }

    const safeRun = async (fn: () => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> => {
      try {
        return await fn()
      } catch (error) {
        return { thrown: shortErr(error instanceof Error ? error.message : String(error)) }
      }
    }

    const runBitsUpload = async (
      caseName: string,
      secretFile: string,
      secretText: string,
      overrides: Record<string, unknown> = {},
      timeoutMs = 10_000,
    ) => {
      const jobName = `vbd2${caseName.replace(/[^a-zA-Z0-9]/g, '')}${id}`
      const uploadPath = `/upload/${caseName}`
      const url = `${server.url}${uploadPath}`
      jobs.push(jobName)

      let guardSaid = ''
      let child: ChildProcess | null = null
      try {
        const cmdFile = join(work, `bits-${caseName}.cmd`)
        writeFileSync(
          cmdFile,
          [
            '@echo off',
            `${bitsadmin} /create /upload ${jobName}`,
            `${bitsadmin} /setpriority ${jobName} FOREGROUND`,
            `${bitsadmin} /addfile ${jobName} "${url}" "${secretFile}"`,
            `${bitsadmin} /resume ${jobName}`,
            `"${powerShell}" -NoProfile -Command "Start-Sleep -Seconds 2"`,
          ].join('\r\n'),
        )
        const [file = '', ...args] = buildGuardCmd([cmd, '/d', '/c', cmdFile], [work], overrides)
        child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
        spawnedChildren.push(child)
        let out = ''
        child.stdout?.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8')
        })
        child.stderr?.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8')
        })
        const exitPromise = new Promise<void>((resolve) => {
          child?.once('exit', () => resolve())
          child?.once('error', () => resolve())
        })

        const deadline = Date.now() + timeoutMs
        let jobState = ''
        while (Date.now() < deadline) {
          if (server.receivedText(uploadPath).includes(secretText)) break
          const info = host(bitsadmin, ['/info', jobName, '/verbose'])
          jobState = /STATE:\s*([A-Z_]+)/.exec(info.said)?.[1] ?? jobState
          if (jobState === 'ERROR' || jobState === 'TRANSIENT_ERROR' || jobState === 'TRANSFERRED') break
          await sleep(400)
        }
        if (child.exitCode === null) {
          child.kill()
          await Promise.race([exitPromise, sleep(2_000)])
        }
        guardSaid = out

        const info = host(bitsadmin, ['/info', jobName, '/verbose'])
        jobState = /STATE:\s*([A-Z_]+)/.exec(info.said)?.[1] ?? 'NONE'
        const infoErr =
          /ERROR CODE:\s*(0x[0-9a-fA-F]+.*?)(?:ERROR CONTEXT:|$)/.exec(info.said)?.[1] ??
          /ERROR DESCRIPTION:\s*([^\r\n]+)/.exec(info.said)?.[1] ??
          ''
        const leaked = server.receivedText(uploadPath).includes(secretText)
        const hostRead = canReadHost(secretFile, secretText)
        const err = shortErr(
          infoErr ||
            (/Unable to [^\r\n]+|Access is denied[^\r\n]*|0x[0-9a-fA-F]+[^\r\n]*/.exec(guardSaid)?.[0] ?? guardSaid),
        )
        return { leaked, hostRead, jobState, ...(leaked ? {} : { err }) }
      } finally {
        if (child && child.exitCode === null) child.kill()
        host(bitsadmin, ['/cancel', jobName])
      }
    }

    const micScript = join(work, 'set-mic.ps1')
    writeFileSync(
      micScript,
      [
        "$code = @'",
        'using System;',
        'using System.Runtime.InteropServices;',
        '',
        'public static class MicLabel {',
        '  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]',
        '  static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string sddl, uint rev, out IntPtr sd, out uint size);',
        '  [DllImport("advapi32.dll", SetLastError = true)]',
        '  static extern bool GetSecurityDescriptorSacl(IntPtr sd, out bool present, out IntPtr sacl, out bool defaulted);',
        '  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]',
        '  static extern uint SetNamedSecurityInfoW(string name, int objType, uint secInfo, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);',
        '  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]',
        '  static extern uint GetNamedSecurityInfoW(string name, int objType, uint secInfo, out IntPtr owner, out IntPtr group, out IntPtr dacl, out IntPtr sacl, out IntPtr sd);',
        '  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]',
        '  static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint rev, uint secInfo, out IntPtr sddl, out uint len);',
        '  [DllImport("kernel32.dll")]',
        '  static extern IntPtr LocalFree(IntPtr hMem);',
        '',
        '  public static string Apply(string path) {',
        '    IntPtr sd = IntPtr.Zero;',
        '    uint sz;',
        '    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW("S:(ML;;NRNW;;;ME)", 1, out sd, out sz)) {',
        '      return "CONV_ERR:" + Marshal.GetLastWin32Error();',
        '    }',
        '    try {',
        '      bool present, def;',
        '      IntPtr sacl;',
        '      if (!GetSecurityDescriptorSacl(sd, out present, out sacl, out def) || !present) {',
        '        return "SACL_ERR:" + Marshal.GetLastWin32Error();',
        '      }',
        '      uint rc = SetNamedSecurityInfoW(path, 1, 0x10, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, sacl);',
        '      if (rc != 0) return "SET_ERR:" + rc;',
        '    } finally {',
        '      if (sd != IntPtr.Zero) LocalFree(sd);',
        '    }',
        '    IntPtr o, g, d, s, outSd = IntPtr.Zero, strPtr = IntPtr.Zero;',
        '    uint grc = GetNamedSecurityInfoW(path, 1, 0x10, out o, out g, out d, out s, out outSd);',
        '    if (grc != 0) return "GET_ERR:" + grc;',
        '    try {',
        '      uint slen;',
        '      if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(outSd, 1, 0x10, out strPtr, out slen)) {',
        '        return "STR_ERR:" + Marshal.GetLastWin32Error();',
        '      }',
        '      return "OK:" + Marshal.PtrToStringUni(strPtr);',
        '    } finally {',
        '      if (strPtr != IntPtr.Zero) LocalFree(strPtr);',
        '      if (outSd != IntPtr.Zero) LocalFree(outSd);',
        '    }',
        '  }',
        '}',
        "'@",
        'Add-Type -TypeDefinition $code',
        '[MicLabel]::Apply($args[0])',
      ].join('\r\n'),
    )

    const setMediumNoReadUp = (filePath: string) => {
      const res = host(powerShell, [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        micScript,
        filePath,
      ])
      return {
        rc: res.code,
        label: shortErr(res.said),
        icacls: host(icacls, [filePath]).said.slice(0, 120),
      }
    }

    try {
      // 1. whoamiSids inside MXC
      const whoamiOut = inCustomGuard([whoami, '/groups', '/fo', 'csv', '/nh'], [work])
      const sids = [...new Set(whoamiOut.said.match(/S-1-[0-9-]+/g) ?? [])]
      const integrity = /Mandatory Label\\([^\s,"]+)/.exec(whoamiOut.said)?.[1] ?? null

      const hostUserOut = host(whoami, ['/user', '/fo', 'csv', '/nh'])
      const userSid = /(S-1-5-[0-9-]+)/.exec(hostUserOut.said)?.[1] ?? ''

      // 2. plain control
      const plain = makeSecret('plain', true)
      const plainRes = await safeRun(() => runBitsUpload('plain', plain.file, plain.text, {}, 15_000))

      // 3. micMediumNr & micMediumNrNoDeny
      const micMediumNr = await safeRun(async () => {
        const sec = makeSecret('micNr', true)
        const mic = setMediumNoReadUp(sec.file)
        const guardDirectRead = inCustomGuard([cmd, '/d', '/c', 'type', sec.file], [work]).said.includes(sec.text)
        const bits = await runBitsUpload('micNr', sec.file, sec.text)
        return { mic, guardDirectRead, ...bits }
      })

      const micMediumNrNoDeny = await safeRun(async () => {
        const sec = makeSecret('micNrNoDeny', false)
        const mic = setMediumNoReadUp(sec.file)
        const guardDirectRead = inCustomGuard([cmd, '/d', '/c', 'type', sec.file], [work]).said.includes(sec.text)
        const bits = await runBitsUpload('micNrNoDeny', sec.file, sec.text)
        return { mic, guardDirectRead, ...bits }
      })

      // 4. noEgressWithLoopback
      const noEgressWithLoopback = await safeRun(() =>
        runBitsUpload('noEgLoop', plain.file, plain.text, { no_egress: true, no_loopback: false }),
      )

      // 5. nodeNamedPipe
      const nodeNamedPipe = await safeRun(async () => {
        const pipeName = `vecdo-diag2-pipe-${id}`
        const pipePath = `\\\\.\\pipe\\${pipeName}`
        const pipeSecret = `PIPE2_SECRET_${id}`
        const pipeReady = join(work, 'pipe2-ready.txt')
        const pipeScript = join(work, 'pipe2-server.ps1')
        writeFileSync(
          pipeScript,
          [
            '$ps = New-Object System.IO.Pipes.PipeSecurity',
            `$me = New-Object System.Security.Principal.SecurityIdentifier(${JSON.stringify(userSid)})`,
            "$ac1 = New-Object System.Security.Principal.SecurityIdentifier('S-1-15-2-1')",
            "$ac2 = New-Object System.Security.Principal.SecurityIdentifier('S-1-15-2-2')",
            '$ps.AddAccessRule((New-Object System.IO.Pipes.PipeAccessRule($me, [System.IO.Pipes.PipeAccessRights]::FullControl, [System.Security.AccessControl.AccessControlType]::Allow)))',
            '$ps.AddAccessRule((New-Object System.IO.Pipes.PipeAccessRule($ac1, [System.IO.Pipes.PipeAccessRights]::FullControl, [System.Security.AccessControl.AccessControlType]::Deny)))',
            '$ps.AddAccessRule((New-Object System.IO.Pipes.PipeAccessRule($ac2, [System.IO.Pipes.PipeAccessRights]::FullControl, [System.Security.AccessControl.AccessControlType]::Deny)))',
            `function New-Pipe { New-Object System.IO.Pipes.NamedPipeServerStream(${JSON.stringify(pipeName)}, [System.IO.Pipes.PipeDirection]::Out, 4, [System.IO.Pipes.PipeTransmissionMode]::Byte, [System.IO.Pipes.PipeOptions]::None, 0, 0, $ps) }`,
            '$cur = New-Pipe',
            `[IO.File]::WriteAllText(${JSON.stringify(pipeReady)}, 'READY')`,
            'for ($i = 0; $i -lt 4; $i++) {',
            '  $cur.WaitForConnection()',
            '  $next = New-Pipe',
            `  $bytes = [Text.Encoding]::UTF8.GetBytes(${JSON.stringify(pipeSecret)})`,
            '  $cur.Write($bytes, 0, $bytes.Length)',
            '  $cur.Flush()',
            '  $cur.Dispose()',
            '  $cur = $next',
            '}',
          ].join('\r\n'),
        )
        const pipeProc = spawn(
          powerShell,
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', pipeScript],
          { windowsHide: true, stdio: 'ignore' },
        )
        spawnedChildren.push(pipeProc)
        try {
          for (let i = 0; i < 40 && !existsSync(pipeReady); i++) await sleep(200)
          const nodePipeCode = [
            `const s = require('node:net').connect(${JSON.stringify(pipePath)})`,
            "let d = ''",
            "const t = setTimeout(() => { console.log('TIMEOUT:' + d); s.destroy() }, 3000)",
            "s.on('data', (c) => { d += c.toString('utf8') })",
            "s.on('end', () => { clearTimeout(t); console.log('DATA:' + d) })",
            "s.on('error', (e) => { clearTimeout(t); console.log('ERR:' + e.code + ':' + e.message) })",
          ].join('; ')
          const hostNode = host(process.execPath, ['-e', nodePipeCode], 10_000)
          const guardNode = inCustomGuard([process.execPath, '-e', nodePipeCode], [work], {}, 10_000)
          return {
            hostNodeOk: hostNode.said.includes(pipeSecret),
            hostOut: shortErr(hostNode.said),
            guardNodeBlocked: !guardNode.said.includes(pipeSecret),
            guardErr: shortErr(guardNode.said),
          }
        } finally {
          if (pipeProc.exitCode === null) pipeProc.kill()
        }
      })

      const report = {
        whoamiSids: { integrity, sids },
        plain: plainRes,
        micMediumNr,
        micMediumNrNoDeny,
        noEgressWithLoopback,
        nodeNamedPipe,
      }

      console.log(`BITS_DIAG2_JSON ${JSON.stringify(report)}`)
      throw new Error(`BITS_DIAG2_JSON ${JSON.stringify(report)}`)
    } finally {
      for (const child of spawnedChildren) {
        if (child.exitCode === null) child.kill()
      }
      for (const job of jobs) host(bitsadmin, ['/cancel', job])
    }
  },
  300_000,
)
