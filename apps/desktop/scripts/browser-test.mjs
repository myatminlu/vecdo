// Tests the browser of the tasks in Electron itself, on this computer, as agents use it: what they read, click and take
// pictures of while the panel shows the page, after it hid it, when it never showed it, and while the window is hidden.
// In the task of the owner on 2026-12-10, the agent opened the app on localhost while the user looked at the chat, and
// every picture failed: such a page had no size, 0 by 0. It runs the code of the app itself, src/main/browser.ts and
// src/main/agent-browser.ts, against a page on a server of its own. Also what sites see of the browser and how a sign-in
// with another site goes, on which the sign-ins of Google and the check of Cloudflare failed until 2027-01-01.
//
//   pnpm --filter @vecdo/desktop browser-test            # a small window in a corner of the screen, without the focus
//   pnpm --filter @vecdo/desktop browser-test --hidden   # the window stays hidden, like one that the user closed
//   pnpm --filter @vecdo/desktop browser-test --sign-ins # only what sites see of the browser, and sign-ins; hidden
//   pnpm --filter @vecdo/desktop browser-test --rests    # only which pages rest and which stay; hidden
//
// It needs no data of Vecdo and keeps its storage in a temporary folder, which it removes. It ends with 1 and says what
// failed when something does.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, nativeImage, screen } from 'electron'

const onlySignIns = process.argv.includes('--sign-ins')
const onlyRests = process.argv.includes('--rests')
const hidden = onlySignIns || onlyRests || process.argv.includes('--hidden')
// No keychain of this computer: Chromium would ask it for the key of its cookies, and macOS could show a dialog.
app.commandLine.appendSwitch('use-mock-keychain')
// What earlier runs left: Chromium writes into its folder until the app has ended, so each run removes the folders of
// runs whose process is gone.
const running = (folder) => {
  try {
    process.kill(Number(readFileSync(join(folder, 'pid'), 'utf8')), 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}
for (const name of readdirSync(tmpdir())) {
  const old = join(tmpdir(), name)
  if (name.startsWith('vecdo-browser-test-') && !running(old)) rmSync(old, { recursive: true, force: true })
}
const data = mkdtempSync(join(tmpdir(), 'vecdo-browser-test-'))
writeFileSync(join(data, 'pid'), String(process.pid))
app.setPath('userData', data)

const PAGE = (colour, name) => `<!doctype html><html><head><title>${name}</title><style>
  body { margin: 0; font: 16px sans-serif }
  #box { position: absolute; left: 10px; top: 10px; width: 120px; height: 80px; background: ${colour} }
  button { position: absolute; left: 10px; top: 120px }
</style></head><body><div id="box"></div>
<button onclick="this.textContent = 'Counted ' + (++window.count); document.getElementById('box').style.background = 'rgb(0,0,230)'">Count</button>
<script>window.count = 0; window.first = innerWidth + 'x' + innerHeight; window.resizes = 0
addEventListener('resize', () => window.resizes++)</script></body></html>`

/** Like a big first script of a dev server: the page is busy for some seconds while it loads. */
const BUSY = '<script>{ const until = Date.now() + 3000; while (Date.now() < until) {} }</script>'

/** What an agent may click on a site that the user did not allow themselves, and what else would get the click there. */
const PRESSED = `<!doctype html><title>Pressed</title><style>body > * { position: absolute; left: 10px }</style>
<button id="plain" style="top: 10px">Plain</button>
<button id="under" style="top: 60px">Harmless</button><button id="over" style="top: 60px; width: 300px">Merge pull request</button>
<div id="card" tabindex="0" style="top: 110px; width: 200px; height: 40px">Card <button id="inner" style="width: 100%; height: 100%">Delete</button></div>
<button id="icon" style="top: 160px"><svg width="16" height="16" aria-label="Delete"><rect width="16" height="16" /></svg></button>
<button id="bare" style="top: 210px"><svg width="16" height="16"><rect width="16" height="16" /></svg></button>
<a id="link" href="/green" data-method="delete" style="top: 260px">Green</a><a id="hash" href="#" style="top: 310px">Hash</a>
<label style="top: 360px">Search <input id="field" value="Send"></label>
<label style="top: 410px">Transfer to <input id="to" placeholder="Search people"></label>
<button id="tick" role="checkbox" style="top: 460px">Delete all</button><div id="list" role="combobox" tabindex="0" style="top: 510px">Merge pull request</div>
<div id="editor" contenteditable="true" aria-label="Comment" style="top: 560px">Please merge this</div>
<button id="far" style="top: 4000px">Far</button>
<script>window.got = []; addEventListener('click', (event) => window.got.push(event.target.id), true)</script>`

/** A long page that shows what it is about a moment after it loaded, like an app that fetches it, and keeps a note. */
const LONG = `<!doctype html><title>Long</title><body><input id="field">
<button onclick="window.pressed = true">Press</button>
<script>sessionStorage.visits = Number(sessionStorage.visits ?? 0) + 1
setTimeout(() => { document.body.append(Object.assign(document.createElement('div'), { style: 'height: 6000px' })) }, 200)
if (location.pathname === '/long/unsaved') onbeforeunload = () => 'There is something that you did not save'</script>`

/** An order in two steps, the first of which goes away, with a list and an editor that the page made itself. */
const ORDER = `<!doctype html><title>Order</title>
<form id="first"><input id="who" aria-label="Name"><select id="size" aria-label="Size"><option>S<option>M</select></form>
<ul role="listbox"><li role="option" tabindex="0" onclick="window.colour = 'Red'">Red</li></ul>
<div id="note" contenteditable="true" aria-label="Note"></div>
<button onclick="window.step = who.value; first.remove()">Next</button><button onclick="window.menu = true">Menu</button>
<a href="/long" onclick="sessionStorage.wrote = who.value">Long</a>
<canvas style="position: absolute; left: 10px; top: 300px; touch-action: none" width="200" height="100"></canvas>
<script>window.keys = ''
addEventListener('keydown', ({ key }) => (window.keys += key))
note.addEventListener('beforeinput', (event) => { event.preventDefault(); window.noted = event.data })
window.drawn = 0
const plan = document.querySelector('canvas')
plan.addEventListener('pointermove', () => window.drawn++)
plan.addEventListener('click', () => (window.corner = 'set'))</script>`

/** A page of an agent that wants the keys, as the chat and the panel show it in a frame. */
const WANTS_KEYS = `<!doctype html><body style="margin: 0"><input id="field" style="width: 100%; height: 100px">
<script>setInterval(() => document.getElementById('field').focus(), 50)</script>`

/** A site with "Sign in with …": a button, one in a frame of the other site, a link for a new tab and one to a file. */
const SITE = `<!doctype html><title>Site</title><style>body { margin: 0 } body > * { position: absolute; left: 10px }</style>
<button style="top: 10px; width: 100px; height: 30px" onclick="open('/sign-in', 'login', 'width=480,height=600')">Sign in</button>
<a target="_blank" href="/green" style="top: 60px">Link</a><a target="_blank" href="/file" style="top: 90px">File</a>
<iframe style="top: 120px; width: 200px; height: 60px; border: 0"></iframe>
<script>window.got = []; addEventListener('message', (event) => got.push(event.data))
document.querySelector('iframe').src = location.origin.replace('127.0.0.1', 'localhost') + '/frame'</script>`

/** The window of a sign-in: it tells the site that it is done, and closes itself. */
const SIGN_IN = `<!doctype html><title>Sign in</title><script>
opener?.postMessage('signed in', '*'); setTimeout(() => close(), 700)</script>`

/** A site that asks the user to sign in in a window of another site, which stays until they are done there. */
const ASKS = `<!doctype html><title>Asks</title>
<button style="position: absolute; left: 10px; top: 10px; width: 100px; height: 30px"
onclick="open(location.origin.replace('127.0.0.1', 'localhost') + '/green', 'login', 'width=480,height=600')">Sign in</button>`

/** A page that has something picked in a frame, which is gone right after that, and that frame, also of another site. */
const PICKS = (site) => `<!doctype html><title>Picks</title><style>body { margin: 0 }</style>
<iframe style="width: 200px; height: 60px; border: 0" src="${site}/picker"></iframe>
<script>onmessage = ({ data }) => { document.querySelector('iframe').remove(); window.file = data }</script>`
const PICKER = `<!doctype html><button onclick="parent.postMessage('a.txt', '*')">Pick a file</button>`

/** A page with a service worker that goes on as long as the page is there, like one that stands in for an API in tests. */
const MOCKED = `<!doctype html><title>Mocked</title><script>
navigator.serviceWorker.register('/service.js')
navigator.serviceWorker.ready.then(({ active }) => setInterval(() => active.postMessage('I am here'), 300))
</script>`

/** What a browser says of itself, in a page, in a frame of another site and in the workers. */
const NAMES = `<!doctype html><title>Names</title><script>
window.names = Promise.all([
  navigator.userAgent,
  new Promise((resolve) => {
    addEventListener('message', (event) => resolve(event.data))
    addEventListener('load', () => {
      const frame = document.createElement('iframe')
      frame.src = location.origin.replace('127.0.0.1', 'localhost') + '/name'
      document.body.append(frame)
    })
  }),
  new Promise((resolve) => (new Worker('/worker.js').onmessage = (event) => resolve(event.data))),
  new Promise((resolve) => (new SharedWorker('/worker.js').port.onmessage = (event) => resolve(event.data))),
])</script><body></body>`
const WORKER =
  'if (self.onconnect === undefined) postMessage(navigator.userAgent); else onconnect = (event) => event.ports[0].postMessage(navigator.userAgent)'

/** The names of the browser in what it asked of the server. */
const asked = new Set()
/** How often the page was asked for that leads to another site from the second time on, like once a session is over. */
let led = 0
/** And that one of which nothing is there any more. */
let asksOnce = 0
const server = createServer((request, response) => {
  asked.add(request.headers['user-agent'])
  response.setHeader('content-type', request.url.endsWith('.js') ? 'text/javascript' : 'text/html')
  if (request.url === '/worker.js') return response.end(WORKER)
  if (request.url === '/site') return response.end(SITE)
  if (request.url === '/sign-in') return response.end(SIGN_IN)
  if (request.url === '/asks') return response.end(ASKS)
  if (request.url === '/picks') return response.end(PICKS(''))
  if (request.url === '/picks-elsewhere') return response.end(PICKS(`http://localhost:${server.address().port}`))
  if (request.url === '/picker') return response.end(PICKER)
  if (request.url === '/mocked') return response.end(MOCKED)
  if (request.url === '/service.js') return response.end('onmessage = () => {}')
  if (request.url === '/once' && asksOnce++ > 0) {
    response.writeHead(204)
    return response.end()
  }
  if (request.url === '/form')
    return response.end('<!doctype html><title>Form</title><form method="post" action="/sent"></form>')
  if (request.url === '/sent') return response.end(`<!doctype html><title>${request.method}</title>`)
  if (request.url === '/leads' && led++ > 0) {
    response.writeHead(302, { location: `http://localhost:${server.address().port}/green` })
    return response.end()
  }
  if (request.url === '/frame') return response.end(SITE.slice(0, SITE.indexOf('<a ')))
  if (request.url === '/names') return response.end(NAMES)
  if (request.url === '/name') return response.end("<script>parent.postMessage(navigator.userAgent, '*')</script>")
  if (request.url === '/file') {
    response.setHeader('content-disposition', 'attachment; filename="a.txt"')
    return response.end('a file')
  }
  if (request.url === '/pressed') return response.end(PRESSED)
  if (request.url.startsWith('/long')) return response.end(LONG)
  if (request.url === '/order') return response.end(ORDER)
  if (request.url === '/wants-keys') return response.end(WANTS_KEYS)
  const page = request.url === '/green' ? PAGE('rgb(0,200,0)', 'Green') : PAGE('rgb(230,0,0)', 'Red')
  response.end(request.url === '/busy' ? page.replace('<body>', `<body>${BUSY}`) : page)
})

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
const check = (what, ok, said = '') => {
  results.push({ what, ok, said })
  console.log(`${ok ? '✓' : '✗'} ${what}${said ? ` — ${said}` : ''}`)
}

/** The colours of a picture that the agent got: how many pixels are red and how many green. */
function colours(reply) {
  if (!reply.ok || !reply.picture) return null
  const picture = nativeImage.createFromBuffer(Buffer.from(reply.picture.data, 'base64'))
  const bitmap = picture.toBitmap()
  let red = 0
  let green = 0
  let blue = 0
  for (let at = 0; at < bitmap.length; at += 4) {
    const [b, g, r] = [bitmap[at], bitmap[at + 1], bitmap[at + 2]]
    if (r > 180 && g < 60 && b < 60) red++
    if (g > 150 && r < 60 && b < 60) green++
    if (b > 180 && r < 60 && g < 60) blue++
  }
  return { ...picture.getSize(), red, green, blue }
}

/** Waits until something is so, which takes longer while the computer is busy. */
async function until(isSo, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs
  while (!(await isSo()) && Date.now() < end) await wait(50)
  return isSo()
}

async function waitForTitle(browsers, tab, expected, timeoutMs = 5_000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const state = browsers.state(tab)
    if (state && !state.loading && state.title === expected) return true
    await wait(50)
  }
  return false
}

// An error of the code that is tested ends the test with its words. Electron would show a dialog and wait for a click.
process.on('uncaughtException', (error) => {
  console.error(error)
  process.exit(1)
})
// Before the app is ready, like the app itself does.
const { Browsers, nameBrowser, setUpBrowserSession } = await import('../src/main/browser.ts')
nameBrowser()
const { runForAgent } = await import('../src/main/agent-browser.ts')

async function run() {
  setUpBrowserSession()
  const { Browsed } = await import('../src/renderer/panel/browsed.ts')
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const { workArea } = screen.getPrimaryDisplay()
  const window = new BrowserWindow({
    ...{ width: 620, height: 460, show: false, frame: false, focusable: false, skipTaskbar: true },
    ...{ x: workArea.x + workArea.width - 640, y: workArea.y + workArea.height - 480 },
  })
  await window.loadURL('data:text/html,<body style="background:#16171a"></body>')
  if (!hidden) {
    window.showInactive()
    window.setIgnoreMouseEvents(true)
  }
  if (onlySignIns) return signIns(window, base)
  if (onlyRests) return rests(base)
  const browsers = new Browsers(window)
  const agent = (tab, command) => runForAgent(browsers, tab, command)
  const width = async (tab) => {
    const reply = await agent(tab, { action: 'run', script: "innerWidth + 'x' + innerHeight" })
    return reply.ok ? JSON.parse(reply.text) : reply.error
  }
  const PANEL = { x: 10, y: 10, width: 500, height: 400 }

  // A page that the panel never showed, like the app that the agent opened while the user read the chat.
  const opened = await agent('shop', { action: 'open', url: `${base}/red` })
  check('the agent opens a page that the panel never showed', opened.ok && opened.title === 'Red', opened.error)
  check('it has the size of a laptop screen, not 0 by 0', (await width('shop')) === '1280x800', await width('shop'))
  const first = await agent('shop', { action: 'run', script: 'window.first' })
  check('already its first script saw that size', first.ok && first.text === '"1280x800"', first.ok ? first.text : '')
  check('Back does not lead to an empty page', !browsers.existing('shop').navigationHistory.canGoBack())
  const button = /button "Count" \[(e\d+)\]/.exec(opened.ok ? opened.text : '')?.[1]
  const clicked = button ? await agent('shop', { action: 'click', ref: button }) : { ok: false, error: 'no button' }
  check('it clicks a button in it', clicked.ok && clicked.text.includes('Counted 1'), clicked.ok ? '' : clicked.error)
  // The click turned the box blue: the picture shows what it did, not the page before it.
  let shot = colours(await agent('shop', { action: 'screenshot' }))
  check(
    'its picture shows what the click did',
    shot?.blue > 0 && shot.red === 0 && shot.width === 1280,
    JSON.stringify(shot),
  )

  // On a site that the user did not allow themselves, a script only reads: Chromium stops what would do more.
  const read = (script) => agent('shop', { action: 'read', script })
  const rows = await read("[...document.querySelectorAll('button')].map((one) => ({ says: one.innerText }))")
  check('a script that reads gives what it found', rows.ok && JSON.parse(rows.text)[0].says === 'Counted 1', rows.error)
  const none = await read('document.querySelector(".none").innerText')
  check('one that fails says why', !none.ok && none.error.includes('reading'), none.error)
  const press = "document.querySelector('button').click()"
  for (const script of [
    press,
    `(async () => ({ then() { ${press} } }))()`,
    `[HTMLElement.prototype.click].map((get) => get.call(document.querySelector('button')))`,
    `0)) } catch {} return ({ get x() { ${press} } }); try { ((1`,
    "fetch('/green', { method: 'POST' })",
    "location.href = '/green'",
    "document.querySelector('button').textContent = 'Cancel'",
    'window.count',
  ]) {
    const stopped = await read(script)
    await wait(50)
    const after = await agent('shop', {
      action: 'run',
      script: "document.title + document.querySelector('button').innerText",
    })
    const nothing = (!stopped.ok || stopped.text === 'undefined') && after.text === '"RedCounted 1"'
    check(`only read: ${script}`, nothing, nothing ? '' : JSON.stringify([stopped, after.text]))
  }

  // Before a click there the app says all that an element says, and then the click goes to it alone, or to nothing.
  const page = await agent('pressed', { action: 'open', url: `${base}/pressed` })
  const shown = [...(page.ok ? page.text : '').matchAll(/\[(e\d+)\]/g)].map(([, ref]) => ref)
  const inPage = 'plain under over card inner icon bare link hash field to tick list editor far'.split(' ')
  const refOf = (name) => shown[inPage.indexOf(name)]
  const told = async (name) => {
    const reply = await agent('pressed', { action: 'about', ref: refOf(name) })
    return reply.ok ? reply.text : reply.error
  }
  for (const [name, says, to] of [
    ['plain', ['Plain'], null],
    ['icon', ['Delete'], null],
    ['bare', [], null],
    ['link', ['Green', 'Delete'], `${base}/green`],
    ['hash', ['Hash'], null],
    ['field', ['Search'], null],
    ['to', ['Transfer to', 'Search people'], null],
    ['tick', ['Delete all'], null],
    ['list', ['Merge pull request'], null],
    ['editor', ['Comment'], null],
  ]) {
    const { says: said, to: leads } = JSON.parse(await told(name))
    const same = JSON.stringify([said, leads]) === JSON.stringify([says, to])
    check(`what "${name}" says`, same, same ? '' : JSON.stringify([said, leads]))
  }
  const got = async () => JSON.parse((await agent('pressed', { action: 'run', script: 'window.got.splice(0)' })).text)
  for (const [name, gets, why] of [
    ['plain', ['plain'], ''],
    ['far', ['far'], ''],
    ['under', [], '"Merge pull request" would get the click'],
    ['card', [], '"Delete" would get the click'],
    ['inner', ['inner'], ''],
  ]) {
    const reply = await agent('pressed', { action: 'click', ref: refOf(name), about: await told(name) })
    const went = await got()
    const right = JSON.stringify(went) === JSON.stringify(gets) && (reply.ok ? why === '' : reply.error.includes(why))
    check(`a click on "${name}" goes to ${gets[0] ?? 'nothing'}`, right, right ? '' : JSON.stringify([went, reply]))
  }
  const earlier = await told('plain')
  await agent('pressed', { action: 'run', script: "document.querySelector('#plain').textContent = 'Delete'" })
  const changed = await agent('pressed', { action: 'click', ref: refOf('plain'), about: earlier })
  check('an element that changed is not clicked', !changed.ok && (await got()).length === 0, changed.error)

  // The user opens the Browser tab: the page takes the size of the panel while they look at it.
  browsers.place('shop', PANEL)
  await wait(400)
  check('shown in the panel, it has the size of the panel', (await width('shop')) === '500x400', await width('shop'))
  shot = colours(await agent('shop', { action: 'screenshot' }))
  check('its picture while shown', shot?.blue > 0, JSON.stringify(shot))
  // A menu over the page hides it for a moment: no resize, the page stays as the user sees it.
  const resizes = async () => (await agent('shop', { action: 'run', script: 'window.resizes' })).text
  const before = await resizes()
  browsers.place(null, null)
  await wait(300)
  browsers.place('shop', PANEL)
  await wait(300)
  check('hidden only a moment, it is not resized', (await resizes()) === before, `${before} → ${await resizes()}`)
  // Hidden for good, it has the size of a laptop again, also at once when the agent acts in it.
  browsers.place(null, null)
  await wait(2_000)
  // Read in the page itself, not as the agent, whose action would give the size at once.
  const own = await browsers.existing('shop').executeJavaScript("innerWidth + 'x' + innerHeight")
  check('hidden again, it has the size of a laptop again by itself', own === '1280x800', own)
  shot = colours(await agent('shop', { action: 'screenshot' }))
  check('its picture while hidden', shot?.blue > 0 && shot.width === 1280, JSON.stringify(shot))
  await agent('shop', { action: 'open', url: `${base}/green` })
  shot = colours(await agent('shop', { action: 'screenshot' }))
  check(
    'a page that came while hidden is in the picture, not the one before',
    shot?.green > 0 && shot.red === 0,
    JSON.stringify(shot),
  )

  // A second tab associated with this task via Browsed has its own history and document, even while another tab is visible.
  const pages = new Browsed()
  const second = pages.add('shop')
  check(
    'Browsed associates extra tab with its task and selects it',
    pages.pages('shop').selected === second && pages.pages('shop').extra.includes(second),
  )
  browsers.go(second, `${base}/red`)
  check('extra user tab loads its own page', await waitForTitle(browsers, second, 'Red'))
  browsers.place(second, PANEL)
  await browsers.existing(second).executeJavaScript('window.count = 17')
  pages.select('shop', 'shop')
  browsers.place('shop', PANEL)
  browsers.keep(pages.keep(['shop']))
  check(
    'both tabs keep independent pages',
    browsers.state('shop')?.title === 'Green' && browsers.state(second)?.title === 'Red',
  )
  pages.select('shop', second)
  browsers.place(second, PANEL)
  check(
    'switching back preserves the document',
    (await browsers.existing(second).executeJavaScript('window.count')) === 17,
  )
  const otherTab = pages.add('other')
  browsers.go(otherTab, `${base}/red`)
  await waitForTitle(browsers, otherTab, 'Red')
  browsers.keep(pages.keep(['shop']))
  check(
    'archiving another task closes its extra tabs without affecting kept task tabs',
    !browsers.existing(otherTab) &&
      browsers.state('shop')?.title === 'Green' &&
      browsers.state(second)?.title === 'Red',
  )
  pages.close('shop', second)
  browsers.close(second)
  check(
    'closing a tab keeps the task page',
    pages.pages('shop').extra.length === 0 && !browsers.existing(second) && browsers.state('shop')?.title === 'Green',
  )

  // Another task, never shown, then shown once: the size that Vecdo gave it goes.
  await agent('blog', { action: 'open', url: `${base}/red` })
  shot = colours(await agent('blog', { action: 'screenshot' }))
  check('a second hidden page gives its picture too', shot?.red > 0, JSON.stringify(shot))
  browsers.place('blog', PANEL)
  await wait(400)
  check(
    'when the panel shows it, it has the size of the panel',
    (await width('blog')) === '500x400',
    await width('blog'),
  )
  browsers.place(null, null)

  // A page that is busy while it loads, and the user opens the panel meanwhile: it must take the size of the panel,
  // also when the size of a laptop reached it late.
  const busy = agent('busy', { action: 'open', url: `${base}/busy` })
  await wait(600)
  browsers.place('busy', PANEL)
  await busy
  await wait(600)
  check(
    'a busy page that the panel shows while it loads has the size of the panel',
    (await width('busy')) === '500x400',
    await width('busy'),
  )

  // A hidden page of an agent stops; the user opens Browser and clicks Try again, and the page shows while it loads.
  await agent('crash', { action: 'open', url: `${base}/red` })
  browsers.existing('crash').forcefullyCrashRenderer()
  await wait(500)
  browsers.act('crash', 'reload')
  browsers.place('crash', PANEL)
  await wait(1200)
  check(
    'a page that stopped and loads again in the panel has its size',
    (await width('crash')) === '500x400',
    await width('crash'),
  )
  browsers.place(null, null)

  // The last address of the user did not load, so the panel never showed that page; then the agent opens its app.
  // A port where nothing answers, like a dev server that is not running yet: Chromium shows its error page there.
  const closed = createServer()
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve))
  const nobody = closed.address().port
  await new Promise((resolve) => closed.close(resolve))
  browsers.go('restored', `http://127.0.0.1:${nobody}/`)
  await wait(800)
  check('the page of the user has an address, without a size', browsers.existing('restored').getURL() !== '')
  await agent('restored', { action: 'open', url: `${base}/red` })
  const restored = await agent('restored', { action: 'run', script: 'window.first' })
  check(
    'on a page that never had a size, the first script of the agent sees room',
    restored.ok && restored.text === '"1280x800"',
    restored.ok ? restored.text : restored.error,
  )

  // The window closed, like with its close button, while the panel shows the page.
  if (!hidden) {
    browsers.place('blog', PANEL)
    await agent('blog', { action: 'open', url: `${base}/green` })
    window.hide()
    await wait(400)
    shot = colours(await agent('blog', { action: 'screenshot' }))
    check('a picture while the window is closed', shot?.green > 0, JSON.stringify(shot))
  }
  browsers.place(null, null)
  browsers.closeAll()
  await signIns(window, base)
  await frames(base)
  await rests(base)
  window.destroy()
}

/** The window of Vecdo, which would hear of the pages that a page opens: here it only keeps what it heard. */
const listening = (window, heard) => ({
  ...{ contentView: window.contentView, isDestroyed: () => false, isFocused: () => false },
  getContentSize: () => window.getContentSize(),
  webContents: {
    send: (name, ...args) => name !== 'vecdo:browser-state' && heard.push([name.slice(14), ...args]),
    getZoomFactor: () => 1,
    focus() {},
  },
})

/** What a site sees of the browser, and the pages that it opens itself. */
async function signIns(window, base) {
  const heard = []
  const browsers = new Browsers(listening(window, heard))
  const inPage = (tab, code) => browsers.existing(tab).executeJavaScript(code, true)

  await runForAgent(browsers, 'names', { action: 'open', url: `${base}/names` })
  const names = [...(await inPage('names', 'names')), ...asked]
  const [name] = names
  check('a site sees one name of the browser everywhere', new Set(names).size === 1, [...new Set(names)].join(' | '))
  check(
    'it is that of Vecdo, and not only Chrome',
    / Chrome\/\d+\.0\.0\.0 Safari\/[\d.]+ Vecdo\/\d+\.\d+$/.test(name),
    name,
  )
  check(
    'the sign-in that Electron does not have is not offered',
    !(await inPage('names', "'IdentityCredential' in window")),
  )

  // The user presses, as the DevTools protocol does it for them here: the page is hidden, so that no window comes up.
  const open = async (tab) => {
    await runForAgent(browsers, tab, { action: 'open', url: `${base}/site` })
    heard.length = 0
  }
  const press = async (tab, x, y, count = 1) => {
    const tools = browsers.existing(tab).debugger
    for (const type of ['mousePressed', 'mouseReleased'])
      await tools.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: count })
    await wait(400)
  }
  await open('shop')
  for (const [what, x, y] of [
    ['a button', 40, 25],
    ['a button in a frame of another site', 60, 145],
  ]) {
    await press('shop', x, y)
    await until(() => heard.length > 0)
    const [name, opener, tab, front] = heard[0] ?? []
    const isSignIn = await until(() => browsers.state(tab)?.title === 'Sign in')
    const isTab = name === 'opened' && opener === 'shop' && front && isSignIn
    check(`the sign-in of ${what} is a tab of its own, in front`, isTab, JSON.stringify(heard))
    check('the site stays where it is', browsers.state('shop')?.title === 'Site')
    const isClosed = await until(() => heard.at(-1)?.[0] === 'closed')
    check('the tab closes itself once it is done', isClosed && !browsers.existing(tab), JSON.stringify(heard.at(-1)))
    heard.length = 0
  }
  const got = await inPage('shop', 'got.join()')
  check('the site hears that the user signed in', got === 'signed in', got)

  await press('shop', 20, 68)
  await until(() => heard.length > 0)
  const link = heard[0]?.[2]
  const isOpen = await until(() => browsers.state(link)?.title === 'Green')
  check('a link for a new tab opens one', isOpen, JSON.stringify(heard))
  browsers.close('shop')
  await wait(200)
  check('it stays when the page that opened it is closed', browsers.state(link)?.title === 'Green')

  await open('file')
  browsers.existing('file').session.once('will-download', (_event, item) => item.setSavePath(join(data, 'a.txt')))
  await press('file', 20, 98)
  await until(() => heard.length > 1 && existsSync(join(data, 'a.txt')))
  const empty = heard.map(([name]) => name).join()
  check('a link for a new tab to a file leaves no empty tab', empty === 'opened,closed', JSON.stringify(heard))
  check('the file came', readFileSync(join(data, 'a.txt'), 'utf8') === 'a file')

  await open('ads')
  await browsers.existing('ads').executeJavaScript("void open('/green', 'ad', 'width=200,height=200')")
  await wait(300)
  check('without a press a page opens nothing', heard.length === 0 && browsers.state('ads')?.title === 'Site')

  await open('agent')
  const seen = await runForAgent(browsers, 'agent', { action: 'look' })
  const ref = /link "Link" \[(e\d+)\]/.exec(seen.ok ? seen.text : '')?.[1]
  const clicked = await runForAgent(browsers, 'agent', { action: 'click', ref })
  check(
    'what an agent presses stays in its page',
    clicked.ok && clicked.title === 'Green' && heard.length === 0,
    clicked.error,
  )
  browsers.closeAll()
}

/** Whether the page of an agent in a frame of the window takes the keys from the message box, which only a press may do. */
async function frames(base) {
  const { windowPreferences } = await import('../src/main/window-preferences.ts')
  const window = new BrowserWindow({ width: 600, height: 400, show: false, webPreferences: windowPreferences('') })
  const { webContents } = window
  await window.loadURL('data:text/html,<body style="margin:0"><div id="box" contenteditable>Hello</div>')
  // The window is never shown: its page only believes that it has the keys, so that the user keeps theirs.
  webContents.debugger.attach('1.3')
  await webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const keys = () => webContents.executeJavaScript('document.activeElement.id || document.activeElement.tagName')
  await webContents.executeJavaScript(`new Promise((resolve) => {
    box.focus()
    const frame = document.createElement('iframe')
    frame.sandbox = 'allow-scripts'
    frame.style.cssText = 'position: absolute; left: 0; top: 100px; width: 400px; height: 200px; border: 0'
    frame.src = '${base}/wants-keys'
    frame.onload = resolve
    document.body.append(frame)
  })`)
  await wait(300)
  const before = await keys()
  check('a page in a frame does not take the keys by itself', before === 'box', before)
  for (const type of ['mousePressed', 'mouseReleased'])
    await webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
      ...{ type, x: 100, y: 150, button: 'left', clickCount: 1 },
    })
  await wait(200)
  await webContents.debugger.sendCommand('Input.insertText', { text: 'made up' })
  const written = await webContents.mainFrame.frames[0].executeJavaScript('field.value')
  check('it gets them once the user presses in it', written === 'made up', written)
  window.destroy()
}

/** Pages that nobody uses rest: their programs end, and they come back as they were. In the app this takes 4 hours. */
async function rests(base) {
  const REST = 2_500
  const heard = []
  // Never shown, but one that may have the keys, unlike that of the other checks.
  const window = new BrowserWindow({ width: 620, height: 460, show: false })
  await window.loadURL('data:text/html,<input>')
  const browsers = new Browsers(listening(window, heard), { restMs: REST, restLookMs: 250 })
  const agent = (tab, command) => runForAgent(browsers, tab, command)
  const inPage = (tab, script) => browsers.existing(tab).executeJavaScript(script)
  const program = (tab) => browsers.existing(tab).getOSProcessId()
  const PANEL = { x: 10, y: 10, width: 500, height: 400 }

  // What the user does, as the DevTools protocol and Electron do it for them here, because the page is hidden.
  const tell = (tab, method, params) => browsers.existing(tab).debugger.sendCommand(method, params)
  const mouse = async (tab, ...does) => {
    for (const [type, x, y, button = 'left'] of does)
      await tell(tab, 'Input.dispatchMouseEvent', {
        ...{ type, x, y, button, clickCount: type === 'mouseMoved' ? 0 : 1 },
        buttons: button === 'none' || type === 'mouseReleased' ? 0 : 1,
      })
  }
  const press = (tab, x, y) => mouse(tab, ['mousePressed', x, y], ['mouseReleased', x, y])
  const finger = async (tab, y) => {
    const touch = (type, ...touchPoints) => tell(tab, 'Input.dispatchTouchEvent', { type, touchPoints })
    await touch('touchStart', { x: 50, y })
    for (const step of [1, 2, 3, 4, 5]) await touch('touchMove', { x: 50 + step * 4, y: y - step * 15 })
    await touch('touchEnd')
  }
  const key = (tab, keyCode) => {
    for (const type of ['keyDown', 'keyUp']) browsers.existing(tab).sendInputEvent({ type, keyCode })
  }
  const open = (tab, path) => agent(tab, { action: 'open', url: new URL(path, base).href })
  const script = (tab, code) => agent(tab, { action: 'run', script: code })
  /** What an agent does in a page: the element by its name, and what it writes there, or a click on it. Or it is a key. */
  const acts =
    (...does) =>
    async (tab) => {
      for (const [name, words] of does) {
        const line = (await agent(tab, { action: 'look' })).text.split('\n').find((one) => one.includes(`"${name}"`))
        const ref = line?.match(/\[(e\d+)\]/)?.[1]
        if (name.length === 1) await agent(tab, { action: 'press', key: name })
        else if (words === undefined) await agent(tab, { action: 'click', ref })
        else await agent(tab, { action: 'type', ref, text: words, submit: false })
      }
    }
  const nothing = async () => {}

  /** What holds a page: where that is, what is done in it, and what stands there then. */
  const STAYS = [
    ['an agent chose in a list', '/order', acts(['Size', 'M']), 'size.value', 'M'],
    ['an agent wrote in a step that is gone', '/order', acts(['Name', 'Aye'], ['Next']), 'window.step', 'Aye'],
    ['a part of its own list was chosen', '/order', acts(['Red']), 'window.colour', 'Red'],
    ['its own editor took what an agent wrote', '/order', acts(['Note', 'Ring']), 'window.noted', 'Ring'],
    ['a key of an agent did something', '/order', acts(['b']), 'window.keys[0]', 'b'],
    ['a script of an agent filled in a field', '/order', (tab) => script(tab, "who.value = 'Aye'"), 'who.value', 'Aye'],
    [
      'a script of an agent filled in a step and pressed Next',
      '/order',
      (tab) => script(tab, "who.value = 'Aye'; document.querySelector('button').click()"),
      'window.step',
      'Aye',
    ],
    [
      'the mouse drew',
      '/order',
      (tab) => mouse(tab, ['mousePressed', 50, 390], ['mouseMoved', 70, 360], ['mouseReleased', 90, 340]),
      'window.drawn > 0',
      true,
    ],
    ['a finger drew', '/order', (tab) => finger(tab, 390), 'window.drawn > 0', true],
    ['a corner of a plan was set with a click', '/order', (tab) => press(tab, 50, 390), 'window.corner', 'set'],
    ['the user pressed a letter, without a field', '/order', (tab) => key(tab, 'a'), 'window.keys[0]', 'a'],
    ...['/picks', '/picks-elsewhere'].map((path) => [
      `something was picked in a frame ${path === '/picks' ? '' : 'of another site '}that has closed since`,
      path,
      (tab) => press(tab, 40, 20),
      'window.file',
      'a.txt',
    ]),
    [
      'there is the answer to what was sent',
      '/form',
      (tab) => script(tab, 'document.forms[0].submit()'),
      'document.title',
      'POST',
    ],
    [
      // On a site of its own, because such a worker holds all pages of its site.
      'pages of its site share a worker',
      `${base.replace('127.0.0.1', 'localhost')}/names`,
      nothing,
      'document.title',
      'Names',
    ],
    ['it says that something would be lost', '/long/unsaved', nothing, 'document.title', 'Long'],
  ]
  /** And what holds none. */
  const RESTS = [
    ['only a menu was opened', '/order', acts(['Menu']), 'window.menu', true],
    ['a script only read', '/order', (tab) => script(tab, 'window.read = who.value'), 'window.read', ''],
    [
      'the mouse only clicked and moved on',
      '/order',
      async (tab) => {
        await press(tab, 600, 600)
        await mouse(tab, ['mouseMoved', 700, 650, 'none'])
      },
      'navigator.userActivation.hasBeenActive',
      true,
    ],
    ['it has a frame that nobody pressed', '/picks-elsewhere', nothing, 'document.title', 'Picks'],
    ['a finger only scrolled', '/long', (tab) => finger(tab, 500), 'scrollY > 0', true],
    ['the user only pressed a key to read on', '/long', (tab) => key(tab, 'PageDown'), 'scrollY > 0', true],
    [
      'something was written in the page before it',
      '/order',
      acts(['Name', 'Aye'], ['Long']),
      "document.title + ' after ' + sessionStorage.wrote",
      'Long after Aye',
    ],
  ]
  const held = STAYS.map((_, n) => `held-${n}`)
  const free = RESTS.map((_, n) => `free-${n}`)
  // While their agents work none of them rests, so that a busy computer has time for all of this.
  browsers.atWork([...held, ...free, 'asks', 'leads', 'once', 'moment', 'mock-1', 'mock-2', 'read', 'agent'])
  /** Done until it stands there: what is pressed before a page was drawn for the first time Chromium drops. */
  const done = async (tab, [, path, does, code, kept]) => {
    await open(tab, path)
    const isSo = async () => (await inPage(tab, code).catch(() => null)) === kept
    await until(async () => {
      await does(tab)
      return until(isSo, 1_000)
    }, 30_000)
  }
  await Promise.all([...STAYS.map((one, n) => done(held[n], one)), ...RESTS.map((one, n) => done(free[n], one))])

  await open('asks', '/asks')
  await until(async () => {
    await press('asks', 30, 25)
    return until(() => heard.length > 0, 1_000)
  })
  const signIn = heard[0]?.[2]
  for (const tab of ['leads', 'once']) await open(tab, `/${tab}`)
  await open('moment', '/long')
  // Two pages of a site, one of which has the service worker of both in its program.
  for (const tab of ['mock-1', 'mock-2']) await open(tab, `${base.replace('127.0.0.1', 'mock.localhost')}/mocked`)
  const isHost = (tab) => {
    const { session } = browsers.existing(tab)
    const own = browsers.existing(tab).getProcessId()
    const running = Object.values(session.serviceWorkers.getAllRunning())
    return running.some(({ renderProcessId, scope }) => renderProcessId === own && scope.includes('mock.localhost'))
  }
  await until(() => isHost('mock-1') || isHost('mock-2'))
  const [host, guest] = isHost('mock-1') ? ['mock-1', 'mock-2'] : ['mock-2', 'mock-1']
  await agent(guest, { action: 'press', key: 'b' })
  browsers.go('read', `${base}/red`)
  await waitForTitle(browsers, 'read', 'Red')
  browsers.go('read', `${base}/long`)
  await until(async () => (await inPage('read', 'scrollTo(0, 3000); scrollY').catch(() => 0)) === 3000)
  await agent('agent', { action: 'open', url: `${base}/long` })
  browsers.place(null, null)
  await wait(REST)
  const stood = await Promise.all(RESTS.map(([, , , code], n) => inPage(free[n], code)))
  check(
    'none rests while its agent works',
    [...held, ...free, 'read', 'agent'].every((tab) => program(tab) > 0),
  )

  // The user writes a message while the pages come back one after the other.
  let writes = false
  window.webContents.on('focus', () => (writes = true))
  window.webContents.on('blur', () => (writes = false))
  window.webContents.focus()
  await until(() => writes)
  // And somebody opens an address in the very moment in which the program of that page ends.
  const kill = process.kill
  process.kill = (pid, signal) => {
    const isMoment = signal === 'SIGKILL' && pid === program('moment')
    const isDone = kill.call(process, pid, signal)
    if (isMoment) {
      browsers.go('moment', `${base}/green`)
      browsers.place('moment', PANEL)
      browsers.place(null, null)
    }
    return isDone
  }
  browsers.atWork([])

  // All of them are asked one after the other, for which a busy computer needs a while.
  const isOver = await until(() => program('read') === 0 && program('agent') === 0, 60_000)
  check('a page that nobody uses gives its program back', isOver, `${program('read')} and ${program('agent')}`)
  await until(() => free.every((tab) => program(tab) === 0), 30_000)
  // And those that stay were looked at once more by now.
  await wait(REST)
  const state = browsers.state('read')
  check(
    'and keeps its tab, its address and its history, without a word of a problem',
    state.title === 'Long' && state.url === `${base}/long` && state.canGoBack && state.problem === null,
    JSON.stringify(state),
  )
  for (const [n, [what, , , code, kept]] of STAYS.entries()) {
    const stands = program(held[n]) > 0 ? await inPage(held[n], code) : 'its program has ended'
    check(`it stays when ${what}`, stands === kept, String(stands))
  }
  for (const [n, [what, , , , stoodThere]] of RESTS.entries()) {
    check(`it rests when ${what}`, stood[n] === stoodThere && program(free[n]) === 0, String(stood[n]))
  }
  check(
    'one whose window for a sign-in with another site is still open stays, and so does that',
    program('asks') > 0 && program(signIn) > 0 && program(signIn) !== program('asks'),
    `${program('asks')} and ${program(signIn)}`,
  )
  browsers.close(signIn)
  check('until that is closed', await until(() => program('asks') === 0))
  check('one whose program runs the service worker of another page stays', program(host) > 0 && isHost(host))
  browsers.close(guest)
  check('until that is closed too', await until(() => program(host) === 0))
  const isGreen = await until(() => browsers.state('moment').title === 'Green' && program('moment') > 0)
  check('what is opened in the moment in which a program ends comes', isGreen, JSON.stringify(browsers.state('moment')))
  check('a page that leads elsewhere by now rests like any', program('leads') === 0)
  browsers.atWork(['read', 'agent', 'leads', 'once', 'moment'])

  browsers.place('read', PANEL)
  await until(() => program('read') > 0 && !browsers.state('read').loading)
  const now = () => inPage('read', '[scrollY, sessionStorage.visits, innerWidth].join()').catch(() => '')
  const isBack = await until(async () => (await now()) === '3000,2,500')
  check('it comes back in the panel, where it was scrolled to, with what it kept', isBack, await now())
  browsers.act('read', 'back')
  check('and goes back to the page before it', await waitForTitle(browsers, 'read', 'Red'))
  browsers.place(null, null)

  const first = await agent('agent', { action: 'screenshot' })
  check('its agent hears that it loaded again', !first.ok && /so it loaded again/.test(first.error), first.error)
  const own = await inPage('agent', "innerWidth + 'x' + innerHeight")
  check('and has it at the size of a laptop', own === '1280x800', own)
  const next = await agent('agent', { action: 'screenshot' })
  check('once, and then gets what it wants', next.ok && next.picture !== null, next.error)

  // The engine let the script go for the site that was there before.
  const acted = await script('leads', 'window.acted = true')
  const [where, there] = [browsers.state('leads').url, await inPage('leads', 'String(window.acted)')]
  check(
    'a page that comes back on another site gets nothing that was meant for the one before',
    !acted.ok && where.startsWith('http://localhost:') && there === 'undefined',
    `${where} ${there}`,
  )
  const nothingThere = await agent('once', { action: 'look' })
  const isSaid = /The page stopped/.test(nothingThere.error) && browsers.state('once').problem !== null
  check('a page of which nothing is there any more says so', isSaid, nothingThere.error)
  check('none of them took the keys from who writes', writes)
  process.kill = kill
  browsers.closeAll()
  window.destroy()
}

app.whenReady().then(async () => {
  app.dock?.hide()
  const limit = setTimeout(() => {
    console.error('The test took too long')
    app.exit(1)
  }, 120_000)
  try {
    await run()
  } catch (error) {
    check('the test ran to its end', false, error instanceof Error ? error.stack : String(error))
  }
  clearTimeout(limit)
  server.close()
  const failed = results.filter(({ ok }) => !ok)
  console.log(failed.length === 0 ? `All ${results.length} checks passed.` : `${failed.length} checks failed.`)
  try {
    rmSync(data, { recursive: true, force: true, maxRetries: 3 })
  } catch {} // Chromium may still write into it; the next run removes it
  app.exit(failed.length === 0 ? 0 : 1)
})

// Chromium writes into its folder until the end, so it goes when the app has ended.
process.on('exit', () => {
  try {
    rmSync(data, { recursive: true, force: true })
  } catch {}
})
