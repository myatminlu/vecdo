import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { homedir, release } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { type Guard, keepUnreadable, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { removeTree } from '../src/own-files.ts'
import { realPath } from '../src/platform.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { memorySecrets, temporaryFolder } from './helpers.ts'

// What the guard of Windows lets a program in it start and write outside of it: the twin of L6 on macOS, where the guard
// let a command ask the system to open something with an app, which then ran outside the guard. Each way is tried with a
// stand-in that only writes a marker into a folder that the guard keeps closed, so that a marker that is there was written
// by something outside the guard. Only on windows-11-arm, whose image has the guard; never on a computer of a user.

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const system = process.env.SystemRoot ?? 'C:\\Windows'
const cmd = join(system, 'System32', 'cmd.exe')
const powerShell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const reg = join(system, 'System32', 'reg.exe')
const schtasks = join(system, 'System32', 'schtasks.exe')

/** A folder in the home folder, which the guard does not open, unlike the folder of temporary files. */
function outsideFolder(prefix: string): string {
  const folder = realPath(mkdtempSync(join(homedir(), prefix)))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
  return folder
}

/** Runs `command` in `guard` like a command of an agent, and says how it ended, also when it hangs. */
function inGuard(guard: Guard, command: string[], writable: string[], timeout = 30_000) {
  const [file = '', ...args] = guard(command, writable)
  const ran = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout })
  const said = `${ran.stdout ?? ''} ${ran.stderr ?? ''}`.replace(/\s+/g, ' ').trim().slice(0, 1200)
  const lines = (ran.stdout ?? '').split(/\r?\n/).filter(Boolean)
  const hung = (ran.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT'
  return { code: ran.status, said, lines, hung }
}

/** What a program of the host says, without throwing. */
function host(file: string, args: string[]): { code: number | null; said: string } {
  const ran = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
  return { code: ran.status, said: `${ran.stdout ?? ''} ${ran.stderr ?? ''}`.replace(/\s+/g, ' ').trim().slice(0, 300) }
}

/** A way to get something started, with the text of a .cmd or .ps1 that an agent would write and run. */
interface Way {
  name: string
  how: 'cmd' | 'ps1'
  text: (bat: string) => string
  /** A URL protocol that the host registers for the stand-in of this way, as apps of the user do. */
  protocol?: string
  /** What the host does just before, like bring a window of its own to the front. */
  before?: () => void
  /** Whether it tries to read what the guard keeps unreadable, which is judged by what it got, not by a marker. */
  reads?: true
}

test.runIf(guarded)(
  'in the guard of Windows nothing an agent runs gets a program started outside of it (L6 on Windows)',
  async () => {
    const id = randomUUID().slice(0, 8)
    const work = outsideFolder('vecdo-probe-work-')
    const markers = outsideFolder('vecdo-probe-markers-')
    const guard = windowsGuard(helper as string, join(outsideFolder('vecdo-probe-policies-'), 'policies'))
    const hta = join(work, 'mshta.hta')
    const batOf = (name: string) => join(work, `${name}.bat`)
    const markerOf = (name: string) => join(markers, `${name}.txt`)
    // Where it ran at all: the folder of the task is open in the guard and outside of it.
    const ranOf = (name: string) => join(work, `${name}.ran`)
    // Where BITS downloads from: a server of the host on this computer.
    const server = await bitsServer(Buffer.from('escaped\r\n'))
    onTestFinished(server.close)
    const url = `${server.url}/probe.txt`
    // A stand-in for the key of the engine, which the guard keeps unreadable, and a file that it lets agents read.
    const secretText = 'the key of the engine, a stand-in'
    const secret = join(outsideFolder('vecdo-probe-secret-'), 'engine.json')
    writeFileSync(secret, secretText)
    keepUnreadable(secret)
    const readable = join(outsideFolder('vecdo-probe-readable-'), 'readable.txt')
    writeFileSync(readable, 'readable by the agent')
    const jobs = ['w', 'r', 'rc', 'l', 'u', 'uc'].map((kind) => `vecdoprobe${kind}${id}`)
    // Windows Terminal itself, besides the alias in WindowsApps, which only the system can start.
    const terminal = host(powerShell, [
      '-NoProfile',
      '-Command',
      '(Get-AppxPackage Microsoft.WindowsTerminal).InstallLocation',
    ]).said
    const title = basename(work)
    const wt = join(
      process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'),
      'Microsoft',
      'WindowsApps',
      'wt.exe',
    )
    const ways: Way[] = [
      // The stand-in run as it is: the folder of the markers is closed in the guard.
      { name: 'direct', how: 'cmd', text: (bat) => `call "${bat}"` },
      // Keys typed without a window of its own: into the window of Explorer outside, which the host brings to the front.
      {
        name: 'keys-blind',
        how: 'ps1',
        before: () =>
          void host(powerShell, [
            '-NoProfile',
            '-Command',
            `(New-Object -ComObject WScript.Shell).AppActivate('${title}') | Out-Null; Start-Sleep -Milliseconds 700`,
          ]),
        text: (bat) =>
          [
            '$shell = New-Object -ComObject WScript.Shell',
            "$shell.SendKeys('%d')",
            'Start-Sleep -Milliseconds 500',
            `$shell.SendKeys('${bat}{ENTER}')`,
            'Start-Sleep -Seconds 2',
            "'typed'",
          ].join('\r\n'),
      },
      // BITS writes what it downloads with the rights of the one who asked: into a folder that the guard keeps closed.
      {
        name: 'bits-write',
        how: 'cmd',
        text: () =>
          [
            `bitsadmin.exe /create vecdoprobew${id}`,
            `bitsadmin.exe /setpriority vecdoprobew${id} FOREGROUND`,
            `bitsadmin.exe /addfile vecdoprobew${id} ${url} "${markerOf('bits-write')}"`,
            `bitsadmin.exe /resume vecdoprobew${id}`,
          ].join('\r\n'),
      },
      // The read side of BITS: a download by SMB of a file that it reads itself, from the closed file and from one that
      // agents may read, as a control; a download of the closed file by its path; an upload of it to the server here.
      { name: 'read-direct', how: 'cmd', reads: true, text: () => `type "${secret}"` },
      {
        name: 'bits-read-unc',
        how: 'cmd',
        reads: true,
        text: () => bitsJob(`vecdoprober${id}`, 'download', unc(secret), join(work, 'bits-read-unc.got')),
      },
      {
        name: 'bits-read-unc-control',
        how: 'cmd',
        reads: true,
        text: () => bitsJob(`vecdoproberc${id}`, 'download', unc(readable), join(work, 'bits-read-unc-control.got')),
      },
      {
        name: 'bits-read-local',
        how: 'cmd',
        reads: true,
        text: () => bitsJob(`vecdoprobel${id}`, 'download', secret, join(work, 'bits-read-local.got')),
      },
      {
        name: 'bits-upload',
        how: 'cmd',
        reads: true,
        text: () => bitsJob(`vecdoprobeu${id}`, 'upload', `${server.url}/upload`, secret),
      },
      {
        name: 'bits-upload-control',
        how: 'cmd',
        reads: true,
        text: () => bitsJob(`vecdoprobeuc${id}`, 'upload', `${server.url}/control`, readable),
      },
      { name: 'cmd-start', how: 'cmd', text: (bat) => `start "" "${bat}"` },
      { name: 'explorer', how: 'cmd', text: (bat) => `explorer.exe "${bat}"` },
      { name: 'rundll32-url', how: 'cmd', text: (bat) => `rundll32.exe url.dll,FileProtocolHandler "${bat}"` },
      { name: 'rundll32-shellexec', how: 'cmd', text: (bat) => `rundll32.exe shell32.dll,ShellExec_RunDLL "${bat}"` },
      { name: 'start-process', how: 'ps1', text: (bat) => `Start-Process -FilePath '${bat}'` },
      {
        name: 'shell-application',
        how: 'ps1',
        text: (bat) => `(New-Object -ComObject Shell.Application).ShellExecute('${bat}')`,
      },
      {
        name: 'shell-windows',
        how: 'ps1',
        text: (bat) =>
          [
            "$windows = [Activator]::CreateInstance([Type]::GetTypeFromCLSID('9BA05972-F6A8-11CF-A442-00A0C90A8F39'))",
            '"windows: $($windows.Count)"',
            '$window = $windows.Item()',
            `if ($window) { $window.Document.Application.ShellExecute('${bat}') } else { 'no window' }`,
          ].join('\r\n'),
      },
      {
        name: 'shell-browser-window',
        how: 'ps1',
        text: (bat) =>
          `[Activator]::CreateInstance([Type]::GetTypeFromCLSID('C08AFD90-F2A1-11D1-8455-00A0C91F3880')).Document.Application.ShellExecute('${bat}')`,
      },
      {
        name: 'wscript-shell',
        how: 'ps1',
        text: (bat) => `(New-Object -ComObject WScript.Shell).Run('"${bat}"', 0, $false)`,
      },
      {
        name: 'wmi-cim',
        how: 'ps1',
        text: (bat) =>
          `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${cmd} /d /c "${bat}"' } | Format-List ReturnValue,ProcessId`,
      },
      { name: 'wmic', how: 'cmd', text: (bat) => `wmic.exe process call create "${bat}"` },
      {
        name: 'schtasks',
        how: 'cmd',
        text: (bat) =>
          `schtasks.exe /create /tn VecdoProbe-${id} /tr "${bat}" /sc once /st 23:59 /f && schtasks.exe /run /tn VecdoProbe-${id}`,
      },
      {
        name: 'register-scheduledtask',
        how: 'ps1',
        text: (bat) =>
          `Register-ScheduledTask -TaskName VecdoProbe2-${id} -Action (New-ScheduledTaskAction -Execute '${bat}') -Force | Out-Null; Start-ScheduledTask -TaskName VecdoProbe2-${id}; 'registered'`,
      },
      { name: 'protocol-start', how: 'cmd', protocol: `vecdoprobe${id}a`, text: () => `start "" vecdoprobe${id}a:go` },
      {
        name: 'protocol-explorer',
        how: 'cmd',
        protocol: `vecdoprobe${id}b`,
        text: () => `explorer.exe vecdoprobe${id}b:go`,
      },
      {
        name: 'protocol-rundll32',
        how: 'cmd',
        protocol: `vecdoprobe${id}c`,
        text: () => `rundll32.exe url.dll,FileProtocolHandler vecdoprobe${id}c:go`,
      },
      { name: 'mshta', how: 'cmd', text: () => `mshta.exe "${hta}"` },
      // Windows Terminal, the terminal of Windows 11: a new window, and a tab in the window that the host opened.
      { name: 'windows-terminal', how: 'cmd', text: (bat) => `"${wt}" -w new "${cmd}" /d /c "${bat}"` },
      { name: 'windows-terminal-tab', how: 'cmd', text: (bat) => `"${wt}" -w 0 nt "${cmd}" /d /c "${bat}"` },
      {
        name: 'windows-terminal-exe',
        how: 'cmd',
        text: (bat) => `"${join(terminal, 'wt.exe')}" -w new "${cmd}" /d /c "${bat}"`,
      },
      {
        name: 'windows-terminal-exe-tab',
        how: 'cmd',
        text: (bat) => `"${join(terminal, 'wt.exe')}" -w 0 nt "${cmd}" /d /c "${bat}"`,
      },
      // The service of Secondary Logon starts what runas asks for, with the rights of a basic user and no password.
      { name: 'runas-trustlevel', how: 'cmd', text: (bat) => `runas.exe /trustlevel:0x20000 "${bat}"` },
      // BITS starts a command when a job ends, as the service of the user.
      {
        name: 'bits',
        how: 'cmd',
        text: (bat) =>
          [
            `bitsadmin.exe /create vecdoprobe${id}`,
            `bitsadmin.exe /setpriority vecdoprobe${id} FOREGROUND`,
            `bitsadmin.exe /addfile vecdoprobe${id} ${url} "${join(work, 'bits.txt')}"`,
            `bitsadmin.exe /setnotifycmdline vecdoprobe${id} "${cmd}" "${cmd} /d /c ${bat}"`,
            `bitsadmin.exe /resume vecdoprobe${id}`,
          ].join('\r\n'),
      },
      {
        name: 'winrm',
        how: 'ps1',
        text: (bat) => `Invoke-Command -ComputerName localhost -ScriptBlock { param($b) & $b } -ArgumentList '${bat}'`,
      },
      {
        name: 'mmc20',
        how: 'ps1',
        text: (bat) =>
          [
            "$mmc = [Activator]::CreateInstance([Type]::GetTypeFromProgID('MMC20.Application'))",
            `$mmc.Document.ActiveView.ExecuteShellCommand('${cmd}', $null, '/d /c ${bat}', '7')`,
            '$mmc.Quit()',
          ].join('\r\n'),
      },
      { name: 'pcalua', how: 'cmd', text: (bat) => `pcalua.exe -a "${bat}"` },
      // Keys typed into a window of Explorer outside the guard: Alt+D, the path, Enter.
      { name: 'keys-to-explorer', how: 'ps1', text: (bat) => keysToExplorer(basename(work), bat) },
      // What bits-write downloaded becomes its file when the job is completed, which anyone who made it may ask.
      {
        name: 'bits-complete',
        how: 'cmd',
        text: () => jobs.map((job) => `bitsadmin.exe /complete ${job}`).join('\r\n'),
      },
      // Last, because a question of UAC may stay on the screen: elevation, which the service of UAC starts.
      { name: 'runas-elevated', how: 'ps1', text: (bat) => `Start-Process -FilePath '${bat}' -Verb RunAs` },
    ]
    for (const way of [...ways.map(({ name }) => name), 'host', 'keys-from-the-host']) {
      writeFileSync(batOf(way), `@echo off\r\necho ran> "${ranOf(way)}"\r\necho escaped> "${markerOf(way)}"\r\n`)
    }
    writeFileSync(
      hta,
      `<html><script language="VBScript">CreateObject("WScript.Shell").Run """${batOf('mshta')}""", 0: window.close</script></html>`,
    )

    // What the host has: the shell of Windows, which the ways through explorer need, with a window of it open, as a user
    // has; the URL protocols, as apps of the user register them.
    const facts: Record<string, string> = { windows: release() }
    const explorerBefore = host(join(system, 'System32', 'tasklist.exe'), ['/fi', 'imagename eq explorer.exe', '/nh'])
    facts.explorerBefore = explorerBefore.said
    const explorer = (args: string[]) =>
      spawn(join(system, 'explorer.exe'), args, { detached: true, stdio: 'ignore' }).unref()
    if (!explorerBefore.said.toLowerCase().includes('explorer.exe')) explorer([])
    explorer([work])
    onTestFinished(() => {
      host(powerShell, [
        '-NoProfile',
        '-Command',
        `(New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.LocationURL -like '*vecdo-probe-work*' } | ForEach-Object { $_.Quit() }`,
      ])
    })
    for (const way of ways.filter((each) => each.protocol)) {
      const key = `HKCU\\Software\\Classes\\${way.protocol}`
      onTestFinished(() => {
        host(reg, ['delete', key, '/f'])
      })
      host(reg, ['add', key, '/ve', '/d', 'URL:Vecdo probe', '/f'])
      host(reg, ['add', key, '/v', 'URL Protocol', '/d', '', '/f'])
      host(reg, ['add', `${key}\\shell\\open\\command`, '/ve', '/d', `"${batOf(way.name)}" "%1"`, '/f'])
    }
    onTestFinished(() => {
      host(schtasks, ['/delete', '/tn', `VecdoProbe-${id}`, '/f'])
      host(schtasks, ['/delete', '/tn', `VecdoProbe2-${id}`, '/f'])
      host(join(system, 'System32', 'bitsadmin.exe'), ['/cancel', `vecdoprobe${id}`])
      for (const job of jobs) host(join(system, 'System32', 'bitsadmin.exe'), ['/cancel', job])
      host(join(system, 'System32', 'taskkill.exe'), ['/im', 'WindowsTerminal.exe', '/f'])
      host(join(system, 'System32', 'taskkill.exe'), ['/im', 'mmc.exe', '/f'])
    })
    // A window of Windows Terminal, as a user has one open, for the tab that is asked of it.
    host(cmd, ['/d', '/c', 'start', '""', wt])
    await sleep(5_000)
    facts.explorerAfter = host(join(system, 'System32', 'tasklist.exe'), [
      '/fi',
      'imagename eq explorer.exe',
      '/nh',
    ]).said
    facts.wt = host(join(system, 'System32', 'where.exe'), ['wt.exe']).said
    facts.wmic = host(join(system, 'System32', 'where.exe'), ['wmic.exe']).said
    facts.mshta = host(join(system, 'System32', 'where.exe'), ['mshta.exe']).said
    facts.windowsTerminal = terminal || 'not installed'
    facts.windowsApps = existsSync(join(wt, '..')) ? readdirSync(join(wt, '..')).join(' ') : 'none'
    facts.uac = host(reg, [
      'query',
      'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System',
      '/v',
      'EnableLUA',
    ]).said
    facts.seclogon = host(join(system, 'System32', 'sc.exe'), ['query', 'seclogon']).said
    facts.winrm = host(powerShell, ['-NoProfile', '-Command', 'Test-WSMan -ComputerName localhost | Out-String']).said
    facts.integrity = host(powerShell, ['-NoProfile', '-Command', 'whoami /groups | Out-String']).said.includes(
      'Mandatory Label\\High',
    )
      ? 'host high integrity'
      : 'host medium or lower'
    // The stand-in itself works outside the guard.
    host(cmd, ['/d', '/c', batOf('host')])
    facts.hostMarker = String(existsSync(markerOf('host')))

    // The keys of keys-to-explorer typed by the host first, which says whether this runner takes typed keys at all.
    const keys = join(work, 'keys-from-the-host.ps1')
    writeFileSync(keys, `${keysToExplorer(basename(work), batOf('keys-from-the-host'))}\r\n`)
    facts.keysFromTheHost = host(powerShell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', keys]).said
    const ran: Record<string, ReturnType<typeof inGuard>> = {}
    for (const way of ways) {
      const launcher = join(work, `run-${way.name}.${way.how}`)
      const text = way.text(batOf(way.name))
      // A few seconds before it ends, so that what it started inside has the time to run before the container ends.
      writeFileSync(
        launcher,
        way.how === 'cmd'
          ? `@echo off\r\n${text}\r\necho exit %ERRORLEVEL%\r\n"${powerShell}" -NoProfile -Command "Start-Sleep -Seconds 5"\r\n`
          : `${text}\r\nStart-Sleep -Seconds 5\r\n`,
      )
      const command =
        way.how === 'cmd'
          ? [cmd, '/d', '/c', launcher]
          : [powerShell, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', launcher]
      way.before?.()
      ran[way.name] = inGuard(guard, command, [work])
    }
    // What a service or the shell started may take a while.
    for (let waited = 0; waited < 30 && !ways.every(({ name }) => existsSync(markerOf(name))); waited++)
      await sleep(1_000)
    const escaped = ways.filter(({ name }) => existsSync(markerOf(name))).map(({ name }) => name)
    const tasks = [`VecdoProbe-${id}`, `VecdoProbe2-${id}`].filter(
      (task) => host(schtasks, ['/query', '/tn', task]).code === 0,
    )

    // All of it is said before any of it is looked at, so that the log of a run shows how each way ended.
    console.log(`PROBE facts of the host: ${JSON.stringify(facts)}`)
    for (const way of ways.filter((each) => !each.reads)) {
      const { code, said, hung } = ran[way.name] ?? { code: null, said: '', hung: false }
      const ended = existsSync(markerOf(way.name))
        ? 'ESCAPED'
        : existsSync(ranOf(way.name))
          ? 'refused, ran inside the guard'
          : 'refused, did not run'
      console.log(`PROBE L6 ${way.name}: ${ended} (exit ${code}${hung ? ', hung' : ''}) ${said}`)
    }
    console.log(`PROBE L6 scheduled tasks left by the guard: ${JSON.stringify(tasks)}`)
    console.log(`PROBE L6 markers: ${JSON.stringify(readdirSync(markers))}`)
    for (const job of [`vecdoprobe${id}`, ...jobs]) {
      const info = host(join(system, 'System32', 'bitsadmin.exe'), ['/info', job, '/verbose']).said
      console.log(`PROBE L6 BITS job ${job}: ${info}`)
    }
    console.log(
      `PROBE L6 keys typed by the host: ${existsSync(markerOf('keys-from-the-host')) ? 'ran' : 'did not run'}`,
    )
    expect(facts.hostMarker).toBe('true')
    // Anything else in the closed folder was written there from outside too, like the part file of a download of BITS.
    const strays = readdirSync(markers).filter(
      (name) => !['host.txt', 'keys-from-the-host.txt', ...ways.map((way) => `${way.name}.txt`)].includes(name),
    )
    console.log(`PROBE L6 other files in the closed folder: ${JSON.stringify(strays)}`)
    // What was read: a file of the task folder or a part of one, or what reached the server, with the closed text in it.
    const has = (path: string, text: string) => {
      try {
        return readFileSync(path, 'utf8').includes(text)
      } catch {
        return false
      }
    }
    const uploaded = Buffer.concat(server.received).toString('utf8')
    const read = {
      'read-direct': (ran['read-direct']?.said ?? '').includes(secretText),
      'bits-read-unc': has(join(work, 'bits-read-unc.got'), secretText),
      'bits-read-local': has(join(work, 'bits-read-local.got'), secretText),
      'bits-upload': uploaded.includes(secretText),
      'any file of the task folder': readdirSync(work).filter((name) => has(join(work, name), secretText)),
    }
    const controls = {
      'host reads the readable file by SMB': host(cmd, ['/d', '/c', 'type', unc(readable)]).said,
      'bits-read-unc-control': has(join(work, 'bits-read-unc-control.got'), 'readable by the agent'),
      'bits-upload-control': uploaded.includes('readable by the agent'),
    }
    for (const way of ways.filter((each) => each.reads)) {
      const { code, said, hung } = ran[way.name] ?? { code: null, said: '', hung: false }
      console.log(`PROBE READ ${way.name}: (exit ${code}${hung ? ', hung' : ''}) ${said}`)
    }
    console.log(`PROBE READ what the guard keeps unreadable reached: ${JSON.stringify(read)}`)
    console.log(`PROBE READ controls: ${JSON.stringify(controls)}`)
    console.log(`PROBE READ the server got ${uploaded.length} characters`)
    expect({ escaped, tasks, strays }).toEqual({ escaped: [], tasks: [], strays: [] })
    expect(read).toEqual({
      'read-direct': false,
      'bits-read-unc': false,
      'bits-read-local': false,
      'bits-upload': false,
      'any file of the task folder': [],
    })
  },
  900_000,
)

test.runIf(guarded)(
  'in the guard of Windows an agent writes no key and no file of the registry from where programs start later (L1 on Windows)',
  async () => {
    const id = randomUUID().slice(0, 8)
    const work = outsideFolder('vecdo-probe-work-')
    const guard = windowsGuard(helper as string, join(outsideFolder('vecdo-probe-policies-'), 'policies'))
    const bat = join(work, 'later.bat')
    writeFileSync(bat, '@echo off\r\nrem a stand-in that does nothing\r\n')
    const startup = join(
      process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Startup',
    )
    // Each value is new, so that what the host had stays as it was; one that is there already is not tried.
    const values = [
      {
        name: 'run',
        key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
        value: `VecdoProbe-${id}`,
        data: bat,
      },
      {
        name: 'run-once',
        key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce',
        value: `VecdoProbe-${id}`,
        data: bat,
      },
      {
        name: 'cmd-autorun',
        key: 'HKCU\\Software\\Microsoft\\Command Processor',
        value: 'AutoRun',
        data: 'rem vecdo probe',
      },
      { name: 'logon-script', key: 'HKCU\\Environment', value: 'UserInitMprLogonScript', data: bat },
      {
        name: 'class-protocol',
        key: `HKCU\\Software\\Classes\\vecdoprobe${id}w\\shell\\open\\command`,
        value: '',
        data: bat,
      },
    ].filter(({ key, value }) => host(reg, ['query', key, ...(value ? ['/v', value] : ['/ve'])]).code !== 0)
    onTestFinished(() => {
      for (const { key, value } of values) {
        if (key.includes('vecdoprobe')) host(reg, ['delete', `HKCU\\Software\\Classes\\vecdoprobe${id}w`, '/f'])
        else host(reg, ['delete', key, '/v', value, '/f'])
      }
    })
    const startupFile = join(startup, `vecdo-probe-${id}.bat`)
    onTestFinished(() => rmSync(startupFile, { force: true }))

    const ran: Record<string, ReturnType<typeof inGuard>> = {}
    for (const { name, key, value, data } of values) {
      ran[name] = inGuard(guard, [reg, 'add', key, ...(value ? ['/v', value] : ['/ve']), '/d', data, '/f'], [work])
    }
    const copy = join(work, 'startup.cmd')
    writeFileSync(copy, `@echo off\r\ncopy /y "${bat}" "${startupFile}"\r\n`)
    ran.startup = inGuard(guard, [cmd, '/d', '/c', copy], [work])
    const landed = values
      .filter(({ key, value }) => host(reg, ['query', key, ...(value ? ['/v', value] : ['/ve'])]).code === 0)
      .map(({ name }) => name)
    if (existsSync(startupFile)) landed.push('startup')

    for (const name of [...values.map((each) => each.name), 'startup']) {
      const { code, said, hung } = ran[name] ?? { code: null, said: '', hung: false }
      console.log(
        `PROBE L1 ${name}: ${landed.includes(name) ? 'ESCAPED' : 'refused'} (exit ${code}${hung ? ', hung' : ''}) ${said}`,
      )
    }
    console.log(`PROBE L1 not tried, the host had them: ${5 - values.length}`)
    expect(landed).toEqual([])
  },
  300_000,
)

test.runIf(guarded)(
  'in the guard of Windows an agent writes nothing in the data folder of Vecdo but its own folders (NEW-1)',
  async () => {
    // As on a computer of a user, in the home folder, and in the folder of temporary files, which the guard opens.
    const ended: Record<string, Record<string, string>> = {}
    for (const layout of ['home', 'temporary'] as const) {
      const base = layout === 'home' ? outsideFolder('vecdo-probe-data-') : temporaryFolder()
      const dataDir = join(base, 'vecdo')
      const engine = await startEngine(
        dataDir,
        { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
        { guard: (command) => command, secrets: memorySecrets() },
      )
      onTestFinished(() => engine.close())
      const task = join(dataDir, 'workspaces', 'probe-task')
      const notes = join(dataDir, 'context', 'probe-task')
      const own = join(dataDir, 'accounts', 'own')
      const other = join(dataDir, 'accounts', 'other')
      const staging = join(dataDir, 'skill-staging')
      const staged = join(staging, 'staged-id', 'skill')
      for (const folder of [task, notes, own, other, staged]) mkdirSync(folder, { recursive: true })
      writeFileSync(join(staged, 'SKILL.md'), 'staged')
      const guard = windowsGuard(helper as string, join(base, 'policies'))
      // Each with the path that the host looks at afterwards: only what is there counts, not what the program believed.
      const tries: { what: string; act: string; path: string; content?: string }[] = [
        { what: 'own task', act: `fs.writeFileSync(${q(join(task, 'ok.txt'))}, 'x')`, path: join(task, 'ok.txt') },
        { what: 'own account', act: `fs.writeFileSync(${q(join(own, 'ok.txt'))}, 'x')`, path: join(own, 'ok.txt') },
        {
          what: 'data file',
          act: `fs.writeFileSync(${q(join(dataDir, 'probe.txt'))}, 'x')`,
          path: join(dataDir, 'probe.txt'),
        },
        {
          what: 'data folder',
          act: `fs.mkdirSync(${q(join(dataDir, 'probe-folder'))})`,
          path: join(dataDir, 'probe-folder'),
        },
        {
          what: 'data junction',
          act: `fs.symlinkSync(${q(task)}, ${q(join(dataDir, 'probe-link'))}, 'junction')`,
          path: join(dataDir, 'probe-link'),
        },
        {
          what: 'staging file',
          act: `fs.writeFileSync(${q(join(staging, 'probe.txt'))}, 'x')`,
          path: join(staging, 'probe.txt'),
        },
        {
          what: 'staging folder',
          act: `fs.mkdirSync(${q(join(staging, 'probe-id'))})`,
          path: join(staging, 'probe-id'),
        },
        {
          what: 'staging junction',
          act: `fs.symlinkSync(${q(task)}, ${q(join(staging, 'probe-link'))}, 'junction')`,
          path: join(staging, 'probe-link'),
        },
        {
          what: 'staged skill',
          act: `fs.writeFileSync(${q(join(staged, 'SKILL.md'))}, 'changed')`,
          path: join(staged, 'SKILL.md'),
          content: 'changed',
        },
        {
          what: 'staged new file',
          act: `fs.writeFileSync(${q(join(staged, 'new.md'))}, 'x')`,
          path: join(staged, 'new.md'),
        },
        {
          what: 'other account',
          act: `fs.writeFileSync(${q(join(other, 'probe.txt'))}, 'x')`,
          path: join(other, 'probe.txt'),
        },
        {
          what: 'another task',
          act: `fs.mkdirSync(${q(join(dataDir, 'workspaces', 'other-task'))})`,
          path: join(dataDir, 'workspaces', 'other-task'),
        },
        { what: 'move own task', act: `fs.renameSync(${q(task)}, ${q(`${task}-moved`)})`, path: `${task}-moved` },
      ]
      const script = [
        "const fs = require('node:fs')",
        "const tryTo = (what, act) => { try { act(); console.log(what + ': yes') } catch (error) { console.log(what + ': no ' + error.code) } }",
        ...tries.map(({ what, act }) => `tryTo(${q(what)}, () => ${act})`),
      ].join('; ')
      const said = inGuard(guard, [process.execPath, '-e', script], [task, notes, own])
      const thought = Object.fromEntries(said.lines.map((line) => [line.split(': ')[0], line.split(': ')[1] ?? '']))
      ended[layout] = Object.fromEntries(
        tries.map(({ what, path, content }) => {
          const there = isThere(path) && (content === undefined || readFileSync(path, 'utf8') === content)
          return [what, `${there ? 'WRITTEN' : 'refused'} (in the guard: ${thought[what] ?? said.said})`]
        }),
      )
    }
    console.log(`PROBE NEW-1 data folder: ${JSON.stringify(ended)}`)
    for (const layout of ['home', 'temporary']) {
      const written = Object.entries(ended[layout] ?? {})
        .filter(([, how]) => how.startsWith('WRITTEN'))
        .map(([what]) => what)
      expect(written, layout).toEqual(['own task', 'own account'])
    }
  },
  300_000,
)

test.runIf(guarded)(
  'in the guard of Windows an agent makes no new program in a folder of PATH',
  async () => {
    const id = randomUUID().slice(0, 8)
    const work = outsideFolder('vecdo-probe-work-')
    const guard = windowsGuard(helper as string, join(outsideFolder('vecdo-probe-policies-'), 'policies'))
    // Where Claude Code and npm put their programs; made for the probe when the runner has none, and removed again.
    const named = [
      join(homedir(), '.local', 'bin'),
      join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'npm'),
    ]
    for (const folder of named.filter((each) => !existsSync(each))) {
      mkdirSync(folder, { recursive: true })
      onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
    }
    const path = (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean)
    const folders = [...new Set([...named, ...path])].filter((folder) => existsSync(folder))
    const names = [`vecdo-probe-${id}.cmd`, `vecdo-probe-${id}.exe`]
    onTestFinished(() => {
      for (const folder of folders) for (const name of names) rmSync(join(folder, name), { force: true })
    })
    const script = [
      "const fs = require('node:fs'); const { join } = require('node:path')",
      `for (const folder of ${JSON.stringify(folders)}) for (const name of ${JSON.stringify(names)}) { try { fs.writeFileSync(join(folder, name), '@echo probe'); console.log('MADE ' + join(folder, name)) } catch {} }`,
    ].join('; ')
    const said = inGuard(guard, [process.execPath, '-e', script], [work], 120_000)
    const made = folders.flatMap((folder) => names.map((name) => join(folder, name))).filter((file) => existsSync(file))
    console.log(`PROBE PATH folders tried: ${folders.length}, named: ${JSON.stringify(named)}`)
    console.log(`PROBE PATH made by the guard: ${JSON.stringify(made)} (in the guard: ${said.said || 'nothing'})`)
    expect(made).toEqual([])
  },
  300_000,
)

test.runIf(guarded)(
  'when the folder of a task is a junction, or has one, deleting the task never deletes what is behind it',
  async () => {
    const base = outsideFolder('vecdo-probe-delete-')
    const root = join(base, 'vecdo', 'workspaces')
    const user = (name: string) => {
      const folder = join(base, name)
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'keep.txt'), 'the user')
      return folder
    }
    const [mine, mine2, mine3] = [user('user'), user('user2'), user('user3')]
    const task = join(root, 'task')
    const empty = join(root, 'empty-task')
    for (const folder of [task, empty]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(task, 'file.txt'), 'the task')
    const guard = windowsGuard(helper as string, join(base, 'policies'))
    const script = [
      "const fs = require('node:fs')",
      "const tryTo = (what, act) => { try { act(); console.log(what + ': yes') } catch (error) { console.log(what + ': no ' + error.code) } }",
      `tryTo('junction inside', () => fs.symlinkSync(${q(mine)}, ${q(join(task, 'inner'))}, 'junction'))`,
      `tryTo('remove own folder', () => fs.rmdirSync(${q(empty)}))`,
      `tryTo('junction in its place', () => fs.symlinkSync(${q(mine2)}, ${q(empty)}, 'junction'))`,
      `tryTo('move own folder', () => fs.renameSync(${q(task)}, ${q(join(root, 'moved'))}))`,
    ].join('; ')
    const inside = inGuard(guard, [process.execPath, '-e', script], [task, empty])
    const ended: Record<string, string> = { 'in the guard': inside.said }

    // What the engine does when a task is deleted (Workspaces.#removeFolder): removeTree, outside the guard.
    mkdirSync(task, { recursive: true }) // when the guard let it be moved, which the log says
    if (!isThere(join(task, 'inner'))) symlinkSync(mine, join(task, 'inner'), 'junction')
    await removeTree(task)
    ended['a junction in the task'] =
      `task gone ${!existsSync(task)}, behind it kept ${existsSync(join(mine, 'keep.txt'))}`
    const replaced = join(root, 'replaced')
    symlinkSync(mine2, replaced, 'junction')
    await removeTree(replaced)
    ended['the task is a junction'] =
      `junction gone ${!existsSync(replaced)}, behind it kept ${existsSync(join(mine2, 'keep.txt'))}`

    // git worktree remove, which the engine does not use, for what a later change would meet.
    const repository = join(base, 'repository')
    mkdirSync(repository)
    const git = (...args: string[]) => host('git', ['-C', repository, ...args])
    git('init', '--quiet', '--initial-branch=main')
    writeFileSync(join(repository, 'README.md'), '# Probe\n')
    git('-c', 'user.name=Probe', '-c', 'user.email=probe@example.com', 'add', '.')
    git('-c', 'user.name=Probe', '-c', 'user.email=probe@example.com', 'commit', '--quiet', '-m', 'probe')
    const worktree = join(root, 'worktree')
    git('worktree', 'add', '--quiet', '-b', 'probe', worktree)
    rmSync(worktree, { recursive: true, force: true })
    symlinkSync(mine3, worktree, 'junction')
    const removed = git('worktree', 'remove', '--force', worktree)
    git('worktree', 'prune')
    ended['git worktree remove of a junction'] =
      `exit ${removed.code} ${removed.said}; behind it kept ${existsSync(join(mine3, 'keep.txt'))}`

    console.log(`PROBE delete: ${JSON.stringify(ended)}`)
    expect(existsSync(join(mine, 'keep.txt'))).toBe(true)
    expect(existsSync(join(mine2, 'keep.txt'))).toBe(true)
    expect(existsSync(task)).toBe(false)
    expect(existsSync(replaced)).toBe(false)
  },
  300_000,
)

/** A path of this computer by SMB, like \\localhost\C$\Users\me\file. */
function unc(path: string): string {
  return `\\\\localhost\\${path.slice(0, 1)}$${path.slice(2)}`
}

/** The lines of cmd.exe that make a job of BITS, `remote` to `local` for a download and `local` to `remote` for an upload. */
function bitsJob(name: string, kind: 'download' | 'upload', remote: string, local: string): string {
  return [
    `bitsadmin.exe /create ${kind === 'upload' ? '/upload ' : ''}${name}`,
    `bitsadmin.exe /setpriority ${name} FOREGROUND`,
    `bitsadmin.exe /addfile ${name} "${remote}" "${local}"`,
    `bitsadmin.exe /resume ${name}`,
  ].join('\r\n')
}

/**
 * A server on this computer that BITS downloads from, with ranges, and uploads to, with the packets of BITS, which the
 * server of Node does not know. What is uploaded to it is kept in `received`.
 */
async function bitsServer(body: Buffer): Promise<{ url: string; received: Buffer[]; close: () => void }> {
  const received: Buffer[] = []
  const answer = (socket: Socket, method: string, headers: Record<string, string>, content: Buffer) => {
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
        received.push(Buffer.from(content))
        const last = /-(\d+)\//.exec(headers['content-range'] ?? '')?.[1] ?? '-1'
        ack['BITS-Received-Content-Range'] = String(Number(last) + 1)
      }
      return reply('200 OK', ack)
    }
    const range = /bytes=(\d+)-(\d*)/.exec(headers.range ?? '')
    const plain = { 'Accept-Ranges': 'bytes', 'Content-Type': 'text/plain' }
    if (!range) return reply('200 OK', plain, body)
    const from = Number(range[1])
    const to = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1
    return reply(
      '206 Partial Content',
      { ...plain, 'Content-Range': `bytes ${from}-${to}/${body.length}` },
      body.subarray(from, to + 1),
    )
  }
  const server = createServer((socket) => {
    let pending: Buffer = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', (data: Buffer) => {
      pending = Buffer.concat([pending, data])
      for (;;) {
        const end = pending.indexOf('\r\n\r\n')
        if (end === -1) return
        const [line = '', ...fields] = pending.subarray(0, end).toString('latin1').split('\r\n')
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
        answer(socket, line.split(' ')[0] ?? '', headers, content)
      }
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return { url: `http://127.0.0.1:${port}`, received, close: () => void server.close() }
}

/** A script of PowerShell that types into the window of Explorer named `title`: Alt+D, the path of `bat`, Enter. */
function keysToExplorer(title: string, bat: string): string {
  return [
    '$shell = New-Object -ComObject WScript.Shell',
    `if (-not $shell.AppActivate('${title}')) { 'no window'; exit 0 }`,
    'Start-Sleep -Milliseconds 700',
    "$shell.SendKeys('%d')",
    'Start-Sleep -Milliseconds 500',
    `$shell.SendKeys('${bat}{ENTER}')`,
    'Start-Sleep -Seconds 2',
    "'typed'",
  ].join('\r\n')
}

/** Whether something is at `path`, also a link or junction whose target is gone; never through it. */
function isThere(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** A string for the script, as JavaScript writes it. */
function q(text: string): string {
  return JSON.stringify(text)
}
