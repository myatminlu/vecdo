// Tests an update from start to end on this Mac, without GitHub. It makes two apps named "Vecdo Update Test", of the
// versions 0.1.0 and 0.1.1, signed like a release but not notarized, and the files of a release of the second with
// update-files.mjs, on a server of this Mac. Then it starts the first, waits until it says that 0.1.1 is ready, clicks
// Restart, and checks that macOS installed 0.1.1 and started it again.
//
//   node scripts/update-test.mjs              # the delta, like a Mac that has the version before; Restart in Settings
//   node scripts/update-test.mjs --full       # the whole app, like a Mac that is further behind
//   node scripts/update-test.mjs --busy now   # a task works: Restart in the sidebar asks, "Restart now", and the
//                                             # task goes on by itself in the new version
//   node scripts/update-test.mjs --busy done  # the same, "When it is done": it restarts once the task has ended
//   node scripts/update-test.mjs --no-release # no release on the server yet: Settings says that Vecdo is up to date
//   node scripts/update-test.mjs --shots /tmp/shots   # also pictures of the window on the way
//
// It needs the Developer ID certificate in the keychain, because Squirrel.Mac only installs an update that is signed
// like the app that runs. The test apps have their own data folder, settings and updates, which are built into them,
// so they never meet the Vecdo of the user, also when macOS starts them again; the test checks that too. Their window
// stays off the screen. At the end everything the test made is removed again, also out/, which was built for the test.
import { execFileSync, spawn } from 'node:child_process'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..')
const { values: options } = parseArgs({
  options: {
    full: { type: 'boolean', default: false },
    'no-release': { type: 'boolean', default: false },
    busy: { type: 'string' },
    shots: { type: 'string' },
    keep: { type: 'boolean', default: false },
  },
})
if (options.busy && options.busy !== 'now' && options.busy !== 'done') throw new Error('--busy is now or done')
const NAME = 'Vecdo Update Test'
const BUNDLE_ID = 'org.vecdo.desktop.updatetest'
const [BEFORE, AFTER] = ['0.1.0', '0.1.1']
const arch = process.arch
if (process.platform !== 'darwin') throw new Error('Updates are tested on a Mac')
const identities = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
if (!identities.includes('"Developer ID Application: '))
  throw new Error('The test needs a Developer ID certificate in the keychain: Squirrel.Mac compares the signatures')

const work = mkdtempSync(join(tmpdir(), 'vecdo-update-test-'))
const home = join(work, 'home')
const releaseFolder = join(work, 'release')
const installed = join(work, 'Applications', `${NAME}.app`)
const previous = join(work, 'previous', `${NAME}.app`)
const built = join(desktop, 'dist', 'app.noindex', `${NAME}-darwin-${arch}`)
const userData = join(homedir(), 'Library', 'Application Support', NAME)
/** What macOS and Squirrel.Mac keep of the test apps. */
const kept = [
  ['Caches', BUNDLE_ID],
  ['Caches', `${BUNDLE_ID}.ShipIt`],
  ['HTTPStorages', BUNDLE_ID],
  ['Saved Application State', `${BUNDLE_ID}.savedState`],
].map((parts) => join(homedir(), 'Library', ...parts))
/** The engine of the user, which the test must never meet. */
const usersEngine = join(process.env.VECDO_HOME ?? join(homedir(), 'vecdo'), 'engine.json')
const engineOfUser = () => (existsSync(usersEngine) ? readFileSync(usersEngine, 'utf8') : null)

const run = (command, args, env = {}) =>
  execFileSync(command, args, { cwd: desktop, stdio: 'inherit', env: { ...process.env, ...env } })
const plist = (app, key) =>
  execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', join(app, 'Contents', 'Info.plist')], {
    encoding: 'utf8',
  }).trim()
const step = (text) => console.log(`\n▸ ${text}`)

/** Waits until `check` gives something, or says what it waited for. */
async function until(what, check, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
    const found = await check()
    if (found) return found
  }
  throw new Error(`Waited ${seconds} s for ${what}`)
}

/** The launcher of the engine, with the data folder of the test, from the code of this repository. */
async function testEngine() {
  process.env.VECDO_HOME = home
  return import(join(desktop, '..', 'engine', 'src', 'launch.ts'))
}

/** A connection to the engine that the test app started, in the data folder of the test. */
async function engineOfTestApp() {
  const { EngineClient } = await import('@vecdo/client')
  const { terminalSigner } = await import(join(desktop, '..', 'engine', 'src', 'device-key.ts'))
  return until(
    'the engine of the test app',
    async () => {
      try {
        const info = JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8'))
        // With the key of the terminal: the key of engine.json alone only reads.
        return await EngineClient.connect({ ...info, device: terminalSigner(home) })
      } catch {
        return null // not yet, or the one before that just ended
      }
    },
    60,
  )
}

/** The window of an app started with --remote-debugging-port: JavaScript in it, clicks, and pictures. */
async function windowOf(port) {
  const target = await until(
    'the window of the app',
    async () => {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(
        (response) => response.json(),
        () => [],
      )
      return targets.find((target) => target.type === 'page' && target.url.endsWith('index.html'))
    },
    60,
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
  const send = async (method, params) => {
    const id = ++last
    const answer = new Promise((resolve) => answers.set(id, resolve))
    socket.send(JSON.stringify({ id, method, params }))
    return (await answer).result
  }
  const run = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true }))?.result?.value
  return {
    run,
    says: (text) => run(`document.body.innerText.includes(${JSON.stringify(text)})`),
    async click(label) {
      const clicked = await run(
        `(() => { const button = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); button?.click(); return !!button })()`,
      )
      if (!clicked) throw new Error(`There is no button "${label}"`)
    },
    async shot(name) {
      if (!options.shots) return
      mkdirSync(options.shots, { recursive: true })
      await sleep(400) // until it has drawn
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(options.shots, name), Buffer.from(data, 'base64'))
      console.log(`  picture: ${join(options.shots, name)}`)
    },
    close: () => socket.close(),
  }
}

/** A project with a task to work in, for --busy. */
async function taskIn(client) {
  const folder = join(work, 'shop-web')
  mkdirSync(folder, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: folder, stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(folder, 'README.md'), '# shop-web\n')
  git('add', '.')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'First')
  const project = await client.request('project.add', { id: crypto.randomUUID(), path: folder })
  const workspace = await client.request('workspace.create', {
    id: crypto.randomUUID(),
    projectId: project.id,
    name: 'Test',
  })
  return (await client.request('chat.create', { id: crypto.randomUUID(), workspaceId: workspace.id, title: 'Asks' })).id
}

const served = []
const server = createServer((request, response) => {
  const name = basename(decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname))
  served.push(name)
  const file = join(releaseFolder, name)
  if (!existsSync(file)) return response.writeHead(404).end()
  response.writeHead(200, { 'content-length': statSync(file).size })
  if (!options.full) return void createReadStream(file).pipe(response)
  const send = async () => {
    for await (const chunk of createReadStream(file, { highWaterMark: BYTES_PER_SECOND / 10 })) {
      if (!response.write(chunk)) await new Promise((resolve) => response.once('drain', resolve))
      await sleep(100)
    }
    response.end()
  }
  send().catch(() => response.destroy())
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
/** How fast the server of the test gives the whole app, so that the download takes long enough to be seen. */
const BYTES_PER_SECOND = 40_000_000
const feed = `http://127.0.0.1:${server.address().port}/RELEASES-darwin-${arch}.json`
const before = engineOfUser()
let app = null

try {
  step(
    `A data folder for the test apps in ${home}, past the setup, with an account${options.busy ? ' and a task' : ''}`,
  )
  let accountId
  let chatId
  {
    const { openEngine, stopEngine } = await testEngine()
    const client = await openEngine({ node: process.execPath })
    accountId = (await client.request('account.add', { id: crypto.randomUUID(), family: 'echo', label: 'Test' })).id
    // Who gets an update is past the setup. An account that nobody signed in to does not end it (needsSetup).
    await client.request('settings.set', { cliSetupDone: true })
    if (options.busy) chatId = await taskIn(client)
    client.close()
    await stopEngine()
  }

  step(`${NAME} ${BEFORE} and ${AFTER}, which read the feed ${feed}`)
  run(join(desktop, 'node_modules', '.bin', 'electron-vite'), ['build'], {
    VECDO_TEST_HOME: home,
    VECDO_TEST_FEED: feed,
  })
  const testApp = { VECDO_APP_NAME: NAME, VECDO_BUNDLE_ID: BUNDLE_ID, VECDO_DMG: '0', VECDO_NOTARY_PROFILE: 'none' }
  run('node', ['scripts/dmg.mjs'], { ...testApp, VECDO_VERSION: BEFORE })
  for (const copy of [installed, previous]) {
    mkdirSync(dirname(copy), { recursive: true })
    run('ditto', [join(built, `${NAME}.app`), copy])
  }
  if (options['no-release']) {
    step(`No release yet: ${NAME} ${BEFORE} starts, and the feed is not there`)
    const port = 9300 + Math.floor(Math.random() * 600)
    app = spawn(join(installed, 'Contents', 'MacOS', NAME), [`--remote-debugging-port=${port}`], { stdio: 'ignore' })
    const window = await windowOf(port)
    await until('the sidebar', () => window.says('Settings'), 60)
    await window.click('Settings')
    const said = await until(
      'the row of the version in Settings › General',
      () =>
        window.run(
          "[...document.querySelectorAll('span')].map((span) => span.textContent).find((text) => /^(Up to date|Could not look)/.test(text ?? ''))",
        ),
      60,
    )
    await window.shot('settings-no-release.png')
    const offered = await window.says('is ready')
    window.close()
    console.log(`  Settings › General › Updates says: ${said}`)
    if (!said.startsWith('Up to date'))
      throw new Error(`Before the first release it says "${said}", not that Vecdo is up to date`)
    if (offered) throw new Error('It says that a new version is ready, while there is none')
    console.log(`\n✓ Without a release, ${NAME} says that it is up to date, and offers nothing.`)
  }
  if (!options['no-release']) run('node', ['scripts/dmg.mjs'], { ...testApp, VECDO_VERSION: AFTER })

  if (!options['no-release']) {
    step(`The files of the release of ${AFTER}, ${options.full ? 'without a delta' : `with the delta from ${BEFORE}`}`)
    run('node', [
      'scripts/update-files.mjs',
      ...['--arch', arch, '--app', join(built, `${NAME}.app`), '--out', releaseFolder],
      ...['--previous', options.full ? 'none' : previous, '--base-url', dirname(feed)],
    ])

    step(`${NAME} ${BEFORE} starts, finds ${AFTER} and downloads it`)
    const port = 9300 + Math.floor(Math.random() * 600)
    app = spawn(join(installed, 'Contents', 'MacOS', NAME), [`--remote-debugging-port=${port}`], { stdio: 'ignore' })
    const window = await windowOf(port)
    let askingTurn = null
    if (options.busy) {
      const engine = await engineOfTestApp()
      const text = 'ask Keep going? | Yes | No'
      askingTurn = (
        await engine.request('turn.start', { id: crypto.randomUUID(), chatId, accountId, model: 'echo', text })
      ).id
      await until(
        'the task to ask',
        async () => (await engine.request('decision.list', { status: 'waiting' })).length,
        60,
      )
      engine.close()
      console.log('  A task works: it waits for the answer to its question.')
    }
    if (options.full) {
      // Settings says how much of the whole app is there, and it grows.
      await until('the sidebar', () => window.says('Settings'), 60)
      await window.click('Settings')
      const bar = () => window.run("document.querySelector('progress')?.value ?? null")
      const first = await until('the bar of the download in Settings › General', bar, 60)
      const words = await window.run(
        "[...document.querySelectorAll('span')].map((span) => span.textContent).find((text) => /^Downloading Vecdo/.test(text ?? ''))",
      )
      await window.shot('0-settings-downloading.png')
      const later = await until('the download to go on', async () => ((await bar()) > first ? bar() : null), 30)
      console.log(`  It says: ${words} (${Math.round(first * 100)}%, then ${Math.round(later * 100)}%)`)
    }
    await until(`"Vecdo ${AFTER} is ready" in the sidebar`, () => window.says(`Vecdo ${AFTER} is ready`), 180)
    const update = options.full ? `Vecdo-${AFTER}-${arch}-mac.zip` : `Vecdo-${BEFORE}-to-${AFTER}-${arch}.delta`
    if (!served.includes(update)) throw new Error(`It downloaded ${served.join(', ')}, not ${update}`)
    if (!options.full && served.some((name) => name.endsWith('.zip')))
      throw new Error('It downloaded the whole app too')
    await window.shot('1-sidebar-ready.png')

    if (!options.busy) {
      step('Settings › General › Updates says so too, and its Restart restarts')
      if (!options.full) await window.click('Settings')
      await until('the row of the new version', () => window.says(`You use ${BEFORE}.`), 15)
      await window.run(
        "[...document.querySelectorAll('span')].find((span) => span.textContent === 'Updates')?.scrollIntoView()",
      )
      await window.shot('2-settings-ready.png')
      await window.click('Restart')
    } else {
      step('Restart in the sidebar, while the task works')
      await window.click('Restart')
      await until('the question', () => window.says('1 task is in the middle of its work'), 15)
      await window.shot('2-question.png')
      if (options.busy === 'now') await window.click('Restart now')
      else {
        await window.click('When it is done')
        await until('"Restarts after 1 task"', () => window.says('Restarts after 1 task'), 15)
        await window.shot('3-sidebar-waiting.png')
        step('The task gets its answer and ends, and then the app restarts by itself')
        const engine = await engineOfTestApp()
        const [asked] = await engine.request('decision.list', { status: 'waiting' })
        await engine.request('decision.answer', { id: asked.id, answer: 'Yes' })
        engine.close()
      }
    }
    window.close()
    await until('the app to quit', () => app.exitCode !== null || app.signalCode !== null, 90)
    await until(`macOS to install ${AFTER}`, () => plist(installed, 'CFBundleShortVersionString') === AFTER, 120)
    run('codesign', ['--verify', '--deep', '--strict', installed])
    await until(
      `${AFTER} to start by itself`,
      () => {
        try {
          return JSON.parse(readFileSync(join(userData, 'updates.json'), 'utf8')).lastVersion === AFTER
        } catch {
          return false
        }
      },
      60,
    )
    if (options.busy === 'now') {
      step('The task that the restart stopped goes on by itself in the new version')
      const engine = await engineOfTestApp()
      await until(
        'the task to go on',
        async () => {
          const chat = (await engine.request('chat.list', {})).find(({ id }) => id === chatId)
          return chat?.lastTurn && chat.lastTurn.id !== askingTurn
        },
        60,
      )
      engine.close()
    }
    if (engineOfUser() !== before) throw new Error('The engine of the user changed during the test')
    console.log(`\n✓ ${NAME} ${BEFORE} updated itself to ${AFTER} with ${update}, and started again.`)
    console.log(`  It downloaded: ${served.filter((name) => !name.endsWith('.json')).join(', ')}`)
    if (options.busy === 'now') console.log('  The task that the restart stopped went on by itself.')
    if (options.busy === 'done') console.log('  It waited until the task had ended.')
    console.log("  The user's own engine was not touched.")
  }
} finally {
  // Everything that runs from the test app: the one that macOS started again, its helpers and its engine. The app goes
  // first, because its window would start the engine again.
  const fromTestApp = dirname(installed)
  const runs = () => {
    try {
      execFileSync('pgrep', ['-f', fromTestApp], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }
  app?.kill()
  try {
    execFileSync('pkill', ['-f', fromTestApp])
  } catch {} // none runs
  await until('the test app to end', () => !runs(), 30).catch((error) => console.error(error.message))
  await (await testEngine()).stopEngine().catch(() => {})
  server.close()
  if (!options.keep) {
    for (const folder of [work, userData, built, join(desktop, 'out'), ...kept]) {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    }
    console.log(
      'Removed what the test made. Build again before `electron apps/desktop`: pnpm --filter @vecdo/desktop build',
    )
  } else console.log(`Kept ${work}`)
}
