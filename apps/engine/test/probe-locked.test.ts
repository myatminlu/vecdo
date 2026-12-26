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

const put = (path: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, 'x')
  return path
}

/** Holds a file as another program with this sharing, until it is let go. */
async function hold(path: string, share: string) {
  const script = `$f=[IO.File]::Open('${path}','Open','ReadWrite','${share}'); [Console]::Out.WriteLine('held'); [Console]::In.ReadLine() | Out-Null; $f.Close()`
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], { stdio: ['pipe', 'pipe', 'inherit'] })
  await new Promise((done) => child.stdout.once('data', done))
  return async () => {
    child.stdin.end('\n')
    await new Promise((done) => child.once('close', done))
  }
}

const cmd = [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), '/d', '/c', 'exit 0']
const ended = ([file = '', ...args]: string[]) => {
  const at = Date.now()
  const { status, stdout, stderr } = spawnSync(file, args, { encoding: 'utf8', windowsHide: true })
  return `${status} ${Date.now() - at}ms ${stdout.trim()} ${stderr.trim()}`
}
let n = 0
const withPolicy = (policy: object, command: string[]) => {
  const file = join(temporaryFolder(), `p${n++}.json`)
  writeFileSync(file, JSON.stringify({ writable: [], closed: [], unreadable: [], ...policy }))
  return [helper, 'run', '--guard', file, '--', ...command]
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
  const chrome = 'AppData/Local/Google/Chrome/User Data/Default/Network/Cookies'
  for (const share of ['None', 'Read', 'ReadWrite', 'Read, Delete', 'ReadWrite, Delete']) {
    const home = temporaryFolder()
    const path = put(join(home, chrome))
    const guard = windowsGuard(helper, join(temporaryFolder(), 'policies'), home)
    say(`cookies free: ${ended(guard(cmd, []))}`)
    const free = await hold(path, share)
    say(`cookies held, share ${share}: node ${opens(path)}; guard ${ended(guard(cmd, []))}`)
    await free()
    say(`cookies let go: ${ended(guard(cmd, []))}`)
  }
  {
    const root = temporaryFolder()
    const path = put(join(root, 'Network', 'Cookies'))
    const free = await hold(path, 'None')
    const folder = dirname(path)
    say(`held, its folder denied: ${ended(withPolicy({ writable: [root], unreadable: [folder] }, cmd))}`)
    say(`held, two folders up denied: ${ended(withPolicy({ unreadable: [root] }, cmd))}`)
    say(`held, file closed (read only): ${ended(withPolicy({ writable: [root], closed: [path] }, cmd))}`)
    say(`held, file writable: ${ended(withPolicy({ writable: [path] }, cmd))}`)
    say(`held, folder writable: ${ended(withPolicy({ writable: [root] }, cmd))}`)
    say(`held, file and folder denied: ${ended(withPolicy({ writable: [root], unreadable: [folder, path] }, cmd))}`)
    const read = `const fs=require('node:fs');const t=(p)=>{try{return fs.readFileSync(p,'utf8')}catch(e){return e.code}};const go=()=>console.log(t(${JSON.stringify(path)}),(()=>{try{return fs.readdirSync(${JSON.stringify(folder)}).join()}catch(e){return e.code}})());go();setTimeout(go,8000)`
    const [file = '', ...args] = withPolicy({ writable: [root], unreadable: [folder] }, [process.execPath, '-e', read])
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.stderr.on('data', (chunk) => (out += chunk))
    await sleep(4_000)
    await free()
    await new Promise((done) => child.once('close', done))
    say(`folder denied while held, read before and after it is let go: ${JSON.stringify(out)}`)
  }
  {
    // Many starts at once with the same denied files.
    const home = temporaryFolder()
    put(join(home, chrome))
    put(join(home, 'AppData/Local/Google/Chrome/User Data/Local State'))
    const guard = windowsGuard(helper, join(temporaryFolder(), 'policies'), home)
    const all: Record<string, number> = {}
    for (let round = 0; round < 6; round++) {
      await Promise.all(
        Array.from({ length: 8 }, () => {
          const [file = '', ...args] = guard(cmd, [])
          return new Promise<void>((done) => {
            const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] })
            let out = ''
            child.stderr.on('data', (chunk) => (out += chunk))
            child.once('close', (code) => {
              const key = `${code} ${out.trim()}`
              all[key] = (all[key] ?? 0) + 1
              done()
            })
          })
        }),
      )
    }
    say(`48 starts, 8 at once: ${JSON.stringify(all)}`)
  }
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
    ['Edge', 'AppData/Local/Microsoft/Edge/User Data', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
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
      ['--headless=new', '--no-first-run', `--user-data-dir=${join(home, data)}`, '--remote-debugging-port=0', url],
      { stdio: 'ignore' },
    )
    await sleep(20_000)
    const guard = windowsGuard(helper, join(temporaryFolder(), 'policies'), home)
    say(`${name} runs, files that do not open: ${JSON.stringify(locked(join(home, data)))}`)
    say(`${name} runs: guard ${ended(guard(cmd, []))}`)
    stop(child)
    await sleep(3_000)
    say(`${name} ended: guard ${ended(guard(cmd, []))}`)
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
      await sleep(20_000)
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
