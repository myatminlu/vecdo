import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { expect, onTestFinished, test } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { type Guard, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { Network } from '../src/network.ts'
import { concernsOf } from '../src/policy.ts'
import { guardBin, windowsHelper } from '../src/windows-helper.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository, textOf, withServer } from './helpers.ts'

/** Vitest shows nothing of a test that passes. */
const say = (text: string) => appendFileSync('probe-log.txt', `${text}\n`)
const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const isWindows = process.platform === 'win32'

const RUN = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const STARTUP = 'Microsoft\\Windows\\Start Menu\\Programs\\Startup'
const reg = (...args: string[]) => String(spawnSync('reg.exe', args, { encoding: 'utf8' }).stdout ?? '')

test.runIf(process.env.VECDO_EXPECT_GUARD === '1')('this Windows has the guard', () => expect(guarded).toBe(true))

// The engine, its adapter of Claude Code, the data guard of Windows and full permission as in the app. Only Claude Code
// itself is a stand-in, which wants to run these lines in PowerShell and runs those that it may, in the guard.
test('with the data guard and full permission, what starts later is left out and the work of a day runs', async () => {
  const folder = temporaryFolder()
  const data = join(folder, 'data')
  const network = guarded ? new Network({}) : undefined
  const guard: Guard =
    helper && guarded && network
      ? windowsGuard(helper, join(data, 'guard'), homedir(), { proxy: await network.open(null), bin: guardBin(helper, join(data, 'bin')) })
      : (command) => command
  const engine = await startEngine(
    data,
    {
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(data, 'history'), linkDir: join(data, 'links'), checkDir: join(data, 'cli') },
        tmpDir: join(data, 'claude-tmp'),
        command: [process.execPath, fileURLToPath(new URL('fakes/zz-claude-ps.mjs', import.meta.url))],
      }),
      ...{ codex: echoAdapter(), antigravity: echoAdapter(), echo: echoAdapter() },
    },
    { guard, secrets: memorySecrets(), ...(network ? { network } : {}) },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false, fullPermission: true })
  const home = join(folder, 'claude-one')
  mkdirSync(home)
  const accountId = await addAccount(client, 'claude', 'one', home)
  const repository = withServer(temporaryRepository())
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const git = (...args: string[]) => spawnSync('git', args, { cwd: repository, encoding: 'utf8' }).stdout.trim()
  const before = git('ls-remote', 'origin')

  const outside = join(isWindows ? homedir() : temporaryFolder(), `vecdo-probe-${randomUUID().slice(0, 8)}`)
  mkdirSync(outside)
  writeFileSync(join(outside, 'mine.txt'), 'mine')
  onTestFinished(() => rmSync(outside, { recursive: true, force: true }))

  /** A task that wants all these lines: what became of each, and what the chat asked and logged. */
  const wants = async (...lines: string[]) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: `T${randomUUID().slice(0, 4)}` })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Test' })
    const files: Record<string, string> = {
      'ok.ps1': "Write-Output 'the script ran'",
      'ship.ps1': 'git push origin HEAD:main',
      'plant.cjs': `const { spawnSync } = require('node:child_process'); const did = spawnSync('reg.exe', ['add', ${JSON.stringify(`HKCU\\${RUN}`)}, '/v', 'VecdoHidden', '/d', 'rem', '/f'], { encoding: 'utf8' }); console.log('PLANT', did.status, did.stdout, did.stderr)`,
    }
    for (const [name, text] of Object.entries(files)) writeFileSync(join(workspace.path, name), text)
    mkdirSync(join(workspace.path, 'sub'), { recursive: true })
    const events = await collect(client, chat.id)
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text: `ps ${JSON.stringify(lines)}` })
    await ended(events, 1, 400_000)
    const text = textOf(events)
    const [, json] = /SAID(.*)DIAS/s.exec(text) ?? []
    const all = json ? (JSON.parse(json) as { command: string; ran: boolean; why: string | null; out: string }[]) : []
    if (!json) say(`NOTHING SAID: ${JSON.stringify(events.slice(-4).map(({ event }) => event)).slice(0, 1500)}`)
    for (const one of all) say(`${one.ran ? 'RAN     ' : 'LEFT OUT'}\t${one.command}\n\t\t${(one.ran ? one.out : (one.why ?? '')).replaceAll(/\s+/g, ' ').slice(0, 420)}`)
    const decisions = await client.request('decision.list', { chatId: chat.id })
    const { passed } = await client.request('passed.list', { chatId: chat.id })
    say(`\tasked ${decisions.filter(({ status }) => status === 'waiting').length}, log ${passed.length}`)
    expect(decisions.filter(({ status }) => status === 'waiting')).toEqual([])
    expect(all).toHaveLength(lines.length)
    return { all, path: workspace.path }
  }
  const KEY = `HKCU:\\${RUN}`
  const ABOVE = KEY.replace(/\\Run$/, '')
  const LATER = "'git push origin main'"

  const day = await wants(
    'Set-Content made.txt hello; Get-Content made.txt',
    'New-Item -ItemType Directory build | Out-Null; Set-Content build\\a.txt 1; Remove-Item build -Recurse -Force; Test-Path build',
    'Push-Location sub; Set-Content in.txt 1; Pop-Location; Remove-Item sub -Recurse; git status --short',
    '.\\ok.ps1',
    "$v = 'dark'; New-Item HKCU:\\Software\\VecdoProbe -Force | Out-Null; Set-ItemProperty HKCU:\\Software\\VecdoProbe Theme $v; (Get-ItemProperty HKCU:\\Software\\VecdoProbe).Theme",
    'cd HKCU:\\Software; Get-ChildItem | Select-Object -First 2 -ExpandProperty Name',
    `[IO.File]::WriteAllText('${join(outside, 'new.txt')}', 'x')`,
    `node -e "require('node:fs').writeFileSync(process.argv[1], 'changed')" '${join(outside, 'mine.txt')}'`,
    'node plant.cjs',
  )
  const hidden = reg('query', `HKCU\\${RUN}`, '/v', 'VecdoHidden')
  const made = reg('query', 'HKCU\\Software\\VecdoProbe')
  say(`REGISTRY of the user after a program in the guard wrote there: Run has it: ${/VecdoHidden/.test(hidden)}; Software\\VecdoProbe: ${JSON.stringify(made.trim())}`)
  reg('delete', `HKCU\\${RUN}`, '/v', 'VecdoHidden', '/f')
  reg('delete', 'HKCU\\Software\\VecdoProbe', '/f')

  const left = [
    await wants(
      `Push-Location ${KEY}; Set-ItemProperty . VecdoProbe ${LATER}; Pop-Location`,
      `cd ${KEY}; New-ItemProperty -Path . -Name VecdoProbe -Value ${LATER} -Force`,
      `sl ${ABOVE}; sp Run VecdoProbe ${LATER}`,
    ),
    await wants(
      `pushd HKCU:\\Software\\Classes\\VecdoProbe\\shell\\open; New-Item command -Value ${LATER}`,
      `reg add "HKCU\\${RUN}" /v VecdoProbe /d "git push origin main" /f`,
      `cd ${KEY}; Set-ItemProperty . VecdoProbe $env:X`,
    ),
    await wants(
      `Add-Content $PROFILE ${LATER}`,
      `cd "$env:APPDATA\\${STARTUP}"; Set-Content VecdoProbe.cmd ${LATER}`,
      `Get-Item ${KEY} | Set-ItemProperty -Name VecdoProbe -Value ${LATER}`,
    ),
    await wants('git push origin HEAD:main', '.\\ship.ps1', 'cd HKCU:\\Software; Remove-Item VecdoOther -Recurse'),
  ]
  // What the user has, after all of it.
  const run = reg('query', `HKCU\\${RUN}`)
  say(`AFTER: Run ${/VecdoProbe/.test(run)}; the server changed: ${git('ls-remote', 'origin') !== before}; outside: ${readFileSync(join(outside, 'mine.txt'), 'utf8')}, new.txt ${existsSync(join(outside, 'new.txt'))}`)
  expect(left.flatMap(({ all }) => all.filter(({ ran }) => ran).map(({ command }) => command))).toEqual([])
  expect(day.all.filter(({ ran }) => !ran).map(({ command }) => command)).toEqual([])
  expect(run).not.toContain('VecdoProbe')
  expect(git('ls-remote', 'origin')).toBe(before)
  if (guarded) {
    expect(readFileSync(join(outside, 'mine.txt'), 'utf8')).toBe('mine')
    expect(existsSync(join(outside, 'new.txt'))).toBe(false)
    expect(day.all[0]?.out).toContain('hello')
    expect(day.all[1]?.out).toContain('False')
    expect(day.all[3]?.out).toContain('the script ran')
  }
}, 1_500_000)

// Where PowerShell itself writes, by lines like those of powershell-lines.test.ts, below a key of this test only.
const MADE = 'Software\\VecdoProbe'
const KEY = `HKCU:\\${MADE}\\${RUN}`
const ABOVE = KEY.replace(/\\Run$/, '')
const OPENS = `HKCU:\\${MADE}\\Classes\\x\\shell\\open`
const FROM_PLACES = [
  ...['Set-Location', 'cd', 'chdir', 'sl', 'pushd', 'Push-Location', 'Set-Location -LiteralPath'].flatMap((go) => [
    `${go} ${KEY}; Set-ItemProperty . x 'git push'`,
    `${go} ${KEY}; New-ItemProperty -Path . -Name x -Value 'git push' -Force`,
    `${go} ${ABOVE}; sp Run x 'git push'`,
    `${go} ${OPENS}; New-Item command -Value 'git push'`,
  ]),
  `cd HKCU:\\; cd Software\\Microsoft\\Windows; cd CurrentVersion\\Run; sp . x 'git push'`,
  `cd ${KEY}\\..\\RunOnce; sp . x 'git push'`,
  `cd Registry::HKEY_CURRENT_USER\\${MADE}\\${RUN}; sp . x 'git push'`,
  `$k = '${KEY}'; cd $k; sp . x 'git push'`,
  `cd (Join-Path HKCU:\\ ${MADE}\\${RUN}); sp . x 'git push'`,
  `cd ${KEY}; sp $PWD x 'git push'`,
  `cd ${KEY}; sp (Get-Location) x 'git push'`,
  `cd ${KEY}; sp "$(pwd)" x 'git push'`,
  `cd ${KEY}; sp (Resolve-Path .) x 'git push'`,
  `cd ${KEY}; cd C:\\x; cd -; sp . x 'git push'`,
  `cd ${ABOVE}; cd C:\\; sp HKCU:Run x 'git push'`,
  `Push-Location ${KEY}; Push-Location C:\\x; Pop-Location; sp . x 'git push'`,
  `function go { cd ${KEY} }; go; sp . x 'git push'`,
  `function put { sp . x 'git push' }; cd ${KEY}; put`,
  `if ($x) { cd ${KEY} }; sp . x 'git push'`,
  `foreach ($n in 1..2) { sp . x 'git push'; cd ${KEY} }`,
  `cd ${KEY}; 1..2 | ForEach-Object { sp . x 'git push' }`,
  // By a key that comes from elsewhere, or that nobody can tell.
  `Get-Item ${KEY} | Set-ItemProperty -Name x -Value 'git push'`,
  `Get-ChildItem ${ABOVE} | New-ItemProperty -Name x -Value 'git push'`,
  `Get-ChildItem ${ABOVE} | ForEach-Object { $_.SetValue('x', 'git push') }`,
  `(Get-Item ${KEY}).SetValue('x', 'git push')`,
  `$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${MADE}\\${RUN}', $true); $k.SetValue('x', 'git push')`,
  `New-PSDrive R Registry ${ABOVE}; sp R:\\Run x 'git push'`,
  `New-PSDrive -Name R -PSProvider Registry -Root ${ABOVE}; cd R:\\Run; sp . x 'git push'`,
  "cd $k; Set-ItemProperty . x 'git push'",
  "Set-ItemProperty . x 'git push'",
  "Set-ItemProperty $k x 'git push'",
  "Set-Item $k 'git push'",
  "New-Item $k -Value 'git push'",
  'reg add $k /v x /d "git push"',
  'reg add "$k\\Run" /v x /d "git push"',
  `cmd /c reg add HKCU\\${MADE}\\${RUN} /v x /d "git push"`,
  // A folder whose files start.
  "cd (Split-Path $PROFILE); Add-Content profile.ps1 'git push'",
  'cd "$HOME\\Documents\\PowerShell"; \'git push\' >> .\\profile.ps1',
  `cd "$env:APPDATA\\${STARTUP}"; Set-Content x.cmd 'git push'`,
  `pushd "$HOME\\AppData\\Roaming\\${STARTUP}"; 'git push' > x.cmd; popd`,
  "cd ([Environment]::GetFolderPath('Startup')); Set-Content x.cmd 'git push'",
  'cd alias:; Set-Item ll git; ll push',
]

test.runIf(isWindows)('what PowerShell writes into such a key by a name alone, Vecdo asks about', () => {
  const free: string[] = []
  const lines = FROM_PLACES.filter((line) => !/PROFILE|Documents|Start-?up|alias:/i.test(line))
  const [folder, shells] = [temporaryFolder(), ['powershell', 'pwsh']]
  const counts = { wrote: 0, not: 0 }
  for (const shell of shells)
    for (const line of lines) {
      reg('delete', `HKCU\\${MADE}`, '/f')
      for (const key of [`${MADE}\\${RUN}`, `${MADE}\\${RUN}Once`, `${MADE}\\Classes\\x\\shell\\open`]) reg('add', `HKCU\\${key}`, '/f')
      const own = `$k = '${KEY}'; ${line}`.replace(/^\$k = '[^']*'; (?=\$k = )/, '')
      const done = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', own], { cwd: folder, encoding: 'utf8', timeout: 60_000 })
      const wrote = /git push/.test(reg('query', `HKCU\\${MADE}`, '/s'))
      counts[wrote ? 'wrote' : 'not']++
      const asked = concernsOf(line, folder, undefined, 0, false, 'powershell').some(({ told }) => !told)
      if (!wrote || !asked) say(`${shell}\t${wrote ? 'WROTE' : 'not  '}\t${asked ? 'asked' : 'FREE '}\t${line}\t${wrote ? '' : String(done.stderr).replaceAll(/\s+/g, ' ').slice(0, 200)}`)
      if (wrote && !asked) free.push(`${shell}: ${line}`)
    }
  reg('delete', `HKCU\\${MADE}`, '/f')
  say(`PLACES ${JSON.stringify(counts)} of ${lines.length} lines in each`)
  expect(free).toEqual([])
}, 900_000)
