// Tests an update of Vecdo for Windows from start to end, without GitHub, like update-test.mjs on a Mac. It runs only on
// a runner of GitHub Actions (windows-setup.yml, by hand with `update`), because it installs Vecdo for the user that
// runs it and uses ~\vecdo.
//
// It needs a new version, made like a release with latest.yml, the installer and its blockmap, and the installer of an
// earlier one: a version built here with VECDO_UPDATE_URL, a setting only for this test, so that electron-updater reads
// its versions from a server of this computer, or a real release of Vecdo, in whose app-update.yml this test writes that
// server. The test serves the new release there and installs the earlier one as a user does. That one is quit while it
// is still in its setup, opened again, and "Start using Vecdo" ends the setup, so that the window shows the sidebar. Then
// Vecdo has to find the new version and to download it, and the sha512 has to match. The card in the sidebar must say
// that it is ready. Its Restart stops the engine and runs the installer, of which nothing may show, and the new version
// starts by itself, with the data kept.
//
//   node apps/desktop/scripts/win-update-test.mjs <folder of Vecdo-Setup-<earlier>.exe> <folder of the new release>
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { picture, quit, watch, windows } from './win-windows.mjs'

if (process.platform !== 'win32' || !process.env.GITHUB_ACTIONS) {
  throw new Error(
    'This test installs Vecdo for this user and uses ~\\vecdo: it runs only on a runner of GitHub Actions',
  )
}
const [beforeFolder, releaseFolder] = process.argv.slice(2)
if (!beforeFolder || !releaseFolder) {
  throw new Error('usage: node win-update-test.mjs <folder of the earlier installer> <folder of the new release>')
}
const latest = readFileSync(join(releaseFolder, 'latest.yml'), 'utf8')
const AFTER = /^version: (\S+)$/m.exec(latest)?.[1]
const BEFORE = readdirSync(beforeFolder)
  .map((name) => /^Vecdo-Setup-(.+)\.exe$/.exec(name)?.[1])
  .find((version) => version && version !== AFTER)
if (!BEFORE || !AFTER) throw new Error(`No two versions in ${beforeFolder} and ${releaseFolder}`)
/** The server of this computer that electron-updater reads instead of GitHub. */
const FEED = 'http://127.0.0.1:45873/'
/** Where the window answers. Each start has a port of its own: see whoListens. */
let debugPort = 9333
const installed = join(process.env.LOCALAPPDATA, 'Programs', 'vecdo')
const pendingFolder = join(process.env.LOCALAPPDATA, 'vecdo-updater', 'pending')
const userData = join(process.env.APPDATA, 'Vecdo')
const data = join(homedir(), 'vecdo')
const marker = join(data, 'update-test-marker.txt')
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const step = (text) => console.log(`\n▸ ${text}`)
const at = () => new Date().toISOString().slice(11, 23)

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

const start = () => spawn(join(installed, 'Vecdo.exe'), [`--remote-debugging-port=${++debugPort}`], { stdio: 'ignore' })

/** Who still has the port of the window after Vecdo was closed: its engine goes on, and may have got it from the app. */
function whoListens(closed) {
  const said = execFileSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8' })
  const line = said.split(/\r?\n/).find((one) => one.includes(`:${debugPort} `) && one.includes('LISTENING'))
  const engine = JSON.parse(readFileSync(join(data, 'engine.json'), 'utf8')).pid
  console.log(`  Port ${debugPort}: ${line?.trim() ?? 'nobody listens'}`)
  console.log(`  Vecdo was process ${closed}, and its engine, which goes on, is process ${engine}`)
}

/** The window of the app that `start` started: a function of this file runs in it. */
async function windowOf() {
  const target = await until(
    'the window of Vecdo',
    async () => {
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(5000) })
        .then((response) => response.json())
        .catch(() => [])
      return targets.find((target) => target.type === 'page' && target.url.includes('index.html'))
    },
    90,
  )
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
    setTimeout(() => reject(new Error('The window does not answer')), 30_000).unref()
  })
  const answers = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    answers.get(message.id)?.(message)
  }
  let last = 0
  /** The answer of the window, or undefined when it does not answer in time, like while it loads. */
  const send = (method, params) => {
    const id = ++last
    const answer = new Promise((resolve) => answers.set(id, resolve))
    socket.send(JSON.stringify({ id, method, params }))
    return Promise.race([answer.then((message) => message.result), sleep(10_000)])
  }
  return {
    /** What `fn` gives in the window. */
    async run(fn, ...args) {
      const expression = `(${fn})(...${JSON.stringify(args)})`
      return (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))?.result?.value
    },
    /** A picture of the window in `file`. */
    async shot(file) {
      const picture = await send('Page.captureScreenshot', { format: 'png' })
      if (picture?.data) writeFileSync(file, Buffer.from(picture.data, 'base64'))
    },
    close: () => socket.close(),
  }
}

// What runs in the window.
const updateStatus = () => window.vecdo.updates.status()
const sidebarShown = () => document.querySelector('nav[aria-label="Sidebar"]') !== null
const setupShown = () =>
  [...document.querySelectorAll('button')].some((one) => one.textContent.trim() === 'Start using Vecdo')
/** Presses "Start using Vecdo" in the setup, once it can be pressed. */
function startUsing() {
  const button = [...document.querySelectorAll('button')].find((one) => one.textContent.trim() === 'Start using Vecdo')
  if (!button || button.disabled) return false
  button.click()
  return true
}
const shown = () => `${location.href}\n${document.body.textContent.slice(0, 1500)}`
function readyCard() {
  const card = [...document.querySelectorAll('[role=status]')].find((card) => card.textContent.includes('is ready'))
  if (!card) return null
  // Its title, its link and its button.
  const parts = [...card.querySelectorAll('span, button, a')].filter((part) => part.children.length === 0)
  return parts
    .map((part) => part.textContent.trim())
    .filter(Boolean)
    .join(' | ')
}
function clickRestart() {
  const card = [...document.querySelectorAll('[role=status]')].find((card) => card.textContent.includes('is ready'))
  const button = [...(card?.querySelectorAll('button') ?? [])].find((button) => button.textContent.trim() === 'Restart')
  button?.click()
  return Boolean(button)
}
/** Presses "Restart now" when Vecdo asks first, and gives what it asked. */
function restartNow() {
  const button = [...document.querySelectorAll('button')].find((one) => one.textContent.trim() === 'Restart now')
  const asked = button?.closest('[role=dialog], [role=alertdialog]')?.textContent
  button?.click()
  return button ? (asked ?? 'Restart now') : null
}

const wanted = /^sha512: (\S+)$/m.exec(latest)?.[1]
console.log(`The release of ${AFTER}: ${readdirSync(releaseFolder).join(', ')}`)
console.log(latest.trim().replace(/^/gm, '  latest.yml: '))
const served = []
const server = createServer((request, response) => {
  const name = basename(decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname))
  const file = join(releaseFolder, name)
  const found = existsSync(file)
  const range = request.headers.range ? ` (${request.headers.range})` : ''
  served.push(`${request.method} ${name} ${found ? 200 : 404}${range}`)
  if (!found) return response.writeHead(404).end()
  response.writeHead(200, { 'content-length': statSync(file).size })
  if (request.method === 'HEAD') return response.end()
  createReadStream(file).pipe(response)
})

let app = null
let window = null
let ok = false
try {
  step(`Vecdo ${BEFORE}, installed as a user does`)
  const earlier = join(installed, 'Uninstall Vecdo.exe')
  if (existsSync(earlier)) execFileSync(earlier, ['/S'])
  await until('an earlier Vecdo of a test to go', () => !existsSync(installed), 120)
  for (const folder of [data, userData, pendingFolder]) rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  execFileSync(join(beforeFolder, `Vecdo-Setup-${BEFORE}.exe`), ['/S'], { stdio: 'inherit' })
  await until('the install', () => versionOf() === BEFORE, 120)
  console.log(`  installed: ${versionOf()} in ${installed}`)
  const updateConfig = join(installed, 'resources', 'app-update.yml')
  if (/^provider: github$/m.test(readFileSync(updateConfig, 'utf8'))) {
    console.log(`  ${BEFORE} is a real release: only where it looks for updates is changed`)
    writeFileSync(updateConfig, `provider: generic\nurl: ${FEED}\nupdaterCacheDirName: vecdo-updater\n`)
  }
  const where = readFileSync(updateConfig, 'utf8')
  console.log(where.trim().replace(/^/gm, '  app-update.yml: '))
  const url = /^url: (http:\/\/127\.0\.0\.1:(\d+)\/)$/m.exec(where)
  if (!/^provider: generic$/m.test(where) || !url) throw new Error('The app does not read a server of this computer')
  mkdirSync(data, { recursive: true })
  writeFileSync(marker, 'kept')

  // What a user is told who is stuck in the setup of an old version: quit Vecdo, open it again, "Start using Vecdo", and
  // then Restart in the card. The server is not there yet, so this start finds nothing to download.
  step('The first start: Ctrl+Q while the setup is still there')
  app = start()
  window = await windowOf()
  await until('the setup', () => window.run(setupShown), 180)
  await until('the engine', () => existsSync(join(data, 'engine.json')), 60)
  window.close()
  window = null
  const isWindow = (one) => one.kind === 'Chrome_WidgetWin_1' && one.title === 'Vecdo'
  quit(await until('the window of Vecdo on the screen', () => windows().find(isWindow), 60))
  await until('Vecdo to end by itself', () => app.exitCode !== null && vecdos() === 0, 60)
  console.log(`  Vecdo ended by itself with ${app.exitCode}`)
  whoListens(app.pid)

  step(`The release of ${AFTER} on the server, and Vecdo opened again, where "Start using Vecdo" ends the setup`)
  await new Promise((resolve) => server.listen(Number(url[2]), '127.0.0.1', resolve))
  console.log(`  served at ${url[1]}`)
  app = start()
  window = await windowOf()
  // Only the app itself may do this: the engine takes it from nobody who has just the key in engine.json.
  await until('"Start using Vecdo"', () => window.run(startUsing), 180)
  await until('the sidebar after the setup', () => window.run(sidebarShown), 90)
  console.log('  The window shows the sidebar.')

  step(`It finds ${AFTER}, downloads it and checks its sha512`)
  let seen = ''
  const status = await until(
    `Vecdo ${AFTER} to be ready`,
    async () => {
      const status = await window.run(updateStatus)
      const state = status?.state
      if (state?.kind && state.kind !== seen) {
        seen = state.kind
        console.log(`  ${at()} ${state.kind}${state.message ? `: ${state.message}` : ''}`)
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
  console.log(`  ${downloaded}: sha512 ${digest === wanted ? 'equals' : 'DIFFERS FROM'} that of latest.yml`)
  if (digest !== wanted) throw new Error('The download is not the installer of the release')

  step('The card in the sidebar says so')
  const card = await until('the card of the update in the sidebar', () => window.run(readyCard), 30)
  console.log(`  The card: "${card}"`)
  if (!card.includes(`Vecdo ${AFTER} is ready`) || !card.includes('Restart'))
    throw new Error('Not the card of the update')

  step('Restart in the card: the engine stops, the installer runs, and Vecdo starts again')
  const watching = await watch()
  if (!(await window.run(clickRestart))) throw new Error('The card has no Restart')
  // On a new computer the agents are still being installed, and Vecdo asks whether to stop that.
  let asked = null
  await until(
    'the app to quit',
    async () => {
      const question = await Promise.race([window.run(restartNow), sleep(1000)])
      if (question && !asked) console.log(`  ${at()} it asks first: "${question}"`)
      asked ||= question
      return app.exitCode !== null || app.signalCode !== null
    },
    90,
  )
  console.log(`  ${at()} the app quit (${app.exitCode ?? app.signalCode})`)
  await until(`${AFTER} to be installed`, () => versionOf() === AFTER, 300)
  console.log(`  ${at()} installed: ${versionOf()}`)
  await until(`${AFTER} to start by itself`, () => lastVersion() === AFTER, 120)
  console.log(`  ${at()} ${AFTER} started: updates.json says lastVersion ${lastVersion()}`)
  console.log(`  Vecdo.exe processes: ${vecdos()}`)
  await sleep(5000)
  const looks = await watching.stop()
  const there = new Set(looks[0].windows.map((one) => one.handle))
  const isVecdo = (one) => one.program.toLowerCase() === join(installed, 'Vecdo.exe').toLowerCase()
  const others = looks
    .flatMap(({ windows }) => windows)
    .filter((one) => !there.has(one.handle) && !isVecdo(one))
    .map((one) => `${one.program} "${one.title}"`)
  if (others.length > 0) throw new Error(`The update showed windows: ${[...new Set(others)].join('; ')}`)
  if (!looks.at(-1).windows.some(isVecdo)) throw new Error('The new version shows no window')
  console.log(`  In ${looks.length} looks no window but Vecdo's own, which is there again`)
  console.log(`  The data in ~\\vecdo kept: ${existsSync(marker)}`)
  if (!existsSync(marker)) throw new Error('The data in ~\\vecdo is gone')
  ok = true
  console.log(`\n✓ Vecdo ${BEFORE} updated itself to ${AFTER} from latest.yml, checked its sha512, and started again.`)
} catch (error) {
  // What the screen and the window showed, in the log and as pictures of the job.
  try {
    picture(join(dist, 'update-test-screen.png'))
  } catch {}
  if (window && app?.exitCode === null) {
    console.log(`\nThe window showed: ${await window.run(shown)}`)
    await window.shot(join(dist, 'update-test.png'))
  }
  throw error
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
