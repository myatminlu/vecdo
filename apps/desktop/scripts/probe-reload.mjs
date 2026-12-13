// PROBE (never merged): what a reload of the window does, on Windows (the installed app) and on a Mac (the app built
// here). Vecdo starts on its first screen, gets an echo account from outside, and then:
//   A. location.reload() from the page, as the test of updates did;
//   B. webContents.reload() from the main process, which is what the Reload of a menu does.
// It prints the menu of the app with its keys, every message of the console, and after each reload whether the page
// loaded again and whether it shows the sidebar.
//
//   node probe-reload.mjs <data folder> <program> [arguments...]
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { EngineClient } from '@vecdo/client'

const [home, program, ...args] = process.argv.slice(2)
const log = (text) => console.log(`PROBE ${new Date().toISOString().slice(11, 23)} ${text}`)
async function until(what, check, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
    const found = await check()
    if (found) return found
  }
  log(`waited ${seconds} s for ${what}`)
  return null
}

async function connect(port, pick, onEvent) {
  const target = await until(
    `the target on ${port}`,
    async () => {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(
        (response) => response.json(),
        () => [],
      )
      return targets.find(pick)
    },
    90,
  )
  if (!target) throw new Error(`no target on ${port}`)
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  const answers = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    if (message.id) answers.get(message.id)?.(message)
    else onEvent?.(message)
  }
  let last = 0
  const send = (method, params = {}) => {
    const id = ++last
    const answer = new Promise((resolve) => answers.set(id, resolve))
    socket.send(JSON.stringify({ id, method, params }))
    return Promise.race([answer, sleep(10_000).then(() => ({ timeout: true }))])
  }
  const run = async (expression) => {
    const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (answer.timeout) return '(no answer in 10 s)'
    if (answer.result?.exceptionDetails) return `(threw: ${answer.result.exceptionDetails.exception?.description})`
    return answer.result?.result?.value
  }
  return { send, run }
}

const app = spawn(program, [...args, '--remote-debugging-port=9333', '--inspect=9229'], {
  stdio: 'ignore',
  env: { ...process.env, VECDO_HOME: home },
})
try {
  const page = await connect(
    9333,
    (target) => target.type === 'page' && target.url.includes('index.html'),
    (event) => {
      const { method, params } = event
      if (method === 'Runtime.consoleAPICalled') {
        const text = params.args.map((arg) => arg.value ?? arg.description ?? arg.type).join(' ')
        log(`console.${params.type}: ${text.slice(0, 400)}`)
      }
      if (method === 'Runtime.exceptionThrown') {
        const details = params.exceptionDetails
        log(`exception: ${(details.exception?.description ?? details.text).slice(0, 600)}`)
      }
      if (method === 'Log.entryAdded') log(`log.${params.entry.level}: ${params.entry.text.slice(0, 400)}`)
      if (method === 'Page.frameNavigated' && !params.frame.parentId)
        log(`navigated: ${params.frame.url.slice(0, 120)}`)
      if (method === 'Page.loadEventFired') log('load event')
    },
  )
  for (const domain of ['Runtime', 'Log', 'Page']) await page.send(`${domain}.enable`)
  const main = await connect(9229, (target) => target.type === 'node', null)
  const inMain = (code) =>
    main.run(
      `(async () => { const electron = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); ${code} })()`,
    )
  const view = () =>
    page.run(
      `JSON.stringify({ marker: window.__probe ?? null, sidebar: !!document.querySelector('nav[aria-label="Sidebar"]'), text: (document.body?.textContent ?? '(no body)').slice(0, 160) })`,
    )

  const seen = (text) => {
    try {
      return JSON.parse(text ?? '{}')
    } catch {
      return {}
    }
  }
  log(`platform ${process.platform}`)
  log(
    `menu: ${await inMain(`const walk = (menu) => menu ? menu.items.map((item) => ({ label: item.label, role: item.role, key: item.accelerator, sub: walk(item.submenu) })).map((item) => item.sub ? item : { label: item.label, role: item.role, key: item.key }) : null; return JSON.stringify(walk(electron.Menu.getApplicationMenu()))`)}`,
  )
  await until('the first screen', async () => seen(await view()).text, 60)
  log(`before: ${await view()}`)

  const engine = await until(
    'the engine',
    async () => {
      try {
        return await EngineClient.connect(JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8')))
      } catch {
        return null
      }
    },
    90,
  )
  await engine.request('account.add', { id: crypto.randomUUID(), family: 'echo', label: 'Test' })
  engine.close()
  log('an echo account was added from outside')
  await sleep(3000)
  log(`after the account, without a reload: ${await view()}`)

  await page.run(`window.__probe = 'A'`)
  log('A. location.reload() from the page')
  await page.run('void setTimeout(() => location.reload(), 0)')
  await sleep(15_000)
  log(`A, 15 s later: ${await view()}`)

  await page.run(`window.__probe = 'B'`)
  log('B. webContents.reload() from the main process, like the Reload of a menu')
  const asked = await inMain(
    `const [window] = electron.BrowserWindow.getAllWindows(); window.webContents.reload(); return 'asked'`,
  )
  log(`B: ${asked}`)
  if (asked !== 'asked') {
    log('B through Page.reload of the DevTools protocol instead, which the browser starts too')
    await page.send('Page.reload')
  }
  const shown = await until('the sidebar after B', async () => seen(await view()).sidebar, 60)
  log(`B, ${shown ? 'sidebar shown' : 'NO sidebar'}: ${await view()}`)
} finally {
  app.kill()
  if (process.platform === 'win32') {
    const { spawnSync } = await import('node:child_process')
    spawnSync('taskkill.exe', ['/IM', 'Vecdo.exe', '/T', '/F'], { stdio: 'ignore' })
  }
  const info = join(home, 'engine.json')
  if (existsSync(info)) {
    try {
      process.kill(JSON.parse(readFileSync(info, 'utf8')).pid)
    } catch {}
  }
}
process.exit(0)
