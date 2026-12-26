import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'vitest'
import { keepUnreadable, windowsGuard } from '../src/guard.ts'
import { realPath, windowsPowerShell } from '../src/platform.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

const helper = windowsHelper() as string
const report = join(process.env.RUNNER_TEMP ?? '.', 'held.txt')
const say = (text: string) => writeFileSync(report, `HELD ${text}\n`, { flag: 'a' })
const cmd = [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), '/d', '/c', 'exit 0']
const ended = ([file = '', ...args]: string[]) => {
  const at = Date.now()
  const { status, stderr } = spawnSync(file, args, { encoding: 'utf8', windowsHide: true })
  return `${status} ${Date.now() - at}ms ${stderr.trim().slice(0, 260)}`
}
const opens = (path: string) => {
  try {
    closeSync(openSync(path, 'r'))
    return 'opens'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code
  }
}

/** Holds a file or a folder with these rights and this sharing until it lets go. */
async function hold(path: string, access: number, share: number) {
  const script = `$ProgressPreference = 'SilentlyContinue'
$t = Add-Type -PassThru -Name K -Namespace P -MemberDefinition '[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr p, uint d, uint f, IntPtr t);'
$h = $t::CreateFileW('${path}', [uint32]${access}, [uint32]${share}, [IntPtr]::Zero, 3, 0x02000000, [IntPtr]::Zero)
[Console]::Out.WriteLine("handle $h")
[void][Console]::In.ReadLine()`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const child = spawn(windowsPowerShell(), ['-NoProfile', '-EncodedCommand', encoded], { stdio: 'pipe' })
  const over = new Promise<void>((resolve) => child.once('close', () => resolve()))
  const got = await Promise.race([
    new Promise<string>((resolve) => child.stdout.once('data', (data) => resolve(String(data).trim()))),
    over.then(() => 'ended'),
  ])
  return {
    got,
    letGo: () => {
      child.stdin.end('\n')
      return over
    },
  }
}

test('held', async () => {
  for (const root of ['C:\\', 'D:\\']) {
    if (!existsSync(root)) continue
    const files = readdirSync(root, { withFileTypes: true }).filter((entry) => !entry.isDirectory())
    say(`${root} ${JSON.stringify(files.map((entry) => `${entry.name} ${opens(join(root, entry.name))}`))}`)
  }
  const home = realPath(temporaryFolder())
  const [tool, shut, work] = ['tool', 'shut', 'work'].map((name) => join(home, name)) as [string, string, string]
  for (const folder of [tool, shut, work, join(work, 'kept')]) mkdirSync(folder)
  const file = (path: string) => {
    writeFileSync(path, 'x')
    return path
  }
  const places = {
    'a file on the drive': file('C:\\vecdo-probe-held.bin'),
    'a denied file': file(join(tool, 'login.json')),
    'a denied folder': shut,
    'a file in a denied folder': file(join(shut, 'a')),
    'the workspace': work,
    'a file in the workspace': file(join(work, 'a')),
    'a read-only file in it': file(join(work, 'settings')),
    'a read-only folder in it': join(work, 'kept'),
    'a file in that': file(join(work, 'kept', 'a')),
    'the temporary folder': realPath(tmpdir()),
  }
  keepUnreadable(places['a denied file'], shut)
  const guard = windowsGuard(helper, join(temporaryFolder(), 'policies'), home)
  const start = () => ended(guard(cmd, [work], [places['a read-only file in it'], join(work, 'kept')]))
  say(`nothing held: ${start()}`)
  const ways = {
    alone: [0xc0000000, 0],
    'may delete, shares all': [0x80010000, 7],
    'only reads, shares all': [0x80000000, 7],
  } as const
  for (const [what, path] of Object.entries(places)) {
    for (const [how, [access, share]] of Object.entries(ways)) {
      if (how.startsWith('only') && !what.includes('folder')) continue
      const { got, letGo } = await hold(path, access, share)
      say(`${what}, ${how} (${got}): ${start()}`)
      await letGo()
    }
  }
  say(`nothing held any more: ${start()}`)
  rmSync('C:\\vecdo-probe-held.bin')
}, 300_000)

test('the window of Vecdo', async () => {
  const [home, app] = [temporaryFolder(), temporaryFolder()]
  const data = join(home, 'AppData', 'Roaming', 'Vecdo')
  writeFileSync(join(app, 'package.json'), '{"name":"probe","main":"main.js"}')
  writeFileSync(
    join(app, 'main.js'),
    `const {app,session}=require('electron');app.setPath('userData',${JSON.stringify(data)});app.whenReady().then(async()=>{for(const s of [session.defaultSession,session.fromPartition('persist:vecdo-browser')]){await s.cookies.set({url:'https://a.example',name:'a',value:'b',expirationDate:Date.now()/1000+9999});await s.cookies.flushStore()}})`,
  )
  const exe = execFileSync(process.execPath, ['-p', "require('electron')"], {
    cwd: join(import.meta.dirname, '../../desktop'),
    encoding: 'utf8',
  }).trim()
  const child = spawn(exe, [app], { stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } })
  await sleep(10_000)
  const guard = windowsGuard(helper, join(temporaryFolder(), 'policies'), home)
  const kept = [join(data, 'Network', 'Cookies'), join(data, 'Partitions', 'vecdo-browser', 'Network', 'Cookies')]
  const [, , , policy = ''] = guard(cmd, [])
  const { unreadable } = JSON.parse(readFileSync(policy, 'utf8')) as { unreadable: string[] }
  say(`Electron runs: ${kept.map(opens)}, named: ${unreadable.filter((path) => path.includes('Cookies')).length}`)
  for (let n = 0; n < 3; n++) say(`Electron runs: guard ${ended(guard(cmd, []))}`)
  const script = `for (const path of process.argv.slice(1)) try { require('node:fs').readFileSync(path); console.error('READ') } catch (e) { console.error(e.code) }`
  say(`Electron runs, an agent reads them: ${ended(guard([process.execPath, '-e', script, '--', ...kept], []))}`)
  spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
  await sleep(2_000)
  say(`Electron ended: ${kept.map(opens)}, an agent: ${ended(guard([process.execPath, '-e', script, '--', ...kept], []))}`)
}, 120_000)
