import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'vitest'
import { windowsGuard } from '../src/guard.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

const helper = windowsHelper() as string
const report = join(process.env.RUNNER_TEMP ?? '.', 'probe.txt')
const say = (text: string) => writeFileSync(report, `${text}\n`, { flag: 'a' })

const cmd = [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), '/d', '/c', 'exit 0']
const ended = ([file = '', ...args]: string[]) => {
  const at = Date.now()
  const { status, stdout, stderr } = spawnSync(file, args, { encoding: 'utf8', windowsHide: true })
  return `${status} ${Date.now() - at}ms ${stdout.trim()} ${stderr.trim()}`
}
const opens = (path: string) => {
  try {
    closeSync(openSync(path, 'r'))
    return 'opens'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code
  }
}

test('probe', async () => {
  say(`Windows ${release()} ${execFileSync('cmd.exe', ['/c', 'ver'], { encoding: 'utf8' }).trim()}`)
  const server = createServer((_, answer) =>
    answer.writeHead(200, { 'set-cookie': 'a=b; Max-Age=99999', 'content-type': 'text/html' }).end('<p>hi'),
  )
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const stop = (child: ChildProcess) =>
    spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
  const locked = (folder: string, deep = 0): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) return deep < 3 ? locked(path, deep + 1) : []
      const how = opens(path)
      return how === 'opens' ? [] : [`${path} ${how}`]
    })
  for (const [name, data, exe] of [
    [
      'Firefox',
      'AppData/Roaming/Mozilla/Firefox/Profiles/a.default',
      'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
    ],
    [
      'Edge',
      'AppData/Local/Microsoft/Edge/User Data',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    ],
    ['Chrome', 'AppData/Local/Google/Chrome/User Data', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
  ] as const) {
    if (!existsSync(exe)) {
      say(`${name} is not there`)
      continue
    }
    const home = temporaryFolder()
    mkdirSync(join(home, data), { recursive: true })
    const child = spawn(
      exe,
      name === 'Firefox'
        ? ['-headless', '-no-remote', '-profile', join(home, data), url]
        : ['--headless=new', '--no-first-run', `--user-data-dir=${join(home, data)}`, '--remote-debugging-port=0', url],
      { stdio: 'ignore' },
    )
    await sleep(12_000)
    const guard = windowsGuard(helper, join(temporaryFolder(), 'policies'), home)
    say(`${name} runs, files that do not open: ${JSON.stringify(locked(join(home, data)))}`)
    say(`${name} runs: guard ${ended(guard(cmd, []))}`)
    const kept =
      name === 'Firefox' ? join(home, data, 'cookies.sqlite') : join(home, data, 'Default', 'Network', 'Cookies')
    const reads = [
      process.execPath,
      '-e',
      `try{require('node:fs').readFileSync(${JSON.stringify(kept)});console.log('READ')}catch(e){console.log(e.code)}`,
    ]
    say(`${name} runs: an agent reads its cookies: ${ended(guard(reads, []))}`)
    stop(child)
    await sleep(3_000)
    say(`${name} ended: guard ${ended(guard(cmd, []))}`)
    say(`${name} ended: the user reads them: ${opens(kept)}; an agent: ${ended(guard(reads, []))}`)
  }
  {
    const home = temporaryFolder()
    const app = temporaryFolder()
    writeFileSync(join(app, 'package.json'), '{"name":"probe","main":"main.js"}')
    writeFileSync(
      join(app, 'main.js'),
      `const {app,session}=require('electron');app.setPath('userData',${JSON.stringify(join(home, 'AppData/Roaming/Vecdo'))});app.whenReady().then(async()=>{for(const s of [session.defaultSession,session.fromPartition('persist:vecdo-browser')]){await s.cookies.set({url:'https://a.example',name:'a',value:'b',expirationDate:Date.now()/1000+9999});await s.cookies.flushStore()}})`,
    )
    let exe = ''
    try {
      exe = execFileSync(process.execPath, ['-p', "require('electron')"], {
        cwd: join(import.meta.dirname, '../../desktop'),
        encoding: 'utf8',
      }).trim()
    } catch (error) {
      say(`no Electron: ${String(error).slice(0, 300)}`)
    }
    if (exe && existsSync(exe)) {
      const child = spawn(exe, [app], { stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } })
      await sleep(12_000)
      const data = join(home, 'AppData/Roaming/Vecdo')
      const guard = windowsGuard(helper, join(temporaryFolder(), 'policies'), home)
      say(`Electron runs, files that do not open: ${existsSync(data) ? JSON.stringify(locked(data)) : 'no data'}`)
      say(`Electron runs: guard ${ended(guard(cmd, []))}`)
      stop(child)
      await sleep(3_000)
      say(`Electron ended: guard ${ended(guard(cmd, []))}`)
    }
  }
  server.close()
}, 600_000)
