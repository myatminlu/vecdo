// PROBE: an update on Windows from start to end, without GitHub, like update-test.mjs on a Mac. Vecdo 0.1.0 is built
// with VECDO_UPDATE_URL, so that electron-updater reads its versions from a server of this computer, and installed. The
// server has the release of 0.1.1: latest.yml, the installer and its blockmap, made by win.mjs like a release. Vecdo
// starts, finds 0.1.1, downloads it and checks its sha512. Then Restart, through window.vecdo.updates.restart, which the
// buttons call, stops the engine, runs the installer and starts the new version.
//
//   node scripts/win-update-test.mjs <folder of Vecdo-Setup-0.1.0.exe> <folder of the release of 0.1.1> <port>
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const [beforeFolder, releaseFolder, port] = process.argv.slice(2)
const [BEFORE, AFTER] = ['0.1.0', '0.1.1']
const DEBUG_PORT = 9333
const installed = join(process.env.LOCALAPPDATA, 'Programs', 'vecdo')
const pendingFolder = join(process.env.LOCALAPPDATA, 'vecdo-updater', 'pending')
const userData = join(process.env.APPDATA, 'Vecdo')
const data = join(homedir(), 'vecdo')
const marker = join(data, 'update-test-marker.txt')
const step = (text) => console.log(`\n▸ ${text}`)

const versionOf = () => {
  try {
    return JSON.parse(readFileSync(join(installed, 'resources', 'app', 'package.json'), 'utf8')).version
  } catch {
    return null
  }
}
const lastVersion = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'updates.json'), 'utf8')).lastVersion
  } catch {
    return null
  }
}
const vecdos = () =>
  execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq Vecdo.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((line) => line.startsWith('"Vecdo.exe"')).length

/** Waits until `check` gives something, or says what it waited for. */
async function until(what, check, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
    const found = await check()
    if (found) return found
  }
  throw new Error(`Waited ${seconds} s for ${what}`)
}

/** JavaScript in the window of the app, which was started with --remote-debugging-port. */
async function windowOf() {
  const target = await until(
    'the window of Vecdo',
    async () => {
      const targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then(
        (response) => response.json(),
        () => [],
      )
      return targets.find((target) => target.type === 'page' && target.url.includes('index.html'))
    },
    90,
  )
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  const answers = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    answers.get(message.id)?.(message)
  }
  let last = 0
  return {
    run(expression) {
      const id = ++last
      const answer = new Promise((resolve) => answers.set(id, resolve))
      const params = { expression, returnByValue: true, awaitPromise: true }
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params }))
      return answer.then((message) => message.result?.result?.value)
    },
    close: () => socket.close(),
  }
}

const served = []
const server = createServer((request, response) => {
  const name = basename(decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname))
  const file = join(releaseFolder, name)
  const found = existsSync(file)
  served.push(
    `${request.method} ${name} ${found ? 200 : 404}${request.headers.range ? ` (${request.headers.range})` : ''}`,
  )
  if (!found) return response.writeHead(404).end()
  response.writeHead(200, { 'content-length': statSync(file).size })
  if (request.method === 'HEAD') return response.end()
  createReadStream(file).pipe(response)
})
await new Promise((resolve) => server.listen(Number(port), '127.0.0.1', resolve))
const latest = readFileSync(join(releaseFolder, 'latest.yml'), 'utf8')
const wanted = /^sha512: (\S+)$/m.exec(latest)?.[1]
console.log(`The server http://127.0.0.1:${port}/ has ${readdirSync(releaseFolder).join(', ')}`)
console.log(latest.trim().replace(/^/gm, '  latest.yml: '))

let app = null
let ok = false
try {
  step(`Vecdo ${BEFORE}, installed as a user does`)
  execFileSync(join(beforeFolder, `Vecdo-Setup-${BEFORE}.exe`), ['/S'], { stdio: 'inherit' })
  await until('the install', () => versionOf() === BEFORE, 120)
  console.log(`  installed: ${versionOf()} in ${installed}`)
  const where = readFileSync(join(installed, 'resources', 'app-update.yml'), 'utf8')
  console.log(where.trim().replace(/^/gm, '  app-update.yml: '))
  if (!where.includes(`url: http://127.0.0.1:${port}/`)) throw new Error('The app does not read the server of the test')
  mkdirSync(data, { recursive: true })
  writeFileSync(marker, 'kept')

  step(`It starts, finds ${AFTER}, downloads it and checks its sha512`)
  app = spawn(join(installed, 'Vecdo.exe'), [`--remote-debugging-port=${DEBUG_PORT}`], { stdio: 'ignore' })
  const window = await windowOf()
  let seen = ''
  const status = await until(
    `Vecdo ${AFTER} to be ready`,
    async () => {
      const status = await window.run('window.vecdo.updates.status()')
      const state = status?.state
      if (state?.kind && state.kind !== seen) {
        seen = state.kind
        console.log(`  ${new Date().toISOString()} ${state.kind}${state.message ? `: ${state.message}` : ''}`)
      }
      if (state?.kind === 'failed') throw new Error(`The update failed: ${state.message}`)
      return state?.kind === 'ready' ? status : null
    },
    300,
  )
  console.log(`  The app is ${status.version}, and ${status.state.version} is ready.`)
  console.log(served.map((line) => `  served: ${line}`).join('\n'))
  if (status.version !== BEFORE || status.state.version !== AFTER) throw new Error('Not the versions of the test')
  if (!served.includes(`GET Vecdo-Setup-${AFTER}.exe 200`)) throw new Error('It did not download the installer')
  const pending = readdirSync(pendingFolder)
  console.log(`  ${pendingFolder}: ${pending.join(', ')}`)
  const downloaded = pending.find((name) => name.endsWith('.exe'))
  const digest = createHash('sha512')
    .update(readFileSync(join(pendingFolder, downloaded)))
    .digest('base64')
  console.log(`  ${downloaded}: sha512 ${digest === wanted ? 'equals' : 'DIFFERS FROM'} latest.yml`)
  if (digest !== wanted) throw new Error('The download is not the installer of the release')
  const said = await window.run(`document.body.innerText.includes(${JSON.stringify(`Vecdo ${AFTER} is ready`)})`)
  console.log(`  The window says "Vecdo ${AFTER} is ready": ${said}`)

  step('Restart, like its buttons: the engine stops, the installer runs, and Vecdo starts again')
  void window.run("window.vecdo.updates.restart('now')")
  await until('the app to quit', () => app.exitCode !== null || app.signalCode !== null, 90)
  console.log(`  ${new Date().toISOString()} the app quit (${app.exitCode ?? app.signalCode})`)
  await until(`${AFTER} to be installed`, () => versionOf() === AFTER, 300)
  console.log(`  ${new Date().toISOString()} installed: ${versionOf()}`)
  await until(`${AFTER} to start by itself`, () => lastVersion() === AFTER, 120)
  console.log(`  ${new Date().toISOString()} ${AFTER} started: updates.json says lastVersion ${lastVersion()}`)
  console.log(`  Vecdo.exe processes: ${vecdos()}`)
  console.log(`  The data in ~\\vecdo kept: ${existsSync(marker)}`)
  if (!existsSync(marker)) throw new Error('The data in ~\\vecdo is gone')
  ok = true
  console.log(`\n✓ Vecdo ${BEFORE} updated itself to ${AFTER} from latest.yml, checked its sha512, and started again.`)
} finally {
  app?.kill()
  spawnSync('taskkill.exe', ['/IM', 'Vecdo.exe', '/T', '/F'], { stdio: 'ignore' })
  const info = join(data, 'engine.json')
  if (existsSync(info)) {
    const { pid } = JSON.parse(readFileSync(info, 'utf8'))
    spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  }
  server.close()
}
process.exit(ok ? 0 : 1)
